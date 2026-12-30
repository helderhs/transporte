import { MAP_SIZE, MAP_SIZE_3D } from '../core/constants';
import { SOLO, type WorldSettings } from '../game/settings';
import { fbm, makeNoise2D, type Noise2D } from '../core/noise';
import { hash2, Rng } from '../core/rng';
import { axisPiece, makeSeg, type Seg } from '../rail/track';
import { applyTrack, buildRailDepot, buildStation, piecesForPath } from './construction';
import { CHURCH_ID, HOUSES, housesForDensity, PARK_ID } from './houses';
import { townNames } from './names';
import { findPath } from './pathfind';
import { applyFixedHeights, cornerDistance, lipschitzDown } from './terrain';
import {
  EDGE_DX,
  EDGE_DY,
  NE,
  NW,
  Obj,
  opposite,
  SE,
  SW,
  Terrain,
  type Town,
} from './types';
import { INDUSTRY, INDUSTRY_KINDS, INDUSTRY_TILE_KEYS } from './industry';
import { World } from './World';

export interface TrainSpawn {
  segs: Seg[];
  lastStation: number;
  /** estação do outro lado da linha */
  otherStation: number;
  kind: 'passenger' | 'coal';
}

export interface GeneratedWorld {
  world: World;
  spawns: TrainSpawn[];
  focus: { x: number; y: number };
}

const ROAD_ALONG_Y = (1 << NE) | (1 << SW);
const ROAD_ALONG_X = (1 << SE) | (1 << NW);

/** `demo` = já nasce com duas linhas de trem rodando (o jogo de quem joga sozinho). */
export function generateWorld(seed: number, size = MAP_SIZE, settings: WorldSettings = { ...SOLO }, demo = true): GeneratedWorld {
  const w = new World(size, seed, settings);
  const rng = new Rng(seed);
  const N = size;
  const nElev = makeNoise2D(seed + 11);
  const nRough = makeNoise2D(seed + 23);
  const nForest = makeNoise2D(seed + 37);
  const nSpecies = makeNoise2D(seed + 41);

  // 1. relevo -> água (mar no canto inferior da tela + lagos)
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      const e = fbm(nElev, x / 44, y / 44, 5);
      const coast = (x + y) / (2 * N);
      const h = e + 0.22 - Math.max(0, coast - 0.6) * 2.8;
      w.terrain[i] = h < 0 ? Terrain.Water : Terrain.Grass;
      w.variant[i] = Math.floor(hash2(x, y, seed) * 256);
    }
  }
  smoothWater(w);
  smoothWater(w);
  carveRiver(w, rng);

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      if (w.terrain[i] === Terrain.Grass && fbm(nRough, x / 9, y / 9, 2) > 0.33) w.terrain[i] = Terrain.Rough;
    }
  }

  // 1b. alturas dos cantos (mar e rio no nível 0, morros pelo ruído)
  computeHeights(w, seed);

  // 2. cidades (em platôs aplainados), estradas, indústrias, plantações
  placeTowns(w, rng);
  flattenTowns(w);
  for (const t of w.towns) layoutTown(w, t, rng);
  connectTowns(w);
  computeRoadMasks(w);
  placeIndustries(w, rng);
  placeFields(w, rng);

  // 3. linhas de demonstração (para o mapa já começar vivo)
  const spawns = demo ? buildDemoLines(w, rng) : [];

  // 4. vegetação
  placeTrees(w, rng, nForest, nSpecies);
  computePopulation(w);

  const st = spawns.length ? w.stations[spawns[0].lastStation] : undefined;
  const focus = st?.tiles.length
    ? { x: st.tiles[1]?.x ?? st.tiles[0].x, y: st.tiles[1]?.y ?? st.tiles[0].y }
    : w.towns[0]
      ? { x: w.towns[0].x, y: w.towns[0].y }
      : { x: N / 2, y: N / 2 };
  return { world: w, spawns, focus };
}

