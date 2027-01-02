import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { pieceForEdges } from '@engine/rail/track';
import { CareWatch } from '@engine/sim/care';
import type { Piece } from '@engine/sim/catalog';
import { signalFor } from '@engine/sim/signals';
import type { Train } from '@engine/sim/Train';

type Spot = [number, number];
const [LEFT, RIGHT, TOP, BOTTOM] = [24, 44, 12, 40];
/** onde o ramal sai da linha, e o comprimento dele */
const FORK = 24;
const SPUR = 13;

/**
 * Uma volta de mão única: desce pela esquerda (estação A), vira embaixo e sobe pela direita (estação B). Logo depois de A sai um
 * ramal comprido com um depósito na ponta (`spur`), o mais perto; embaixo, mais longe, há outro colado à linha (`beside`).
 */
function ring(o: { beside: boolean; signals?: number[] }) {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, trainWear: 0 }, false);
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
  const ok = (cmd: Parameters<Game['apply']>[0]) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
    return out;
  };
  const edge = (a: Spot, b: Spot) => (b[1] < a[1] ? 0 : b[0] > a[0] ? 1 : b[1] > a[1] ? 2 : 3);
  const loop: Spot[] = [];
  for (let y = TOP; y < BOTTOM; y++) loop.push([LEFT, y]);
  for (let x = LEFT; x < RIGHT; x++) loop.push([x, BOTTOM]);
  for (let y = BOTTOM; y > TOP; y--) loop.push([RIGHT, y]);
  for (let x = RIGHT; x > LEFT; x--) loop.push([x, TOP]);
  ok({ type: 'track', pieces: loop.map((t, k) => ({ x: t[0], y: t[1], piece: pieceForEdges(edge(t, loop.at(k - 1)!), edge(t, loop[(k + 1) % loop.length])) })) });
  const depot = (x: number, y: number, dir: number, track: { x: number; y: number; piece: number }[]) => {
    ok({ type: 'track', pieces: track });
    ok({ type: 'railDepot', x, y, dir });
    return w.railDepots.length - 1;
  };
  // desvio de entrada e de saída, sempre no sentido dos trens
  const spur = depot(LEFT - SPUR, FORK, 1, [
    { x: LEFT, y: FORK, piece: pieceForEdges(0, 3) },
    { x: LEFT, y: FORK, piece: pieceForEdges(3, 2) },
    ...Array.from({ length: SPUR - 1 }, (_, k) => ({ x: LEFT - 1 - k, y: FORK, piece: 0 })),
  ]);
  const mid = LEFT + 10;
  const beside = o.beside
    ? depot(mid, BOTTOM + 1, 0, [
        { x: mid, y: BOTTOM, piece: pieceForEdges(3, 2) },
        { x: mid, y: BOTTOM, piece: pieceForEdges(2, 1) },
      ])
    : -1;
  const lane = (x: number, y0: number) => Array.from({ length: 5 }, (_, k) => ({ x, y: y0 + k }));
  ok({ type: 'station', tiles: lane(LEFT, TOP + 4), axis: 1 });
  ok({ type: 'station', tiles: lane(RIGHT, TOP + 10), axis: 1 });
  const [a, b] = w.stations.filter((s) => !s.removed && s.owner === 1).slice(-2);
  for (const y of o.signals ?? []) {
    w.setSignal(LEFT, y, 1, signalFor(1, 0, false));
    w.touch(LEFT, y);
  }
  const engine: Piece = { spec: 'mogul', cargo: null, flip: false, own: null };
  const coach: Piece = { spec: 'coach', cargo: 'pax', flip: false, own: null };
  const key = ok({ type: 'assemble', depot: spur, pieces: [engine, coach, coach] }).key!;
  const order = (kind: 'station' | 'depot', target: number) => ok({ type: 'orders', key, action: { type: 'add', kind, target } });
  const start = () => ok({ type: 'stop', key, on: false });
  const train = g.find(key) as Train;
  /** Anda alguns segundos e devolve, em ordem, os depósitos em que o trem entrou e as estações em que parou. */
  const trip = (seconds: number) => {
    const seen: string[] = [];
    let was = train.inDepotId;
    let state = train.state;
    for (let n = 0; n < seconds * 20; n++) {
      g.step();
      if (train.inDepotId !== was && train.inDepotId >= 0) seen.push(train.inDepotId === spur ? 'ramal' : 'na linha');
      if (train.state !== state && train.state === 'load') seen.push(train.lastStation === a.id ? 'A' : 'B');
      was = train.inDepotId;
      state = train.state;
    }
    return seen;
  };
  return { g, w, key, ok, train, a, b, spur, beside, order, start, trip };
}

