import { cool, css, shade, warm } from '../core/color';
import { HALF_H, HALF_W } from '../core/constants';

export type Pt = [number, number];
export type FaceFn = (s: number, t: number) => Pt;

/** Fatores de luz: face esquerda (normal +v) ensolarada, direita (normal +u) sombreada. */
export const LIGHT_LEFT = 0.94;
export const LIGHT_RIGHT = 0.72;
export const LIGHT_TOP = 1.07;

/**
 * "Caneta" isométrica: projeta coordenadas locais do tile (u, v, z) para o canvas.
 * (u, v) em unidades de tile, z em pixels lógicos. Origem (ox, oy) = canto N do tile.
 */
export class Pen {
  constructor(
    readonly ctx: CanvasRenderingContext2D,
    readonly ox: number,
    readonly oy: number,
  ) {}

  p(u: number, v: number, z = 0): Pt {
    return [this.ox + (u - v) * HALF_W, this.oy + (u + v) * HALF_H - z];
  }

  path(pts: Pt[], close = true) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    if (close) c.closePath();
  }

  fill(pts: Pt[], color: number, alpha = 1) {
    this.path(pts);
    this.ctx.fillStyle = css(color, alpha);
    this.ctx.fill();
  }

  stroke(pts: Pt[], color: number, width = 0.5, alpha = 1, close = true) {
    this.path(pts, close);
    this.ctx.strokeStyle = css(color, alpha);
    this.ctx.lineWidth = width;
    this.ctx.stroke();
  }

  line(a: Pt, b: Pt, color: number, width = 1, alpha = 1) {
    const c = this.ctx;
    c.beginPath();
    c.moveTo(a[0], a[1]);
    c.lineTo(b[0], b[1]);
    c.strokeStyle = css(color, alpha);
    c.lineWidth = width;
    c.stroke();
  }

  /** Retângulo horizontal em (u, v) na altura z. */
  rect(u0: number, v0: number, u1: number, v1: number, z = 0): Pt[] {
    return [this.p(u0, v0, z), this.p(u1, v0, z), this.p(u1, v1, z), this.p(u0, v1, z)];
  }

  /** Face vertical voltada para +v (esquerda na tela). s ao longo de u, t ao longo de z. */
  leftFace(u0: number, u1: number, v: number, z0: number, z1: number): FaceFn {
    return (s, t) => this.p(u0 + (u1 - u0) * s, v, z0 + (z1 - z0) * t);
  }

  /** Face vertical voltada para +u (direita na tela). s ao longo de v, t ao longo de z. */
  rightFace(v0: number, v1: number, u: number, z0: number, z1: number): FaceFn {
    return (s, t) => this.p(u, v0 + (v1 - v0) * s, z0 + (z1 - z0) * t);
  }

  static quad(f: FaceFn, s0: number, t0: number, s1: number, t1: number): Pt[] {
    return [f(s0, t0), f(s1, t0), f(s1, t1), f(s0, t1)];
  }

  /** Caixa alinhada aos eixos com luz quente/fria, oclusão de ambiente na base e quina iluminada. */
  box(
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    z0: number,
    z1: number,
    color: number,
    opt: { top?: number; outline?: boolean; alpha?: number } = {},
  ) {
    const a = opt.alpha ?? 1;
    const L = [this.p(u0, v1, z0), this.p(u1, v1, z0), this.p(u1, v1, z1), this.p(u0, v1, z1)];
    const R = [this.p(u1, v1, z0), this.p(u1, v0, z0), this.p(u1, v0, z1), this.p(u1, v1, z1)];
    const T = this.rect(u0, v0, u1, v1, z1);
    const leftC = warm(shade(color, LIGHT_LEFT), 0.06);
    const rightC = cool(shade(color, LIGHT_RIGHT), 0.14);
    const topC = opt.top ?? warm(shade(color, LIGHT_TOP), 0.08);
    this.fill(L, leftC, a);
    this.fill(R, rightC, a);
    this.fill(T, topC, a);

    // oclusão de ambiente vertical sutil (escurece suavemente a base)
    if (z1 - z0 >= 4 && a >= 0.85) {
      const ctx = this.ctx;
      const aoH = Math.min(9, (z1 - z0) * 0.45);
      const drawAO = (pts: Pt[], basePt: Pt) => {
        ctx.save();
        this.path(pts);
        ctx.clip();
        const g = ctx.createLinearGradient(0, basePt[1], 0, basePt[1] - aoH);
        g.addColorStop(0, 'rgba(14, 26, 44, 0.2)');
        g.addColorStop(1, 'rgba(14, 26, 44, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(basePt[0] - 48, basePt[1] - aoH - 12, 96, aoH + 24);
        ctx.restore();
      };
      drawAO(L, L[1]);
      drawAO(R, R[0]);
    }

    // quina superior iluminada (efeito de maquete / 3D estilizado)
    this.line(T[3], T[2], 0xfff8e4, 0.45, 0.26 * a);
    this.line(L[2], L[1], 0x162436, 0.35, 0.16 * a);

    if (opt.outline !== false) {
      const oc = cool(shade(color, 0.56), 0.25);
      this.stroke(L, oc, 0.32, 0.32 * a);
      this.stroke(R, oc, 0.32, 0.32 * a);
      this.stroke(T, oc, 0.32, 0.28 * a);
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: number, alpha = 1) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = css(color, alpha);
    c.fill();
  }

  circle(cx: number, cy: number, r: number, color: number, alpha = 1) {
    this.ellipse(cx, cy, r, r, color, alpha);
  }
}

/**
 * Cilindro vertical em coordenadas de tela (centro da base em cx, cy).
 */
export function cylinder(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  h: number,
  color: number,
  opt: { top?: number; bands?: { t0: number; t1: number; color: number }[]; outline?: boolean } = {},
) {
  const ry = r / 2;
  const body = () => {
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - h);
    ctx.lineTo(cx - r, cy);
    ctx.ellipse(cx, cy, r, ry, 0, Math.PI, 0, true);
    ctx.lineTo(cx + r, cy - h);
    ctx.ellipse(cx, cy - h, r, ry, 0, 0, Math.PI, false);
    ctx.closePath();
  };
  const grad = (c: number) => {
    const g = ctx.createLinearGradient(cx - r, 0, cx + r, 0);
    g.addColorStop(0, css(warm(shade(c, 0.9), 0.06)));
    g.addColorStop(0.28, css(warm(shade(c, 1.09), 0.1)));
    g.addColorStop(0.75, css(cool(shade(c, 0.72), 0.14)));
    g.addColorStop(1, css(cool(shade(c, 0.58), 0.2)));
    return g;
  };
  body();
  ctx.fillStyle = grad(color);
  ctx.fill();
  if (opt.bands) {
    ctx.save();
    body();
    ctx.clip();
    for (const b of opt.bands) {
      const y0 = cy - h * b.t1;
      const y1 = cy - h * b.t0;
      ctx.beginPath();
      ctx.moveTo(cx - r, y0);
      ctx.ellipse(cx, y0, r, ry, 0, Math.PI, 0, true);
      ctx.lineTo(cx + r, y1);
      ctx.ellipse(cx, y1, r, ry, 0, 0, Math.PI, false);
      ctx.closePath();
      ctx.fillStyle = grad(b.color);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy - h, r, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = css(opt.top ?? shade(color, 1.12));
  ctx.fill();
  if (opt.outline !== false) {
    body();
    ctx.strokeStyle = css(cool(shade(color, 0.5), 0.22), 0.36);
    ctx.lineWidth = 0.38;
    ctx.stroke();
  }
}
