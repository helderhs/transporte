import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CargoId } from '@engine/economy/cargo';
import { routeIssue } from '@engine/economy/routeCheck';
import type { Command } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import type { RoadCargo } from '@engine/sim/CompanyVehicle';
import { HOUSES } from '@engine/world/houses';
import type { IndustryKind } from '@engine/world/industry';
import { Obj } from '@engine/world/types';

/** Uma rua num terreno vazio, com uma indústria na ponta esquerda e casas na direita: tudo o que há em volta é o que o teste põe. */
function street(kind: IndustryKind, people: number) {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, roadWear: 0, townGrowth: 0 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  const w = g.world;
  for (let y = 6; y <= 30; y++) {
    for (let x = 6; x <= 60; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.industryAt[i] = -1;
      w.heights[y * (w.size + 1) + x] = 3;
    }
  }
  const act = (cmd: Command) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
    return out;
  };
  const ind = { id: w.industries.length, kind, name: 'Indústria do teste', x: 15, y: 10, w: 1, h: 1 };
  w.industries.push(ind);
  w.industryAt[w.idx(15, 10)] = ind.id;
  const house = HOUSES.find((h) => h.pop === 12)!;
  for (let k = 0; k < people / 12; k++) {
    const i = w.idx(46 + (k % 7), 10 - Math.floor(k / 7));
    w.obj[i] = Obj.House;
    w.objData[i] = house.id;
  }
  act({ type: 'road', pieces: Array.from({ length: 45 }, (_, k) => ({ x: 11 + k, y: 12, add: (k ? 8 : 0) | (k < 44 ? 2 : 0) })) });
  const depot = act({ type: 'garage', x: 10, y: 12, dir: 1 }).id!;
  const stop = (x: number, type: 'bus' | 'truck' = 'truck') => act({ type: 'roadStop', x, y: 12, kind: type }).id!;
  const buy = (cargo: RoadCargo, stops: number[]) => {
    const key = act({ type: 'buyRoad', depot, cargo }).key!;
    for (const target of stops) act({ type: 'orders', key, action: { type: 'add', kind: 'station', target } });
    act({ type: 'stop', key, on: false });
    return { key, v: g.fleet.find((f) => `r${f.id}` === key)! };
  };
  const drops = (id: number, c: CargoId) => g.fleet.some((f) => f.hold.cargo === c && f.orders.some((o) => o.target === id && o.unload === 'unload'));
  const issue = (v: ReturnType<typeof buy>['v']) => routeIssue(g.eco, { orders: v.orders, holds: [v.hold], train: false }, drops);
  const run = (seconds: number) => {
    for (let n = 0; n < seconds * 20; n++) g.step();
  };
  return { g, w, act, ind: w.industries[ind.id], stop, buy, issue, run };
}

test('a rota certa não tem aviso, e o caminhão recebe', () => {
  const { ind, stop, buy, issue, run } = street('refinery', 120);
  const { v } = buy('fuel', [stop(15), stop(49)]);
  ind.stock = { oil: 3000 };
  let warned = 0;
  let paid = 0;
  for (let n = 0; n < 240; n++) {
    const before = v.profit;
    run(1);
    paid = Math.max(paid, v.profit - before);
    if (issue(v)) warned++;
  }
  assert.equal(warned, 0);
  assert.ok(paid > 100, `recebeu ${paid}`);
});

test('cidade pequena demais: cheio, sem ter onde descer', () => {
  const { ind, stop, buy, issue, run } = street('refinery', 96);
  const { v } = buy('fuel', [stop(15), stop(49)]);
  ind.stock = { oil: 3000 };
  assert.equal(issue(v)?.short, 'Ninguém recebe combustível', 'avisa antes de sair');
  run(120);
  assert.equal(v.hold.amount, v.hold.capacity, 'e de fato fica cheio');
  assert.equal(issue(v)?.short, 'Cheio: ninguém recebe combustível');
  assert.match(issue(v)!.help, /há 100 moradores por perto, e .+ tem 96\./);
});

