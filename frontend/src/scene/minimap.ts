import { hash2 } from '@engine/core/rng';
import { rgb, shade } from '@engine/core/color';
import { INDUSTRY_TILE_KEYS, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import type { TileBounds } from './dispose';

/** Pixels por tile no canvas-base do minimapa. */
export const MINIMAP_PX = 2;

const CROP_COLORS = [0x8f6b40, 0xdfbe5c, 0x6aa34e, 0xa6bd5e];
const TRACK_COLOR = '#2b1d14';
const ROAD_COLOR = '#d9d2c2';

function groundColor(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.House) return hash2(x, y, 3) < 0.5 ? 0xc65f45 : 0xe0c09a;
  if (o === Obj.Industry) {
    const k = INDUSTRY_TILE_KEYS[w.objData[i]] ?? '';
    return k.startsWith('coal') ? 0x38332f : k.startsWith('power') ? 0xf0cf5c : k.startsWith('farm') ? 0xb98448 : 0xb9584a;
  }
  switch (w.terrain[i]) {
    case Terrain.Water:
      return 0x24618a;
    case Terrain.Field:
      return CROP_COLORS[w.crop[i] & 3];
    case Terrain.Dirt:
      return 0x9e8666;
    case Terrain.Paved:
      return 0xc9c3b6;
  }
  if (o === Obj.Trees) return hash2(x, y, 5) < 0.5 ? 0x3b7040 : 0x468049;
  return w.terrain[i] === Terrain.Rough ? 0x86a05a : 0x72a856;
}

/** Pinta o mapa visto de cima (sem rotação). Com `area`, refaz só aquele retângulo de tiles. */
export function paintMinimap(w: World, canvas: HTMLCanvasElement, area?: TileBounds) {
  const N = w.size;
  const S = MINIMAP_PX;
  if (canvas.width !== N * S) {
    canvas.width = N * S;
    canvas.height = N * S;
    area = undefined;
  }
  const x0 = Math.max(0, (area?.x0 ?? 0) - 1);
  const y0 = Math.max(0, (area?.y0 ?? 0) - 1);
  const x1 = Math.min(N - 1, (area?.x1 ?? N - 1) + 1);
  const y1 = Math.min(N - 1, (area?.y1 ?? N - 1) + 1);
  const ctx = canvas.getContext('2d')!;
  const wpx = (x1 - x0 + 1) * S;
  const img = ctx.createImageData(wpx, (y1 - y0 + 1) * S);
  const lines: { x: number; y: number; rail: boolean }[] = [];

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = w.idx(x, y);
      if (w.track[i]) lines.push({ x, y, rail: true });
      else if (w.road[i]) lines.push({ x, y, rail: false });
      let c = groundColor(w, x, y);
      if (w.terrain[i] !== Terrain.Water) {
        // relevo: mais claro no alto e nas encostas viradas para o noroeste
        const [hN, , hS] = w.terrainCorners(x, y);
        c = shade(c, Math.max(0.7, Math.min(1.28, 0.86 + w.tileBase(x, y) * 0.03 + (hS - hN) * 0.12)));
      }
      const [r, g, b] = rgb(c);
      for (let py = 0; py < S; py++) {
        for (let px = 0; px < S; px++) {
          const k = (((y - y0) * S + py) * wpx + (x - x0) * S + px) * 4;
          img.data[k] = r;
          img.data[k + 1] = g;
          img.data[k + 2] = b;
          img.data[k + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(img, x0 * S, y0 * S);

  // vias por cima; o trilho sai um pouco mais grosso para não sumir com o mapa inteiro no quadro
  for (const l of lines) {
    if (l.rail) continue;
    ctx.fillStyle = ROAD_COLOR;
    ctx.fillRect(l.x * S, l.y * S, S, S);
  }
  ctx.fillStyle = TRACK_COLOR;
  for (const l of lines) if (l.rail) ctx.fillRect(l.x * S - 0.5, l.y * S - 0.5, S + 1, S + 1);
}
