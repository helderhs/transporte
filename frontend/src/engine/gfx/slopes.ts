import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { HALF_H, HALF_W, RES } from '../core/constants';
import { HEIGHT_PX } from '../world/World';
import type { SpriteEntry, SpriteRegistry } from './registry';

/**
 * Sprites de chão inclinados, gerados sob demanda a partir dos sprites planos.
 *
 * O losango plano é dividido em dois triângulos (a mesma divisão de World.surfaceZ) e cada um é
 * mapeado por uma transformação afim para a posição com os cantos levantados. Depois cada
 * triângulo recebe um sombreamento conforme a inclinação. Funciona para qualquer camada de chão
 * (grama, costa, plantação, estrada, trilho...), sem desenhar nada à mão.
 *
 * Os resultados vão para páginas de atlas extras (2048x2048), criadas conforme a necessidade.
 */

const PAGE = 2048;
const PAD = 3;
const LIFT = HEIGHT_PX * RES;

interface Page {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  source: CanvasSource;
  x: number;
  y: number;
  shelf: number;
  dirty: boolean;
}

type P2 = [number, number];

/** Resolve a afim que leva o triângulo s no triângulo d: x' = a x + c y + e, y' = b x + d y + f. */
function affine(s: P2[], d: P2[]): [number, number, number, number, number, number] {
  const [[x0, y0], [x1, y1], [x2, y2]] = s;
  const det = x0 * (y1 - y2) - y0 * (x1 - x2) + (x1 * y2 - x2 * y1);
  const solve = (X0: number, X1: number, X2: number) => [
    (X0 * (y1 - y2) + X1 * (y2 - y0) + X2 * (y0 - y1)) / det,
    (X0 * (x2 - x1) + X1 * (x0 - x2) + X2 * (x1 - x0)) / det,
    (X0 * (x1 * y2 - x2 * y1) + X1 * (x2 * y0 - x0 * y2) + X2 * (x0 * y1 - x1 * y0)) / det,
  ];
  const [a, c, e] = solve(d[0][0], d[1][0], d[2][0]);
  const [b, dd, f] = solve(d[0][1], d[1][1], d[2][1]);
  return [a, b, c, dd, e, f];
}

/** Gradiente (dz/du, dz/dv) do plano por três cantos (u, v, h). */
function gradient(p: [number, number, number][]) {
  const [[u0, v0, h0], [u1, v1, h1], [u2, v2, h2]] = p;
  const det = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0);
  const du = ((h1 - h0) * (v2 - v0) - (h2 - h0) * (v1 - v0)) / det;
  const dv = ((u1 - u0) * (h2 - h0) - (u2 - u0) * (h1 - h0)) / det;
  return [du, dv];
}

function expand(tri: P2[], px: number): P2[] {
  const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
  const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
  return tri.map(([x, y]) => {
    const dx = x - cx;
    const dy = y - cy;
    const L = Math.hypot(dx, dy) || 1;
    return [x + (dx / L) * px, y + (dy / L) * px] as P2;
  });
}

// cantos do losango em (u, v) e deslocamento em tela (px lógicos) a partir do canto N
const CORNER_UV: [number, number][] = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const CORNER_OFF: P2[] = [
  [0, 0],
  [HALF_W, HALF_H],
  [0, HALF_H * 2],
  [-HALF_W, HALF_H],
];

export class SlopeSprites {
  private cache = new Map<string, SpriteEntry>();
  private pages: Page[] = [];

  constructor(private reg: SpriteRegistry) {}

  /** Sprite da chave `key` deformado para os cantos relativos `rel` ([N,E,S,W], cada um 0 ou 1). */
  get(key: string, rel: readonly number[]): SpriteEntry {
    const mask = (rel[0] ? 1 : 0) | (rel[1] ? 2 : 0) | (rel[2] ? 4 : 0) | (rel[3] ? 8 : 0);
    if (!mask) return this.reg.get(key);
    const ck = `${key}~${mask}`;
    const hit = this.cache.get(ck);
    if (hit) return hit;
    const entry = this.paint(this.reg.get(key), rel);
    this.cache.set(ck, entry);
    return entry;
  }

