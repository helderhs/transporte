import { css, lighten, mix, shade } from '../core/color';
import { mulberry32 } from '../core/rng';
import type { HouseDef } from '../world/houses';
import { paint, type PaintedSprite } from './atlas';
import { cylinder, LIGHT_LEFT, LIGHT_RIGHT, Pen, type FaceFn } from './iso';
import { drawRoundTree, TREE_PALETTES } from './paintTrees';

type Rand = () => number;

const FLOOR_H: Record<string, number> = { house: 7, townhouse: 7, apartment: 6.5, office: 6, church: 8, park: 0 };

/** Sprite de objeto ocupando um tile; origem = canto N do tile. */
function tileObject(key: string, height: number, fn: (pen: Pen, ctx: CanvasRenderingContext2D) => void): PaintedSprite {
  const H = Math.ceil(height);
  return paint(key, 68, 34 + H, 34, H, (ctx) => fn(new Pen(ctx, 34, H), ctx));
}

function groundShadow(pen: Pen, u0: number, v0: number, u1: number, v1: number, h: number) {
  const sh = Math.min(0.28, h / 78);
  // penumbra azulada suave + núcleo de contato
  pen.fill([pen.p(u1, v0), pen.p(u1 + sh * 1.25, v0 + sh * 0.36), pen.p(u1 + sh * 1.25, v1 + sh * 0.42), pen.p(u1, v1)], 0x13263d, 0.11);
  pen.fill([pen.p(u1, v0), pen.p(u1 + sh * 0.78, v0 + sh * 0.22), pen.p(u1 + sh * 0.78, v1 + sh * 0.26), pen.p(u1, v1)], 0x13263d, 0.14);
  pen.fill([pen.p(u0, v1), pen.p(u1, v1), pen.p(u1 + sh * 1.05, v1 + sh * 0.32), pen.p(u0 + sh * 0.6, v1 + sh * 0.26)], 0x13263d, 0.09);
}

function windowGrid(
  pen: Pen,
  face: FaceFn,
  len: number,
  def: HouseDef,
  wallH: number,
  fh: number,
  light: number,
  r: Rand,
  door: boolean,
) {
  const glass = def.kind === 'office' ? 0x2c4a6e : 0x3c5068;
  if (def.kind === 'office') {
    for (let k = 0; k < def.floors; k++) {
      const t0 = (k * fh + 1.1) / wallH;
      const t1 = ((k + 1) * fh - 0.7) / wallH;
      const q = Pen.quad(face, 0.05, t0, 0.95, t1);
      pen.fill(q, shade(mix(glass, def.wall, 0.25), light));
      const refl = Pen.quad(face, 0.05, t0, 0.35, t1);
      pen.fill(refl, 0xbfd8f0, 0.18);
      const cols = Math.max(3, Math.round(len / 0.1));
      for (let c = 1; c < cols; c++) pen.line(face(0.05 + (0.9 * c) / cols, t0), face(0.05 + (0.9 * c) / cols, t1), shade(def.trim, light * 0.85), 0.35);
    }
    return;
  }
  const spacing = def.kind === 'apartment' ? 0.13 : def.kind === 'townhouse' ? 0.16 : 0.2;
  const cols = Math.max(1, Math.round(len / spacing));
  const ws = Math.min(0.085 / len, 0.55 / cols);
  for (let k = 0; k < def.floors; k++) {
    const base = k * fh + (def.kind === 'house' ? 0.8 : 1.4);
    const t0 = (base + fh * 0.28) / wallH;
    const t1 = (base + fh * 0.76) / wallH;
    for (let c = 0; c < cols; c++) {
      const s = (c + 0.5) / cols;
      if (door && k === 0 && c === Math.floor(cols / 2)) {
        const d = Pen.quad(face, s - ws * 0.7, (k * fh + 0.3) / wallH, s + ws * 0.7, (base + fh * 0.8) / wallH);
        pen.fill(d, shade(0x5a3a22, light));
        continue;
      }
      pen.fill(Pen.quad(face, s - ws * 0.65, t0 - 0.02, s + ws * 0.65, t1 + 0.02), shade(def.trim, light));
      const lit = r() < 0.12;
      pen.fill(Pen.quad(face, s - ws * 0.45, t0, s + ws * 0.45, t1), shade(lit ? 0xe8d48a : glass, light));
      pen.fill(Pen.quad(face, s - ws * 0.45, (t0 + t1) / 2, s - ws * 0.05, t1), 0xd8e8f8, 0.25);
      if (def.kind === 'apartment' && k > 0 && c % 2 === 0) {
        pen.fill(Pen.quad(face, s - ws * 0.9, t0 - 0.03, s + ws * 0.9, t0 + 0.01), shade(0x8a8a88, light));
      }
    }
  }
}

function roof(pen: Pen, def: HouseDef, u0: number, v0: number, u1: number, v1: number, z: number, rh: number) {
  const e = 0.035;
  const c = def.roof;
  const P = (u: number, v: number, zz: number) => pen.p(u, v, zz);
  const edge = shade(c, 0.5);
  switch (def.roofType) {
    case 'flat': {
      pen.fill(pen.rect(u0, v0, u1, v1, z), shade(c, 1.05));
      pen.fill(pen.rect(u0 + 0.035, v0 + 0.035, u1 - 0.035, v1 - 0.035, z), shade(c, 0.86));
      pen.stroke(pen.rect(u0, v0, u1, v1, z), shade(c, 0.5), 0.45);
      break;
    }
    case 'gable-u': {
      const vm = (v0 + v1) / 2;
      const back = [P(u0 - e, v0 - e, z), P(u1 + e, v0 - e, z), P(u1 + e, vm, z + rh), P(u0 - e, vm, z + rh)];
      pen.fill(back, shade(c, 0.72));
      const tri = [P(u1, v0, z), P(u1, v1, z), P(u1, vm, z + rh)];
      pen.fill(tri, shade(def.wall, LIGHT_RIGHT));
      pen.stroke(tri, shade(def.wall, 0.45), 0.4);
      const front = [P(u0 - e, vm, z + rh), P(u1 + e, vm, z + rh), P(u1 + e, v1 + e, z), P(u0 - e, v1 + e, z)];
      pen.fill(front, c);
      for (let k = 1; k < 4; k++) {
        const t = k / 4;
        pen.line(P(u0 - e, vm + (v1 + e - vm) * t, z + rh * (1 - t)), P(u1 + e, vm + (v1 + e - vm) * t, z + rh * (1 - t)), shade(c, 0.78), 0.4);
      }
      pen.stroke(front, edge, 0.45);
      pen.line(P(u0 - e, vm, z + rh), P(u1 + e, vm, z + rh), lighten(c, 0.25), 0.6);
      break;
    }
    case 'gable-v': {
      const um = (u0 + u1) / 2;
      const back = [P(u0 - e, v0 - e, z), P(um, v0 - e, z + rh), P(um, v1 + e, z + rh), P(u0 - e, v1 + e, z)];
      pen.fill(back, shade(c, 0.95));
      const tri = [P(u0, v1, z), P(u1, v1, z), P(um, v1, z + rh)];
      pen.fill(tri, shade(def.wall, LIGHT_LEFT));
      pen.stroke(tri, shade(def.wall, 0.45), 0.4);
      const front = [P(um, v0 - e, z + rh), P(u1 + e, v0 - e, z), P(u1 + e, v1 + e, z), P(um, v1 + e, z + rh)];
      pen.fill(front, shade(c, 0.74));
      for (let k = 1; k < 4; k++) {
        const t = k / 4;
        pen.line(P(um + (u1 + e - um) * t, v0 - e, z + rh * (1 - t)), P(um + (u1 + e - um) * t, v1 + e, z + rh * (1 - t)), shade(c, 0.6), 0.4);
      }
      pen.stroke(front, edge, 0.45);
      pen.line(P(um, v0 - e, z + rh), P(um, v1 + e, z + rh), lighten(c, 0.25), 0.6);
      break;
    }
    case 'hip': {
      const vm = (v0 + v1) / 2;
      const inset = (v1 - v0) * 0.45;
      const R0 = P(u0 + inset, vm, z + rh);
      const R1 = P(u1 - inset, vm, z + rh);
      const A = P(u0 - e, v0 - e, z);
      const B = P(u1 + e, v0 - e, z);
      const C = P(u1 + e, v1 + e, z);
      const D = P(u0 - e, v1 + e, z);
      pen.fill([A, B, R1, R0], shade(c, 0.7));
      pen.fill([A, R0, D], shade(c, 0.85));
      pen.fill([R1, B, C], shade(c, 0.72));
      pen.fill([R0, R1, C, D], c);
      pen.stroke([R0, R1, C, D], edge, 0.45);
      pen.stroke([R1, B, C], edge, 0.45);
      pen.line(R0, R1, lighten(c, 0.25), 0.6);
      break;
    }
  }
}