test('refinaria sem petróleo: avisa, e o aviso some quando ele chega', () => {
  const { ind, stop, buy, issue, run } = street('refinery', 120);
  const { v } = buy('fuel', [stop(15), stop(49)]);
  run(60);
  assert.equal(v.hold.amount, 0);
  assert.equal(issue(v)?.short, 'Vazio: refinaria sem petróleo');
  ind.stock = { oil: 40 };
  assert.equal(issue(v), null);
  // o estoque acaba logo, mas ela trabalhou há pouco: o aviso não fica piscando entre uma entrega e outra
  run(15);
  assert.ok(!ind.stock.oil, `sobrou ${ind.stock.oil}`);
  assert.equal(issue(v), null);
  run(180);
  assert.equal(issue(v)?.short, 'Vazio: refinaria sem petróleo', 'parada há mais de um mês, volta a avisar');
});

test('parada errada: no poço não há combustível', () => {
  const { stop, buy, issue, run } = street('oil', 120);
  const { v } = buy('fuel', [stop(15), stop(49)]);
  run(60);
  assert.equal(v.hold.amount, 0);
  assert.equal(issue(v)?.short, 'Vazio: não há combustível na rota');
  assert.match(issue(v)!.help, /perto de: refinaria ou usina de Álcool/i);
});

test('as próprias ordens podem impedir, e com um destino só ainda não se avisa', () => {
  const { act, ind, stop, buy, issue } = street('refinery', 120);
  const [a, b] = [stop(15), stop(49)];
  ind.stock = { oil: 3000 };
  const { key, v } = buy('fuel', [a]);
  assert.equal(issue(v), null);
  act({ type: 'orders', key, action: { type: 'add', kind: 'station', target: b } });
  assert.equal(issue(v), null);
  act({ type: 'orders', key, action: { type: 'set', i: 0, patch: { load: 'none' } } });
  assert.match(issue(v)!.help, /ordens não deixam carregar/);
  act({ type: 'orders', key, action: { type: 'set', i: 0, patch: { load: 'normal' } } });
  act({ type: 'orders', key, action: { type: 'set', i: 1, patch: { unload: 'none' } } });
  assert.match(issue(v)!.help, /ordens não deixam descarregar/);
});

test('baldeação: um leva até o meio do caminho e o outro busca ali', () => {
  const { act, ind, stop, buy, issue, run } = street('refinery', 120);
  const [a, half, b] = [stop(15), stop(32), stop(49)];
  ind.stock = { oil: 3000 };
  const one = buy('fuel', [a, half]);
  assert.equal(issue(one.v)?.short, 'Ninguém recebe combustível');
  const two = buy('fuel', [half, b]);
  assert.equal(issue(two.v)?.short, 'Vazio: não há combustível na rota');
  act({ type: 'orders', key: one.key, action: { type: 'set', i: 1, patch: { unload: 'unload' } } });
  for (let n = 0; n < 120; n++) {
    run(1);
    assert.equal(issue(one.v), null);
    assert.equal(issue(two.v), null);
  }
});

test('ônibus: a ida e a volta precisam ter onde descer', () => {
  const { w, stop, buy, issue, run } = street('refinery', 120);
  // um vilarejo de 12 pessoas: elas embarcam, mas ninguém desce lá
  w.obj[w.idx(24, 10)] = Obj.House;
  w.objData[w.idx(24, 10)] = HOUSES.find((h) => h.pop === 12)!.id;
  const { v } = buy('bus', [stop(24, 'bus'), stop(49, 'bus')]);
  assert.equal(issue(v)?.short, 'Ninguém recebe passageiros');
  assert.match(issue(v)!.help, /30 moradores/);
  run(200);
  const seen = v.profit;
  run(60);
  assert.ok(v.hold.amount > 0 && v.profit <= seen, 'anda com a mesma gente sem receber');
});
