import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FULL_CARE, serviceGoal, serviceParts } from '@engine/economy/service';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { CompanyVehicle } from '@engine/sim/CompanyVehicle';
import { nextLevel } from '@engine/world/industry';
import type { StationCargo } from '@engine/world/types';

const cargo = (over: Partial<StationCargo> = {}): StationCargo => ({ waiting: 0, rating: 175, lastVisit: 100, enabled: true, lastSpeed: 112, frac: 0, lastCare: 90, ...over });
/** os pontos de uma estação por onde alguém passou há `days` dias */
const after = (days: number, over: Partial<StationCargo> = {}) => serviceParts(cargo(over), 100 + days);

test('quem atende bem chega a 100%, e cada parte tira só os pontos dela', () => {
  assert.deepEqual(after(0), { often: 60, speed: 15, stock: 15, care: 10 });
  assert.equal(serviceGoal(cargo(), 100), 100);
  assert.equal(after(5).often, 60, 'até 5 dias a visita vale inteira');
  assert.equal(after(13).often, 30, 'e cai em linha reta');
  assert.equal(after(21).often, 0);
  assert.equal(after(0, { lastSpeed: 56 }).speed, 7.5);
  assert.equal(after(0, { lastSpeed: 160 }).speed, 15, 'mais rápido que a régua não passa do máximo');
  assert.equal(after(0, { waiting: 100 }).stock, 15);
  assert.equal(after(0, { waiting: 350 }).stock, 7.5);
  assert.equal(after(0, { waiting: 600 }).stock, 0);
  assert.equal(after(0, { lastCare: 45 }).care, 10, 'quem passa pela revisão não perde nada');
  assert.equal(after(0, { lastCare: 35 }).care, 5);
  assert.equal(after(0, { lastCare: 10 }).care, 0);
});

test('entre uma revisão e outra ninguém perde os pontos de revisão em dia', () => {
  const g = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256 }, true).game;
  const road = (['bus', 'coal'] as const).map((type, k) => new CompanyVehicle(k, type, type, 1, 0, 10, 10, 0));
  const worn = [...g.trains, ...road].map((v) => {
    v.state = 'load';
    v.lastService = 0;
    for (let day = 1; day <= v.serviceInterval; day++) v.daily(g.world, day, g.rng);
    return v.reliability;
  });
  assert.ok(Math.min(...worn) >= FULL_CARE, `${worn.map(Math.round)}`);
});

test('muita carga parada tira pontos das outras partes, até um limite', () => {
  assert.equal(after(0, { waiting: 1100 }).stock, -15);
  assert.equal(after(0, { waiting: 4000 }).stock, -30);
  assert.equal(serviceGoal(cargo({ waiting: 4000 }), 100), 55);
  assert.equal(serviceGoal(cargo({ waiting: 4000 }), 300), 0, 'e a nota nunca passa de zero para baixo');
});

test('com menos de metade da nota, a carga parada vai se perdendo: uns 30% por mês', () => {
  const { g, st } = mine();
  const c = g.eco.goods(st, 'steel');
  const month = (over: Partial<StationCargo>) => {
    Object.assign(c, cargo({ waiting: 1000, lastVisit: -999, ...over }));
    const from = g.eco.day;
    for (let n = 1; n <= 1200; n++) g.eco.tick(from + n * 0.025);
    return c.waiting;
  };
  const left = month({ rating: 0 });
  assert.ok(left > 670 && left < 710, `sobraram ${left}`);
  assert.equal(month({ rating: 0, waiting: 200 }), 200, 'pouca carga não se perde');
  assert.equal(month({ rating: 255 }), 1000, 'nem a de uma estação bem atendida');
});

test('largada, a estação perde também os pontos do último veículo que passou', () => {
  assert.equal(after(30).speed, 15);
  assert.ok(after(52.5).speed === 7.5 && after(52.5).care === 5);
  const { often, speed, care } = after(75);
  assert.deepEqual([often, speed, care], [0, 0, 0]);
  // quem nunca foi buscar não tem ponto de velocidade nem de cuidado
  assert.deepEqual(serviceParts(cargo({ lastVisit: -999, lastSpeed: 0, lastCare: 100 }), 3), { often: 0, speed: 0, stock: 15, care: 0 });
});

/** Uma mina com uma estação só: quanto sai dela em média, e se cresce, com um veículo passando a cada tantos dias. */
function mine() {
  const g = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256 }, true).game;
  const w = g.world;
  for (const t of g.trains) t.stopped = true;
  const ind = w.industries.find((i) => i.kind === 'coal' && w.stations.some((s) => !s.removed && g.eco.catchment(s).industries.includes(i.id)))!;
  const st = w.stations.find((s) => !s.removed && g.eco.catchment(s).industries.includes(ind.id))!;
  let day = 0;
  const run = (every: number, kmh = 112, care = 85) => {
    let moved = 0;
    let made = 0;
    for (let m = 0; m < 12; m++) {
      for (let n = 0; n < 1200; n++) {
        if (every && n % 20 === 0 && (m * 30 + n / 40) % every < 0.5) {
          g.eco.visit(st, ['coal'], kmh, care);
          g.eco.goods(st, 'coal').waiting = 0;
        }
        g.eco.tick((day += 0.025));
      }
      if (m < 3) continue;
      moved += ind.out!.coal!.lastMoved;
      made += ind.out!.coal!.lastMade;
    }
    return Math.round((moved / made) * 100);
  };
  return { g, ind, st, run };
}

test('o que se leva conforme a frequência, a velocidade e o cuidado', () => {
  const { ind, run } = mine();
  const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 3, `${what}: ${got}%, e não ${want}%`);
  near(run(1), 100, 'sempre carregando');
  near(run(10), 98, 'a cada 10 dias');
  near(run(15), 93, 'a cada 15');
  near(run(20), 82, 'a cada 20');
  near(run(30), 61, 'a cada 30');
  near(run(45), 40, 'a cada 45');
  near(run(1, 64), 94, 'locomotiva a vapor');
  near(run(1, 38), 90, 'caminhão');
  near(run(1, 112, 25), 90, 'sem nunca passar pela revisão');
  // largada, ela não produz mais que o normal
  const left = run(0);
  assert.ok(left < 20, `largada: ${left}%`);
  ind.out!.coal!.level = 2;
  assert.ok(nextLevel({ industryGrowth: 1, industryMax: 3 }, ind.out!.coal!) < 2);
});

test('o trem e o caminhão contam a revisão deles, e mundo gravado antes disso abre com ela cheia', () => {
  const g = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256 }, true).game;
  const t = g.trains[0];
  t.reliability = 41;
  const sid = t.orders[0].target;
  t.arriveAt(g.eco, sid);
  const c = g.eco.goods(g.world.stations[sid], t.mainCargo);
  assert.equal(c.lastCare, 41);
  assert.equal(c.lastVisit, g.eco.day);

  const later = loadGame(saveGame(g)).world.stations[sid].cargo![t.mainCargo];
  assert.equal(later.lastCare, 41);
  delete (c as Partial<StationCargo>).lastCare;
  const old = loadGame(saveGame(g));
  assert.equal(old.world.stations[sid].cargo![t.mainCargo].lastCare, 100);
  for (let n = 0; n < 400; n++) old.step();
  assert.ok(old.world.stations.every((s) => Object.values(s.cargo ?? {}).every((x) => Number.isFinite(x.rating) && x.rating >= 0 && x.rating <= 255)));
});