/** O canto (cx, cy) encosta em algum tile de água? */
function waterCorner(w: World, cx: number, cy: number) {
  return w.isWater(cx - 1, cy - 1) || w.isWater(cx, cy - 1) || w.isWater(cx - 1, cy) || w.isWater(cx, cy);
}

function computeHeights(w: World, seed: number) {
  const n1 = w.size + 1;
  const nH = makeNoise2D(seed + 71);
  const nM = makeNoise2D(seed + 83);
  const h = new Int32Array(n1 * n1);
  for (let cy = 0; cy < n1; cy++) {
    for (let cx = 0; cx < n1; cx++) {
      if (waterCorner(w, cx, cy)) continue;
      const e = fbm(nH, cx / 38, cy / 38, 3);
      const m = fbm(nM, cx / 64, cy / 64, 3);
      const relief = 4 + Math.max(0, m + 0.12) * 15;
      h[cy * n1 + cx] = Math.max(1, Math.round(1 + Math.max(0, e + 0.28) * relief));
    }
  }
  lipschitzDown(h, n1);
  despeckle(h, n1);
  despeckle(h, n1);
  let max = 0;
  for (let i = 0; i < h.length; i++) {
    w.heights[i] = h[i];
    if (h[i] > max) max = h[i];
  }
  w.maxHeight = max;
}

/**
 * Remove "lombadas" e "buracos" de um canto só (ruído que vira dobras estranhas no desenho).
 * Só iguala o canto aos vizinhos, então a regra de 1 nível continua valendo.
 */
function despeckle(h: Int32Array, n1: number) {
  for (let cy = 1; cy < n1 - 1; cy++) {
    for (let cx = 1; cx < n1 - 1; cx++) {
      const i = cy * n1 + cx;
      if (h[i] === 0) continue;
      let up = 0;
      let down = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const v = h[i + dy * n1 + dx];
          if (v < h[i]) down++;
          else if (v > h[i]) up++;
        }
      }
      if (down >= 7 && up === 0) h[i]--;
      else if (up >= 7 && down === 0) h[i]++;
    }
  }
}

/** Aplaina o centro de cada cidade num platô (as casas só são construídas em tiles planos). */
function flattenTowns(w: World) {
  const n1 = w.size + 1;
  const fixed = new Int32Array(n1 * n1).fill(-1);
  for (let cy = 0; cy < n1; cy++) for (let cx = 0; cx < n1; cx++) if (waterCorner(w, cx, cy)) fixed[cy * n1 + cx] = 0;
  const distWater = cornerDistance(n1, (i) => fixed[i] === 0);
  for (const t of w.towns) {
    const R = t.radius + 1.5;
    const corners: number[] = [];
    let sum = 0;
    for (let cy = Math.floor(t.y - R); cy <= Math.ceil(t.y + R + 1); cy++) {
      for (let cx = Math.floor(t.x - R); cx <= Math.ceil(t.x + R + 1); cx++) {
        if (cx < 0 || cy < 0 || cx >= n1 || cy >= n1) continue;
        if (Math.hypot(cx - t.x - 0.5, cy - t.y - 0.5) > R) continue;
        const i = cy * n1 + cx;
        if (fixed[i] === 0) continue;
        corners.push(i);
        sum += w.heights[i];
      }
    }
    if (!corners.length) continue;
    let L = Math.round(sum / corners.length);
    for (const i of corners) L = Math.min(L, distWater[i]);
    for (const i of corners) fixed[i] = Math.max(0, L);
  }
  applyFixedHeights(w, fixed);
}

function smoothWater(w: World) {
  const N = w.size;
  const src = w.terrain.slice();
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      const self = src[i] === Terrain.Water;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          const water = w.inside(nx, ny) ? src[w.idx(nx, ny)] === Terrain.Water : self;
          if (water) c++;
        }
      }
      if (!self && c >= 5) w.terrain[i] = Terrain.Water;
      else if (self && c <= 2) w.terrain[i] = Terrain.Grass;
    }
  }
}