function paintPark(pen: Pen, ctx: CanvasRenderingContext2D, r: Rand) {
  pen.fill(pen.rect(0.02, 0.02, 0.98, 0.98), 0x6aab3e);
  const path = 0xd8c690;
  pen.fill(pen.rect(0.43, 0, 0.57, 1), path);
  pen.fill(pen.rect(0, 0.43, 1, 0.57), path);
  const [fx, fy] = pen.p(0.5, 0.5);
  cylinder(ctx, fx, fy + 1, 7, 2.5, 0xb4b0a6, { top: 0x5d93d6 });
  cylinder(ctx, fx, fy - 1, 1.2, 4, 0xc8c4ba);
  pen.circle(fx, fy - 6, 1.6, 0xd8ecff, 0.8);
  for (const [u, v] of [
    [0.2, 0.2],
    [0.8, 0.22],
    [0.22, 0.8],
    [0.78, 0.8],
  ] as const) {
    const [x, y] = pen.p(u, v);
    drawRoundTree(ctx, x, y, 5.5 + r() * 1.5, r() < 0.5 ? TREE_PALETTES.green : TREE_PALETTES.lime, Math.floor(r() * 1e6));
  }
  for (const [u, v] of [
    [0.62, 0.36],
    [0.36, 0.62],
  ] as const) {
    const [x, y] = pen.p(u, v);
    ctx.fillStyle = css(0x6b4a2c);
    ctx.fillRect(x - 2, y - 1.5, 4, 1.2);
  }
}

function paintChurch(pen: Pen, def: HouseDef) {
  const body = { u0: 0.3, v0: 0.22, u1: 0.86, v1: 0.72 };
  groundShadow(pen, body.u0, body.v0, body.u1, body.v1, 20);
  const wallH = 15;
  pen.box(body.u0, body.v0, body.u1, body.v1, 0, wallH, def.wall);
  const lf = pen.leftFace(body.u0, body.u1, body.v1, 0, wallH);
  const rf = pen.rightFace(body.v0, body.v1, body.u1, 0, wallH);
  for (let c = 0; c < 3; c++) {
    const s = 0.2 + c * 0.3;
    pen.fill(Pen.quad(lf, s - 0.05, 0.25, s + 0.05, 0.8), shade(0x3a4a66, LIGHT_LEFT));
  }
  pen.fill(Pen.quad(rf, 0.4, 0.3, 0.6, 0.8), shade(0x3a4a66, LIGHT_RIGHT));
  roof(pen, def, body.u0, body.v0, body.u1, body.v1, wallH, 12);
  // torre na frente
  const t = { u0: 0.12, v0: 0.62, u1: 0.34, v1: 0.84 };
  const th = 34;
  pen.box(t.u0, t.v0, t.u1, t.v1, 0, th, def.wall);
  const tl = pen.leftFace(t.u0, t.u1, t.v1, 0, th);
  pen.fill(Pen.quad(tl, 0.3, 0.05, 0.7, 0.3), shade(0x5a3a22, LIGHT_LEFT));
  pen.fill(Pen.quad(tl, 0.35, 0.6, 0.65, 0.82), shade(0x2a3446, LIGHT_LEFT));
  const [cx, cy] = tl(0.5, 0.47);
  pen.circle(cx, cy, 1.6, 0xf4f0e0);
  pen.line([cx, cy], [cx, cy - 1.2], 0x222222, 0.4);
  const apex = pen.p((t.u0 + t.u1) / 2, (t.v0 + t.v1) / 2, th + 16);
  pen.fill([pen.p(t.u1, t.v0, th), pen.p(t.u1, t.v1, th), apex], shade(0x4a5a6a, LIGHT_RIGHT));
  pen.fill([pen.p(t.u0, t.v1, th), pen.p(t.u1, t.v1, th), apex], shade(0x4a5a6a, LIGHT_LEFT));
  pen.line(apex, [apex[0], apex[1] - 3], 0xd8b84a, 0.6);
  pen.line([apex[0] - 1.2, apex[1] - 2], [apex[0] + 1.2, apex[1] - 2], 0xd8b84a, 0.6);
}

