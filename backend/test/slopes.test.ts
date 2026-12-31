import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Rng } from '@engine/core/rng';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { trackZ } from '@engine/rail/graph';
import { PIECE_EDGES, railDragPath } from '@engine/rail/track';
import type { Piece } from '@engine/sim/catalog';
import { checkStationTile, checkTrack, roadDragPlan } from '@engine/world/construction';
import { EDGE_DX, EDGE_DY, NE, NW, Obj, opposite, SE, SW } from '@engine/world/types';
import type { World } from '@engine/world/World';

const start = (size = 256) => {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: size }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e9;
  return g;
};
/** Um canto vazio, todo na altura 3, menos os cantos dados (que ficam na 4). */
function plain(g: Game, high: (x: number, y: number) => boolean) {
  const w = g.world;
  for (let y = 6; y <= 50; y++) {
    for (let x = 6; x <= 50; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.track[i] = w.foundation[i] = 0;
      w.heights[y * (w.size + 1) + x] = high(x, y) ? 4 : 3;
    }
  }
}

/** Bordas por onde saem os trilhos e a rua de um tile. Do depósito, só o portão. */
function sides(w: World, i: number) {
  const out = new Set<number>();
  if (w.obj[i] === Obj.RailDepot) return out.add(w.railDepots[w.objData[i]].dir);
  for (let p = 0; p < 6; p++) if (w.track[i] & (1 << p)) PIECE_EDGES[p].forEach((e) => out.add(e));
  for (let e = 0; e < 4; e++) if (w.road[i] & (1 << e)) out.add(e);
  return out;
}
/** As emendas em que os dois lados não estão na mesma altura. Túnel e ponte têm a altura deles. */
function steps(w: World) {
  const bad: string[] = [];
  const own = (i: number) => w.obj[i] !== Obj.Tunnel && w.obj[i] !== Obj.BridgeHead;
  for (let i = 0; i < w.track.length; i++) {
    if ((!w.track[i] && !w.road[i]) || !own(i)) continue;
    const [x, y] = [i % w.size, Math.floor(i / w.size)];
    for (const e of sides(w, i)) {
      const h = w.edgeLevel(x, y, e);
      if (h < 0) bad.push(`borda torta em ${x},${y}`);
      const [nx, ny] = [x + EDGE_DX[e], y + EDGE_DY[e]];
      if (!w.inside(nx, ny)) continue;
      const n = w.idx(nx, ny);
      if (own(n) && sides(w, n).has(opposite(e)) && w.edgeLevel(nx, ny, opposite(e)) !== h) bad.push(`degrau entre ${x},${y} e ${nx},${ny}`);
    }
  }
  return bad;
}

test('trilho e estrada retos passam em qualquer forma de encosta', () => {
  const g = start();
  for (let mask = 1; mask < 15; mask++) {
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
    plain(g, (x, y) => corners.some(([a, b], k) => (mask >> k) & 1 && x === 20 + a && y === 20 + b));
    for (const piece of [0, 1]) assert.ok(checkTrack(g.world, 20, 20, piece).ok, `trilho ${piece} na encosta ${mask}`);
    // de um lado ao outro, com o que houver na vizinhança
    for (const alongX of [true, false]) {
      plain(g, (x, y) => corners.some(([a, b], k) => (mask >> k) & 1 && x === 20 + a && y === 20 + b));
      const line = Array.from({ length: 9 }, (_, k) => (alongX ? { x: 16 + k, y: 20, piece: 0 } : { x: 20, y: 16 + k, piece: 1 }));
      const out = g.apply({ type: 'track', pieces: line }, 1);
      assert.equal(out.error, undefined, `linha na encosta ${mask}`);
      assert.deepEqual(steps(g.world), []);
    }
    plain(g, (x, y) => corners.some(([a, b], k) => (mask >> k) & 1 && x === 20 + a && y === 20 + b));
    assert.equal(g.apply({ type: 'road', pieces: roadDragPlan(g.world, 16, 20, 24, 20) }, 1).error, undefined, `rua na encosta ${mask}`);
    assert.deepEqual(steps(g.world), []);
  }
});

