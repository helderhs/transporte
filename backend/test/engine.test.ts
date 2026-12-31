import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Command, readCommand } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS, type WorldSettings } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import type { Piece } from '@engine/sim/catalog';
import type { Train } from '@engine/sim/Train';
import { MONTHS_KEPT, profitOf } from '@engine/world/company';
import { STATION_DRAG } from '@engine/world/construction';
import { Terrain } from '@engine/world/types';
import { flatRow } from './helpers';

const world = (settings: Partial<WorldSettings> = {}, seed = 77) => {
  const { game } = Game.create(seed, { ...WORLD_DEFAULTS, mapSize: 256, ...settings }, false);
  game.system({ type: 'join', name: 'Ana', color: 0xffffff });
  game.system({ type: 'join', name: 'Bia', color: 0xffffff });
  return game;
};
const ok = (g: Game, by: number, cmd: Command) => {
  const out = g.apply(cmd, by);
  assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
  return out;
};
const no = (g: Game, by: number, cmd: Command) => {
  const before = Buffer.from(saveGame(g));
  const out = g.apply(cmd, by);
  assert.equal(out.ok, false, `${cmd.type} devia ser recusado`);
  assert.ok(out.error, 'com o motivo');
  assert.ok(before.equals(Buffer.from(saveGame(g))), `${cmd.type} recusado não muda nada`);
  return out;
};
const engine: Piece = { spec: 'mogul', cargo: null, flip: false, own: null };
const coach: Piece = { spec: 'coach', cargo: 'pax', flip: false, own: null };
/** Rua reta de `n` quadros. */
const street = (x: number, y: number, n: number) => Array.from({ length: n }, (_, k) => ({ x: x + k, y, add: (k ? 8 : 0) | (k < n - 1 ? 2 : 0) }));
/** Uma linha de trem completa: depósito, duas estações e um trem com ordens. Devolve onde ela começa e a chave do trem. */
function line(g: Game, by: number, skip = 0) {
  const at = flatRow(g, 26, skip, 1);
  const y = at.y;
  const row = (from: number, n: number) => Array.from({ length: n }, (_, k) => ({ x: at.x + from + k, y }));
  ok(g, by, { type: 'track', pieces: row(1, 24).map((t) => ({ ...t, piece: 0 })) });
  ok(g, by, { type: 'station', tiles: row(3, 4), axis: 0 });
  ok(g, by, { type: 'station', tiles: row(19, 4), axis: 0 });
  // portão virado para a linha
  const depot = ok(g, by, { type: 'railDepot', x: at.x, y, dir: 1 }).id ?? g.world.railDepots.length - 1;
  const key = ok(g, by, { type: 'assemble', depot, pieces: [engine, coach, coach] }).key!;
  const mine = g.world.stations.filter((st) => st.owner === by && !st.removed).slice(-2);
  for (const st of mine) ok(g, by, { type: 'orders', key, action: { type: 'add', kind: 'station', target: st.id } });
  ok(g, by, { type: 'stop', key, on: false });
  return { ...at, key, depot, stations: mine };
}

