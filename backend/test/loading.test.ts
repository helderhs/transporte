import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeHold, type CargoId } from '@engine/economy/cargo';
import type { Loader } from '@engine/economy/Economy';
import type { Command, OrderCommand } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { pieceForEdges } from '@engine/rail/track';
import type { Orderable } from '@engine/sim/orderEdit';

/** Um terreno plano e vazio, longe de tudo: nas paradas daqui só há a carga que o teste puser. */
function field() {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, trainWear: 0, roadWear: 0 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  const w = g.world;
  for (let y = 6; y <= 50; y++) {
    for (let x = 6; x <= 50; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.heights[y * (w.size + 1) + x] = 3;
    }
  }
  const act = (cmd: Command) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
    return out;
  };
  return { g, w, act };
}

const room = (v: Orderable) => v.holds.reduce((n, h) => n + h.capacity - h.amount, 0);
const aboard = (v: Orderable) => v.holds.reduce((n, h) => n + h.amount, 0);

/** Dois trens (um em cada plataforma) ou dois ônibus (um de cada lado da rua) na mesma parada, que esperam encher; o primeiro chegou antes. */
function pair(type: 'trem' | 'ônibus') {
  const { g, w, act } = field();
  const keys: string[] = [];
  let stops: number[];
  if (type === 'trem') {
    // duas linhas separadas, lado a lado, que passam pelas mesmas duas estações
    for (const y of [12, 13]) {
      act({ type: 'track', pieces: Array.from({ length: 29 }, (_, k) => ({ x: 12 + k, y, piece: pieceForEdges(1, 3) })) });
      act({ type: 'railDepot', x: 11, y, dir: 1 });
    }
    const before = w.stations.length;
    for (const x of [22, 34]) act({ type: 'station', tiles: [12, 13].flatMap((y) => [0, 1, 2].map((k) => ({ x: x + k, y }))), axis: 0 });
    stops = [before, before + 1];
    const coach = { spec: 'coach', cargo: 'pax', flip: false, own: null } as const;
    for (const depot of [w.railDepots.length - 2, w.railDepots.length - 1]) keys.push(act({ type: 'assemble', depot, pieces: [{ spec: 'mogul', cargo: null, flip: false, own: null }, coach, coach] }).key!);
  } else {
    act({ type: 'road', pieces: Array.from({ length: 30 }, (_, k) => ({ x: 11 + k, y: 12, add: (k ? 8 : 0) | (k < 29 ? 2 : 0) })) });
    const garages = [act({ type: 'garage', x: 10, y: 12, dir: 1 }).id!, act({ type: 'garage', x: 41, y: 12, dir: 3 }).id!];
    stops = [22, 32].map((x) => act({ type: 'roadStop', x, y: 12, kind: 'bus' }).id!);
    for (const depot of garages) keys.push(act({ type: 'buyRoad', depot, cargo: 'bus' }).key!);
  }
  const order = (key: string, action: OrderCommand) => act({ type: 'orders', key, action });
  for (const key of keys) {
    for (const target of stops) order(key, { type: 'add', kind: 'station', target });
    order(key, { type: 'set', i: 0, patch: { load: 'full' } });
  }
  const [a, b] = keys.map((k) => g.find(k)!);
  const until = (what: string, test: () => boolean, seconds = 120) => {
    for (let n = 0; n < seconds * 20; n++) {
      if (test()) return;
      g.step();
    }
    assert.fail(`não aconteceu: ${what}`);
  };
  act({ type: 'stop', key: keys[0], on: false });
  until('o primeiro parar', () => a.state === 'load');
  act({ type: 'stop', key: keys[1], on: false });
  until('o segundo parar', () => b.state === 'load');
  const goods = g.eco.goods(w.stations[stops[0]], 'pax');
  const wait = (seconds: number) => {
    for (let n = 0; n < seconds * 20; n++) g.step();
  };
  assert.deepEqual([a.berth, b.berth, aboard(a), aboard(b)], [stops[0], stops[0], 0, 0]);
  return { g, a, b, keys, goods, order, until, wait };
}

