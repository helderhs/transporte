import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargoRoute } from '@engine/economy/Economy';
import { makeHold, type CargoId } from '@engine/economy/cargo';
import { Game } from '@engine/game/Game';
import { readSettings, WORLD_DEFAULTS, type WorldSettings } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { crewBonus, hiresWorkers, INDUSTRY, INDUSTRY_KINDS, movedPct, nextLevel, takesOf, type Industry, type IndustryOutput } from '@engine/world/industry';
import { ROAD_ALONG_X, ROAD_ALONG_Y } from '@engine/world/construction';
import { Obj, Terrain, type Station } from '@engine/world/types';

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
          g.eco.visit(st, ['coal'], 100, 85);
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
function rivals(owners: number[], settings: Partial<WorldSettings> = {}) {
  const g = world({ industryGrowth: 0, ...settings });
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
        g.eco.visit(s, ['coal'], 112, 85);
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

test('com um veículo sempre carregando sai tudo o que se produz; de vez em quando, bem menos', () => {
  const { mine, run } = rivals([1]);
  run(3, [1]);
  const best = movedPct([mine.out!.coal!])!;
  assert.ok(best >= 99, `${best}%`);
  run(6, [40]);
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
  assert.ok(pct >= 99, `com quatro estações sai o mesmo: ${pct}%`);
  // quem atende melhor leva mais
  run(4, [1, 40, 40, 40]);
  const [good, ...bad] = run(4, [1, 40, 40, 40]);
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

/** Desembarca gente vinda de uma cidade, como faz um trem ou ônibus. */
function bring(g: Game, st: Station, people: number) {
  const from = g.world.stations.find((s) => !s.removed && s.id !== st.id && s.tiles.length && g.eco.catchment(s).pop > 0)!;
  const hold = { ...makeHold('pax', people), amount: people, source: from.id, day: g.eco.day };
  const out = g.eco.unload([hold], st.id);
  return { left: hold.amount, income: out.income };
}

test('o bônus dos trabalhadores vai até o máximo do mundo', () => {
  const rules = { workerBonus: 50, workerGoal: 100 };
  assert.equal(crewBonus(rules), 0);
  assert.equal(crewBonus(rules, 40), 0.2);
  assert.equal(crewBonus(rules, 100), 0.5);
  assert.equal(crewBonus(rules, 900), 0.5);
  assert.equal(crewBonus({ workerBonus: 200, workerGoal: 1000 }, 500), 1);
});

test('gente levada à mina trabalha ali, rende mais carga e vai embora aos poucos', () => {
  const { g, mine, stations, run } = rivals([1]);
  run(2, [1]);
  const [plain] = run(3, [1]);
  const { left, income } = bring(g, stations[0], 100);
  assert.equal(left, 0, 'a estação da mina aceita passageiros');
  assert.ok(income > 0, 'e a passagem é paga');
  assert.deepEqual(mine.crew, { 1: 100 });
  // chegando 100 por mês (10 a cada rodada de 3 dias), ficam uns 100
  const got = [0, 0, 0].reduce((n) => {
    for (let r = 0; r < 10; r++) {
      bring(g, stations[0], 10);
      n += run(0.1, [1])[0];
    }
    return n;
  }, 0);
  assert.ok(Math.abs(mine.crew![1] - 95) <= 5, `${mine.crew![1]} trabalhadores`);
  assert.ok(got / plain > 1.42 && got / plain < 1.52, `${got} contra ${plain}`);
  // o serviço é outra conta: a parte levada continua a mesma
  assert.ok(movedPct([mine.out!.coal!])! >= 99);
  assert.equal(loadGame(saveGame(g)).world.industries[mine.id].crew![1], mine.crew![1], 'vão na gravação');

  run(1, [1]);
  assert.ok(mine.crew![1] > 25 && mine.crew![1] < 45, `um mês depois: ${mine.crew![1]}`);
  run(5, [1]);
  assert.deepEqual(mine.crew, {});
  const [after] = run(3, [1]);
  assert.ok(Math.abs(after / plain - 1) < 0.02, `${after} contra ${plain}`);
});

test('o bônus é só da companhia que levou os trabalhadores', () => {
  const { g, mine, stations, run } = rivals([1, 2]);
  run(2, [1, 1]);
  const [a, b] = [...run(3, [1, 1])];
  assert.ok(Math.abs(a / b - 1) < 0.05);
  // gente bastante para os três meses
  bring(g, stations[1], 3000);
  const [a2, b2] = run(3, [1, 1]);
  assert.ok(Math.abs(a2 / a - 1) < 0.03, `o outro fica com o mesmo: ${a2} contra ${a}`);
  assert.ok(Math.abs(b2 / b - 1.5) < 0.04, `${b2} contra ${b}`);
  assert.deepEqual(Object.keys(mine.crew!), ['2']);
});

test('as configurações dos trabalhadores: quanto vale cada um, e desligar', () => {
  const twice = rivals([1], { workers: 2.5 });
  bring(twice.g, twice.stations[0], 40);
  assert.equal(twice.mine.crew![1], 100);
  assert.ok(cargoRoute('pax', twice.g.world.settings).to.length === 2);

  for (const off of [{ workerBonus: 0 }, { workers: 0 }]) {
    const { g, mine, stations } = rivals([1], off);
    stations[0].catch = undefined;
    if (g.eco.catchment(stations[0]).pop < 30) assert.equal(bring(g, stations[0], 40).left, 40, 'ninguém desembarca');
    assert.equal(mine.crew, undefined);
    assert.deepEqual(cargoRoute('pax', g.world.settings).to, ['Cidade']);
  }
});

test('toda indústria que produz alguma carga recebe trabalhadores', () => {
  const s = { ...WORLD_DEFAULTS };
  assert.deepEqual(INDUSTRY_KINDS.filter((k) => !hiresWorkers(k, s)), ['power'], 'a Usina Elétrica só consome');
  assert.deepEqual(takesOf('refinery', s), ['oil', 'pax']);
  assert.deepEqual(takesOf('refinery', { ...s, workerBonus: 0 }), ['oil']);
  assert.deepEqual(takesOf('steel', s), ['iron', 'coal', 'pax']);
  assert.deepEqual(takesOf('power', s), ['coal']);
});

// uma para cada indústria que transforma: os mesmos ingredientes rendem mais, só para quem levou gente
for (const kind of INDUSTRY_KINDS.filter((k) => INDUSTRY[k].recipes)) {
  test(`${INDUSTRY[kind].name}: com trabalhadores, os mesmos ingredientes rendem mais`, () => {
    const g = world({ industryGrowth: 0 });
    const w = g.world;
    for (const t of g.trains) t.stopped = true;
    const makes = INDUSTRY[kind].recipes![0].makes;
    const needs = INDUSTRY[kind].recipes!.flatMap((r) => Object.entries(r.needs) as [CargoId, number][]);
    // duas companhias, cada uma com a sua estação encostada nela, num lugar que não alcança outra que receba gente
    const spot = w.industries
      .filter((i) => i.kind === kind)
      .flatMap((i) => [[i.x - 1, i.y], [i.x + i.w, i.y], [i.x, i.y - 1], [i.x, i.y + i.h]].map(([x, y]) => ({ plant: i, x, y })))
      .find(({ plant, x, y }) => w.inside(x, y) && !g.eco.catchmentFor([{ x, y }], 'rail').industries.some((i) => i !== plant.id && hiresWorkers(w.industries[i].kind, w.settings)))!;
    assert.ok(spot, 'há uma sozinha no mapa');
    const { plant } = spot;
    const [a, b] = [1, 2].map((owner): Station => {
      const st: Station = { ...w.stations[0], id: w.stations.length, owner, tiles: [{ x: spot.x, y: spot.y }], cargo: {}, catch: undefined, removed: false };
      w.stations.push(st);
      return st;
    });
    assert.ok(g.eco.accepts(a, 'pax') && needs.every(([c]) => g.eco.accepts(a, c)));
    /** três meses com os ingredientes chegando sempre e, se pedido, 10 pessoas a cada 3 dias na segunda companhia */
    const run = (people: number) => {
      const got = [0, 0];
      for (let n = 0; n < 3 * MONTH; n++) {
        if (n % 120 === 0) {
          const stock = (plant.stock ??= {});
          for (const [c, k] of needs) stock[c] = (stock[c] ?? 0) + 20 * k;
          if (people) assert.equal(bring(g, b, people).left, 0);
        }
        if (n % 40 === 0) {
          [a, b].forEach((st, i) => {
            g.eco.visit(st, [makes], 112, 85);
            const c = g.eco.goods(st, makes);
            got[i] += c.waiting;
            c.waiting = 0;
          });
        }
        g.step();
      }
      return { got, left: needs.map(([c]) => plant.stock![c]!) };
    };
    run(0);
    const plain = run(0);
    run(10);
    const staffed = run(10);
    assert.ok(Math.abs(plant.crew![2] - 95) <= 6, `${plant.crew![2]} trabalhadores`);
    assert.deepEqual(Object.keys(plant.crew!), ['2']);
    assert.ok(plain.got[0] > 100, `${plain.got}`);
    assert.ok(Math.abs(staffed.got[0] / plain.got[0] - 1) < 0.04, `o outro fica com o mesmo: ${staffed.got} contra ${plain.got}`);
    assert.ok(Math.abs(staffed.got[1] / plain.got[1] - 1.48) < 0.06, `${staffed.got} contra ${plain.got}`);
    staffed.left.forEach((n, i) => assert.ok(Math.abs(n - plain.left[i]) < 1e-6, 'gasta os mesmos ingredientes'));
    // sem ingredientes, gente nenhuma faz nada
    for (const [c] of needs) plant.stock![c] = 0;
    const before = plant.out![makes]!.made;
    for (let n = 0; n < 200; n++) g.step();
    assert.ok(plant.out![makes]!.made <= before);
    assert.ok(plant.crew![2] > 0);
  });
}

/** Uma rua de verdade, só por chão plano e livre, de uma rua de cidade até perto de uma indústria que recebe gente. */
function streetToWork(g: Game) {
  const w = g.world;
  const free = (i: number) => w.obj[i] === Obj.None && !w.track[i] && !w.road[i] && w.terrain[i] !== Terrain.Water && w.bridgeAt[i] < 0 && w.industryAt[i] < 0;
  const reach = (i: number): Industry | undefined => {
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) {
        const [x, y] = [(i % w.size) + dx, Math.floor(i / w.size) + dy];
        const ind = w.inside(x, y) ? w.industries[w.industryAt[w.idx(x, y)]] : undefined;
        if (ind && INDUSTRY[ind.kind].digs) return ind;
      }
  };
  const flat = (i: number) => w.isFlat(i % w.size, Math.floor(i / w.size));
  const from = new Map<number, number>();
  const queue: number[] = [];
  for (let i = 0; i < w.road.length; i++) if (w.road[i] && w.obj[i] === Obj.None && flat(i)) (from.set(i, -1), queue.push(i));
  for (const i of queue) {
    const steps = [];
    for (let k = i; k >= 0; k = from.get(k)!) steps.push(k);
    const ind = steps.length > 24 && steps.length < 60 && reach(i);
    // os dois últimos quadros em linha: um deles vira o ponto
    if (ind && Math.abs(steps[0] - steps[1]) === Math.abs(steps[1] - steps[2])) return { ind, path: steps.reverse() };
    for (const d of [1, -1, w.size, -w.size]) if (w.obj[i + d] !== undefined && !from.has(i + d) && free(i + d) && flat(i + d)) (from.set(i + d, i), queue.push(i + d));
  }
  return null;
}

test('ônibus de verdade: sai da cidade cheio, deixa a gente na mina e ela produz mais', () => {
  let done = 0;
  for (const seed of [77, 78, 79, 80, 81]) {
    const { game: g } = Game.create(seed, { ...WORLD_DEFAULTS, mapSize: 256, money: 100_000_000 }, true);
    const w = g.world;
    const way = streetToWork(g);
    if (!way) continue;
    const act = (cmd: Parameters<Game['apply']>[0]) => {
      const out = g.apply(cmd, 1);
      assert.ok(out.ok, `${cmd.type}: ${out.error}`);
      return out;
    };
    const edge = (a: number, b: number) => (b === a + 1 ? 2 : b === a - 1 ? 8 : b === a + w.size ? 4 : 1);
    const { path, ind } = way;
    const at = (i: number) => ({ x: i % w.size, y: Math.floor(i / w.size) });
    act({ type: 'road', pieces: path.map((i, k) => ({ ...at(i), add: (k ? edge(i, path[k - 1]) : 0) | (k < path.length - 1 ? edge(i, path[k + 1]) : 0) })) });
    // o ponto da cidade: a rua reta com mais gente em volta, entre as que se alcançam
    const straight = (i: number) => (w.road[i] === ROAD_ALONG_X || w.road[i] === ROAD_ALONG_Y) && w.obj[i] === Obj.None && w.isFlat(i % w.size, Math.floor(i / w.size));
    const linked = [path[0]];
    for (const i of linked) for (const [e, d] of [-w.size, 1, w.size, -1].entries()) if (w.roadLink(at(i).x, at(i).y, e) && !linked.includes(i + d) && !path.includes(i + d)) linked.push(i + d);
    const home = linked.filter((i) => straight(i) && !path.includes(i) && Math.abs(at(i).x - at(path[0]).x) + Math.abs(at(i).y - at(path[0]).y) < 25).sort((a, b) => g.eco.catchmentFor([at(b)], 'bus').pop - g.eco.catchmentFor([at(a)], 'bus').pop)[0];
    const work = act({ type: 'roadStop', ...at(path.at(-2)!), kind: 'bus' }).id!;
    const town = act({ type: 'roadStop', ...at(home), kind: 'bus' }).id!;
    const yard = [1, -1, w.size, -w.size].map((d) => path[8] + d).find((i) => !path.includes(i) && w.obj[i] === Obj.None && !w.road[i] && !w.track[i] && w.isFlat(at(i).x, at(i).y));
    if (yard === undefined) continue;
    const depot = act({ type: 'garage', ...at(yard), dir: Math.log2(edge(yard, path[8])) }).id!;
    assert.ok(g.eco.accepts(w.stations[work], 'pax'), 'o ponto de ônibus aceita passageiros');
    for (let n = 0; n < 4; n++) {
      const key = act({ type: 'buyRoad', depot, cargo: 'bus' }).key!;
      for (const target of [town, work]) act({ type: 'orders', key, action: { type: 'add', kind: 'station', target } });
      act({ type: 'stop', key, on: false });
    }
    let sum = 0;
    for (let n = 0; n < 7 * MONTH; n++) {
      g.step();
      if (n >= 4 * MONTH) sum += (ind.crew?.[1] ?? 0) / (3 * MONTH);
    }
    assert.ok(sum > 20, `${ind.name}: ${sum.toFixed(0)} trabalhadores, ${path.length} quadros`);
    if (++done === 2) break;
  }
  assert.equal(done, 2);
});

test('mundo gravado antes disso abre com a produção normal', () => {
  const g = world();
  for (let n = 0; n < MONTH; n++) g.step();
  for (const i of g.world.industries) for (const o of Object.values(i.out ?? {})) delete (o as Partial<IndustryOutput>).level;
  delete (g.world.settings as Partial<WorldSettings>).industryGrowth;
  delete (g.world.settings as Partial<WorldSettings>).industryMax;
  for (const k of ['workers', 'workerBonus', 'workerGoal'] as const) delete (g.world.settings as Partial<WorldSettings>)[k];
  const old = loadGame(saveGame(g));
  assert.equal(old.world.settings.industryMax, 3);
  assert.equal(old.world.settings.industryGrowth, 1);
  assert.deepEqual([old.world.settings.workers, old.world.settings.workerBonus, old.world.settings.workerGoal], [1, 50, 100]);
  const outs = old.world.industries.flatMap((i) => Object.values(i.out ?? {}));
  assert.ok(outs.length > 10 && outs.every((o) => o.level === 1));
  for (let n = 0; n < MONTH * 2; n++) old.step();
  assert.ok(Number.isFinite(old.hash()) && outs.every((o) => o.level >= 1 && Number.isFinite(o.made)));
});

test('os limites das configurações', () => {
  assert.deepEqual(readSettings({ industryGrowth: 2.5, industryMax: 5 }, false), { industryGrowth: 2.5, industryMax: 5 });
  assert.deepEqual(readSettings({ industryGrowth: 0.05 }, false), { industryGrowth: 0.05 });
  assert.match(readSettings({ industryGrowth: -1 }, true) as string, /Crescimento das indústrias/);
  assert.match(readSettings({ industryMax: 0 }, true) as string, /Produção máxima/);
  assert.match(readSettings({ industryMax: 2.5 }, true) as string, /inteiro/);
  assert.deepEqual(readSettings({ workers: 1.5, workerBonus: 0, workerGoal: 2000 }, false), { workers: 1.5, workerBonus: 0, workerGoal: 2000 });
  assert.match(readSettings({ workerGoal: 0 }, false) as string, /Trabalhadores para o bônus/);
  assert.match(readSettings({ workerBonus: -5 }, false) as string, /Bônus máximo/);
});
