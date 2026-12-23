import { rgb, shade } from '../core/color';
import { hash2 } from '../core/rng';
import { INDUSTRY_TILE_KEYS, Obj, Terrain } from '../world/types';
import type { World } from '../world/World';

const CROP_COLORS = [0x7e5f40, 0xc9af62, 0x6b944f, 0x9db060];

function tileColor(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.Station || o === Obj.RailDepot) return 0xe85a4a;
  if (o === Obj.RoadStop || o === Obj.Depot) return 0xf5c04e;
  if (w.track[i]) return 0x362a20;
  if (w.road[i]) return w.roadTown[i] ? 0xb8b2a6 : 0x8e8a80;
  if (o === Obj.House) return hash2(x, y, 3) < 0.5 ? 0xc26e54 : 0xd6b896;
  if (o === Obj.Industry) {
    const k = INDUSTRY_TILE_KEYS[w.objData[i]] ?? '';
    return k.startsWith('coal') ? 0x45403c : k.startsWith('power') ? 0xe0be54 : 0xcc604d;
  }
  if (o === Obj.Trees) return hash2(x, y, 5) < 0.5 ? 0x356944 : 0x407a4a;
  switch (w.terrain[i]) {
    case Terrain.Water:
      return 0x26658c;
    case Terrain.Field:
      return CROP_COLORS[w.crop[i] & 7] ?? 0x8a7b4a;
    case Terrain.Rough:
      return 0x7e9458;
    case Terrain.Dirt:
      return 0x87765e;
    case Terrain.Paved:
      return 0xb4afa4;
  }
  return hash2(x, y, 7) < 0.5 ? 0x689c54 : 0x6da358;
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