  /** Envia para a GPU as páginas alteradas. Chamar depois de um lote de get(). */
  flush() {
    for (const p of this.pages) {
      if (p.dirty) {
        p.source.update();
        p.dirty = false;
      }
    }
  }

  private alloc(w: number, h: number): { page: Page; x: number; y: number } {
    let page = this.pages[this.pages.length - 1];
    const fits = (p: Page) => {
      if (p.x + w + PAD > PAGE) {
        p.x = PAD;
        p.y += p.shelf + PAD;
        p.shelf = 0;
      }
      return p.y + h + PAD <= PAGE;
    };
    if (!page || !fits(page)) {
      const canvas = document.createElement('canvas');
      canvas.width = PAGE;
      canvas.height = PAGE;
      const ctx = canvas.getContext('2d')!;
      const source = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true, scaleMode: 'linear', mipmapFilter: 'linear' });
      page = { canvas, ctx, source, x: PAD, y: PAD, shelf: 0, dirty: true };
      this.pages.push(page);
    }
    const pos = { page, x: page.x, y: page.y };
    page.x += w + PAD;
    page.shelf = Math.max(page.shelf, h);
    page.dirty = true;
    return pos;
  }

  private paint(base: SpriteEntry, rel: readonly number[]): SpriteEntry {
    const tex = base.texture;
    const src = tex.source.resource as HTMLCanvasElement;
    const fr = tex.frame;
    const w = Math.ceil(fr.width);
    const h = Math.ceil(fr.height) + LIFT;
    const { page, x: px, y: py } = this.alloc(w, h);
    const ctx = page.ctx;

    // cantos: origem (no atlas principal) e destino (na página)
    const srcPt = (c: number): P2 => [fr.x + base.ax + CORNER_OFF[c][0] * RES, fr.y + base.ay + CORNER_OFF[c][1] * RES];
    const dstPt = (c: number): P2 => [px + base.ax + CORNER_OFF[c][0] * RES, py + base.ay + LIFT + CORNER_OFF[c][1] * RES - rel[c] * LIFT];

    const tris = rel[0] === rel[2] ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 3], [1, 2, 3]];
    for (const tri of tris) {
      const s = tri.map(srcPt);
      const d = tri.map(dstPt);
      const clip = expand(d, 1.2);
      const [a, b, c, dd, e, f] = affine(s, d);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(clip[0][0], clip[0][1]);
      ctx.lineTo(clip[1][0], clip[1][1]);
      ctx.lineTo(clip[2][0], clip[2][1]);
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(a, b, c, dd, e, f);
      ctx.drawImage(src, fr.x, fr.y, fr.width, fr.height, fr.x, fr.y, fr.width, fr.height);
      ctx.restore();

      // sombreamento quente/frio: encosta ensolarada ganha tom dourado suave, encosta sombreada ganha azul-petróleo
      const [du, dv] = gradient(tri.map((k) => [CORNER_UV[k][0], CORNER_UV[k][1], rel[k]] as [number, number, number]));
      const shade = 0.06 * du - 0.09 * dv;
      if (Math.abs(shade) > 0.005) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(clip[0][0], clip[0][1]);
        ctx.lineTo(clip[1][0], clip[1][1]);
        ctx.lineTo(clip[2][0], clip[2][1]);
        ctx.closePath();
        ctx.clip();
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle =
          shade < 0
            ? `rgba(14, 38, 52, ${Math.min(0.28, -shade * 1.95)})`
            : `rgba(255, 243, 194, ${Math.min(0.2, shade * 1.35)})`;
        ctx.fillRect(px, py, w, h);
        ctx.restore();
      }
    }

    const texture = new Texture({ source: page.source, frame: new Rectangle(px, py, w, h) });
    return { texture, ax: base.ax, ay: base.ay + LIFT, scale: base.scale };
  }
}