/** Uma mina a `hill` níveis acima da linha, com um trem buscando carvão lá. O que chegou à estação e o que o trem levou. */
function mine(hill: number) {
  const g = world();
  const w = g.world;
  g.company(1)!.money = 1e8;
  const X = 20;
  const Y = 40;
  for (let y = Y - 24; y <= Y + 10; y++) {
    for (let x = X - 10; x <= X + 70; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.terrain[i] = Terrain.Grass;
      w.industryAt[i] = -1;
      // a encosta sobe um nível por quadro logo atrás da estação
      w.heights[y * (w.size + 1) + x] = 1 + Math.max(0, Math.min(hill, Y - y));
    }
  }
  w.towns.length = 0;
  const id = w.industries.length;
  w.industries.push({ ...w.industries.find((d) => d.kind === 'coal')!, id, x: X + 4, y: Y - 7, w: 4, h: 4, out: {}, stock: {}, got: {} });
  for (let y = Y - 7; y < Y - 3; y++) for (let x = X + 4; x < X + 8; x++) w.industryAt[w.idx(x, y)] = id;
  g.eco.invalidate();
  const row = (from: number, n: number) => Array.from({ length: n }, (_, k) => ({ x: X + from + k, y: Y }));
  assert.equal(ok(g, 1, { type: 'track', pieces: row(1, 50).map((t) => ({ ...t, piece: 0 })) }).error, undefined);
  const from = ok(g, 1, { type: 'station', tiles: row(3, 5), axis: 0 }).id!;
  const to = ok(g, 1, { type: 'station', tiles: row(44, 5), axis: 0 }).id!;
  const depot = ok(g, 1, { type: 'railDepot', x: X, y: Y, dir: 1 }).id ?? w.railDepots.length - 1;
  const hopper: Piece = { spec: 'hopper', cargo: 'coal', flip: false, own: null };
  const key = ok(g, 1, { type: 'assemble', depot, pieces: [engine, hopper, hopper, hopper] }).key!;
  for (const target of [from, to]) ok(g, 1, { type: 'orders', key, action: { type: 'add', kind: 'station', target } });
  ok(g, 1, { type: 'stop', key, on: false });
  const t = g.find(key) as Train;
  let most = 0;
  for (let k = 0; k < 6000; k++) {
    g.step();
    most = Math.max(most, t.holds.reduce((n, h) => n + h.amount, 0));
  }
  const st = w.stations[from];
  return { gets: g.eco.supplies(st, 'coal'), waiting: st.cargo!.coal.waiting, left: w.stations[to].cargo?.coal?.waiting ?? 0, made: w.industries[id].out!.coal, most };
}

test('a estação recebe a mesma carga com a indústria em outra altura', () => {
  const flat = mine(0);
  assert.equal(flat.gets, true);
  assert.ok(flat.most > 0, 'o trem levou carvão');
  for (const hill of [1, 3]) assert.deepEqual(mine(hill), flat, `mina ${hill} níveis acima`);
});

test('ninguém mexe no que é do outro', () => {
  const g = world();
  const a = line(g, 1);
  const t = g.find(a.key)!;
  assert.equal(t.owner, 1);
  no(g, 2, { type: 'demolish', x0: a.x + 8, y0: a.y, x1: a.x + 8, y1: a.y });
  no(g, 2, { type: 'demolish', x0: a.x + 4, y0: a.y, x1: a.x + 4, y1: a.y });
  no(g, 2, { type: 'demolish', x0: a.x, y0: a.y, x1: a.x, y1: a.y });
  no(g, 2, { type: 'track', pieces: [{ x: a.x + 10, y: a.y, piece: 1 }] });
  no(g, 2, { type: 'road', pieces: [{ x: a.x + 10, y: a.y, add: 5 }] });
  no(g, 2, { type: 'signal', sx: a.x + 10.5, sy: a.y + 0.7, ex: a.x + 10.5, ey: a.y + 0.7, kind: 'twoway', every: 4, lanes: false });
  no(g, 2, { type: 'station', tiles: [{ x: a.x + 10, y: a.y }], axis: 0 });
  no(g, 2, { type: 'waypoint', x: a.x + 10, y: a.y });
  no(g, 2, { type: 'terra', mode: 'raise', sx: a.x + 10, sy: a.y, ex: a.x + 10, ey: a.y });
  no(g, 2, { type: 'rename', key: a.key, name: 'Meu' });
  no(g, 2, { type: 'stop', key: a.key, on: true });
  no(g, 2, { type: 'reverse', key: a.key });
  no(g, 2, { type: 'call', key: a.key });
  no(g, 2, { type: 'service', key: a.key });
  no(g, 2, { type: 'sell', key: a.key });
  no(g, 2, { type: 'orders', key: a.key, action: { type: 'remove', i: 0 } });
  no(g, 2, { type: 'assemble', depot: a.depot, pieces: [engine] });
  // e o dono continua podendo
  ok(g, 1, { type: 'rename', key: a.key, name: 'Expresso' });
  ok(g, 1, { type: 'demolish', x0: a.x + 24, y0: a.y, x1: a.x + 24, y1: a.y });
});