function carveRiver(w: World, rng: Rng) {
  const N = w.size;
  const dist = new Int32Array(N * N).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < N * N; i++) {
    if (w.terrain[i] === Terrain.Water) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  if (!queue.length) return;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const x = i % N;
    const y = (i / N) | 0;
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (!w.inside(nx, ny)) continue;
      const ni = w.idx(nx, ny);
      if (dist[ni] < 0) {
        dist[ni] = dist[i] + 1;
        queue.push(ni);
      }
    }
  }

  const cands: [number, number][] = [];
  for (let k = 8; k < N - 8; k++) {
    cands.push([k, 0], [0, k]);
  }
  cands.sort((a, b) => dist[w.idx(b[0], b[1])] - dist[w.idx(a[0], a[1])]);
  const [sx, sy] = cands[rng.int(0, Math.min(14, cands.length - 1))];

  let x = sx;
  let y = sy;
  let lastDir = -1;
  const river = new Set<number>();
  for (let step = 0; step < 600; step++) {
    const i = w.idx(x, y);
    w.terrain[i] = Terrain.Water;
    river.add(i);
    let reached = false;
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (w.isWater(nx, ny) && !river.has(w.idx(nx, ny))) reached = true;
    }
    if (reached) break;

    let best = -1;
    let bestW = 0;
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (!w.inside(nx, ny)) continue;
      const ni = w.idx(nx, ny);
      if (river.has(ni)) continue;
      // evita encostar no próprio rio (gera manchas)
      let touches = 0;
      for (let f = 0; f < 4; f++) {
        const ax = nx + EDGE_DX[f];
        const ay = ny + EDGE_DY[f];
        if ((ax !== x || ay !== y) && w.inside(ax, ay) && river.has(w.idx(ax, ay))) touches++;
      }
      if (touches) continue;
      let wt = dist[ni] < dist[i] ? 1 : dist[ni] === dist[i] ? 0.3 : 0.05;
      wt *= 0.45 + rng.float();
      if (e === lastDir) wt *= 1.5;
      if (wt > bestW) {
        bestW = wt;
        best = e;
      }
    }
    if (best < 0) break;
    x += EDGE_DX[best];
    y += EDGE_DY[best];
    lastDir = best;
  }
}

function landRatio(w: World, cx: number, cy: number, r: number) {
  let land = 0;
  let total = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      total++;
      if (w.inside(x, y) && !w.isWater(x, y)) land++;
    }
  }
  return land / total;
}

/**
 * Quantas vezes o conteúdo-base (6 cidades e 7 indústrias, pensado para 128×128) se repete neste mapa.
 * Cresce com o lado, não com a área: mapas maiores ficam mais espaçados, mas nunca vazios.
 */
const contentScale = (w: World) => Math.max(1, w.size / MAP_SIZE);

function placeTowns(w: World, rng: Rng) {
  const N = w.size;
  const towns: Town[] = [];
  const more = w.settings.towns;
  const scale = contentScale(w);
  const count = Math.max(2, Math.round(6 * scale * more));
  const names = townNames(rng, count);
  const maxTries = Math.round(1200 * scale * Math.max(1, more));
  // com mais cidades do que o normal, elas ficam mais perto umas das outras
  const apart = 27 / Math.sqrt(Math.max(1, more));
  for (let tries = 0; tries < maxTries && towns.length < count; tries++) {
    const x = rng.int(12, N - 13);
    const y = rng.int(12, N - 13);
    if (w.isWater(x, y)) continue;
    if (landRatio(w, x, y, 6) < 0.8) continue;
    if (towns.some((t) => Math.hypot(t.x - x, t.y - y) < apart)) continue;
    // prefere lugares pouco acidentados (depois o centro é aplainado)
    let lo = 99;
    let hi = 0;
    for (let cy = y - 5; cy <= y + 6; cy++) {
      for (let cx = x - 5; cx <= x + 6; cx++) {
        const hc = w.corner(cx, cy);
        lo = Math.min(lo, hc);
        hi = Math.max(hi, hc);
      }
    }
    if (hi - lo > (tries < maxTries * 0.58 ? 3 : 6)) continue;
    // uma metrópole e uma cidade média a cada "mapa-base"; o resto são vilas
    const radius = towns.length === 0 ? 10 : towns.length % 6 === 1 ? 8 : rng.int(5, 7);
    towns.push({ id: towns.length, name: names[towns.length], x, y, radius, population: 0 });
  }
  w.towns = towns;
}

