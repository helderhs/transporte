import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CargoId } from '@engine/economy/cargo';
import { Game } from '@engine/game/Game';
import { readSettings, WORLD_DEFAULTS, type WorldSettings } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { INDUSTRY, movedPct, nextLevel, type IndustryOutput } from '@engine/world/industry';
import type { Station } from '@engine/world/types';

const world = (settings: Partial<WorldSettings> = {}) => Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, ...settings }, true).game;
/** passos de um mês */
const MONTH = 1200;

const month = (pct: number, level: number): IndustryOutput => ({ made: 0, moved: 0, lastMade: 100, lastMoved: pct, level });
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} não é ${b}`);

test('a bem atendida cresce até o teto, a abandonada volta ao normal e as do meio ficam', () => {
  const rules = { industryGrowth: 1, industryMax: 3 };
  close(nextLevel(rules, month(60, 1)), 1.005);
  close(nextLevel(rules, month(59, 1.5)), 1.5);
  close(nextLevel(rules, month(40, 1.5)), 1.5);
  close(nextLevel(rules, month(39, 1.5)), 1.495);
  assert.equal(nextLevel(rules, month(0, 1)), 1, 'nunca abaixo do normal');
  assert.equal(nextLevel(rules, month(90, 2.997)), 3);
  // os multiplicadores do mundo
  close(nextLevel({ ...rules, industryGrowth: 5 }, month(80, 1)), 1.025);
  close(nextLevel({ ...rules, industryGrowth: 0.5 }, month(80, 1)), 1.0025);
  assert.equal(nextLevel({ ...rules, industryGrowth: 0 }, month(80, 1)), 1);
  close(nextLevel({ ...rules, industryMax: 2 }, month(80, 2.5)), 2.495);
  assert.equal(nextLevel({ ...rules, industryMax: 1 }, month(80, 1)), 1);
  // mês sem produção nenhuma não conta
  assert.equal(nextLevel(rules, { ...month(0, 2), lastMade: 0 }), 2);
});

test('com o trem sempre carregando a mina cresce; sem ele, volta', () => {
  const g = world({ industryGrowth: 60 });
  const w = g.world;
  // a linha de carvão da demonstração
  const mine = w.industries.find((i) => i.kind === 'coal' && w.stations.some((s) => !s.removed && g.eco.catchment(s).industries.includes(i.id)))!;
  const st = w.stations.find((s) => !s.removed && g.eco.catchment(s).industries.includes(mine.id))!;
  const at = (served: boolean, months: number) => {
    for (let n = 0; n < months * MONTH; n++) {
      if (n % 40 === 0) {
        const c = g.eco.goods(st, 'coal');
        if (served) {
          g.eco.visit(st, ['coal'], 100);
          c.waiting = 0;
        } else c.lastVisit = -999;
      }
      g.step();
    }
    return mine.out!.coal!;
  };
  const up = at(true, 4);
  assert.ok(up.level >= 1.9 && up.level <= 2.2, `cresceu para ${up.level}`);
  const grown = up.level;
  // produz conforme o nível: o último mês fechado saiu com o nível de antes dele
  assert.ok(up.lastMade > INDUSTRY.coal.digs!.coal! * 1.5, `fez ${up.lastMade}`);
  const copy = loadGame(saveGame(g));
  assert.equal(copy.world.industries[mine.id].out!.coal!.level, grown, 'o nível vai na gravação');

  // o serviço leva um mês para cair, e nele ela ainda cresce; daí em diante só desce
  for (const t of g.trains) t.stopped = true;
  const top = at(false, 2).level;
  const down = at(false, 3);
  assert.ok(down.level < top && down.level >= 1, `caiu de ${top} para ${down.level}`);
  // quem transforma não tem nível próprio: depende do que recebe
  for (const i of w.industries) for (const [c, o] of Object.entries(i.out ?? {})) if (!INDUSTRY[i.kind].digs?.[c as CargoId]) assert.equal(o.level, 1);
});

/** A mina da demonstração com os trens parados e uma estação para cada dono pedido, todas no mesmo lugar. */
function rivals(owners: number[]) {
  const g = world({ industryGrowth: 0 });
  const w = g.world;
  for (const t of g.trains) t.stopped = true;
  const mine = w.industries.find((i) => i.kind === 'coal' && w.stations.some((s) => !s.removed && g.eco.catchment(s).industries.includes(i.id)))!;
  const first = w.stations.find((s) => !s.removed && g.eco.catchment(s).industries.includes(mine.id))!;
  first.cargo = {};
  const stations = owners.map((owner, n): Station => {
    if (!n) return Object.assign(first, { owner });
    const twin: Station = { ...first, id: w.stations.length, owner, cargo: {}, catch: undefined };
    w.stations.push(twin);
    return twin;
  });
  const got = stations.map(() => 0);
  /** `every` = de quantos em quantos dias passa alguém em cada uma (0 = nunca) */
  const run = (months: number, every: number[]) => {
    got.fill(0);
    for (let n = 0; n < months * MONTH; n++) {
      stations.forEach((s, i) => {
        if (!every[i] || n % (every[i] * 40)) return;
        g.eco.visit(s, ['coal'], 112);
        const c = g.eco.goods(s, 'coal');
        got[i] += c.waiting;
        c.waiting = 0;
      });
      g.step();
    }
    return got;
  };
  return { g, mine, stations, run };
}

test('com um veículo sempre carregando sai uns 82% do que se produz; de vez em quando, bem menos', () => {
  const { mine, run } = rivals([1]);
  run(3, [1]);
  const best = movedPct([mine.out!.coal!])!;
  assert.ok(best >= 80 && best <= 84, `${best}%`);
  run(3, [10]);
  const poor = movedPct([mine.out!.coal!])!;
  assert.ok(poor < 60, `${poor}%`);
});

test('a carga se divide entre as companhias, e não entre as estações', () => {
  const { mine, run } = rivals([1, 2, 2, 2]);
  run(2, [1, 1, 1, 1]);
  const [mineOf1, ...of2] = run(3, [1, 1, 1, 1]);
  const all2 = of2.reduce((a, b) => a + b);
  assert.ok(Math.abs(mineOf1 / all2 - 1) < 0.05, `${mineOf1} contra ${all2}`);
  assert.ok(Math.max(...of2) / Math.min(...of2) < 1.1, `dentro da companhia: ${of2}`);
  const pct = movedPct([mine.out!.coal!])!;
  assert.ok(pct >= 80 && pct <= 84, `com quatro estações sai o mesmo: ${pct}%`);
  // quem atende melhor leva mais
  run(2, [1, 10, 10, 10]);
  const [good, ...bad] = run(3, [1, 10, 10, 10]);
  assert.ok(good > bad.reduce((a, b) => a + b) * 1.3, `${good} contra ${bad}`);
});

test('estação largada com muita carga chega a zero e volta a funcionar quando alguém passa', () => {
  const { g, mine, stations, run } = rivals([1]);
  run(1, [1]);
  const c = g.eco.goods(stations[0], 'coal');
  c.waiting = 4000;
  let low = 255;
  for (let m = 0; m < 6; m++) {
    for (let n = 0; n < MONTH; n++) {
      g.step();
      low = Math.min(low, c.rating);
    }
    assert.ok([c.waiting, c.frac, mine.out!.coal!.lastMoved].every(Number.isFinite), `mês ${m}: ${c.waiting}`);
  }
  assert.equal(low, 0);
  assert.ok(run(2, [1])[0] > 0);

  // mundo gravado com o valor que essa conta deixava antes
  Object.assign(c, { waiting: NaN, frac: NaN });
  const saved = loadGame(saveGame(g)).world.stations[stations[0].id].cargo!.coal;
  assert.deepEqual([saved.waiting, saved.frac], [0, 0]);
});

test('mundo gravado antes disso abre com a produção normal', () => {
  const g = world();
  for (let n = 0; n < MONTH; n++) g.step();
  for (const i of g.world.industries) for (const o of Object.values(i.out ?? {})) delete (o as Partial<IndustryOutput>).level;
  delete (g.world.settings as Partial<WorldSettings>).industryGrowth;
  delete (g.world.settings as Partial<WorldSettings>).industryMax;
  const old = loadGame(saveGame(g));
  assert.equal(old.world.settings.industryMax, 3);
  assert.equal(old.world.settings.industryGrowth, 1);
  const outs = old.world.industries.flatMap((i) => Object.values(i.out ?? {}));
  assert.ok(outs.length > 10 && outs.every((o) => o.level === 1));
  for (let n = 0; n < MONTH * 2; n++) old.step();
  assert.ok(Number.isFinite(old.hash()) && outs.every((o) => o.level >= 1 && Number.isFinite(o.made)));
});

test('os limites das duas configurações', () => {
  assert.deepEqual(readSettings({ industryGrowth: 2.5, industryMax: 5 }, false), { industryGrowth: 2.5, industryMax: 5 });
  assert.deepEqual(readSettings({ industryGrowth: 0.05 }, false), { industryGrowth: 0.05 });
  assert.match(readSettings({ industryGrowth: -1 }, true) as string, /Crescimento das indústrias/);
  assert.match(readSettings({ industryMax: 0 }, true) as string, /Produção máxima/);
  assert.match(readSettings({ industryMax: 2.5 }, true) as string, /inteiro/);
});
