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
  green: { dark: 0x2d5e48, mid: 0x4b8756, light: 0x8cc272 },
  dark: { dark: 0x234c42, mid: 0x397054, light: 0x6ea872 },
  lime: { dark: 0x416e3f, mid: 0x6ea152, light: 0xb2d478 },
  orange: { dark: 0x7d3f2c, mid: 0xc9743e, light: 0xf2b96c },
  yellow: { dark: 0x826829, mid: 0xd0a944, light: 0xf5df88 },
  red: { dark: 0x6f2d2c, mid: 0xb24a3e, light: 0xe38462 },
  pine: { dark: 0x1d4240, mid: 0x2e6354, light: 0x5c9678, conifer: true },
  spruce: { dark: 0x203a40, mid: 0x31595a, light: 0x5a8c84, conifer: true },
};

export const TREE_TYPES = Object.keys(TREE_PALETTES);
export const TREE_SIZES = [6.8, 8.3, 9.8];

/** Desenha uma árvore de copa redonda estilizada (sombras azuladas e luz solar quente). */
export function drawRoundTree(ctx: CanvasRenderingContext2D, cx: number, by: number, size: number, pal: TreePalette, seed: number, shadow = true) {
  const r = mulberry32(seed);
  if (shadow) {
    // sombra projetada suave em duas camadas (azul-petróleo frio, nunca preto puro)
    ctx.fillStyle = 'rgba(14, 30, 44, 0.16)';
    ctx.beginPath();
    ctx.ellipse(cx + size * 0.48, by + 0.5, size * 1.05, size * 0.44, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(14, 30, 44, 0.18)';
    ctx.beginPath();
    ctx.ellipse(cx + size * 0.3, by + 0.3, size * 0.68, size * 0.3, 0.08, 0, Math.PI * 2);
    ctx.fill();
  }
  // tronco
  ctx.fillStyle = css(0x6b4f3a);
  ctx.fillRect(cx - 1.05, by - size * 1.05, 2.1, size * 1.05);
  ctx.fillStyle = css(0x47362c);
  ctx.fillRect(cx + 0.35, by - size * 1.05, 0.7, size * 1.05);

  const ccy = by - size * 1.58;
  const blobs: [number, number, number][] = [];
  for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2;
    const d = r() * size * 0.48;
    blobs.push([cx + Math.cos(a) * d, ccy + Math.sin(a) * d * 0.74, size * (0.44 + r() * 0.22)]);
  }
  blobs.push([cx, ccy, size * 0.64]);

  // base sombreada sutil (sem contorno preto pesado)
  ctx.fillStyle = css(shade(pal.dark, 0.92), 0.95);
  for (const [x, y, rr] of blobs) {
    ctx.beginPath();
    ctx.arc(x + 0.25, y + 0.45, rr + 0.35, 0, Math.PI * 2);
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
  // degradê global quente (topo/esq) -> frio (base/dir)
  const g = ctx.createLinearGradient(cx - size, ccy - size * 1.1, cx + size, ccy + size);
  g.addColorStop(0, 'rgba(255, 246, 206, 0.32)');
  g.addColorStop(0.5, 'rgba(255, 246, 206, 0)');
  g.addColorStop(1, 'rgba(12, 34, 46, 0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - size * 2, ccy - size * 2, size * 4, size * 4);
  for (const [x, y, rr] of blobs) {
    ctx.fillStyle = css(pal.light, 0.68);
    ctx.beginPath();
    ctx.arc(x - rr * 0.34, y - rr * 0.38, rr * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }
  // pequenos toques de folha orgânica
  for (let k = 0; k < 28; k++) {
    const x = cx + (r() - 0.5) * size * 2;
    const y = ccy + (r() - 0.5) * size * 1.65;
    ctx.fillStyle = css(r() < 0.45 ? pal.dark : pal.light, 0.5);
    ctx.beginPath();
    ctx.arc(x, y, 0.65, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawConifer(ctx: CanvasRenderingContext2D, cx: number, by: number, size: number, pal: TreePalette, seed: number) {
  const r = mulberry32(seed);
  ctx.fillStyle = 'rgba(14, 30, 44, 0.16)';
  ctx.beginPath();
  ctx.ellipse(cx + size * 0.44, by + 0.45, size * 0.88, size * 0.38, 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(14, 30, 44, 0.18)';
  ctx.beginPath();
  ctx.ellipse(cx + size * 0.25, by + 0.25, size * 0.56, size * 0.26, 0.08, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = css(0x5c4230);
  ctx.fillRect(cx - 0.9, by - size * 0.65, 1.8, size * 0.65);

  const layers = 4;
  const top = by - size * 2.75;
  for (let k = layers - 1; k >= 0; k--) {
    const t = (k + 1) / layers;
    const yb = top + (by - size * 0.42 - top) * t;
    const yt = top + (by - top) * (k / layers) * 0.52;
    const hw = size * (0.36 + 0.54 * t) * (0.94 + r() * 0.12);
    const tri = () => {
      ctx.beginPath();
      ctx.moveTo(cx, yt);
      ctx.quadraticCurveTo(cx + hw * 0.55, (yt + yb) * 0.58, cx + hw, yb);
      ctx.quadraticCurveTo(cx, yb + 2.2, cx - hw, yb);
      ctx.quadraticCurveTo(cx - hw * 0.55, (yt + yb) * 0.58, cx, yt);
      ctx.closePath();
    };
    tri();
    ctx.fillStyle = css(pal.mid);
    ctx.fill();
    ctx.save();
    tri();
    ctx.clip();
    const g = ctx.createLinearGradient(cx - hw, yt, cx + hw, yb);
    g.addColorStop(0, css(pal.light, 0.78));
    g.addColorStop(0.48, css(pal.mid, 0));
    g.addColorStop(1, css(pal.dark, 0.72));
    ctx.fillStyle = g;
    ctx.fillRect(cx - hw - 2, yt - 2, hw * 2 + 4, yb - yt + 6);
    // sombra sutil sob a camada de cima
    if (k > 0) {
      ctx.fillStyle = 'rgba(12, 34, 46, 0.22)';
      ctx.fillRect(cx - hw, yt, hw * 2, (yb - yt) * 0.28);
    }
    for (let j = 0; j < 8; j++) {
      ctx.fillStyle = css(r() < 0.5 ? pal.dark : pal.light, 0.48);
      ctx.beginPath();
      ctx.arc(cx + (r() - 0.5) * hw * 1.4, yt + r() * (yb - yt), 0.65, 0, Math.PI * 2);
      ctx.fill();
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