function layoutTown(w: World, t: Town, rng: Rng) {
  const { x: cx, y: cy, radius: R } = t;
  const mod4 = (v: number) => ((v % 4) + 4) % 4;
  const cand = new Set<number>();
  for (let y = cy - R - 5; y <= cy + R + 5; y++) {
    for (let x = cx - R - 5; x <= cx + R + 5; x++) {
      if (!w.inside(x, y) || w.isWater(x, y)) continue;
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy);
      const lim = R + (hash2(x, y, w.seed + 9) - 0.5) * 2.5;
      const grid = (mod4(dx) === 0 || mod4(dy) === 0) && d <= lim;
      const arm = (dx === 0 || dy === 0) && d <= R + 4;
      if (grid || arm) cand.add(w.idx(x, y));
    }
  }
  // mantém só o que está conectado ao centro
  const start = w.idx(cx, cy);
  const keep = new Set<number>();
  if (cand.has(start)) {
    const q = [start];
    keep.add(start);
    for (let k = 0; k < q.length; k++) {
      const i = q[k];
      const x = i % w.size;
      const y = (i / w.size) | 0;
      for (let e = 0; e < 4; e++) {
        const nx = x + EDGE_DX[e];
        const ny = y + EDGE_DY[e];
        if (!w.inside(nx, ny)) continue;
        const ni = w.idx(nx, ny);
        if (cand.has(ni) && !keep.has(ni)) {
          keep.add(ni);
          q.push(ni);
        }
      }
    }
  }
  for (const i of keep) {
    w.road[i] = 1;
    w.roadTown[i] = 1;
    w.townAt[i] = t.id;
  }

  const houseTiles: { i: number; d: number }[] = [];
  for (let y = cy - R - 2; y <= cy + R + 2; y++) {
    for (let x = cx - R - 2; x <= cx + R + 2; x++) {
      if (!w.inside(x, y)) continue;
      const i = w.idx(x, y);
      if (w.terrain[i] === Terrain.Water || w.road[i] || w.obj[i]) continue;
      if (!w.isFlat(x, y)) continue; // casas só em terreno plano
      const d = Math.hypot(x - cx, y - cy);
      if (d > R + 1.5) continue;
      const r = d / R;
      const dens = r < 0.38 ? 2 : r < 0.72 ? 1 : 0;
      let adj4 = false;
      let adj8 = false;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          if (w.isRoad(x + dx, y + dy)) {
            adj8 = true;
            if (!dx || !dy) adj4 = true;
          }
        }
      }
      if (!(adj4 || (dens >= 1 && adj8))) continue;
      if (!rng.chance(0.97 - r * 0.3)) continue;
      let def = rng.pick(housesForDensity(dens));
      if (dens === 1 && rng.chance(0.06)) def = HOUSES[PARK_ID];
      w.obj[i] = Obj.House;
      w.objData[i] = def.id;
      w.townAt[i] = t.id;
      w.terrain[i] = dens === 2 ? Terrain.Paved : Terrain.Grass;
      houseTiles.push({ i, d });
    }
  }
  const churchCands = houseTiles.filter((h) => h.d >= 1.5 && h.d <= 4.5);
  if (churchCands.length) w.objData[rng.pick(churchCands).i] = CHURCH_ID;
}

