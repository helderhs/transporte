import { css, shade } from '../core/color';
import { mulberry32 } from '../core/rng';
import { paint } from './atlas';

export interface TreePalette {
  dark: number;
  mid: number;
  light: number;
  conifer?: boolean;
}

export const TREE_PALETTES: Record<string, TreePalette> = {
  green: { dark: 0x2f5e1e, mid: 0x4c8a2a, light: 0x7cb840 },
  dark: { dark: 0x22461a, mid: 0x3a6e22, light: 0x5e9c36 },
  lime: { dark: 0x3d6a1c, mid: 0x6a9e2c, light: 0x9ccc4c },
  orange: { dark: 0x7a3a12, mid: 0xc8691e, light: 0xeda544 },
  yellow: { dark: 0x7a6512, mid: 0xc9a326, light: 0xf0d65e },
  red: { dark: 0x6a1e12, mid: 0xa8381f, light: 0xd8683e },
  pine: { dark: 0x1c3a1c, mid: 0x2e5c2a, light: 0x4f8a3e, conifer: true },
  spruce: { dark: 0x1e3328, mid: 0x2f5240, light: 0x4e7c5c, conifer: true },
};

export const TREE_TYPES = Object.keys(TREE_PALETTES);
export const TREE_SIZES = [6.5, 8, 9.5];

/** Desenha uma árvore de copa redonda com a base do tronco em (cx, by). */
export function drawRoundTree(ctx: CanvasRenderingContext2D, cx: number, by: number, size: number, pal: TreePalette, seed: number, shadow = true) {
  const r = mulberry32(seed);
  if (shadow) {
    ctx.fillStyle = 'rgba(16,36,8,0.32)';
    ctx.beginPath();
    ctx.ellipse(cx + size * 0.35, by + 0.3, size * 0.95, size * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = css(0x5b3c22);
  ctx.fillRect(cx - 1, by - size * 1.05, 2.1, size * 1.05);
  ctx.fillStyle = css(0x3a2614);
  ctx.fillRect(cx + 0.5, by - size * 1.05, 0.6, size * 1.05);

  const ccy = by - size * 1.55;
  const blobs: [number, number, number][] = [];
  for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2;
    const d = r() * size * 0.5;
    blobs.push([cx + Math.cos(a) * d, ccy + Math.sin(a) * d * 0.75, size * (0.42 + r() * 0.22)]);
  }
  blobs.push([cx, ccy, size * 0.62]);

  ctx.fillStyle = css(shade(pal.dark, 0.7));
  for (const [x, y, rr] of blobs) {
    ctx.beginPath();
    ctx.arc(x, y, rr + 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = css(pal.mid);
  for (const [x, y, rr] of blobs) {
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.beginPath();
  for (const [x, y, rr] of blobs) {
    ctx.moveTo(x + rr, y);
    ctx.arc(x, y, rr, 0, Math.PI * 2);
  }
  ctx.clip();
  const g = ctx.createLinearGradient(cx - size, ccy - size, cx + size, ccy + size);
  g.addColorStop(0, 'rgba(255,255,220,0.0)');
  g.addColorStop(1, 'rgba(0,10,0,0.38)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - size * 2, ccy - size * 2, size * 4, size * 4);
  for (const [x, y, rr] of blobs) {
    ctx.fillStyle = css(pal.light, 0.75);
    ctx.beginPath();
    ctx.arc(x - rr * 0.32, y - rr * 0.38, rr * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let k = 0; k < 45; k++) {
    const x = cx + (r() - 0.5) * size * 2.2;
    const y = ccy + (r() - 0.5) * size * 1.8;
    ctx.fillStyle = css(r() < 0.5 ? pal.dark : pal.light, 0.7);
    ctx.fillRect(x, y, 0.8, 0.8);
  }
  ctx.restore();
}

export function drawConifer(ctx: CanvasRenderingContext2D, cx: number, by: number, size: number, pal: TreePalette, seed: number) {
  const r = mulberry32(seed);
  ctx.fillStyle = 'rgba(16,36,8,0.32)';
  ctx.beginPath();
  ctx.ellipse(cx + size * 0.35, by + 0.3, size * 0.8, size * 0.35, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = css(0x4e3420);
  ctx.fillRect(cx - 0.9, by - size * 0.6, 1.8, size * 0.6);
  const layers = 4;
  const top = by - size * 2.7;
  for (let k = layers - 1; k >= 0; k--) {
    const t = (k + 1) / layers;
    const yb = top + (by - size * 0.4 - top) * t;
    const yt = top + (by - top) * (k / layers) * 0.55;
    const hw = size * (0.35 + 0.55 * t) * (0.95 + r() * 0.1);
    const tri = () => {
      ctx.beginPath();
      ctx.moveTo(cx, yt);
      ctx.lineTo(cx + hw, yb);
      ctx.quadraticCurveTo(cx, yb + 1.6, cx - hw, yb);
      ctx.closePath();
    };
    tri();
    ctx.strokeStyle = css(shade(pal.dark, 0.7));
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = css(pal.mid);
    ctx.fill();
    ctx.save();
    tri();
    ctx.clip();
    ctx.fillStyle = css(pal.light, 0.7);
    ctx.beginPath();
    ctx.moveTo(cx, yt);
    ctx.lineTo(cx - hw, yb + 2);
    ctx.lineTo(cx - hw * 0.1, yb + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(0,10,0,0.25)';
    ctx.beginPath();
    ctx.moveTo(cx + hw * 0.2, yt + 2);
    ctx.lineTo(cx + hw, yb + 2);
    ctx.lineTo(cx + hw * 0.2, yb + 2);
    ctx.closePath();
    ctx.fill();
    for (let j = 0; j < 12; j++) {
      ctx.fillStyle = css(r() < 0.5 ? pal.dark : pal.light, 0.7);
      ctx.fillRect(cx + (r() - 0.5) * hw * 1.6, yt + r() * (yb - yt), 0.8, 0.8);
    }
    ctx.restore();
  }
}

export function paintTree(type: string, sizeIdx: number, variant: number) {
  const pal = TREE_PALETTES[type];
  const size = TREE_SIZES[sizeIdx];
  const seed = 6000 + TREE_TYPES.indexOf(type) * 100 + sizeIdx * 10 + variant;
  return paint(`tree.${type}.${sizeIdx}.${variant}`, 36, 56, 18, 50, (ctx) => {
    if (pal.conifer) drawConifer(ctx, 18, 50, size, pal, seed);
    else drawRoundTree(ctx, 18, 50, size, pal, seed);
  });
}
