import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { RES } from '../core/constants';
import type { SpriteRegistry } from './registry';

export interface PaintedSprite {
  key: string;
  canvas: HTMLCanvasElement;
  /** âncora em pixels do canvas (já multiplicada por RES) */
  ax: number;
  ay: number;
}

/** Pinta um sprite num canvas próprio. w/h/ax/ay em pixels lógicos (1x). */
export function paint(
  key: string,
  w: number,
  h: number,
  ax: number,
  ay: number,
  fn: (ctx: CanvasRenderingContext2D) => void,
): PaintedSprite {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * RES);
  canvas.height = Math.ceil(h * RES);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(RES, RES);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  fn(ctx);
  return { key, canvas, ax: ax * RES, ay: ay * RES };
}

const PAD = 4;

function nextPow2(v: number) {
  let p = 1;
  while (p < v) p <<= 1;
  return p;
}

/**
 * Empacota todos os sprites num único atlas (uma textura = um draw call para o mapa inteiro).
 */
export function packAtlas(sprites: PaintedSprite[], reg: SpriteRegistry) {
  const sorted = [...sprites].sort((a, b) => b.canvas.height - a.canvas.height);
  const layout = (W: number) => {
    let x = PAD;
    let y = PAD;
    let shelf = 0;
    const pos: { s: PaintedSprite; x: number; y: number }[] = [];
    for (const s of sorted) {
      const w = s.canvas.width;
      const h = s.canvas.height;
      if (x + w + PAD > W) {
        x = PAD;
        y += shelf + PAD;
        shelf = 0;
      }
      pos.push({ s, x, y });
      x += w + PAD;
      shelf = Math.max(shelf, h);
    }
    return { pos, height: y + shelf + PAD };
  };

  let W = 2048;
  let L = layout(W);
  if (L.height > 2048) {
    W = 4096;
    L = layout(W);
  }
  const H = nextPow2(L.height);
  const atlas = document.createElement('canvas');
  atlas.width = W;
  atlas.height = H;
  const ctx = atlas.getContext('2d')!;
  for (const p of L.pos) ctx.drawImage(p.s.canvas, p.x, p.y);

  const source = new CanvasSource({
    resource: atlas,
    autoGenerateMipmaps: true,
    scaleMode: 'linear',
    mipmapFilter: 'linear',
  });
  for (const p of L.pos) {
    const texture = new Texture({
      source,
      frame: new Rectangle(p.x, p.y, p.s.canvas.width, p.s.canvas.height),
    });
    reg.set(p.s.key, { texture, ax: p.s.ax, ay: p.s.ay, scale: 1 / RES });
  }
  return { width: W, height: H, count: sprites.length };
}