test('a estação se nivela na encosta de lado e recusa a de frente; a fundação entra na conta', () => {
  const g = start();
  const w = g.world;
  plain(g, (x, y) => y <= 20);
  // a rampa sobe para y menor: ao longo de x ela fica de lado
  assert.ok(!w.isFlat(20, 20));
  const flat = checkStationTile(w, 20, 30, 0);
  const side = checkStationTile(w, 20, 20, 0);
  assert.ok(side.ok && side.cost > flat.cost, 'com a fundação no preço');
  assert.equal(checkStationTile(w, 20, 20, 1).ok, false);
  const row = Array.from({ length: 12 }, (_, k) => ({ x: 14 + k, y: 20 }));
  assert.equal(g.apply({ type: 'track', pieces: row.map((t) => ({ ...t, piece: 0 })) }, 1).error, undefined);
  assert.equal(g.apply({ type: 'station', tiles: row.slice(3, 8), axis: 0 }, 1).error, undefined);
  assert.deepEqual(steps(w), []);
  assert.ok(row.every((t) => w.isFlat(t.x, t.y)), 'linha e estação na mesma altura');
});

test('o depósito novo se liga sozinho ao trilho da frente, para os dois lados; a estação não mexe nos trilhos', () => {
  for (const kind of ['railDepot', 'station'] as const) {
    const g = start();
    const w = g.world;
    plain(g, () => false);
    const line = Array.from({ length: 9 }, (_, k) => ({ x: 20, y: 16 + k, piece: 1 }));
    g.apply({ type: 'track', pieces: line }, 1);
    const front = w.idx(20, 20);
    const put = () => (kind === 'station' ? g.apply({ type: 'station', tiles: [{ x: 21, y: 20 }, { x: 22, y: 20 }], axis: 0 }, 1) : g.apply({ type: 'railDepot', x: 21, y: 20, dir: NW }, 1));
    const before = g.company(1)!.money;
    const out = put();
    assert.equal(out.ok, true, out.error);
    assert.equal(before - g.company(1)!.money, out.spent, 'o que se cobrou é o que se mostra');
    if (kind === 'station') {
      assert.equal(w.track[front], 1 << 1, 'a linha ao lado da estação fica como estava');
      continue;
    }
    const has = (a: number, b: number) => PIECE_EDGES.some((e, p) => w.track[front] & (1 << p) && e.includes(a) && e.includes(b));
    assert.ok(has(SE, NE) && has(SE, SW) && has(NE, SW), 'uma curva para cada lado, e a linha continua lá');
    // com sinal na frente, a linha não é mexida
    const h = start();
    plain(h, () => false);
    h.apply({ type: 'track', pieces: line }, 1);
    h.world.setSignal(20, 20, 1, 1);
    const bits = h.world.track[front];
    h.apply({ type: 'railDepot', x: 21, y: 20, dir: NW }, 1);
    assert.equal(h.world.track[front], bits);
  }
});