// sem sinais; com um só, em que ele reserva de uma vez até a estação seguinte; e com vários
for (const signals of [[], [22], [22, 27, 32, 37]]) {
  const kind = signals.length ? `${signals.length} sinal(is)` : 'sem sinais';

  test(`revisão vencida: usa o depósito do trajeto, e não um desvio mais perto (${kind})`, () => {
    const { train, a, b, order, start, trip } = ring({ beside: true, signals });
    order('station', b.id);
    order('station', a.id);
    train.serviceInterval = 40;
    start();
    const seen = trip(400);
    assert.ok(seen.filter((s) => s === 'na linha').length >= 2, seen.join(' '));
    assert.ok(!seen.includes('ramal'), seen.join(' '));
    // e sem pular nenhuma parada
    const stops = seen.filter((s) => s.length === 1).join('');
    assert.ok('BABABABABABABABABABABABA'.startsWith(stops), stops);
  });

  test(`revisão vencida sem depósito no trajeto: dá a volta inteira e só então desvia (${kind})`, () => {
    const { train, a, b, order, start, trip } = ring({ beside: false, signals });
    order('station', b.id);
    order('station', a.id);
    train.serviceInterval = 40;
    start();
    const seen = trip(400);
    assert.ok(seen.includes('ramal'), seen.join(' '));
    assert.ok(seen.indexOf('ramal') > 2, seen.join(' '));
  });

  test(`com depósito nas ordens, o trem só faz a revisão nele (${kind})`, () => {
    const { train, a, b, beside, order, start, trip } = ring({ beside: true, signals });
    order('station', b.id);
    order('station', a.id);
    order('depot', beside);
    train.serviceInterval = 5;
    start();
    const seen = trip(300);
    assert.ok(seen.includes('na linha') && !seen.includes('ramal'), seen.join(' '));
  });
}

test('o jogador mandou à revisão: vai ao depósito mais perto, mesmo fora do trajeto', () => {
  const { train, key, ok, a, b, beside, order, start, trip } = ring({ beside: true, signals: [22] });
  order('station', a.id);
  order('station', b.id);
  order('depot', beside);
  start();
  for (let n = 0; n < 200 && !trip(1).includes('A'); n++);
  assert.equal(train.state, 'load');
  ok({ type: 'service', key });
  assert.equal(trip(60)[0], 'ramal');
});

test('sem onde fazer a revisão: só conta quem não tem depósito ao alcance', () => {
  for (const beside of [true, false]) {
    const { g, w, train, ok, a, b, spur, order, start, trip } = ring({ beside, signals: [22] });
    order('station', b.id);
    order('station', a.id);
    train.serviceInterval = 40;
    train.reliability = 60;
    start();
    // com depósito, perto ou num desvio comprido, ele sempre chega lá: nada a avisar
    for (let n = 0; n < 400; n++) {
      trip(1);
      if (train.reliability > 80) train.reliability = 60;
      assert.equal(train.lacksService(w, g.eco.day), false, `${beside} aos ${n} s`);
    }
    if (beside) continue;
    // sem o depósito, a falta aparece quando a revisão vence, e some quando há outro
    for (let n = 0; n < 200 && train.inDepotId >= 0; n++) trip(1);
    const d = w.railDepots[spur];
    ok({ type: 'demolish', x0: d.x, y0: d.y, x1: d.x, y1: d.y });
    train.reliability = 60;
    trip(100);
    assert.equal(train.lacksService(w, g.eco.day), true);
    ok({ type: 'railDepot', x: d.x, y: d.y, dir: 1 });
    assert.equal(train.lacksService(w, g.eco.day), false);
  }
});

test('o aviso de quem está sem revisão junta todos e não se repete', () => {
  const { w } = ring({ beside: false });
  const fleet = Array.from({ length: 6 }, (_, k) => ({ key: `t${k}`, bad: k < 3, lacksService() { return this.bad; } }));
  const watch = new CareWatch();
  const lap = (now: number) => [0, 1].flatMap(() => watch.update(w, 0, now, fleet, (v) => v.key));
  assert.deepEqual(lap(0), ['t0', 't1', 't2']);
  assert.ok(watch.has('t1') && !watch.has('t4'));
  for (let now = 1; now < 20; now++) assert.deepEqual(lap(now * 60_000), [], 'os mesmos não avisam de novo');
  // mais dois, um logo depois do outro: o segundo espera o silêncio acabar
  fleet[4].bad = true;
  assert.deepEqual(lap(20 * 60_000), ['t4', 't0', 't1', 't2']);
  fleet[5].bad = true;
  assert.deepEqual(lap(21 * 60_000), []);
  assert.deepEqual(lap(26 * 60_000), ['t5', 't4', 't0', 't1', 't2']);
  // resolvido e depois sem de novo: conta como novo
  for (const v of fleet) v.bad = false;
  assert.deepEqual(lap(40 * 60_000), []);
  assert.ok(!watch.has('t0'));
  fleet[0].bad = true;
  assert.deepEqual(lap(41 * 60_000), ['t0']);
});

test('mundo gravado antes de o trem preferir o depósito do trajeto continua igual', () => {
  const { g, train, a, b, order, start, trip } = ring({ beside: true, signals: [22] });
  order('station', b.id);
  order('station', a.id);
  start();
  trip(20);
  const keys = Object.keys(train);
  delete (train as Partial<Train>).dueStops;
  const old = loadGame(saveGame(g)).trains[0];
  assert.equal(old.dueStops, 0);
  assert.deepEqual(Object.keys(old).sort(), keys.sort());
});
