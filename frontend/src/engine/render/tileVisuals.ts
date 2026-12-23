import { fromRgb } from '../core/color';
import { fbm, makeNoise2D, type Noise2D } from '../core/noise';
import { hash2 } from '../core/rng';
import {
  DIRT_VARIANTS,
  GRASS_VARIANTS,
  PAVED_VARIANTS,
  ROUGH_VARIANTS,
  TREE_VARIANTS,
  WATER_VARIANTS,
} from '../gfx/buildSprites';
import { MAX_PILLAR } from '../gfx/paintStructures';
import { TREE_SIZES } from '../gfx/paintTrees';
import { structureInward } from '../rail/graph';
import { HEIGHT_PX } from '../world/World';
import { TRACK_X } from '../rail/track';
import { CORNER_DX, CORNER_DY, EDGE_DX, EDGE_DY, INDUSTRY_TILE_KEYS, Obj, Terrain } from '../world/types';
import type { World } from '../world/World';

export interface GroundLayer {
  key: string;
  tint?: number;
  water?: number;
  /** não deformar pela inclinação (desenhado plano na altura base do tile) */
  flat?: boolean;
}

export interface ObjectLayer {
  key: string;
  /** posição dentro do tile (u, v) */
  u: number;
  v: number;
  /** altura em pixels */
  z: number;
  depth: number;
}

let tintNoise: Noise2D | null = null;
let tintNoise2: Noise2D | null = null;
let tintSeed = -1;

/** Variação de cor em larga escala (deixa o gramado menos repetitivo). */
export function groundTint(x: number, y: number, seed: number) {
  if (!tintNoise || tintSeed !== seed) {
    tintSeed = seed;
    tintNoise = makeNoise2D(seed + 501);
    tintNoise2 = makeNoise2D(seed + 777);
  }
  const n = fbm(tintNoise, x / 16, y / 16, 2);
  const m = fbm(tintNoise2!, x / 9, y / 9, 2);
  const b = 0.91 + n * 0.13;
  return fromRgb(255 * (b + m * 0.08), 255 * (b + 0.04), 255 * (b - m * 0.04));
}

const CROP_BASE = [0x7e5f40, 0xc2a357, 0x786544, 0x8a7b4a];

function multiply(c: number, tint: number) {
  const r = ((c >> 16) & 255) * (((tint >> 16) & 255) / 255);
  const g = ((c >> 8) & 255) * (((tint >> 8) & 255) / 255);
  const b = (c & 255) * ((tint & 255) / 255);
  return fromRgb(r, g, b);
}

/** Cor média do chão de um tile — desenhada por baixo dos sprites para esconder frestas. */
export function underlayColor(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.Station) return 0xbcb7aa;
  switch (w.terrain[i]) {
    case Terrain.Water:
      return 0x26658c;
    case Terrain.Dirt:
      return 0x87765e;
    case Terrain.Paved:
      return 0xb4afa4;
    case Terrain.Field:
      return multiply(CROP_BASE[w.crop[i] & 7] ?? 0x8a7b4a, groundTint(x, y, w.seed));
  }
  return multiply(0x689c54, groundTint(x, y, w.seed));
}

const isWaterOrOut =(w: World, x: number, y: number, self: boolean) => (w.inside(x, y) ? w.isWater(x, y) : self);