test('um trem vai e volta por cima dos morros, sem pular de altura', () => {
  const g = start();
  const w = g.world;
  // faixas na diagonal: a linha cruza encostas tortas, sobe e desce
  plain(g, (x, y) => (x + (y >> 1)) % 12 >= 6);
  const row = Array.from({ length: 34 }, (_, k) => ({ x: 10 + k, y: 20 }));
  const ok = (cmd: Parameters<Game['apply']>[0]) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.error, undefined, `${cmd.type}: ${out.error}`);
    return out;
  };
  ok({ type: 'track', pieces: row.map((t) => ({ ...t, piece: 0 })) });
  // as pontas ficam num trecho da mesma altura
  const flat = (from: number) => row.slice(from).findIndex((_, k) => row.slice(from + k, from + k + 4).every((t) => checkStationTile(w, t.x, t.y, 0).ok)) + from;
  const [a, b] = [flat(0), flat(22)];
  const stops = [a, b].map((k) => ok({ type: 'station', tiles: row.slice(k, k + 4), axis: 0 }).id!);
  const gate = row.slice(a + 6, b - 1).find((t) => g.apply({ type: 'railDepot', x: t.x, y: t.y + 1, dir: NE }, 1).ok)!;
  const depot = w.railDepots.findIndex((d) => !d.removed && d.x === gate.x && d.y === gate.y + 1);
  const car = (spec: string, cargo: string | null) => ({ spec, cargo, flip: false, own: null }) as Piece;
  const key = ok({ type: 'assemble', depot, pieces: [car('mogul', null), car('coach', 'pax'), car('coach', 'pax')] }).key!;
  for (const target of stops) ok({ type: 'orders', key, action: { type: 'add', kind: 'station', target } });
  ok({ type: 'stop', key, on: false });
  const t = g.trains.find((v) => `t${v.id}` === key)!;
  const seen: number[] = [];
  for (let k = 0; k < 9000; k++) {
    g.step();
    for (let n = 1; n < t.segs.length; n++) {
      const jump = Math.abs(trackZ(w, t.segs[n - 1], 1) - trackZ(w, t.segs[n], 0));
      assert.ok(jump < 1e-6, `pulo de ${jump} em ${t.segs[n].x},${t.segs[n].y}`);
    }
    if (t.state === 'load') {
      const at = w.station[w.idx(t.segs.at(-1)!.x, t.segs.at(-1)!.y)];
      if (seen.at(-1) !== at) seen.push(at);
    }
  }
  assert.ok(seen.length >= 4 && new Set(seen).size === 2, `paradas: ${seen}`);
});

test('obras ao acaso num mapa com morros: nenhuma emenda com degrau, nem depois de as cidades crescerem', () => {
  const g = start();
  const w = g.world;
  const rng = new Rng(5);
  let built = 0;
  for (let k = 0; k < 900; k++) {
    // metade delas perto das cidades, para cruzar com as ruas que já existem
    const t = w.towns[rng.int(0, w.towns.length - 1)];
    const near = rng.chance(0.5);
    const x = Math.min(w.size - 20, Math.max(18, near ? t.x + rng.int(-14, 14) : rng.int(18, w.size - 20)));
    const y = Math.min(w.size - 20, Math.max(18, near ? t.y + rng.int(-14, 14) : rng.int(18, w.size - 20)));
    const [ex, ey] = [x + rng.int(-14, 14), y + rng.int(-14, 14)];
    const dir = rng.int(0, 3);
    const out =
      k % 5 === 0 ? g.apply({ type: 'road', pieces: roadDragPlan(w, x, y, ex, ey) }, 1)
      : k % 5 === 1 ? g.apply({ type: 'railDepot', x, y, dir }, 1)
      : k % 5 === 2 ? g.apply({ type: 'station', tiles: [0, 1, 2].map((n) => ({ x: x + (dir & 1 ? n : 0), y: y + (dir & 1 ? 0 : n) })), axis: dir & 1 ? 0 : 1 }, 1)
      : k % 5 === 3 ? g.apply({ type: 'garage', x, y, dir }, 1)
      : g.apply({ type: 'track', pieces: railDragPath(x + 0.5, y + 0.5, ex + 0.5, ey + 0.5) }, 1);
    if (out.ok) built++;
  }
  assert.ok(built > 300, `${built} obras`);
  assert.ok(w.foundation.includes(2) && w.foundation.includes(3), 'com rampas nos dois sentidos');
  assert.deepEqual(steps(w), []);
  const streets = () => w.road.reduce((n, r) => n + (r ? 1 : 0), 0);
  const before = streets();
  for (let k = 0; k < 12000; k++) g.step();
  assert.ok(streets() > before, 'as cidades abriram ruas');
  assert.deepEqual(steps(w), []);
});
