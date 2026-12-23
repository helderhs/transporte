import { Assets, Rectangle, Texture } from 'pixi.js';
import { VEHICLE_SPRITES } from '../assets/manifest';
import { HOUSES } from '../world/houses';
import { INDUSTRY_TILE_KEYS } from '../world/types';
import { packAtlas, type PaintedSprite } from './atlas';
import { paintCrossingLight, paintDepot, paintHouse, paintIndustryTile, paintRailDepot, paintRoadStop, paintSignal, paintStationRoof, paintWaypoint } from './paintBuildings';
import {
  MAX_PILLAR,
  paintBridgeDeck,
  paintBridgeHead,
  paintBridgeNear,
  paintBridgePillar,
  paintTunnelPortal,
  paintTunnelRail,
} from './paintStructures';
import {
  CROPS,
  paintCrossing,
  paintDirt,
  paintFence,
  paintField,
  paintFoundation,
  paintGrass,
  paintPaved,
  paintRail,
  paintRoad,
  paintRoadStopGround,
  paintRough,
  paintShallowCorner,
  paintShallowEdge,
  paintShoreCorner,
  paintShoreEdge,
  paintStationGround,
  paintWater,
} from './paintTerrain';
import { paintTree, TREE_SIZES, TREE_TYPES } from './paintTrees';
import { paintMissing, paintSmoke, paintSparkle, paintVehicle, VEHICLE_KINDS } from './paintVehicles';
import type { SpriteRegistry } from './registry';

export const GRASS_VARIANTS = 8;
export const ROUGH_VARIANTS = 4;
export const WATER_VARIANTS = 4;
export const WATER_FRAMES = 4;
export const DIRT_VARIANTS = 4;
export const PAVED_VARIANTS = 4;
export const TREE_VARIANTS = 2;

/** Pinta todos os sprites procedurais e empacota num atlas. */
export function buildProceduralSprites(reg: SpriteRegistry) {
  const list: PaintedSprite[] = [];
  for (let i = 0; i < GRASS_VARIANTS; i++) list.push(paintGrass(i));
  for (let i = 0; i < ROUGH_VARIANTS; i++) list.push(paintRough(i));
  for (let v = 0; v < WATER_VARIANTS; v++) for (let f = 0; f < WATER_FRAMES; f++) list.push(paintWater(v, f));
  for (let c = 0; c < CROPS.length; c++) for (let o = 0; o < 2; o++) list.push(paintField(c, o));
  for (let i = 0; i < DIRT_VARIANTS; i++) list.push(paintDirt(i));
  for (let i = 0; i < PAVED_VARIANTS; i++) list.push(paintPaved(i));
  for (let e = 0; e < 4; e++) {
    list.push(paintShoreEdge(e), paintShallowEdge(e), paintFence(e), paintShoreCorner(e), paintShallowCorner(e));
  }
  for (let m = 1; m < 16; m++) list.push(paintRoad(m, false), paintRoad(m, true));
  for (let m = 1; m < 15; m++) list.push(paintFoundation(m));
  for (let bits = 1; bits < 64; bits++) list.push(paintRail(bits));
  for (let a = 0; a < 2; a++) list.push(paintCrossing(a), paintStationGround(a), paintStationRoof(a), paintWaypoint(a));
  for (const kind of ['bus', 'truck'] as const) {
    for (let a = 0; a < 2; a++) list.push(paintRoadStopGround(kind, a), paintRoadStop(kind, a));
  }
  for (let d = 0; d < 4; d++) list.push(paintDepot(d), paintRailDepot(d), paintTunnelRail(d), paintTunnelPortal(d), paintBridgeHead(d), paintBridgeHead(d, 'road'));
  for (let a = 0; a < 2; a++) {
    list.push(paintBridgeDeck(a), paintBridgeDeck(a, 'road'), paintBridgeNear(a));
    for (let n = 1; n <= MAX_PILLAR; n++) list.push(paintBridgePillar(a, n));
  }
  for (const t of ['block', 'entry', 'exit', 'combo', 'path'] as const) list.push(paintSignal(t, 'red'), paintSignal(t, 'green'));
  list.push(paintCrossingLight('off'), paintCrossingLight('a'), paintCrossingLight('b'));
  for (const t of TREE_TYPES) for (let s = 0; s < TREE_SIZES.length; s++) for (let k = 0; k < TREE_VARIANTS; k++) list.push(paintTree(t, s, k));
  for (const h of HOUSES) list.push(paintHouse(h));
  for (const k of INDUSTRY_TILE_KEYS) list.push(paintIndustryTile(k));
  for (const kind of VEHICLE_KINDS) for (let d = 0; d < 8; d++) list.push(paintVehicle(kind, d));
  list.push(paintSmoke(), paintSparkle(), paintMissing());
  return packAtlas(list, reg);
}

/** Substitui sprites procedurais por spritesheets declaradas no manifesto. */
export async function applyManifestOverrides(reg: SpriteRegistry) {
  for (const [kind, src] of Object.entries(VEHICLE_SPRITES)) {
    if (src.type !== 'sheet') continue;
    try {
      const sheet = await Assets.load<Texture>(src.url);
      const frames = src.frames ?? 1;
      for (let d = 0; d < 8; d++) {
        const list = [];
        for (let f = 0; f < frames; f++) {
          const texture = new Texture({
            source: sheet.source,
            frame: new Rectangle(d * src.frameWidth, f * src.frameHeight, src.frameWidth, src.frameHeight),
          });
          list.push({ texture, ax: src.anchorX, ay: src.anchorY, scale: src.scale ?? 1 });
        }
        reg.setFrames(`veh.${kind}.${d}`, list, src.fps ?? 8);
      }
    } catch (err) {
      console.warn(`[sprites] falha ao carregar ${src.url}, usando procedural`, err);
    }
  }
}