function connectTowns(w: World) {
  const towns = w.towns;
  if (towns.length < 2) return;
  const inTree = [towns[0]];
  const rest = towns.slice(1);
  while (rest.length) {
    let bi = 0;
    let bd = Infinity;
    let from = inTree[0];
    for (const a of inTree) {
      for (let k = 0; k < rest.length; k++) {
        const d = Math.hypot(a.x - rest[k].x, a.y - rest[k].y);
        if (d < bd) {
          bd = d;
          bi = k;
          from = a;
        }
      }
    }
    const to = rest.splice(bi, 1)[0];
    inTree.push(to);
    const path = findPath({
      size: w.size,
      start: { x: from.x, y: from.y, dir: -1 },
      goal: { x: to.x, y: to.y },
      enter: (x, y) => {
        const i = w.idx(x, y);
        if (w.terrain[i] === Terrain.Water) return Infinity;
        if (w.obj[i] === Obj.House || w.obj[i] === Obj.Industry) return Infinity;
        if (w.road[i]) return 0.3;
        return 1 + hash2(x, y, w.seed + 5) * 0.3 + (w.isFlat(x, y) ? 0 : 0.6);
      },
      // estrada só sai por bordas niveladas (rampas retas, curvas onde o terreno permite)
      canLeave: (x, y, inDir, outDir) => w.edgeLevel(x, y, opposite(inDir)) >= 0 && w.edgeLevel(x, y, outDir) >= 0,
      turnCost: 2.5,
    });
    if (!path) continue;
    for (const n of path) {
      const i = w.idx(n.x, n.y);
      if (!w.road[i]) {
        w.road[i] = 1;
        w.roadTown[i] = 0;
      }
    }
  }
}

function computeRoadMasks(w: World) {
  const N = w.size;
  const masks = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      if (!w.road[i]) continue;
      let m = 0;
      // braço só onde a borda está nivelada (a borda é compartilhada, então vale para os dois lados)
      for (let e = 0; e < 4; e++) if (w.isRoad(x + EDGE_DX[e], y + EDGE_DY[e]) && w.edgeLevel(x, y, e) >= 0) m |= 1 << e;
      masks[i] = m;
    }
  }
  w.road.set(masks);
}

function placeIndustries(w: World, rng: Rng) {
  const N = w.size;
  // primeiro quem produz sozinho; quem transforma procura lugar a uma distância boa de um deles
  const kinds = [...INDUSTRY_KINDS].sort((a, b) => (INDUSTRY[a].near ? 1 : 0) - (INDUSTRY[b].near ? 1 : 0));
  const apart = 12 / Math.sqrt(Math.max(1, w.settings.industries));
  const plan = kinds.flatMap((k) => Array.from({ length: Math.max(1, Math.round((INDUSTRY[k].count * N * w.settings.industries) / MAP_SIZE_3D)) }, () => k));
  for (const kind of plan) {
    const { layout, near, name, soil, dirt } = INDUSTRY[kind];
    const sources = near ? w.industries.filter((o) => o.kind === near) : [];
    const h = layout.length;
    const wd = layout[0].length;
    for (let tries = 0; tries < 2000; tries++) {
      const x = rng.int(4, N - 5 - wd);
      const y = rng.int(4, N - 5 - h);
      if (sources.length && tries < 1500) {
        const d = Math.min(...sources.map((o) => Math.hypot(o.x - x, o.y - y)));
        if (d < 26 || d > 72) continue;
      }
      let ok = true;
      for (let yy = y - 1; yy <= y + h && ok; yy++) {
        for (let xx = x - 1; xx <= x + wd && ok; xx++) {
          if (!w.inside(xx, yy)) ok = false;
          else {
            const i = w.idx(xx, yy);
            if (w.terrain[i] === Terrain.Water || w.obj[i] !== Obj.None || w.road[i]) ok = false;
            // a área da indústria precisa ser plana e numa só altura
            const inside = xx >= x && yy >= y && xx < x + wd && yy < y + h;
            if (inside && (!w.isFlat(xx, yy) || w.tileBase(xx, yy) !== w.tileBase(x, y))) ok = false;
          }
        }
      }
      if (!ok) continue;
      if (w.towns.some((t) => Math.hypot(t.x - x, t.y - y) < t.radius + 6)) continue;
      if (w.industries.some((o) => Math.hypot(o.x - x, o.y - y) < apart)) continue;
      const id = w.industries.length;
      const town = w.nearestTown(x, y);
      const title = `${name} ${town?.name ?? ''}`.trim();
      const same = w.industries.filter((o) => o.name === title || o.name.startsWith(`${title} `)).length;
      w.industries.push({
        id,
        kind,
        name: same ? `${title} ${same + 1}` : title,
        x,
        y,
        w: wd,
        h,
      });
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < wd; dx++) {
          const i = w.idx(x + dx, y + dy);
          const key = layout[dy][dx];
          w.obj[i] = Obj.Industry;
          w.objData[i] = INDUSTRY_TILE_KEYS.indexOf(key);
          w.industryAt[i] = id;
          w.terrain[i] = dirt?.includes(key) || soil === 'dirt' ? Terrain.Dirt : soil === 'paved' ? Terrain.Paved : Terrain.Grass;
        }
      }
      break;
    }
  }
}

