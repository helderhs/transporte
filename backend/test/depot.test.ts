import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { pieceForEdges as p } from '@engine/rail/track';
import type { Piece } from '@engine/sim/catalog';
import { signalFor } from '@engine/sim/signals';
import type { Train } from '@engine/sim/Train';

type Spot = [number, number];
const [LEFT, RIGHT, TOP, BOTTOM] = [14, 42, 24, 44];
/** fileira do ramal, e o tile logo fora do portão */
const YARD = TOP - 3;
const GATE = 28;

/**
 * Uma volta de mão única com um depósito em cima. Dele saem dois ramais curtos, cada um com o seu sinal: o de saída entra na linha
 * antes de o de entrada sair dela. Quem espera para entrar fica com a cauda na linha, bem onde quem sai precisa passar. Só os
 * `started` primeiros trens recebem a partida.
 */
function siding(trains: number, started = trains) {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256 }, false);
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
  ok({ type: 'track', pieces: loop.map((t, k) => ({ x: t[0], y: t[1], piece: p(edge(t, loop.at(k - 1)!), edge(t, loop[(k + 1) % loop.length])) })) });
  const at = (x: number, y: number, piece: number) => ({ x, y, piece });
  const [out, back] = [GATE + 3, GATE - 3];
  ok({
    type: 'track',
    pieces: [
      ...[at(GATE, YARD, p(0, 1)), at(GATE + 1, YARD, 0), at(GATE + 2, YARD, 0), at(out, YARD, p(3, 2)), at(out, YARD + 1, 1), at(out, YARD + 2, 1), at(out, TOP, p(0, 3))],
      ...[at(back, TOP, p(1, 0)), at(back, YARD + 2, 1), at(back, YARD + 1, 1), at(back, YARD, p(2, 1)), at(GATE - 2, YARD, 0), at(GATE - 1, YARD, 0), at(GATE, YARD, p(3, 0))],
    ],
  });
  ok({ type: 'railDepot', x: GATE, y: YARD - 1, dir: 2 });
  const lane = (x: number, y0: number) => Array.from({ length: 7 }, (_, k) => ({ x, y: y0 + k }));
  ok({ type: 'station', tiles: lane(LEFT, TOP + 6), axis: 1 });
  ok({ type: 'station', tiles: lane(RIGHT, TOP + 9), axis: 1 });
  const sig = (x: number, y: number, piece: number, from: number) => {
    w.setSignal(x, y, piece, signalFor(piece, from, false));
    w.touch(x, y);
  };
  for (const y of [TOP + 4, TOP + 14]) sig(LEFT, y, 1, 0);
  for (let x = LEFT + 2; x < RIGHT - 1; x += 5) sig(x, BOTTOM, 0, 3);
  for (const y of [BOTTOM - 2, TOP + 7, TOP + 2]) sig(RIGHT, y, 1, 2);
  for (const x of [33, 22, 17]) sig(x, TOP, 0, 1);
  sig(GATE + 1, YARD, 0, 3);
  sig(GATE - 1, YARD, 0, 3);
  const depot = w.railDepots.length - 1;
  const stops = w.stations.filter((s) => !s.removed && s.owner === 1).slice(-2);
  const engine: Piece = { spec: 'mogul', cargo: null, flip: false, own: null };
  const coach: Piece = { spec: 'coach', cargo: 'pax', flip: false, own: null };
  const fleet = Array.from({ length: trains }, (_, n) => {
    const key = ok({ type: 'assemble', depot, pieces: [engine, ...Array<Piece>(12).fill(coach)] }).key!;
    for (const s of stops) ok({ type: 'orders', key, action: { type: 'add', kind: 'station', target: s.id } });
    if (n < started) ok({ type: 'stop', key, on: false });
    return g.find(key) as Train;
  });
  const front = (t: Train): Spot => [t.segs[t.segs.length - 1].x, t.segs[t.segs.length - 1].y];
  const until = (what: string, seconds: number, done: () => boolean) => {
    for (let n = 0; n < seconds * 20; n++) {
      g.step();
      if (done()) return;
    }
    assert.fail(`não aconteceu: ${what} (${fleet.map((t) => `trem ${t.id} em ${front(t)}, ${t.waiting.toFixed(0)} s parado`).join('; ')})`);
  };
  return { g, ok, fleet, front, until };
}

test('uns saem do depósito enquanto outros chegam para a revisão, e ninguém trava no portão', () => {
  const { g, fleet } = siding(5);
  const last = new Map(fleet.map((t) => [t, 0]));
  for (let n = 0; n < 500 * 20; n++) {
    g.step();
    for (const t of fleet) if (t.state === 'load') last.set(t, n);
  }
  assert.ok(fleet.every((t) => t.lastService > 0), 'todos passaram pela revisão');
  for (const [t, n] of last) assert.ok(n > 350 * 20, `trem ${t.id}: última parada aos ${(n / 20).toFixed(0)} s`);
});

test('travado com a cauda no portão, o trem volta para dentro, deixa o outro entrar e sai de novo', () => {
  const { g, ok, fleet, front, until } = siding(2, 1);
  const [away, home] = fleet;
  until('o primeiro parar na estação', 90, () => away.state === 'load');
  ok({ type: 'service', key: `t${away.id}` });
  until('o primeiro chegar ao ramal de entrada, com a cauda na linha', 200, () => front(away)[0] === GATE - 2 && front(away)[1] === TOP);
  // o segundo só sai porque, por um instante, ninguém está vindo: é o acaso que às vezes junta os dois
  const { serviceDepot } = away;
  Object.assign(away, { stopped: true, serviceDepot: -1, lastService: g.day });
  ok({ type: 'stop', key: `t${home.id}`, on: false });
  until('o segundo pôr a frente para fora', 10, () => !home.inDepot);
  Object.assign(away, { stopped: false, serviceDepot });
  until('os dois se travarem', 60, () => away.waiting > 5 && home.waiting > 5);
  assert.deepEqual([front(away), front(home), home.segs[0].x], [[GATE - 2, YARD], [GATE, YARD], GATE]);
  const { lastService } = home;
  until('o segundo voltar para dentro', 40, () => home.inDepot);
  assert.equal(home.lastService, lastService, 'só voltou: não é uma revisão');
  until('o primeiro entrar', 30, () => away.inDepot);
  until('o segundo chegar a uma estação', 90, () => home.state === 'load');
  until('e o primeiro também', 90, () => away.state === 'load');
});