export function paintHouse(def: HouseDef): PaintedSprite {
  const fh = FLOOR_H[def.kind];
  const wallH = def.floors * fh + (def.kind === 'house' ? 1.5 : 2.5);
  const roofH = def.roofType === 'flat' ? 0 : def.roofType === 'hip' ? 8 : 10;
  const extra = def.kind === 'church' ? 56 : def.kind === 'park' ? 22 : 10;
  return tileObject(`house.${def.id}`, wallH + roofH + extra, (pen, ctx) => {
    const r = mulberry32(5000 + def.id * 31);
    if (def.kind === 'park') return paintPark(pen, ctx, r);
    if (def.kind === 'church') return paintChurch(pen, def);

    const i = def.inset;
    const u0 = i;
    const v0 = i;
    const u1 = 1 - i;
    const v1 = 1 - i;

    if (def.kind === 'house') {
      // jardim: arbustos e caminho
      pen.fill(pen.rect(0.46, v1, 0.56, 0.98), 0xcbbf9a);
      for (const [u, v] of [
        [0.14, 0.9],
        [0.88, 0.14],
        [0.88, 0.88],
      ] as const) {
        const [x, y] = pen.p(u, v);
        pen.circle(x, y - 1.2, 2.2, 0x2f5a1e);
        pen.circle(x - 0.5, y - 1.8, 1.4, 0x4f8a2e);
      }
    }
    groundShadow(pen, u0, v0, u1, v1, wallH + roofH);
    pen.box(u0, v0, u1, v1, 0, wallH, def.wall);
    if (def.kind === 'apartment' || def.kind === 'office') {
      // faixa do térreo
      pen.fill(Pen.quad(pen.leftFace(u0, u1, v1, 0, wallH), 0, 0, 1, 2.5 / wallH), shade(shade(def.wall, 0.7), LIGHT_LEFT));
      pen.fill(Pen.quad(pen.rightFace(v0, v1, u1, 0, wallH), 0, 0, 1, 2.5 / wallH), shade(shade(def.wall, 0.7), LIGHT_RIGHT));
    }
    windowGrid(pen, pen.leftFace(u0, u1, v1, 0, wallH), u1 - u0, def, wallH, fh, LIGHT_LEFT, r, def.kind !== 'office');
    windowGrid(pen, pen.rightFace(v0, v1, u1, 0, wallH), v1 - v0, def, wallH, fh, LIGHT_RIGHT, r, false);
    roof(pen, def, u0, v0, u1, v1, wallH, roofH);

    if (def.roofType === 'flat') {
      const z = wallH;
      if (def.kind === 'office') {
        pen.box(u0 + 0.12, v0 + 0.12, u0 + 0.36, v0 + 0.32, z, z + 5, 0x9a9da2);
        const [ax, ay] = pen.p(u1 - 0.15, v0 + 0.15, z);
        pen.line([ax, ay], [ax, ay - 12], 0x55585c, 0.5);
        pen.circle(ax, ay - 12, 0.7, 0xe04030);
      } else {
        pen.box(u0 + 0.1, v0 + 0.1, u0 + 0.26, v0 + 0.22, z, z + 3, 0xa8a6a0);
        pen.box(u1 - 0.24, v1 - 0.22, u1 - 0.1, v1 - 0.1, z, z + 2.5, 0x8c8f94);
      }
    } else if (def.kind === 'house' && r() < 0.8) {
      const cu = u0 + 0.12;
      const cv = v0 + 0.12;
      pen.box(cu, cv, cu + 0.07, cv + 0.07, wallH + roofH * 0.3, wallH + roofH + 2, 0x8a4a38);
    }
  });
}

// ---------------------------------------------------------------- indústrias

function heap(pen: Pen, ctx: CanvasRenderingContext2D, u: number, v: number, rad: number, h: number, color: number, r: Rand) {
  const [x, y] = pen.p(u, v);
  pen.ellipse(x + 2, y + 1, rad * 1.1, rad * 0.5, 0x000000, 0.25);
  ctx.beginPath();
  ctx.moveTo(x - rad, y);
  ctx.quadraticCurveTo(x - rad * 0.4, y - h * 1.1, x, y - h);
  ctx.quadraticCurveTo(x + rad * 0.4, y - h * 1.1, x + rad, y);
  ctx.ellipse(x, y, rad, rad * 0.45, 0, 0, Math.PI, false);
  ctx.closePath();
  const g = ctx.createLinearGradient(x - rad, y - h, x + rad, y);
  g.addColorStop(0, css(lighten(color, 0.25)));
  g.addColorStop(1, css(shade(color, 0.6)));
  ctx.fillStyle = g;
  ctx.fill();
  for (let k = 0; k < 30; k++) {
    const px = x + (r() - 0.5) * rad * 1.6;
    const py = y - r() * h * 0.8;
    ctx.fillStyle = css(r() < 0.5 ? lighten(color, 0.35) : shade(color, 0.5), 0.8);
    ctx.fillRect(px, py, 0.8, 0.8);
  }
}

function lattice(pen: Pen, a: [number, number], b: [number, number], h: number, color: number) {
  // torre treliçada entre dois pés
  const steps = 6;
  for (let k = 0; k < steps; k++) {
    const z0 = (h * k) / steps;
    const z1 = (h * (k + 1)) / steps;
    const s0 = 1 - (k / steps) * 0.45;
    const s1 = 1 - ((k + 1) / steps) * 0.45;
    const cu = (a[0] + b[0]) / 2;
    const cv = (a[1] + b[1]) / 2;
    const A0 = pen.p(cu + (a[0] - cu) * s0, cv + (a[1] - cv) * s0, z0);
    const B0 = pen.p(cu + (b[0] - cu) * s0, cv + (b[1] - cv) * s0, z0);
    const A1 = pen.p(cu + (a[0] - cu) * s1, cv + (a[1] - cv) * s1, z1);
    const B1 = pen.p(cu + (b[0] - cu) * s1, cv + (b[1] - cv) * s1, z1);
    pen.line(A0, A1, color, 1);
    pen.line(B0, B1, color, 1);
    pen.line(A0, B1, color, 0.45);
    pen.line(B0, A1, color, 0.45);
    pen.line(A1, B1, color, 0.5);
  }
}