function placeFields(w: World, rng: Rng) {
  let fid = 1;
  const centers: { x: number; y: number; r: number; n: number }[] = [];
  for (const t of w.towns) centers.push({ x: t.x, y: t.y, r: t.radius + 8, n: rng.int(3, 6) });
  for (const f of w.industries) {
    if (f.kind === 'farm') centers.push({ x: f.x + 1, y: f.y + 1, r: 6, n: rng.int(4, 7) });
  }
  for (const c of centers) {
    for (let k = 0; k < c.n; k++) {
      for (let tries = 0; tries < 30; tries++) {
        const fw = rng.int(3, 6);
        const fh = rng.int(3, 5);
        const x0 = c.x + rng.int(-c.r, c.r) - (fw >> 1);
        const y0 = c.y + rng.int(-c.r, c.r) - (fh >> 1);
        let ok = true;
        for (let y = y0; y < y0 + fh && ok; y++) {
          for (let x = x0; x < x0 + fw && ok; x++) {
            if (!w.inside(x, y)) {
              ok = false;
              break;
            }
            const i = w.idx(x, y);
            const t = w.terrain[i];
            if ((t !== Terrain.Grass && t !== Terrain.Rough) || w.obj[i] || w.road[i] || w.track[i]) ok = false;
            else if (w.towns.some((tw) => Math.hypot(tw.x - x, tw.y - y) < tw.radius + 1.5)) ok = false;
          }
        }
        if (!ok) continue;
        const crop = rng.int(0, 3) | (rng.int(0, 1) << 3);
        for (let y = y0; y < y0 + fh; y++) {
          for (let x = x0; x < x0 + fw; x++) {
            const i = w.idx(x, y);
            w.terrain[i] = Terrain.Field;
            w.fieldId[i] = fid;
            w.crop[i] = crop;
          }
        }
        fid++;
        break;
      }
    }
  }
}

function clearable(w: World, x: number, y: number) {
  if (!w.inside(x, y)) return false;
  const i = w.idx(x, y);
  const t = w.terrain[i];
  return (
    (t === Terrain.Grass || t === Terrain.Rough || t === Terrain.Field) &&
    (w.obj[i] === Obj.None || w.obj[i] === Obj.Trees) &&
    !w.road[i] &&
    !w.track[i]
  );
}

interface Site {
  outer: { x: number; y: number };
  dir: number;
  tiles: { x: number; y: number }[];
}