test('a rua é de todos, mas só quem fez demole; o trilho do outro só se cruza por ponte ou túnel', () => {
  const g = world();
  const a = flatRow(g, 14);
  const y = a.y;
  ok(g, 1, { type: 'road', pieces: street(a.x, y, 6) });
  const i = g.world.idx(a.x + 2, y);
  assert.equal(g.world.roadOwner[i], 1);
  // a outra liga a rua dela na dele
  ok(g, 2, { type: 'road', pieces: [{ x: a.x + 3, y: y + 1, add: 1 }, { x: a.x + 3, y, add: 4 }] });
  assert.ok(g.world.roadLink(a.x + 3, y, 2));
  no(g, 2, { type: 'demolish', x0: a.x + 1, y0: y, x1: a.x + 1, y1: y });
  // passagem de nível na rua da outra pode; quem a tira é só a dona do trilho, e a rua volta inteira
  ok(g, 2, { type: 'track', pieces: [{ x: a.x + 1, y, piece: 1 }] });
  no(g, 1, { type: 'demolish', x0: a.x + 1, y0: y, x1: a.x + 1, y1: y });
  ok(g, 2, { type: 'demolish', x0: a.x + 1, y0: y, x1: a.x + 1, y1: y });
  assert.equal(g.world.roadOwner[g.world.idx(a.x + 1, y)], 1);
  ok(g, 1, { type: 'demolish', x0: a.x + 1, y0: y, x1: a.x + 1, y1: y });

  // trilho de uma, ponte da outra por cima
  const b = flatRow(g, 14, 1);
  ok(g, 1, { type: 'track', pieces: [-2, -1, 0, 1, 2].map((d) => ({ x: b.x + 6, y: b.y + d, piece: 1 })) });
  no(g, 2, { type: 'track', pieces: [{ x: b.x + 6, y: b.y, piece: 0 }] });
  ok(g, 2, { type: 'bridge', x0: b.x + 3, y0: b.y, x1: b.x + 9, y1: b.y, kind: 'rail' });
  assert.equal(g.world.railOwner[g.world.idx(b.x + 6, b.y)], 1, 'o trilho de baixo continua dela');
});

test('os limites do mundo valem', () => {
  const g = world({ maxCars: 4, maxTrains: 2, maxRoad: 1 });
  const a = line(g, 1);
  no(g, 1, { type: 'assemble', depot: a.depot, pieces: [engine, coach, coach, coach, coach] });
  ok(g, 1, { type: 'assemble', depot: a.depot, pieces: [engine, coach, coach, coach] });
  no(g, 1, { type: 'assemble', depot: a.depot, pieces: [engine] });
  const r = flatRow(g, 8, 2);
  ok(g, 1, { type: 'road', pieces: street(r.x + 1, r.y, 4) });
  ok(g, 1, { type: 'garage', x: r.x, y: r.y, dir: 1 });
  const depot = g.world.depots.length - 1;
  no(g, 2, { type: 'buyRoad', depot, cargo: 'bus' });
  ok(g, 1, { type: 'buyRoad', depot, cargo: 'bus' });
  assert.equal(g.apply({ type: 'buyRoad', depot, cargo: 'bus' }, 1).error, 'Limite de veículos');
  // sem dinheiro não se constrói
  g.company(2)!.money = 10;
  no(g, 2, { type: 'track', pieces: [{ x: r.x + 5, y: r.y + 1, piece: 0 }] });
  assert.equal(g.company(2)!.money, 10);
});

test('os multiplicadores fazem o que dizem', () => {
  const run = (s: Partial<WorldSettings>) => {
    // com as linhas de demonstração, que já têm carga para levar
    const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, ...s }, true);
    const start = g.company(1)!.money;
    line(g, 1);
    const spent = start - g.company(1)!.money;
    let paid = 0;
    let served = 0;
    g.events.money = (_o, _x, _y, amount, why) => (why === 'income' ? (paid += amount) : (served += amount));
    const x0 = g.day;
    const d0 = g.date;
    for (let n = 0; n < 6000; n++) g.step();
    return { g, spent, paid, served, days: g.day - x0, date: g.date - d0 };
  };
  const one = run({});
  assert.ok(one.paid > 0, 'o trem rendeu');
  assert.ok(Math.abs(one.days - one.date) < 1e-6);
  const fast = run({ calendar: 3 });
  assert.ok(Math.abs(fast.date - fast.days * 3) < 1e-6, 'a data anda três vezes mais');
  assert.equal(fast.paid, one.paid, 'e nada mais muda');
  assert.equal(fast.g.trains[0].head, one.g.trains[0].head);
  const rich = run({ trainIncome: 2 });
  assert.ok(Math.abs(rich.paid / one.paid - 2) < 0.02, `receita em dobro: ${rich.paid} e ${one.paid}`);
  const dear = run({ buildCost: 2, trainCost: 2 });
  assert.ok(Math.abs(dear.spent / one.spent - 2) < 0.02, `obras e compra em dobro: ${dear.spent} e ${one.spent}`);
});