for (const type of ['trem', 'ônibus'] as const) {
  test(`com pouca carga, o ${type} que chegou primeiro enche e sai antes de o outro começar`, () => {
    const { g, a, b, goods, until, wait } = pair(type);
    const size = room(a);
    // chega aos poucos, sempre menos do que falta para o primeiro
    for (let left = size - 5; left > 0; left -= 10) {
      goods.waiting += Math.min(10, left);
      wait(2);
    }
    assert.deepEqual([aboard(a), aboard(b)], [size - 5, 0], 'tudo foi para o primeiro');
    assert.ok(a.waitingFull && !g.eco.inLine(a), 'o primeiro espera carga, não a vez');
    assert.ok(b.waitingFull && g.eco.inLine(b), 'o segundo está na fila');

    // quem entrar agora no mundo vê a mesma fila, mesmo antes do primeiro passo
    const twin = loadGame(saveGame(g));
    assert.equal(twin.eco.inLine(twin.find(g.trains.length ? `t${b.id}` : `r${b.id}`)!), true);
    g.system({ type: 'sync' });
    twin.system({ type: 'sync' });

    for (const game of [g, twin]) game.world.stations[a.berth].cargo!.pax!.waiting += 15;
    until('o primeiro partir cheio', () => a.state !== 'load', 10);
    assert.equal(room(a), 0);
    wait(2);
    assert.equal(aboard(b), 10, 'e o que sobrou já é do segundo');
    assert.equal(g.eco.inLine(b), false);
    while (twin.tick < g.tick) twin.step();
    assert.equal(twin.hash(), g.hash());
    goods.waiting += room(b);
    until('o segundo partir cheio', () => b.state !== 'load', 20);
    assert.equal(room(b), 0);
  });

  test(`com carga para os dois, os dois (${type}) carregam ao mesmo tempo`, () => {
    const { a, b, goods, until } = pair(type);
    goods.waiting = room(a) + room(b);
    until('os dois começarem', () => aboard(a) > 0 && aboard(b) > 0, 1);
    assert.ok(room(a) > 0 && room(b) > 0, 'nenhum esperou o outro encher');
    until('os dois partirem', () => a.state !== 'load' && b.state !== 'load', 20);
    assert.deepEqual([room(a), room(b)], [0, 0]);
  });

  test(`se o primeiro ${type} vai embora sem encher, a vez passa`, () => {
    const { b, a, keys, goods, order, until, wait } = pair(type);
    goods.waiting = 8;
    wait(2);
    assert.deepEqual([aboard(a), aboard(b)], [8, 0]);
    order(keys[0], { type: 'skipTo', i: 1 });
    until('o primeiro partir', () => a.state !== 'load', 2);
    goods.waiting = 8;
    wait(2);
    assert.deepEqual([aboard(a), aboard(b)], [8, 8]);
  });

  test(`o ${type} que não espera encher leva só o que sobra e vai embora`, () => {
    const { a, b, keys, goods, order, until } = pair(type);
    goods.waiting = room(a) + 7;
    order(keys[1], { type: 'set', i: 0, patch: { load: 'normal' } });
    until('os dois partirem', () => a.state !== 'load' && b.state !== 'load', 20);
    assert.deepEqual([room(a), aboard(b)], [0, 7]);
  });
}

test('a vez é por carga e por estação, e só de quem espera encher', () => {
  const { g, w } = field();
  const [here, there] = [0, 1].map((k) => {
    const id = w.stations.length;
    w.stations.push({ ...structuredClone({ tiles: [{ x: 20 + k * 9, y: 20 }] }), id, name: `E${k}`, kind: 'rail', owner: 1, townId: 0 } as unknown as (typeof w.stations)[number]);
    return w.stations[id];
  });
  /** quanto cada um leva de uma vez, com 30 de cada carga esperando em cada estação */
  const share = (...who: [cargo: CargoId, berth: number, arrivedAt: number, fills: boolean, amount?: number][]) => {
    for (const st of [here, there]) for (const c of ['coal', 'mail'] as const) Object.assign(g.eco.goods(st, c), { enabled: true, waiting: 30 });
    const list = who.map(([cargo, berth, arrivedAt, fills, amount = 0]): Loader => ({ berth, arrivedAt, fills, holds: [{ ...makeHold(cargo, 20), amount }] }));
    g.eco.loaders.splice(0, Infinity, ...list);
    // o último da lista tenta primeiro: a ordem da conta não pode mudar quem tem a vez
    return list.map((_, k) => list.length - 1 - k).reduce<number[]>((got, k) => ((got[k] = g.eco.load(list[k], 99)), got), []);
  };
  assert.deepEqual(share(['coal', here.id, 1, true], ['coal', here.id, 2, true]), [20, 10]);
  assert.deepEqual(share(['coal', here.id, 2, true], ['coal', here.id, 1, true]), [10, 20], 'vale a chegada, e não a lista');
  assert.deepEqual(share(['coal', here.id, 1, true], ['coal', here.id, 1, true]), [20, 10], 'chegando juntos, vale a lista');
  assert.deepEqual(share(['mail', here.id, 1, true], ['coal', here.id, 2, true]), [20, 20], 'outra carga não espera');
  assert.deepEqual(share(['coal', there.id, 1, true], ['coal', here.id, 2, true]), [20, 20], 'nem outra estação');
  assert.deepEqual(share(['coal', here.id, 1, false], ['coal', here.id, 2, true]), [10, 20], 'quem não espera encher não guarda lugar');
  assert.deepEqual(share(['coal', here.id, 1, true, 15], ['coal', here.id, 2, true]), [5, 20], 'guarda só o que falta para encher');
  assert.deepEqual(share(['coal', here.id, 1, true, 20], ['coal', here.id, 2, true]), [0, 20], 'o cheio não segura ninguém');
  assert.deepEqual(share(['coal', here.id, 1, true], ['coal', here.id, 2, true], ['coal', here.id, 3, true]), [20, 10, 0]);
});