/** Procura um lugar para uma plataforma de 3 tiles perto de `c`, com saída virada para `toward`. */
function stationSite(w: World, c: { x: number; y: number; radius: number }, toward: { x: number; y: number }): Site | null {
  const vx = toward.x - c.x;
  const vy = toward.y - c.y;
  const dirs = [0, 1, 2, 3].sort(
    (p, q) => EDGE_DX[q] * vx + EDGE_DY[q] * vy - (EDGE_DX[p] * vx + EDGE_DY[p] * vy),
  );
  let best: Site | null = null;
  let bestScore = Infinity;
  const R = c.radius;
  for (const e of dirs.slice(0, 2)) {
    for (let y = c.y - R - 9; y <= c.y + R + 9; y++) {
      for (let x = c.x - R - 9; x <= c.x + R + 9; x++) {
        const dc = Math.hypot(x - c.x, y - c.y);
        if (dc < R + 1 || dc > R + 8) continue;
        const tiles = [1, 2, 3].map((k) => ({ x: x - EDGE_DX[e] * k, y: y - EDGE_DY[e] * k }));
        if (!clearable(w, x, y) || !tiles.every((p) => clearable(w, p.x, p.y) && w.isFlat(p.x, p.y))) continue;
        if (w.edgeLevel(x, y, opposite(e)) < 0) continue;
        const score =
          Math.hypot(x - toward.x, y - toward.y) + Math.abs(dc - (R + 2)) * 2 + (e === dirs[0] ? 0 : 6) + (depotFits(w, x, y, e) ? 0 : 5);
        if (score < bestScore) {
          bestScore = score;
          best = { outer: { x, y }, dir: e, tiles };
        }
      }
    }
  }
  return best;
}

/** O tile atrás do fim da plataforma comporta um depósito? */
function depotFits(w: World, x: number, y: number, e: number) {
  const dx = x - EDGE_DX[e] * 4;
  const dy = y - EDGE_DY[e] * 4;
  return clearable(w, dx, dy) && w.isFlat(dx, dy) && w.tileBase(dx, dy) === w.tileBase(x - EDGE_DX[e] * 3, y - EDGE_DY[e] * 3);
}

function tryBuildLine(
  w: World,
  A: { x: number; y: number; radius: number },
  B: { x: number; y: number; radius: number },
  kind: 'passenger' | 'coal',
): TrainSpawn | null {
  const sa = stationSite(w, A, B);
  const sb = stationSite(w, B, A);
  if (!sa || !sb) return null;
  const exitDir = opposite(sb.dir);
  const reserved = new Set([...sa.tiles, ...sb.tiles].map((p) => w.idx(p.x, p.y)));
  const path = findPath({
    size: w.size,
    start: { x: sa.outer.x, y: sa.outer.y, dir: sa.dir },
    goal: { x: sb.outer.x, y: sb.outer.y, exitDir },
    enter: (x, y, dir) => {
      const i = w.idx(x, y);
      if (reserved.has(i)) return Infinity;
      if (w.terrain[i] === Terrain.Water || w.track[i]) return Infinity;
      const o = w.obj[i];
      if (o === Obj.House || o === Obj.Industry || o === Obj.Station) return Infinity;
      const r = w.road[i];
      if (r) {
        if (r === ROAD_ALONG_Y && (dir === SE || dir === NW)) return 3;
        if (r === ROAD_ALONG_X && (dir === NE || dir === SW)) return 3;
        return Infinity;
      }
      return (w.terrain[i] === Terrain.Field ? 1.4 : 1) + (o === Obj.Trees ? 0.3 : 0) + (w.isFlat(x, y) ? 0 : 0.5);
    },
    canLeave: (x, y, inDir, outDir) =>
      (w.road[w.idx(x, y)] ? inDir === outDir : true) &&
      w.edgeLevel(x, y, opposite(inDir)) >= 0 &&
      w.edgeLevel(x, y, outDir) >= 0,
    turnCost: 0.6,
  });
  if (!path) return null;
  for (const p of piecesForPath(path, exitDir)) applyTrack(w, p.x, p.y, p.piece);
  const axisOf = (d: number) => (d === SE || d === NW ? 0 : 1);
  const idA = buildStation(w, sa.tiles, axisOf(sa.dir));
  const idB = buildStation(w, sb.tiles, axisOf(sb.dir));
  // depósito no fundo de cada estação terminal (manutenção dos trens da linha)
  for (const site of [sa, sb]) {
    const { x, y } = site.outer;
    if (depotFits(w, x, y, site.dir)) buildRailDepot(w, x - EDGE_DX[site.dir] * 4, y - EDGE_DY[site.dir] * 4, site.dir);
  }

  const piece = axisPiece(sa.dir);
  const segs = [3, 2, 1].map((k) =>
    makeSeg(sa.outer.x - EDGE_DX[sa.dir] * k, sa.outer.y - EDGE_DY[sa.dir] * k, piece, opposite(sa.dir), sa.dir),
  );
  return { segs, lastStation: idA, otherStation: idB, kind };
}