test('duas telas com jogadores diferentes chegam ao mesmo mundo, e a cópia gravada também', () => {
  const a = world();
  const b = world();
  b.world.player = 2;
  const both = (by: number, f: (g: Game) => Command) => {
    const x = a.apply(f(a), by);
    const y = b.apply(f(b), by);
    assert.deepEqual(x, y);
  };
  line(a, 1);
  line(b, 1);
  line(a, 2, 1);
  line(b, 2, 1);
  const town = a.world.towns.reduce((m, t) => (t.population > m.population ? t : m)).id;
  both(2, () => ({ type: 'fund', town }));
  let c: Game | null = null;
  for (let n = 0; n < 24_000; n++) {
    a.step();
    b.step();
    c?.step();
    if (n === 7777) {
      // o servidor grava: todos esquecem o que tinham calculado, e quem carrega segue junto
      for (const g of [a, b]) g.system({ type: 'sync' });
      c = loadGame(saveGame(a));
    }
    if (n % 3000 === 0) assert.equal(a.hash(), b.hash(), `passo ${n}`);
  }
  assert.equal(c!.hash(), a.hash(), 'a cópia carregada seguiu igual');
  for (const g of [a, b, c!]) g.system({ type: 'sync' });
  const [x, y, z] = [a, b, c!].map((g) => Buffer.from(saveGame(g)));
  assert.ok(x.equals(y), 'as duas telas, byte por byte');
  assert.ok(x.equals(z), 'a carregada, byte por byte');
});

test('o ranking: lucro de cada mês e valor da companhia', () => {
  const g = world();
  line(g, 1);
  const c = g.company(1)!;
  const before = c.money;
  for (let n = 0; n < 12_000; n++) g.step();
  const months = c.books.map(profitOf);
  assert.ok(months.slice(0, -1).some((v) => v !== 0));
  assert.equal(months.reduce((a, b) => a + b, 0), c.money - before, 'sem obras nem compras, o lucro é o que entrou no caixa');
  assert.ok(g.worth(1) > c.money, 'a frota conta no valor');
  assert.equal(g.worth(2), g.company(2)!.money, 'quem não tem frota vale o que tem em caixa');
  assert.ok(g.company(2)!.books.length <= MONTHS_KEPT && g.company(2)!.books.every((b) => profitOf(b) === 0));
});

test('a estação: um arrasto faz até 16 × 16, e outro encostado a continua', () => {
  const g = world();
  const w = g.world;
  g.company(1)!.money = 1e8;
  for (let y = 6; y <= 60; y++) {
    for (let x = 6; x <= 60; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.heights[y * (w.size + 1) + x] = 3;
    }
  }
  const box = (x0: number, y0: number, nx: number, ny: number) => Array.from({ length: nx * ny }, (_, k) => ({ x: x0 + (k % nx), y: y0 + Math.floor(k / nx) }));
  // pela mesma leitura que confere o que vem da rede
  const build = (tiles: { x: number; y: number }[]) => readCommand(JSON.parse(JSON.stringify({ type: 'station', tiles, axis: 1 })));
  const full = build(box(10, 10, STATION_DRAG, STATION_DRAG));
  assert.ok(full, 'o maior arrasto passa pela rede');
  const { id } = ok(g, 1, full);
  assert.equal(w.stations[id!].tiles.length, STATION_DRAG ** 2);
  assert.equal(ok(g, 1, build(box(10, 10 + STATION_DRAG, 2, 8))!).id, id, 'a encostada vira parte dela');
  no(g, 1, build(box(40, 10, 1, STATION_DRAG + 1))!);
  assert.equal(build(box(10, 10, STATION_DRAG, STATION_DRAG + 1)), null, 'maior que o permitido nem é lido');
});