const INDUSTRY_PAINTERS: Record<string, { h: number; draw: (pen: Pen, ctx: CanvasRenderingContext2D, r: Rand) => void }> = {
  coal_tower: {
    h: 64,
    draw: (pen, ctx) => {
      pen.box(0.15, 0.45, 0.6, 0.85, 0, 12, 0x8c4a34);
      pen.box(0.1, 0.4, 0.65, 0.9, 12, 13.5, 0x4a4f55);
      lattice(pen, [0.45, 0.2], [0.85, 0.2], 46, 0x5a2e22);
      lattice(pen, [0.45, 0.55], [0.85, 0.55], 46, 0x6e3a2a);
      const [wx, wy] = pen.p(0.65, 0.38, 48);
      ctx.strokeStyle = css(0x2b2b2b);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(wx, wy, 4.5, 4.5, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 0.4;
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI;
        ctx.beginPath();
        ctx.moveTo(wx + Math.cos(a) * 4.5, wy + Math.sin(a) * 4.5);
        ctx.lineTo(wx - Math.cos(a) * 4.5, wy - Math.sin(a) * 4.5);
        ctx.stroke();
      }
      pen.line([wx, wy], pen.p(0.4, 0.62, 13), 0x222222, 0.4);
    },
  },
  coal_building: {
    h: 34,
    draw: (pen) => {
      const def = { roof: 0x4d5258, wall: 0x9c5038, roofType: 'gable-u' } as HouseDef;
      groundShadow(pen, 0.12, 0.18, 0.88, 0.82, 20);
      pen.box(0.12, 0.18, 0.88, 0.82, 0, 17, def.wall);
      const lf = pen.leftFace(0.12, 0.88, 0.82, 0, 17);
      for (let c = 0; c < 4; c++) pen.fill(Pen.quad(lf, 0.12 + c * 0.22, 0.4, 0.22 + c * 0.22, 0.8), shade(0x2c3440, LIGHT_LEFT));
      pen.fill(Pen.quad(lf, 0.02, 0, 0.12, 0.6), shade(0x3a2a20, LIGHT_LEFT));
      roof(pen, def, 0.12, 0.18, 0.88, 0.82, 17, 9);
    },
  },
  coal_shed: {
    h: 30,
    draw: (pen) => {
      pen.box(0.1, 0.25, 0.75, 0.75, 0, 12, 0x7d7d76);
      pen.fill(pen.rect(0.06, 0.21, 0.79, 0.79, 12), 0x5a5e62);
      for (let k = 1; k < 7; k++) {
        const u = 0.06 + (0.73 * k) / 7;
        pen.line(pen.p(u, 0.21, 12), pen.p(u, 0.79, 12), 0x474a4e, 0.4);
      }
      // esteira
      const a = pen.p(0.7, 0.5, 10);
      const b = pen.p(1.05, 0.15, 22);
      pen.line(a, b, 0x2a2a2a, 3);
      pen.line(a, b, 0x6a6a6a, 1.2);
    },
  },
  coal_heap: {
    h: 24,
    draw: (pen, ctx, r) => {
      heap(pen, ctx, 0.38, 0.4, 13, 11, 0x2a2826, r);
      heap(pen, ctx, 0.66, 0.68, 10, 8, 0x232120, r);
    },
  },
  coal_yard: {
    h: 22,
    draw: (pen, ctx, r) => {
      heap(pen, ctx, 0.3, 0.7, 6, 4, 0x2a2826, r);
      pen.box(0.55, 0.25, 0.8, 0.45, 0, 5, 0x7a5a32);
      pen.box(0.6, 0.55, 0.72, 0.68, 0, 4, 0x8a3a2a);
      const a = pen.p(0.05, 0.15);
      const b = pen.p(0.95, 0.15);
      pen.line(a, b, 0x5a4a3a, 1.2);
    },
  },
  power_hall: {
    h: 44,
    draw: (pen) => {
      groundShadow(pen, 0.05, 0.08, 0.95, 0.92, 30);
      pen.box(0.05, 0.08, 0.95, 0.92, 0, 26, 0xbcae94);
      const lf = pen.leftFace(0.05, 0.95, 0.92, 0, 26);
      const rf = pen.rightFace(0.08, 0.92, 0.95, 0, 26);
      for (const t of [0.3, 0.62]) {
        pen.fill(Pen.quad(lf, 0.05, t, 0.95, t + 0.16), shade(0x3d5068, LIGHT_LEFT));
        pen.fill(Pen.quad(rf, 0.05, t, 0.95, t + 0.16), shade(0x3d5068, LIGHT_RIGHT));
      }
      pen.fill(pen.rect(0.05, 0.08, 0.95, 0.92, 26), 0x8a8780);
      pen.box(0.3, 0.3, 0.6, 0.55, 26, 30, 0x9a978f);
    },
  },
  power_chimney: {
    h: 92,
    draw: (pen, ctx) => {
      pen.box(0.2, 0.3, 0.85, 0.8, 0, 8, 0x8a8478);
      const bands = [
        { t0: 0.88, t1: 1, color: 0xc0392b },
        { t0: 0.72, t1: 0.79, color: 0xc0392b },
      ];
      for (const [u, v] of [
        [0.4, 0.45],
        [0.68, 0.6],
      ] as const) {
        const [x, y] = pen.p(u, v, 6);
        cylinder(ctx, x, y, 4, 72, 0xe0dcd2, { bands, top: 0x2a2a2a });
      }
    },
  },
  power_cooling: {
    h: 64,
    draw: (pen, ctx) => {
      const [cx, cy] = pen.p(0.5, 0.5);
      const h = 48;
      const rb = 22;
      const rt = 15;
      const rr = (t: number) => rb + (rt - rb) * t - Math.sin(Math.PI * t * 0.85) * 5;
      pen.ellipse(cx + 6, cy + 2, rb * 1.1, rb * 0.5, 0x000000, 0.22);
      ctx.beginPath();
      const steps = 16;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const x = cx - rr(t);
        const y = cy - t * h;
        if (k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.ellipse(cx, cy - h, rt, rt / 2, 0, Math.PI, 0, true);
      for (let k = steps; k >= 0; k--) {
        const t = k / steps;
        ctx.lineTo(cx + rr(t), cy - t * h);
      }
      ctx.ellipse(cx, cy, rb, rb / 2, 0, 0, Math.PI, false);
      ctx.closePath();
      const g = ctx.createLinearGradient(cx - rb, 0, cx + rb, 0);
      g.addColorStop(0, css(0xb8b2a6));
      g.addColorStop(0.32, css(0xd6d0c4));
      g.addColorStop(1, css(0x8a857c));
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = css(0x6a665e, 0.8);
      ctx.lineWidth = 0.45;
      ctx.stroke();
      pen.ellipse(cx, cy - h, rt, rt / 2, 0x4a4844);
      pen.ellipse(cx, cy - h + 1, rt - 1.5, rt / 2 - 1, 0x2a2826);
      ctx.strokeStyle = css(0xc8c2b6);
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.ellipse(cx, cy - h, rt, rt / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    },
  },
  power_transformer: {
    h: 40,
    draw: (pen) => {
      for (const [u, v] of [
        [0.3, 0.35],
        [0.65, 0.35],
        [0.3, 0.7],
        [0.65, 0.7],
      ] as const) {
        pen.box(u - 0.08, v - 0.06, u + 0.08, v + 0.06, 0, 6, 0x6e7a6c);
        pen.box(u - 0.03, v - 0.03, u + 0.03, v + 0.03, 6, 9, 0xb07a40);
      }
      lattice(pen, [0.1, 0.1], [0.2, 0.9], 26, 0x5c5f63);
      lattice(pen, [0.9, 0.1], [0.8, 0.9], 26, 0x5c5f63);
      pen.line(pen.p(0.15, 0.5, 26), pen.p(0.85, 0.5, 26), 0x222222, 0.4);
    },
  },
  power_yard: {
    h: 20,
    draw: (pen) => {
      pen.box(0.2, 0.25, 0.55, 0.6, 0, 7, 0x2f6aa0);
      pen.box(0.6, 0.55, 0.85, 0.8, 0, 5, 0xa0a39e);
    },
  },
  farm_house: {
    h: 34,
    draw: (pen, ctx, r) => {
      const def = { kind: 'house', floors: 2, wall: 0xf2ece0, trim: 0xffffff, roof: 0xa8402c, roofType: 'gable-v', inset: 0.22 } as HouseDef;
      groundShadow(pen, 0.22, 0.22, 0.78, 0.78, 20);
      pen.box(0.22, 0.22, 0.78, 0.78, 0, 15, def.wall);
      windowGrid(pen, pen.leftFace(0.22, 0.78, 0.78, 0, 15), 0.56, def, 15, 7, LIGHT_LEFT, r, true);
      windowGrid(pen, pen.rightFace(0.22, 0.78, 0.78, 0, 15), 0.56, def, 15, 7, LIGHT_RIGHT, r, false);
      roof(pen, def, 0.22, 0.22, 0.78, 0.78, 15, 10);
      const [x, y] = pen.p(0.12, 0.85);
      drawRoundTree(ctx, x, y, 6, TREE_PALETTES.green, 777);
    },
  },
  farm_barn: {
    h: 36,
    draw: (pen) => {
      const def = { wall: 0xa83224, roof: 0x4d4440, roofType: 'gable-u' } as HouseDef;
      groundShadow(pen, 0.12, 0.2, 0.88, 0.8, 22);
      pen.box(0.12, 0.2, 0.88, 0.8, 0, 14, def.wall);
      const lf = pen.leftFace(0.12, 0.88, 0.8, 0, 14);
      pen.fill(Pen.quad(lf, 0.35, 0, 0.65, 0.75), shade(0x6e2018, LIGHT_LEFT));
      pen.stroke(Pen.quad(lf, 0.35, 0, 0.65, 0.75), 0xf4f0e6, 0.6);
      pen.line(lf(0.35, 0), lf(0.65, 0.75), 0xf4f0e6, 0.5);
      pen.line(lf(0.65, 0), lf(0.35, 0.75), 0xf4f0e6, 0.5);
      roof(pen, def, 0.12, 0.2, 0.88, 0.8, 14, 12);
    },
  },
  farm_silo: {
    h: 52,
    draw: (pen, ctx) => {
      pen.box(0.45, 0.2, 0.85, 0.55, 0, 8, 0xb8a888);
      for (const [u, v] of [
        [0.35, 0.5],
        [0.62, 0.72],
      ] as const) {
        const [x, y] = pen.p(u, v);
        cylinder(ctx, x, y, 6, 30, 0xb8bcc0, { top: 0x9a9ea2, bands: [0.25, 0.5, 0.75].map((t) => ({ t0: t, t1: t + 0.02, color: 0x8a8e92 })) });
        ctx.beginPath();
        ctx.ellipse(x, y - 30, 6, 6, 0, Math.PI, 0);
        ctx.fillStyle = css(0xd0d4d8);
        ctx.fill();
      }
    },
  },
  farm_yard: {
    h: 18,
    draw: (pen, ctx) => {
      for (const [u, v] of [
        [0.3, 0.3],
        [0.42, 0.36],
        [0.36, 0.48],
        [0.7, 0.7],
      ] as const) {
        const [x, y] = pen.p(u, v);
        cylinder(ctx, x, y, 2.6, 3.4, 0xd8b64a, { top: 0xe8cc6a });
      }
      // trator
      pen.box(0.6, 0.25, 0.78, 0.38, 0, 4, 0x2f8a3a);
      pen.box(0.6, 0.25, 0.68, 0.38, 4, 7, 0x2f8a3a);
    },
  },
};

/** Galpão de fábrica com telhado em "dente de serra". */
function sawtoothHall(pen: Pen, wall: number, roofC: number) {
  const u0 = 0.06;
  const v0 = 0.1;
  const u1 = 0.94;
  const v1 = 0.9;
  const h = 15;
  groundShadow(pen, u0, v0, u1, v1, 24);
  pen.box(u0, v0, u1, v1, 0, h, wall);
  const lf = pen.leftFace(u0, u1, v1, 0, h);
  for (let c = 0; c < 5; c++) pen.fill(Pen.quad(lf, 0.06 + c * 0.19, 0.35, 0.18 + c * 0.19, 0.8), shade(0x34404e, LIGHT_LEFT));
  const rf = pen.rightFace(v0, v1, u1, 0, h);
  pen.fill(Pen.quad(rf, 0.35, 0, 0.65, 0.7), shade(0x3a3a38, LIGHT_RIGHT));
  // dentes ao longo de u: face vertical de vidro + água inclinada
  const n = 4;
  for (let k = 0; k < n; k++) {
    const a0 = u0 + ((u1 - u0) * k) / n;
    const a1 = u0 + ((u1 - u0) * (k + 1)) / n;
    const slope = [pen.p(a0, v0, h + 7), pen.p(a1, v0, h), pen.p(a1, v1, h), pen.p(a0, v1, h + 7)];
    pen.fill(slope, shade(roofC, 0.95));
    pen.stroke(slope, shade(roofC, 0.5), 0.4);
    const glass = [pen.p(a0, v0, h), pen.p(a0, v0, h + 7), pen.p(a0, v1, h + 7), pen.p(a0, v1, h)];
    if (k > 0) {
      pen.fill(glass, 0x9cb4cc, 0.9);
      pen.stroke(glass, 0x4a5a6c, 0.35);
    }
  }
  pen.fill([pen.p(u0, v1, h), pen.p(u0, v1, h + 7), pen.p(u0 + (u1 - u0) / n, v1, h)], shade(wall, LIGHT_LEFT));
}

const FACTORY_PAINTERS: Record<string, { h: number; draw: (pen: Pen, ctx: CanvasRenderingContext2D, r: Rand) => void }> = {
  factory_hall: { h: 36, draw: (pen) => sawtoothHall(pen, 0xa65a3e, 0x6f7378) },
  factory_chimney: {
    h: 84,
    draw: (pen, ctx) => {
      pen.box(0.15, 0.2, 0.85, 0.8, 0, 12, 0x9c5038);
      pen.fill(pen.rect(0.15, 0.2, 0.85, 0.8, 12), 0x5a5e62);
      const [x, y] = pen.p(0.55, 0.45, 12);
      cylinder(ctx, x, y, 4.5, 58, 0x9a4632, { top: 0x2a2a2a, bands: [{ t0: 0.9, t1: 1, color: 0x6a2e22 }] });
    },
  },
  factory_store: {
    h: 34,
    draw: (pen) => {
      groundShadow(pen, 0.12, 0.18, 0.88, 0.82, 20);
      pen.box(0.12, 0.18, 0.88, 0.82, 0, 13, 0xbfb4a0);
      const lf = pen.leftFace(0.12, 0.88, 0.82, 0, 13);
      for (const s of [0.25, 0.5, 0.75]) {
        pen.fill(Pen.quad(lf, s - 0.09, 0, s + 0.09, 0.72), shade(0x6f4b2c, LIGHT_LEFT));
        pen.line(lf(s, 0), lf(s, 0.72), shade(0x4e3420, LIGHT_LEFT), 0.4);
      }
      const def = { roof: 0x7a3c2c, wall: 0xbfb4a0, roofType: 'gable-u' } as HouseDef;
      roof(pen, def, 0.12, 0.18, 0.88, 0.82, 13, 7);
    },
  },
  factory_office: {
    h: 30,
    draw: (pen, _ctx, r) => {
      const def = { kind: 'apartment', floors: 2, wall: 0xd8cdb8, trim: 0xf4efe4, roof: 0x6b6e72, roofType: 'flat', inset: 0.2 } as HouseDef;
      groundShadow(pen, 0.2, 0.2, 0.8, 0.8, 16);
      pen.box(0.2, 0.2, 0.8, 0.8, 0, 14, def.wall);
      windowGrid(pen, pen.leftFace(0.2, 0.8, 0.8, 0, 14), 0.6, def, 14, 6.5, LIGHT_LEFT, r, true);
      windowGrid(pen, pen.rightFace(0.2, 0.8, 0.8, 0, 14), 0.6, def, 14, 6.5, LIGHT_RIGHT, r, false);
      roof(pen, def, 0.2, 0.2, 0.8, 0.8, 14, 0);
    },
  },
  factory_yard: {
    h: 22,
    draw: (pen) => {
      for (const [u, v, c] of [
        [0.25, 0.3, 0x8a6a40],
        [0.4, 0.3, 0x9a7a48],
        [0.25, 0.48, 0x7a5a36],
        [0.65, 0.6, 0x8a6a40],
        [0.72, 0.4, 0x2e62a8],
      ] as const) {
        pen.box(u - 0.06, v - 0.06, u + 0.06, v + 0.06, 0, 5, c);
      }
      // caminhão parado
      pen.box(0.45, 0.68, 0.7, 0.8, 0, 6, 0xdcd6c8);
      pen.box(0.7, 0.68, 0.8, 0.8, 0, 5, 0x2e62a8);
    },
  },
};

export function paintIndustryTile(key: string): PaintedSprite {
  if (FACTORY_PAINTERS[key]) {
    const p = FACTORY_PAINTERS[key];
    const r = mulberry32(9100 + key.length * 13);
    return tileObject(`ind.${key}`, p.h, (pen, ctx) => p.draw(pen, ctx, r));
  }
  const p = INDUSTRY_PAINTERS[key];
  const r = mulberry32(8000 + key.length * 97 + key.charCodeAt(key.length - 1));
  return tileObject(`ind.${key}`, p.h, (pen, ctx) => p.draw(pen, ctx, r));
}

// ---------------------------------------------------------------- rodovia

const COMPANY = 0xf5b942;
const COMPANY_DARK = 0x1d3b6a;

/** Ponto de ônibus (abrigos dos dois lados) ou terminal de carga (galpões + pórtico). */
export function paintRoadStop(kind: 'bus' | 'truck', axis: number): PaintedSprite {
  return tileObject(`roadstop.${kind}.${axis}`, kind === 'truck' ? 30 : 22, (pen, ctx) => {
    // (a ao longo da rua, b atravessando)
    const box = (a0: number, b0: number, a1: number, b1: number, z0: number, z1: number, color: number, opt?: { top?: number; alpha?: number }) =>
      axis === 0 ? pen.box(a0, b0, a1, b1, z0, z1, color, opt) : pen.box(b0, a0, b1, a1, z0, z1, color, opt);
    const P = (a: number, b: number, z: number) => (axis === 0 ? pen.p(a, b, z) : pen.p(b, a, z));

    if (kind === 'bus') {
      for (const side of [0, 1]) {
        const b0 = side === 0 ? 0.04 : 0.83;
        const b1 = b0 + 0.13;
        // postes
        for (const a of [0.32, 0.68]) for (const b of [b0 + 0.02, b1 - 0.02]) pen.line(P(a, b, 0), P(a, b, 9), 0x3c434c, 0.7);
        // vidro do fundo
        const back = side === 0 ? b0 + 0.01 : b1 - 0.01;
        pen.fill([P(0.32, back, 1), P(0.68, back, 1), P(0.68, back, 8.5), P(0.32, back, 8.5)], 0xa8c8e6, 0.55);
        // banco
        box(0.38, b0 + 0.03, 0.62, b1 - 0.03, 1.5, 2.6, 0x6b4a2c, { alpha: 1 });
        // cobertura
        box(0.29, b0 - 0.01, 0.71, b1 + 0.01, 9, 10, COMPANY);
        // placa de ônibus
        const a = 0.2;
        const b = side === 0 ? b1 - 0.02 : b0 + 0.02;
        pen.line(P(a, b, 0), P(a, b, 12), 0x50565e, 0.6);
        const [sx, sy] = P(a, b, 12.5);
        pen.circle(sx, sy, 2.2, COMPANY);
        pen.circle(sx, sy, 1.1, COMPANY_DARK);
      }
    } else {
      // galpões laterais
      for (const side of [0, 1]) {
        const b0 = side === 0 ? 0.0 : 0.84;
        const b1 = b0 + 0.16;
        box(0.1, b0, 0.9, b1, 0, 10, 0xb9b2a4, { top: 0x6e747c });
        const f = axis === 0 ? pen.leftFace(0.1, 0.9, b1, 0, 10) : pen.rightFace(0.1, 0.9, b1, 0, 10);
        if (side === 0) {
          for (const s of [0.2, 0.5, 0.8]) {
            pen.fill(Pen.quad(f, s - 0.1, 0, s + 0.1, 0.7), 0x5b6068);
            for (let k = 1; k < 4; k++) pen.line(f(s - 0.1, k * 0.17), f(s + 0.1, k * 0.17), 0x474b51, 0.3);
          }
        }
      }
      // pórtico sobre a rua
      for (const a of [0.12, 0.88]) {
        pen.line(P(a, 0.16, 10), P(a, 0.16, 20), 0x4c535c, 1);
        pen.line(P(a, 0.84, 10), P(a, 0.84, 20), 0x4c535c, 1);
        pen.line(P(a, 0.16, 20), P(a, 0.84, 20), COMPANY, 1.6);
      }
      pen.line(P(0.12, 0.5, 20), P(0.88, 0.5, 20), 0x4c535c, 0.8);
      const [hx, hy] = P(0.5, 0.5, 21);
      ctx.fillStyle = css(COMPANY_DARK);
      ctx.fillRect(hx - 5, hy - 4, 10, 4);
      ctx.fillStyle = css(COMPANY);
      ctx.fillRect(hx - 4, hy - 3, 8, 2);
    }
  });
}

/** Ponto de passagem: pórtico sobre a linha com a placa da companhia. */
export function paintWaypoint(axis: number): PaintedSprite {
  return tileObject(`waypoint.${axis}`, 26, (pen, ctx) => {
    // (a ao longo da linha, b atravessando)
    const P = (a: number, b: number, z: number) => (axis === 0 ? pen.p(a, b, z) : pen.p(b, a, z));
    const box = (a0: number, b0: number, a1: number, b1: number, z0: number, z1: number, color: number) =>
      axis === 0 ? pen.box(a0, b0, a1, b1, z0, z1, color) : pen.box(b0, a0, b1, a1, z0, z1, color);
    // bases de concreto e colunas
    for (const b of [0.1, 0.9]) {
      box(0.44, b - 0.05, 0.56, b + 0.05, 0, 1.6, 0xb8b4aa);
      pen.line(P(0.5, b, 1.6), P(0.5, b, 19), 0x3f464f, 1.3);
      pen.line(P(0.5, b, 1.6), P(0.5, b, 19), 0x8a929c, 0.4);
    }
    // viga
    pen.line(P(0.5, 0.08, 19), P(0.5, 0.92, 19), 0x2c333b, 1.6);
    // placa
    const [cx, cy] = P(0.5, 0.5, 21.5);
    ctx.fillStyle = css(COMPANY_DARK);
    ctx.beginPath();
    ctx.roundRect(cx - 6, cy - 3.6, 12, 6, 1.2);
    ctx.fill();
    ctx.fillStyle = css(COMPANY);
    ctx.fillRect(cx - 4.6, cy - 2.4, 9.2, 1.4);
    ctx.fillStyle = css(0xffffff, 0.9);
    ctx.fillRect(cx - 4.6, cy - 0.4, 6, 1);
    // lanterna
    const [lx, ly] = P(0.5, 0.92, 19.5);
    pen.circle(lx, ly, 1.1, 0xffd166);
  });
}

/** Garagem de veículos rodoviários; `dir` = borda onde fica o portão. */
export function paintDepot(dir: number): PaintedSprite {
  return tileObject(`depot.${dir}`, 34, (pen) => {
    // prédio afastado da borda do portão
    let u0 = 0.12;
    let v0 = 0.14;
    let u1 = 0.88;
    let v1 = 0.86;
    if (dir === 1) u1 = 0.6;
    if (dir === 3) u0 = 0.4;
    if (dir === 2) v1 = 0.6;
    if (dir === 0) v0 = 0.4;
    groundShadow(pen, u0, v0, u1, v1, 22);
    const wall = 0xd2c3a2;
    const h = 15;
    pen.box(u0, v0, u1, v1, 0, h, wall);
    const lf = pen.leftFace(u0, u1, v1, 0, h);
    const rf = pen.rightFace(v0, v1, u1, 0, h);
    // faixa da companhia
    pen.fill(Pen.quad(lf, 0, 0.78, 1, 0.9), shade(COMPANY, LIGHT_LEFT));
    pen.fill(Pen.quad(rf, 0, 0.78, 1, 0.9), shade(COMPANY, LIGHT_RIGHT));
    const door = (f: FaceFn, light: number) => {
      pen.fill(Pen.quad(f, 0.18, 0, 0.82, 0.68), shade(0x2a2e34, light));
      for (let k = 1; k < 6; k++) pen.line(f(0.18, k * 0.11), f(0.82, k * 0.11), shade(0x4a4f57, light), 0.35);
    };
    if (dir === 1) door(rf, LIGHT_RIGHT);
    else if (dir === 2) door(lf, LIGHT_LEFT);
    else {
      // portão nos fundos: janelas na frente
      for (const s of [0.25, 0.5, 0.75]) pen.fill(Pen.quad(lf, s - 0.07, 0.35, s + 0.07, 0.6), shade(0x3c5068, LIGHT_LEFT));
    }
    const def = { roof: 0x4f565e, wall, roofType: dir === 1 || dir === 3 ? 'gable-v' : 'gable-u' } as HouseDef;
    roof(pen, def, u0, v0, u1, v1, h, 7);
  });
}

/** Galpão de locomotivas (depósito ferroviário); `dir` = borda do portão. */
export function paintRailDepot(dir: number): PaintedSprite {
  return tileObject(`raildepot.${dir}`, 40, (pen, ctx) => {
    const alongU = dir === 1 || dir === 3;
    const u0 = alongU ? 0.04 : 0.14;
    const u1 = alongU ? 0.96 : 0.86;
    const v0 = alongU ? 0.14 : 0.04;
    const v1 = alongU ? 0.86 : 0.96;
    const wall = 0x9a4f36;
    const h = 17;
    groundShadow(pen, u0, v0, u1, v1, 26);
    pen.box(u0, v0, u1, v1, 0, h, wall);
    const lf = pen.leftFace(u0, u1, v1, 0, h);
    const rf = pen.rightFace(v0, v1, u1, 0, h);
    // pilastras e faixa da companhia
    for (const f of [lf, rf]) {
      const light = f === lf ? LIGHT_LEFT : LIGHT_RIGHT;
      pen.fill(Pen.quad(f, 0, 0.82, 1, 0.92), shade(0xf5b942, light));
      for (const s of [0.02, 0.98]) pen.fill(Pen.quad(f, s - 0.03, 0, s + 0.03, 0.82), shade(0x7a3c28, light));
    }
    // portão em arco (visível quando o portão vira para quem olha)
    const door = (f: typeof lf, light: number) => {
      const pts = [f(0.22, 0)];
      for (let k = 0; k <= 10; k++) {
        const a = Math.PI - (k / 10) * Math.PI;
        pts.push(f(0.5 + Math.cos(a) * 0.28, 0.5 + Math.sin(a) * 0.26));
      }
      pts.push(f(0.78, 0));
      pen.fill(pts, 0x17191c);
      pen.stroke(pts, shade(0xd8c8a8, light), 0.7, 0.9, false);
      // trilhos saindo do portão
      pen.line(f(0.42, 0), f(0.42, 0.06), 0xdcdce2, 0.6);
      pen.line(f(0.58, 0), f(0.58, 0.06), 0xdcdce2, 0.6);
    };
    // janelas laterais
    const windows = (f: typeof lf, light: number) => {
      for (const s of [0.25, 0.5, 0.75]) pen.fill(Pen.quad(f, s - 0.07, 0.4, s + 0.07, 0.68), shade(0x3a4c60, light));
    };
    if (dir === 1) {
      door(rf, LIGHT_RIGHT);
      windows(lf, LIGHT_LEFT);
    } else if (dir === 2) {
      door(lf, LIGHT_LEFT);
      windows(rf, LIGHT_RIGHT);
    } else {
      windows(lf, LIGHT_LEFT);
      windows(rf, LIGHT_RIGHT);
    }
    const def = { roof: 0x4a4f57, wall, roofType: alongU ? 'gable-u' : 'gable-v' } as HouseDef;
    roof(pen, def, u0, v0, u1, v1, h, 9);
    // claraboia no telhado
    const [cx, cy] = pen.p((u0 + u1) / 2, (v0 + v1) / 2, h + 9);
    ctx.fillStyle = css(0x9cb4cc, 0.85);
    ctx.fillRect(cx - 6, cy - 1, 12, 2);
  });
}

// ---------------------------------------------------------------- sinais

/**
 * Sinal luminoso. O tipo aparece na moldura da cabeça (como os pré-sinais do OpenTTD):
 * bloco = preta, entrada = amarela, saída = branca, combo = amarela e branca, caminho (PBS) = azul com "chapéu".
 */
export function paintSignal(type: 'block' | 'entry' | 'exit' | 'combo' | 'path', color: 'red' | 'green'): PaintedSprite {
  return paint(`signal.${type}.${color}`, 12, 30, 6, 27, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(7.5, 27, 3, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = css(0x5a5f66);
    ctx.fillRect(5.4, 9, 1.3, 18);
    ctx.fillStyle = css(0x9aa0a8);
    ctx.fillRect(5.4, 9, 0.45, 18);
    // moldura colorida conforme o tipo
    const rim = (c: number, y0: number, y1: number) => {
      ctx.fillStyle = css(c);
      ctx.beginPath();
      ctx.roundRect(2.4, y0, 7.2, y1 - y0, 2);
      ctx.fill();
    };
    if (type === 'entry') rim(0xf5c518, 0.2, 11.8);
    else if (type === 'exit') rim(0xf2f2f2, 0.2, 11.8);
    else if (type === 'combo') {
      rim(0xf5c518, 0.2, 6);
      rim(0xf2f2f2, 6, 11.8);
    } else if (type === 'path') {
      rim(0x3d8bff, 0.2, 11.8);
      // "chapéu" do sinal de caminho
      ctx.fillStyle = css(0xe8eef6);
      ctx.fillRect(2.2, -0.2, 7.6, 1.4);
    }
    ctx.fillStyle = css(0x17181b);
    ctx.beginPath();
    ctx.roundRect(3.2, 1, 5.6, 10, 1.6);
    ctx.fill();
    const lamp = (y: number, c: number, on: boolean) => {
      if (on) {
        const g = ctx.createRadialGradient(6, y, 0, 6, y, 4);
        g.addColorStop(0, css(c, 0.9));
        g.addColorStop(1, css(c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(1, y - 4, 10, 8);
      }
      ctx.fillStyle = css(on ? c : shade(c, 0.3));
      ctx.beginPath();
      ctx.arc(6, y, 1.45, 0, Math.PI * 2);
      ctx.fill();
    };
    lamp(3.7, 0xff3b30, color === 'red');
    lamp(8.2, 0x3ddc84, color === 'green');
  });
}

/** Luz da passagem de nível: poste com a cruz de Santo André e duas lâmpadas que piscam alternadas. */
export function paintCrossingLight(state: 'off' | 'a' | 'b'): PaintedSprite {
  return paint(`crossing.light.${state}`, 14, 28, 7, 26, (ctx) => {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath();
    ctx.ellipse(8, 26, 3, 1.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = css(0x4a4f57);
    ctx.fillRect(6.4, 6, 1.2, 20);
    // cruz
    ctx.lineCap = 'round';
    for (const [c, wd] of [
      [0xb02a20, 2.4],
      [0xf4f4f0, 1.4],
    ] as const) {
      ctx.strokeStyle = css(c);
      ctx.lineWidth = wd;
      ctx.beginPath();
      ctx.moveTo(2.5, 3);
      ctx.lineTo(11.5, 8.5);
      ctx.moveTo(11.5, 3);
      ctx.lineTo(2.5, 8.5);
      ctx.stroke();
    }
    // lâmpadas
    ctx.fillStyle = css(0x17181b);
    ctx.fillRect(2, 11.5, 10, 3.6);
    const lamp = (x: number, on: boolean) => {
      if (on) {
        const g = ctx.createRadialGradient(x, 13.3, 0, x, 13.3, 4.5);
        g.addColorStop(0, css(0xff3b30, 0.95));
        g.addColorStop(1, css(0xff3b30, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x - 5, 8.5, 10, 10);
      }
      ctx.fillStyle = css(on ? 0xff4b40 : 0x5a1c18);
      ctx.beginPath();
      ctx.arc(x, 13.3, 1.3, 0, Math.PI * 2);
      ctx.fill();
    };
    lamp(4.2, state === 'a');
    lamp(9.8, state === 'b');
  });
}

// ---------------------------------------------------------------- estação

export function paintStationRoof(axis: number): PaintedSprite {
  return tileObject(`station.roof.${axis}`, 30, (pen) => {
    const P = (a: number, b: number, z: number) => (axis === 0 ? pen.p(a, b, z) : pen.p(b, a, z));
    const zr = (b: number) => 15.5 + Math.sin(Math.min(1, Math.max(0, b)) * Math.PI) * 7.5;
    const posts: [number, number][] = [];
    for (const a of [0.18, 0.82]) for (const b of [0.09, 0.91]) posts.push([a, b]);
    posts.sort((p, q) => p[0] + p[1] - (q[0] + q[1]));
    // sombra sutil da cobertura sobre a plataforma
    pen.fill([P(0, 0.02, 0.2), P(1, 0.02, 0.2), P(1, 0.98, 0.2), P(0, 0.98, 0.2)], 0x13263d, 0.12);
    for (const [a, b] of posts) {
      pen.line(P(a, b, 0), P(a, b, zr(b) - 0.5), 0x263140, 1.4);
      pen.line(P(a, b, 0), P(a, b, zr(b) - 0.5), 0x7b8ea3, 0.45);
    }
    // bancos de madeira e luminárias quentes sob a cobertura
    for (const b of [0.12, 0.88]) {
      pen.box(...((axis === 0 ? [0.42, b - 0.04, 0.58, b + 0.04] : [b - 0.04, 0.42, b + 0.04, 0.58]) as [number, number, number, number]), 0, 2, 0x8a6444, { outline: false });
    }
    for (const a of [0.3, 0.7]) {
      const [lx, ly] = P(a, 0.5, zr(0.5) - 1.2);
      pen.circle(lx, ly, 3.2, 0xffe4a3, 0.18);
      pen.circle(lx, ly, 0.9, 0xfff5d6, 0.9);
    }
    // arco moderno de vidro azulado-esverdeado com brilho solar
    const N = 12;
    const b0 = 0.02;
    const b1 = 0.98;
    for (let k = 0; k < N; k++) {
      const s0 = b0 + ((b1 - b0) * k) / N;
      const s1 = b0 + ((b1 - b0) * (k + 1)) / N;
      const mid = (s0 + s1) / 2;
      const lit = 0.8 + 0.34 * mid;
      const q = [P(0, s0, zr(s0)), P(1, s0, zr(s0)), P(1, s1, zr(s1)), P(0, s1, zr(s1))];
      pen.fill(q, shade(0xa2cde0, lit), 0.76);
      // reflexo de céu na parte superior da abóbada
      if (mid > 0.32 && mid < 0.62) pen.fill(q, 0xeef8ff, 0.24);
      pen.stroke(q, 0x4b6278, 0.28, 0.55);
    }
    for (const a of [0, 0.25, 0.5, 0.75, 1]) {
      const pts = [];
      for (let k = 0; k <= 12; k++) {
        const b = b0 + ((b1 - b0) * k) / 12;
        pts.push(P(a, b, zr(b)));
      }
      pen.stroke(pts, 0x2c3948, a === 1 ? 1.05 : 0.6, 0.92, false);
    }
    // faixa de acento quente / assinatura arquitetônica
    pen.line(P(0, b0, zr(b0)), P(1, b0, zr(b0)), 0x2c3948, 1);
    pen.line(P(0, b1, zr(b1)), P(1, b1, zr(b1)), 0x2c3948, 1);
    pen.line(P(0, b1, zr(b1) - 0.8), P(1, b1, zr(b1) - 0.8), 0xf5c04e, 0.75, 0.85);
  });
}