function buildDemoLines(w: World, _rng: Rng): TrainSpawn[] {
  const spawns: TrainSpawn[] = [];
  const towns = w.towns;
  const pairs: [Town, Town, number][] = [];
  for (let a = 0; a < towns.length; a++) {
    for (let b = a + 1; b < towns.length; b++) {
      const d = Math.hypot(towns[a].x - towns[b].x, towns[a].y - towns[b].y);
      if (d >= 22) pairs.push([towns[a], towns[b], d]);
    }
  }
  pairs.sort((p, q) => p[2] - q[2]);
  for (const [a, b] of pairs.slice(0, 12)) {
    const s = tryBuildLine(w, a, b, 'passenger');
    if (s) {
      spawns.push(s);
      break;
    }
  }

  // mina e usina mais próximas entre si (com vários pares, a primeira de cada tipo podia ficar longe demais)
  const mines = w.industries.filter((i) => i.kind === 'coal');
  const plants = w.industries.filter((i) => i.kind === 'power');
  const routes = mines
    .flatMap((c) => plants.map((p) => ({ c, p, d: Math.hypot(c.x - p.x, c.y - p.y) })))
    .filter((r) => r.d >= 22)
    .sort((a, b) => a.d - b.d);
  for (const { c, p } of routes.slice(0, 6)) {
    const s = tryBuildLine(w, { x: c.x + 1, y: c.y + 1, radius: 2 }, { x: p.x + 1, y: p.y + 1, radius: 2 }, 'coal');
    if (s) {
      spawns.push(s);
      break;
    }
  }
  return spawns;
}

function placeTrees(w: World, rng: Rng, nForest: Noise2D, nSpecies: Noise2D) {
  const N = w.size;
  const logging = w.industries.filter((f) => f.kind === 'forest');
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      const t = w.terrain[i];
      if ((t !== Terrain.Grass && t !== Terrain.Rough) || w.obj[i] || w.road[i] || w.track[i]) continue;
      let nearTown = Infinity;
      for (const tw of w.towns) nearTown = Math.min(nearTown, Math.hypot(tw.x - x, tw.y - y) - tw.radius);
      if (nearTown < 1.5) continue;
      let f = fbm(nForest, x / 18, y / 18, 3);
      // a floresta da madeira fica no meio de mata de verdade, que vai rareando em volta
      for (const o of logging) f = Math.max(f, f + 0.55 * (1 - Math.hypot(x - o.x - 1.5, y - o.y - 1.5) / 10));
      let count = 0;
      if (f > 0.1) count = f > 0.28 ? 4 : f > 0.18 ? 3 : 2;
      else if (rng.chance(nearTown < 5 ? 0.09 : 0.035)) count = 1;
      if (!count) continue;
      if (count > 1 && rng.chance(0.25)) count--;
      const s = fbm(nSpecies, x / 26, y / 26, 2);
      const group = s > 0.16 ? 1 : s < -0.2 ? 2 : 0;
      w.obj[i] = Obj.Trees;
      w.objData[i] = count | (group << 3);
    }
  }
}

function computePopulation(w: World) {
  for (const t of w.towns) t.population = 0;
  for (let i = 0; i < w.size * w.size; i++) {
    if (w.obj[i] === Obj.House && w.townAt[i] >= 0) w.towns[w.townAt[i]].population += HOUSES[w.objData[i]].pop;
  }
}