export function groundLayers(w: World, x: number, y: number, waterFrame: number): GroundLayer[] {
  const i = w.idx(x, y);
  const t = w.terrain[i];
  const v = w.variant[i];
  const out: GroundLayer[] = [];
  const water = t === Terrain.Water;

  if (water) {
    const wv = v % WATER_VARIANTS;
    out.push({ key: `g.water.${wv}.${waterFrame}`, water: wv });
    for (let e = 0; e < 4; e++) {
      if (!isWaterOrOut(w, x + EDGE_DX[e], y + EDGE_DY[e], true)) out.push({ key: `o.shallow.e${e}` });
    }
    for (let c = 0; c < 4; c++) {
      const e1 = (c + 3) & 3;
      const e2 = c;
      if (
        !isWaterOrOut(w, x + CORNER_DX[c], y + CORNER_DY[c], true) &&
        isWaterOrOut(w, x + EDGE_DX[e1], y + EDGE_DY[e1], true) &&
        isWaterOrOut(w, x + EDGE_DX[e2], y + EDGE_DY[e2], true)
      ) {
        out.push({ key: `o.shallow.c${c}` });
      }
    }
    return out;
  }

  const tint = groundTint(x, y, w.seed);
  // fundação: muros sob o tile nivelado (o chão em si é desenhado plano no alto)
  if (w.foundation[i]) {
    const c = w.terrainCorners(x, y);
    const top = Math.max(c[0], c[1], c[2], c[3]);
    const mask = (c[0] === top ? 1 : 0) | (c[1] === top ? 2 : 0) | (c[2] === top ? 4 : 0) | (c[3] === top ? 8 : 0);
    if (mask !== 15) out.push({ key: `found.${mask}`, flat: true });
  }
  switch (t) {
    case Terrain.Rough:
      out.push({ key: `g.rough.${v % ROUGH_VARIANTS}`, tint });
      break;
    case Terrain.Field: {
      const c = w.crop[i];
      out.push({ key: `g.field.${c & 7}.${(c >> 3) & 1}`, tint });
      break;
    }
    case Terrain.Dirt:
      out.push({ key: `g.dirt.${v % DIRT_VARIANTS}` });
      break;
    case Terrain.Paved:
      out.push({ key: `g.paved.${v % PAVED_VARIANTS}` });
      break;
    default:
      out.push({ key: `g.grass.${v % GRASS_VARIANTS}`, tint });
  }

  for (let e = 0; e < 4; e++) {
    if (isWaterOrOut(w, x + EDGE_DX[e], y + EDGE_DY[e], false)) out.push({ key: `o.shore.e${e}` });
  }
  for (let c = 0; c < 4; c++) {
    const e1 = (c + 3) & 3;
    const e2 = c;
    if (
      isWaterOrOut(w, x + CORNER_DX[c], y + CORNER_DY[c], false) &&
      !isWaterOrOut(w, x + EDGE_DX[e1], y + EDGE_DY[e1], false) &&
      !isWaterOrOut(w, x + EDGE_DX[e2], y + EDGE_DY[e2], false)
    ) {
      out.push({ key: `o.shore.c${c}` });
    }
  }

  if (t === Terrain.Field) {
    const fid = w.fieldId[i];
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (!w.inside(nx, ny) || w.fieldId[w.idx(nx, ny)] !== fid) out.push({ key: `o.fence.e${e}` });
    }
  }

  const road = w.road[i];
  const track = w.track[i];
  if (w.obj[i] === Obj.Tunnel) {
    const inward = structureInward(w, x, y);
    out.push({ key: `tunnel.rail.${inward}`, flat: true });
  } else if (w.obj[i] === Obj.BridgeHead) {
    // a rampa e os trilhos fazem parte do objeto da cabeceira
  } else if (w.obj[i] === Obj.Station) {
    out.push({ key: `station.g.${track === 1 << TRACK_X ? 0 : 1}` });
  } else if (w.obj[i] === Obj.RoadStop) {
    const d = w.objData[i];
    out.push({ key: `roadstop.g.${d & 1 ? 'truck' : 'bus'}.${(d >> 1) & 1}` });
  } else if (road && track) {
    out.push({ key: `crossing.${track === 1 << TRACK_X ? 0 : 1}` });
  } else {
    if (road) out.push({ key: `road.${w.roadTown[i] ? 't.' : ''}${road}` });
    if (track) out.push({ key: `rail.${track}` });
  }
  return out;
}

const TREE_GROUPS: [string, number][][] = [
  [
    ['green', 0.38],
    ['dark', 0.22],
    ['lime', 0.18],
    ['pine', 0.12],
    ['orange', 0.05],
    ['yellow', 0.05],
  ],
  [
    ['pine', 0.5],
    ['spruce', 0.35],
    ['dark', 0.15],
  ],
  [
    ['orange', 0.32],
    ['yellow', 0.28],
    ['red', 0.15],
    ['green', 0.15],
    ['lime', 0.1],
  ],
];

function pickWeighted(list: [string, number][], r: number) {
  let acc = 0;
  for (const [k, wgt] of list) {
    acc += wgt;
    if (r <= acc) return k;
  }
  return list[list.length - 1][0];
}

const TREE_SPOTS: [number, number][][] = [
  [],
  [[0.5, 0.5]],
  [
    [0.3, 0.38],
    [0.68, 0.64],
  ],
  [
    [0.28, 0.3],
    [0.72, 0.42],
    [0.42, 0.74],
  ],
  [
    [0.26, 0.26],
    [0.72, 0.3],
    [0.3, 0.72],
    [0.74, 0.74],
  ],
];

