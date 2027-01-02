import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { Rng } from '@engine/core/rng';
import { garagesInReach, stopInReach } from '@engine/sim/roadNet';
import { roadNeighbor } from '@engine/sim/RoadVehicle';
import { EDGE_DX, EDGE_DY, Obj } from '@engine/world/types';

/** Um campo plano, sem o trânsito da cidade. `valley` = colunas um nível mais baixas, para uma ponte passar por cima. */
function field(valley?: [x0: number, x1: number]) {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, townGrowth: 0 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  g.cars.length = 0;
  const w = g.world;
  for (let y = 4; y <= 40; y++) {
    for (let x = 4; x <= 64; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = w.terrain[i] = 0;
      w.industryAt[i] = -1;
      w.heights[y * (w.size + 1) + x] = valley && x >= valley[0] && x <= valley[1] ? 2 : 3;
    }
  }
  const act = (cmd: Command) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error}`);
    return out;
  };
  const row = (x0: number, x1: number, y: number) => act({ type: 'road', pieces: Array.from({ length: x1 - x0 + 1 }, (_, k) => ({ x: x0 + k, y, add: (k ? 8 : 0) | (k < x1 - x0 ? 2 : 0) })) });
  const col = (x: number, y0: number, y1: number) => act({ type: 'road', pieces: Array.from({ length: y1 - y0 + 1 }, (_, k) => ({ x, y: y0 + k, add: (k ? 1 : 0) | (k < y1 - y0 ? 4 : 0) })) });
  const bus = (depot: number, stops: number[]) => {
    const key = act({ type: 'buyRoad', depot, cargo: 'bus' }).key!;
    for (const target of stops) act({ type: 'orders', key, action: { type: 'add', kind: 'station', target } });
    act({ type: 'stop', key, on: false });
    return g.fleet[g.fleet.length - 1];
  };
  return { g, w, act, row, col, bus };
}

test('ônibus em cima da ponte não desce para a rua que passa embaixo', () => {
  const { g, w, act, row, col, bus } = field([26, 31]);
  row(10, 24, 12);
  row(33, 50, 12);
  act({ type: 'bridge', x0: 24, y0: 12, x1: 33, y1: 12, kind: 'road' });
  // por baixo também se chega lá: é o que fazia o ônibus querer virar no meio da ponte
  col(28, 8, 30);
  row(28, 50, 30);
  col(50, 12, 30);
  const depot = act({ type: 'garage', x: 9, y: 12, dir: 1 }).id!;
  const from = act({ type: 'roadStop', x: 14, y: 12, kind: 'bus' }).id!;
  const to = act({ type: 'roadStop', x: 45, y: 30, kind: 'bus' }).id!;
  const v = bus(depot, [from, to]);
  let crossed = 0;
  let was = '';
  for (let n = 0; n < 20 * 120; n++) {
    g.step();
    const on = v.onBridge >= 0;
    if (on && was !== 'ponte') crossed++;
    // no meio do vão, quem estava em cima continua em cima
    if (was === 'ponte' && v.x > 24 && v.x < 33) assert.ok(on, `caiu da ponte em ${v.x},${v.y}`);
    was = on ? 'ponte' : '';
  }
  assert.ok(crossed > 0, 'o ônibus tem de passar pela ponte');
  assert.ok(w.stations[to].cargo, 'e chegar do outro lado');
});

test('ônibus sem garagem ao alcance na hora da revisão', () => {
  const { g, w, act, row, bus } = field();
  row(10, 50, 12);
  const depot = act({ type: 'garage', x: 9, y: 12, dir: 1 }).id!;
  const v = bus(depot, [14, 45].map((x) => act({ type: 'roadStop', x, y: 12, kind: 'bus' }).id!));
  for (let n = 0; n < 20 * 30; n++) g.step();
  v.reliability = 60;
  assert.equal(v.lacksService(w, g.eco.day), false, 'a revisão ainda não venceu');
  act({ type: 'demolish', x0: 9, y0: 12, x1: 9, y1: 12 });
  v.lastService = g.eco.day - v.serviceInterval - 1;
  assert.equal(v.lacksService(w, g.eco.day), true);
  act({ type: 'garage', x: 9, y: 12, dir: 1 });
  assert.equal(v.lacksService(w, g.eco.day), false, 'a garagem nova serve');
});

test('rua demolida bem na frente: o ônibus dá meia-volta', () => {
  const { g, act, row, bus } = field();
  row(10, 50, 12);
  const depot = act({ type: 'garage', x: 9, y: 12, dir: 1 }).id!;
  const v = bus(depot, [14, 45].map((x) => act({ type: 'roadStop', x, y: 12, kind: 'bus' }).id!));
  for (let n = 0; n < 20 * 120 && v.x < 30; n++) g.step();
  assert.equal(v.x, 30);
  act({ type: 'demolish', x0: 31, y0: 12, x1: 31, y1: 12 });
  for (let n = 0; n < 20 * 30; n++) g.step();
  assert.ok(v.x < 30, `ficou rodando no lugar, em ${v.x}`);
});

test('a malha de ruas guardada diz o mesmo que percorrer as ruas, obra após obra', () => {
  const { g, w, act, row } = field();
  const rng = new Rng(5);
  const N = w.size;
  row(8, 40, 20);
  const at = () => [8 + rng.int(0, 31), 8 + rng.int(0, 23)] as const;
  let works = 0;
  for (let round = 0; round < 160; round++) {
    const [x, y] = at();
    const long = 2 + rng.int(0, 8);
    const pieces = (across: boolean) => Array.from({ length: long }, (_, k) => (across ? { x: x + k, y, add: (k ? 8 : 0) | (k < long - 1 ? 2 : 0) } : { x, y: y + k, add: (k ? 1 : 0) | (k < long - 1 ? 4 : 0) }));
    const what = rng.float();
    const cmd: Command =
      what < 0.5 ? { type: 'road', pieces: pieces(rng.chance(0.5)) }
      : what < 0.7 ? { type: 'demolish', x0: x, y0: y, x1: x + 1, y1: y }
      : what < 0.9 ? { type: 'roadStop', x, y, kind: rng.chance(0.5) ? 'bus' : 'truck' }
      : { type: 'garage', x, y, dir: rng.int(0, 3) };
    if (g.apply(cmd, 1).ok) works++;

    for (let k = 0; k < 6; k++) {
      const [sx, sy] = at();
      if (!w.road[w.idx(sx, sy)] || w.obj[w.idx(sx, sy)] === Obj.Depot) continue;
      const stops = new Set<string>();
      const garages = new Set<number>();
      const seen = new Set([w.idx(sx, sy)]);
      for (const i of seen) {
        const ix = i % N;
        const iy = Math.floor(i / N);
        if (w.obj[i] === Obj.RoadStop) stops.add(`${w.objData[i] & 1 ? 'truck' : 'bus'} ${w.station[i]}`);
        for (let e = 0; e < 4; e++) {
          const n = roadNeighbor(w, ix, iy, e);
          if (n >= 0) seen.add(n);
          else if (w.roadLink(ix, iy, e, true)) garages.add(w.objData[w.idx(ix + EDGE_DX[e], iy + EDGE_DY[e])]);
        }
      }
      const where: string = `na obra ${round} (${cmd.type}), a partir de ${sx},${sy}`;
      for (const st of w.stations) {
        for (const kind of ['bus', 'truck'] as const) {
          const known = stopInReach(w, sx, sy, kind, st.id);
          if (known !== null) assert.equal(known, stops.has(`${kind} ${st.id}`), `ponto ${st.id} ${where}`);
        }
      }
      const known = garagesInReach(w, sx, sy);
      if (known) assert.deepEqual([...known].sort(), [...garages].sort(), `garagens ${where}`);
    }
  }
  assert.ok(works > 60, `só ${works} obras deram certo`);
});
