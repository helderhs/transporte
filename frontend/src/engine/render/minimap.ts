import { rgb, shade } from '../core/color';
import { hash2 } from '../core/rng';
import { INDUSTRY_TILE_KEYS, Obj, Terrain } from '../world/types';
import type { World } from '../world/World';

const CROP_COLORS = [0x6e4c2a, 0xc9ac4a, 0x5a8a32, 0x93a648];

function tileColor(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.Station || o === Obj.RailDepot) return 0xe8463c;
  if (o === Obj.RoadStop || o === Obj.Depot) return 0xf5b942;
  if (w.track[i]) return 0x2a1c12;
  if (w.road[i]) return w.roadTown[i] ? 0x9a968c : 0x7c7a72;
  if (o === Obj.House) return hash2(x, y, 3) < 0.5 ? 0xb4583e : 0xc7a37a;
  if (o === Obj.Industry) {
    const k = INDUSTRY_TILE_KEYS[w.objData[i]] ?? '';
    return k.startsWith('coal') ? 0x3a3532 : k.startsWith('power') ? 0xd6b440 : 0xc24a3a;
  }
  if (o === Obj.Trees) return hash2(x, y, 5) < 0.5 ? 0x2c5e22 : 0x376e28;
  switch (w.terrain[i]) {
    case Terrain.Water:
      return 0x3768b0;
    case Terrain.Field:
      return CROP_COLORS[w.crop[i] & 7] ?? 0x8a7a40;
    case Terrain.Rough:
      return 0x6b8c3c;
    case Terrain.Dirt:
      return 0x7b6a52;
    case Terrain.Paved:
      return 0x9d998e;
  }
  return hash2(x, y, 7) < 0.5 ? 0x5a9634 : 0x5f9c38;
}

/** Desenha o mapa (1 px por tile) num canvas N x N, sem rotação. */
export function renderMinimapBase(w: World, canvas: HTMLCanvasElement) {
  const N = w.size;
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      // relevo: terreno mais alto fica mais claro
      const c = tileColor(w, x, y);
      const [r, g, b] = rgb(w.isWater(x, y) ? c : shade(c, Math.min(1.25, 0.8 + w.tileBase(x, y) * 0.055)));
      const k = (y * N + x) * 4;
      img.data[k] = r;
      img.data[k + 1] = g;
      img.data[k + 2] = b;
      img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