export function objectLayers(w: World, x: number, y: number): ObjectLayer[] {
  const i = w.idx(x, y);
  const out = baseObjects(w, x, y);
  // ponte passando por cima: tabuleiro, treliça da frente e pilar
  const bid = w.bridgeAt[i];
  const br = bid >= 0 ? w.bridges[bid] : undefined;
  if (br && !br.removed) {
    const axis = br.dir === 1 || br.dir === 3 ? 0 : 1;
    const deck = (br.base + 1) * HEIGHT_PX;
    const D = x + y + 1;
    out.push({ key: br.kind === 'road' ? `bridge.deck.road.${axis}` : `bridge.deck.${axis}`, u: 0, v: 0, z: deck, depth: D + 0.7 });
    out.push({ key: `bridge.near.${axis}`, u: 0, v: 0, z: deck, depth: D + 0.95 });
    if (!w.track[i] && !w.road[i]) {
      const ground = w.surfaceZ(x + 0.5, y + 0.5);
      const levels = Math.max(1, Math.min(MAX_PILLAR, Math.round(br.base + 1 - ground)));
      out.push({ key: `bridge.pillar.${axis}.${levels}`, u: 0, v: 0, z: deck, depth: D + 0.5 });
    }
  }
  return out;
}

function baseObjects(w: World, x: number, y: number): ObjectLayer[] {
  const i = w.idx(x, y);
  const o = w.obj[i];
  const d = w.objData[i];
  const base = w.tileBase(x, y) * HEIGHT_PX;
  switch (o) {
    case Obj.Trees: {
      const count = Math.min(4, d & 7);
      const group = TREE_GROUPS[(d >> 3) & 3] ?? TREE_GROUPS[0];
      const out: ObjectLayer[] = [];
      const spots = TREE_SPOTS[count];
      for (let k = 0; k < count; k++) {
        const h1 = hash2(x * 7 + k, y * 13 + k * 3, 71);
        const h2 = hash2(x * 11 + k * 5, y * 3 + k, 73);
        const h3 = hash2(x + k * 17, y * 19 + k, 79);
        const u = spots[k][0] + (h1 - 0.5) * 0.16;
        const v = spots[k][1] + (h2 - 0.5) * 0.16;
        const type = pickWeighted(group, h3);
        const size = Math.min(TREE_SIZES.length - 1, Math.floor(hash2(x, y + k * 31, 83) * TREE_SIZES.length));
        const variant = Math.floor(hash2(x + k, y, 89) * TREE_VARIANTS);
        out.push({ key: `tree.${type}.${size}.${variant}`, u, v, z: w.surfaceZ(x + u, y + v) * HEIGHT_PX, depth: x + u + y + v });
      }
      return out;
    }
    case Obj.House:
      return [{ key: `house.${d}`, u: 0, v: 0, z: base, depth: x + y + 1 }];
    case Obj.Industry:
      return [{ key: `ind.${INDUSTRY_TILE_KEYS[d]}`, u: 0, v: 0, z: base, depth: x + y + 1 }];
    case Obj.Station:
      return [{ key: `station.roof.${d}`, u: 0, v: 0, z: base, depth: x + y + 1.35 }];
    case Obj.RoadStop:
      return [{ key: `roadstop.${d & 1 ? 'truck' : 'bus'}.${(d >> 1) & 1}`, u: 0, v: 0, z: base, depth: x + y + 1.3 }];
    case Obj.Depot: {
      const dep = w.depots[d];
      return dep ? [{ key: `depot.${dep.dir}`, u: 0, v: 0, z: base, depth: x + y + 1 }] : [];
    }
    case Obj.Tunnel:
      return [{ key: `tunnel.portal.${structureInward(w, x, y)}`, u: 0, v: 0, z: base, depth: x + y + 1.2 }];
    case Obj.Waypoint: {
      const wp = w.waypoints[d];
      return wp ? [{ key: `waypoint.${wp.axis}`, u: 0, v: 0, z: base, depth: x + y + 1.25 }] : [];
    }
    case Obj.RailDepot: {
      const dep = w.railDepots[d];
      return dep ? [{ key: `raildepot.${dep.dir}`, u: 0, v: 0, z: base, depth: x + y + 1.2 }] : [];
    }
    case Obj.BridgeHead: {
      const br = w.bridges[d];
      return [{ key: `bridge.head.${br?.kind === 'road' ? 'road.' : ''}${structureInward(w, x, y)}`, u: 0, v: 0, z: base, depth: x + y + 0.9 }];
    }
  }
  return [];
}
