import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import type { RoadVehicle } from '@engine/sim/RoadVehicle';
import { HOUSES } from '@engine/world/houses';
import { Obj } from '@engine/world/types';

/** ponta a ponta de um ônibus ou caminhão, e a largura (tiles), como nos modelos */
const LONG = 0.37;
const WIDE = 0.14;

/** Uma rua reta com garagem na ponta e casas dos dois lados, sem o trânsito da cidade. */
function street() {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, townGrowth: 0 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  g.cars.length = 0;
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
    assert.equal(out.ok, true, `${cmd.type}: ${out.error}`);
    return out;
  };
  const house = HOUSES.find((h) => h.pop === 12)!;
  for (const x0 of [12, 46]) {
    for (let k = 0; k < 20; k++) {
      const i = w.idx(x0 + (k % 7), 10 - Math.floor(k / 7));
      w.obj[i] = Obj.House;
      w.objData[i] = house.id;
    }
  }
  act({ type: 'road', pieces: Array.from({ length: 45 }, (_, k) => ({ x: 11 + k, y: 12, add: (k ? 8 : 0) | (k < 44 ? 2 : 0) })) });
  const depot = act({ type: 'garage', x: 10, y: 12, dir: 1 }).id!;
  const stop = (x: number, kind: 'bus' | 'truck') => act({ type: 'roadStop', x, y: 12, kind }).id!;
  const buy = (n: number, cargo: 'bus' | 'coal', stops: number[], full: boolean) => {
    for (let k = 0; k < n; k++) {
      const key = act({ type: 'buyRoad', depot, cargo }).key!;
      for (const target of stops) act({ type: 'orders', key, action: { type: 'add', kind: 'station', target } });
      if (full) act({ type: 'orders', key, action: { type: 'set', i: 0, patch: { load: 'full' } } });
      act({ type: 'stop', key, on: false });
    }
  };
  /** anda e confere, a cada meio segundo, que ninguém está dentro de ninguém */
  const run = (seconds: number) => {
    for (let n = 1; n <= seconds * 20; n++) {
      g.step();
      if (n % 10) continue;
      const out: RoadVehicle[] = g.fleet.filter((v) => !v.hidden && !v.isUTurn);
      out.forEach((a, k) => {
        for (const b of out.slice(k + 1)) {
          const p = a.pose();
          const q = b.pose();
          const apart = Math.abs(p.x - q.x) >= LONG || Math.abs(p.y - q.y) >= WIDE;
          assert.ok(apart || a.vel > 0.05 || b.vel > 0.05, `aos ${n / 20} s, ${a.id} e ${b.id} parados um no outro em ${p.x.toFixed(2)},${p.y.toFixed(2)} e ${q.x.toFixed(2)},${q.y.toFixed(2)}`);
        }
      });
    }
  };
  return { g, stop, buy, run };
}

for (const [what, kind, cargo] of [['ônibus', 'bus', 'bus'], ['caminhões', 'truck', 'coal']] as const) {
  test(`fila de ${what} esperando carga: ninguém entra no da frente, por mais que demore`, () => {
    const { stop, buy, run } = street();
    buy(6, cargo, [stop(24, kind), stop(49, kind)], true);
    run(900);
  });
}

test('quem vai para outro ponto dá a volta na fila que não anda', () => {
  const { g, stop, buy, run } = street();
  buy(4, 'coal', [stop(24, 'truck'), stop(49, 'truck')], true); // sem mina: esperam para sempre
  buy(4, 'bus', [stop(16, 'bus'), stop(46, 'bus')], false);
  run(600);
  const trucks = g.fleet.filter((v) => v.type === 'coal');
  const buses = g.fleet.filter((v) => v.type === 'bus');
  assert.ok(trucks.every((v) => v.x >= 22 && v.x <= 24), 'os caminhões seguem na fila');
  assert.ok(buses.every((v) => v.profit > 3000), `os ônibus continuam rendendo: ${buses.map((v) => Math.round(v.profit))}`);
});
