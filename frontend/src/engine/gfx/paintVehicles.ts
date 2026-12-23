import { cool, css, lighten, shade, warm } from '../core/color';
import { paint, type PaintedSprite } from './atlas';
import { Pen, type FaceFn, type Pt } from './iso';

/**
 * Veículos são montados com caixas orientadas (comprimento ao longo da direção de movimento).
 * Unidades: l, w em tiles; z em pixels lógicos. Cada tipo gera 8 sprites (um por direção).
 */
interface VBox {
  l0: number;
  l1: number;
  w0: number;
  w1: number;
  z0: number;
  z1: number;
  color: number;
  top?: number;
  /** ordem de desenho: 0 = sempre antes (chassi) */
  pri?: number;
  /** usa a profundidade de outra caixa (peças em cima dela) */
  dep?: number;
  windows?: { n: number; t0: number; t1: number; color: number };
  stripe?: { t0: number; t1: number; color: number };
  frontWin?: { t0: number; t1: number; color: number };
  /** farol dianteiro quente (locomotivas / automotriz / ônibus / carros) */
  headlight?: boolean;
  /** lanterna traseira discreta */
  taillight?: boolean;
}

export type VehicleKind =
  | 'steam'
  | 'steam_big'
  | 'diesel'
  | 'diesel_fast'
  | 'railcar'
  | 'wagon_pass'
  | 'wagon_coal'
  | 'wagon_coal_e'
  | 'wagon_grain'
  | 'wagon_grain_e'
  | 'wagon_goods'
  | 'wagon_mail'
  | 'car_0'
  | 'car_1'
  | 'car_2'
  | 'car_3'
  | 'car_4'
  | 'car_5'
  | 'bus'
  | 'truck'
  | 'bus_co'
  | 'truck_co';

const CHASSIS = 0x23221f;
const GLASS = 0x2b3a4c;

const CAR_COLORS = [0xc0392b, 0x2e6fd0, 0xf0c030, 0xe8e8e8, 0x2f9e4a, 0x7a3fa0];

function carBoxes(color: number): VBox[] {
  return [
    { l0: -0.1, l1: 0.1, w0: -0.052, w1: 0.052, z0: 0.8, z1: 3.4, color, pri: 0 },
    {
      l0: -0.055,
      l1: 0.045,
      w0: -0.045,
      w1: 0.045,
      z0: 3.4,
      z1: 5.6,
      color,
      top: lighten(color, 0.1),
      dep: 0,
      windows: { n: 2, t0: 0.15, t1: 0.9, color: GLASS },
      frontWin: { t0: 0.15, t1: 0.9, color: GLASS },
    },
  ];
}

export const VEHICLE_SHAPES: Record<VehicleKind, VBox[]> = {
  steam: [
    { l0: -0.24, l1: 0.24, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.6, color: CHASSIS, pri: 0 },
    { l0: -0.24, l1: -0.05, w0: -0.088, w1: 0.088, z0: 3.6, z1: 11, color: 0x2d5a3a, windows: { n: 1, t0: 0.45, t1: 0.82, color: 0x1c2630 } },
    { l0: -0.26, l1: -0.03, w0: -0.098, w1: 0.098, z0: 11, z1: 12, color: 0x1e1e1e, dep: 1 },
    { l0: -0.05, l1: 0.2, w0: -0.066, w1: 0.066, z0: 3.6, z1: 9.2, color: 0x2d5a3a, stripe: { t0: 0.55, t1: 0.66, color: 0xc9a23e } },
    { l0: 0.2, l1: 0.255, w0: -0.066, w1: 0.066, z0: 3.6, z1: 9.2, color: 0x1a1a1a, headlight: true },
    { l0: 0.165, l1: 0.215, w0: -0.024, w1: 0.024, z0: 9.2, z1: 13.6, color: 0x161616, dep: 4 },
    { l0: 0.03, l1: 0.09, w0: -0.028, w1: 0.028, z0: 9.2, z1: 11, color: 0xc9a23e, dep: 3 },
    { l0: 0.245, l1: 0.27, w0: -0.08, w1: 0.08, z0: 1.8, z1: 3.8, color: 0xb02a20, dep: 4 },
  ],
  diesel: [
    { l0: -0.24, l1: 0.24, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    {
      l0: -0.245,
      l1: 0.245,
      w0: -0.088,
      w1: 0.088,
      z0: 3.2,
      z1: 11,
      color: 0xc8342c,
      stripe: { t0: 0.18, t1: 0.3, color: 0xf2efe6 },
      windows: { n: 2, t0: 0.55, t1: 0.82, color: GLASS },
      frontWin: { t0: 0.52, t1: 0.85, color: GLASS },
      headlight: true,
      taillight: true,
    },
    { l0: -0.2, l1: 0.2, w0: -0.07, w1: 0.07, z0: 11, z1: 12.2, color: 0x8d9094, dep: 1 },
  ],
  steam_big: [
    { l0: -0.25, l1: 0.25, w0: -0.07, w1: 0.07, z0: 1.2, z1: 3.6, color: CHASSIS, pri: 0, stripe: { t0: 0.1, t1: 0.55, color: 0x9a2018 } },
    { l0: -0.25, l1: -0.09, w0: -0.092, w1: 0.092, z0: 3.6, z1: 11.6, color: 0x1d2229, windows: { n: 1, t0: 0.48, t1: 0.82, color: 0x2a3644 } },
    { l0: -0.265, l1: -0.075, w0: -0.1, w1: 0.1, z0: 11.6, z1: 12.6, color: 0x111316, dep: 1 },
    { l0: -0.09, l1: 0.215, w0: -0.074, w1: 0.074, z0: 3.6, z1: 10, color: 0x23272d, stripe: { t0: 0.18, t1: 0.26, color: 0xc9a23e } },
    { l0: 0.215, l1: 0.262, w0: -0.07, w1: 0.07, z0: 3.6, z1: 10, color: 0x141414, headlight: true },
    { l0: 0.17, l1: 0.215, w0: -0.026, w1: 0.026, z0: 10, z1: 14.4, color: 0x121212, dep: 4 },
    { l0: 0.02, l1: 0.075, w0: -0.03, w1: 0.03, z0: 10, z1: 12, color: 0xd4ae48, dep: 3 },
    { l0: -0.05, l1: 0.0, w0: -0.022, w1: 0.022, z0: 10, z1: 11.2, color: 0xd4ae48, dep: 3 },
    { l0: 0.255, l1: 0.28, w0: -0.085, w1: 0.085, z0: 1.6, z1: 3.9, color: 0xc0281e, dep: 4 },
  ],
  diesel_fast: [
    { l0: -0.24, l1: 0.24, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3, color: CHASSIS, pri: 0 },
    {
      l0: -0.25,
      l1: 0.2,
      w0: -0.09,
      w1: 0.09,
      z0: 3,
      z1: 11,
      color: 0x1f4e8c,
      stripe: { t0: 0.28, t1: 0.44, color: 0xdfe4ea },
      windows: { n: 3, t0: 0.6, t1: 0.82, color: GLASS },
    },
    // nariz rebaixado
    { l0: 0.2, l1: 0.262, w0: -0.086, w1: 0.086, z0: 3, z1: 8.6, color: 0x1f4e8c, stripe: { t0: 0.36, t1: 0.56, color: 0xf5b942 }, frontWin: { t0: 0.7, t1: 0.95, color: GLASS }, headlight: true },
    { l0: 0.17, l1: 0.205, w0: -0.08, w1: 0.08, z0: 8.6, z1: 11, color: 0x2b3a4c, dep: 1 },
    { l0: -0.22, l1: 0.16, w0: -0.07, w1: 0.07, z0: 11, z1: 11.9, color: 0xb8bec6, dep: 1 },
  ],
  railcar: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    {
      l0: -0.245,
      l1: 0.245,
      w0: -0.088,
      w1: 0.088,
      z0: 3.2,
      z1: 10.6,
      color: 0x2f7a5a,
      stripe: { t0: 0.46, t1: 0.88, color: 0xeee3c4 },
      windows: { n: 5, t0: 0.52, t1: 0.82, color: 0x2a3440 },
      frontWin: { t0: 0.5, t1: 0.85, color: GLASS },
      headlight: true,
      taillight: true,
    },
    { l0: -0.23, l1: 0.23, w0: -0.075, w1: 0.075, z0: 10.6, z1: 11.6, color: 0x5a5f63, dep: 1 },
    { l0: -0.05, l1: 0.05, w0: -0.04, w1: 0.04, z0: 11.6, z1: 12.6, color: 0x3a3d40, dep: 2 },
  ],
  wagon_pass: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    {
      l0: -0.24,
      l1: 0.24,
      w0: -0.086,
      w1: 0.086,
      z0: 3.2,
      z1: 10.5,
      color: 0x8a2f26,
      stripe: { t0: 0.42, t1: 0.88, color: 0xe8dcb8 },
      windows: { n: 5, t0: 0.5, t1: 0.82, color: 0x2a3440 },
    },
    { l0: -0.23, l1: 0.23, w0: -0.075, w1: 0.075, z0: 10.5, z1: 11.6, color: 0x4a4a4a, dep: 1 },
  ],
  wagon_coal: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    { l0: -0.235, l1: 0.235, w0: -0.086, w1: 0.086, z0: 3.2, z1: 8.6, color: 0x5d4a3a, top: 0x1d1c1b, stripe: { t0: 0.8, t1: 0.92, color: 0x4a3a2e } },
    { l0: -0.19, l1: 0.19, w0: -0.06, w1: 0.06, z0: 8.6, z1: 9.8, color: 0x232221, dep: 1 },
  ],
  wagon_coal_e: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    { l0: -0.235, l1: 0.235, w0: -0.086, w1: 0.086, z0: 3.2, z1: 8.6, color: 0x5d4a3a, top: 0x3a2e24, stripe: { t0: 0.8, t1: 0.92, color: 0x4a3a2e } },
  ],
  wagon_grain: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    { l0: -0.23, l1: 0.23, w0: -0.084, w1: 0.084, z0: 3.2, z1: 9.4, color: 0xd9b23c, top: 0xe8cf6a, stripe: { t0: 0.1, t1: 0.22, color: 0x9c7a22 } },
    { l0: -0.17, l1: 0.17, w0: -0.055, w1: 0.055, z0: 9.4, z1: 10.4, color: 0xf0d878, dep: 1 },
  ],
  wagon_grain_e: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    { l0: -0.23, l1: 0.23, w0: -0.084, w1: 0.084, z0: 3.2, z1: 9.4, color: 0xd9b23c, top: 0x6a5420, stripe: { t0: 0.1, t1: 0.22, color: 0x9c7a22 } },
  ],
  wagon_goods: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    {
      l0: -0.24,
      l1: 0.24,
      w0: -0.086,
      w1: 0.086,
      z0: 3.2,
      z1: 10.6,
      color: 0x8a4a2a,
      windows: { n: 1, t0: 0.08, t1: 0.86, color: 0x6a361c },
    },
    { l0: -0.23, l1: 0.23, w0: -0.075, w1: 0.075, z0: 10.6, z1: 11.4, color: 0x5a4a40, dep: 1 },
  ],
  wagon_mail: [
    { l0: -0.235, l1: 0.235, w0: -0.07, w1: 0.07, z0: 1.4, z1: 3.2, color: CHASSIS, pri: 0 },
    {
      l0: -0.24,
      l1: 0.24,
      w0: -0.086,
      w1: 0.086,
      z0: 3.2,
      z1: 10.5,
      color: 0xc0392b,
      stripe: { t0: 0.45, t1: 0.6, color: 0xf2efe6 },
      windows: { n: 2, t0: 0.65, t1: 0.85, color: 0x2a3440 },
    },
    { l0: -0.23, l1: 0.23, w0: -0.075, w1: 0.075, z0: 10.5, z1: 11.5, color: 0x4a4a4a, dep: 1 },
  ],
  car_0: carBoxes(CAR_COLORS[0]),
  car_1: carBoxes(CAR_COLORS[1]),
  car_2: carBoxes(CAR_COLORS[2]),
  car_3: carBoxes(CAR_COLORS[3]),
  car_4: carBoxes(CAR_COLORS[4]),
  car_5: carBoxes(CAR_COLORS[5]),
  bus: [
    {
      l0: -0.17,
      l1: 0.17,
      w0: -0.058,
      w1: 0.058,
      z0: 0.8,
      z1: 7.6,
      color: 0xe0a020,
      top: 0xeef0f0,
      stripe: { t0: 0.2, t1: 0.3, color: 0x2a5a9a },
      windows: { n: 4, t0: 0.5, t1: 0.85, color: GLASS },
      frontWin: { t0: 0.45, t1: 0.88, color: GLASS },
    },
  ],
  truck: [
    { l0: -0.17, l1: 0.07, w0: -0.056, w1: 0.056, z0: 1.2, z1: 6.8, color: 0xdcd6c8, pri: 0, stripe: { t0: 0.35, t1: 0.55, color: 0x2e7a46 } },
    {
      l0: 0.08,
      l1: 0.17,
      w0: -0.05,
      w1: 0.05,
      z0: 0.8,
      z1: 5.6,
      color: 0x2e62a8,
      windows: { n: 1, t0: 0.5, t1: 0.88, color: GLASS },
      frontWin: { t0: 0.5, t1: 0.88, color: GLASS },
    },
  ],
  // veículos da companhia (cores da Ferrovias Horizonte)
  bus_co: [
    {
      l0: -0.18,
      l1: 0.18,
      w0: -0.06,
      w1: 0.06,
      z0: 0.8,
      z1: 8,
      color: 0xf5b942,
      top: 0xf2f2ee,
      stripe: { t0: 0.16, t1: 0.3, color: 0x1d3b6a },
      windows: { n: 5, t0: 0.5, t1: 0.86, color: GLASS },
      frontWin: { t0: 0.42, t1: 0.88, color: GLASS },
      headlight: true,
    },
  ],
  truck_co: [
    { l0: -0.18, l1: 0.07, w0: -0.058, w1: 0.058, z0: 1.2, z1: 7, color: 0x1d3b6a, pri: 0, stripe: { t0: 0.6, t1: 0.75, color: 0xf5b942 } },
    {
      l0: 0.08,
      l1: 0.18,
      w0: -0.052,
      w1: 0.052,
      z0: 0.8,
      z1: 5.8,
      color: 0xf5b942,
      windows: { n: 1, t0: 0.5, t1: 0.88, color: GLASS },
      frontWin: { t0: 0.5, t1: 0.88, color: GLASS },
    },
  ],
};

export const VEHICLE_KINDS = Object.keys(VEHICLE_SHAPES) as VehicleKind[];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Luz de uma face pela normal em (u, v): +v clara, +u escura. */
function faceLight(nu: number, nv: number) {
  const l = Math.max(0, Math.min(1, 0.5 + 0.5 * (nv - nu)));
  return 0.68 + 0.24 * l;
}

export function drawVehicle(ctx: CanvasRenderingContext2D, ox: number, oy: number, dir: number, boxes: VBox[]) {
  const pen = new Pen(ctx, ox, oy);
  const a = (dir * Math.PI) / 4;
  const f: [number, number] = [Math.cos(a), Math.sin(a)];
  const r: [number, number] = [-f[1], f[0]];
  const P = (l: number, w: number, z: number): Pt => pen.p(f[0] * l + r[0] * w, f[1] * l + r[1] * w, z);
  const depth = (b: VBox) => {
    const l = (b.l0 + b.l1) / 2;
    const w = (b.w0 + b.w1) / 2;
    return f[0] * l + r[0] * w + f[1] * l + r[1] * w;
  };
  const order = boxes
    .map((b, i) => ({ b, d: b.dep !== undefined ? depth(boxes[b.dep]) + 0.001 * (i + 1) : depth(b), pri: b.pri ?? 1 }))
    .sort((x, y) => x.pri - y.pri || x.d - y.d);

  for (const { b } of order) {
    const faces: { n: [number, number]; fn: FaceFn; kind: 'front' | 'rear' | 'side' }[] = [
      { n: f, fn: (s, t) => P(b.l1, lerp(b.w0, b.w1, s), lerp(b.z0, b.z1, t)), kind: 'front' },
      { n: [-f[0], -f[1]], fn: (s, t) => P(b.l0, lerp(b.w1, b.w0, s), lerp(b.z0, b.z1, t)), kind: 'rear' },
      { n: r, fn: (s, t) => P(lerp(b.l0, b.l1, s), b.w1, lerp(b.z0, b.z1, t)), kind: 'side' },
      { n: [-r[0], -r[1]], fn: (s, t) => P(lerp(b.l1, b.l0, s), b.w0, lerp(b.z0, b.z1, t)), kind: 'side' },
    ];
    const outline = cool(shade(b.color, 0.56), 0.25);
    for (const face of faces) {
      if (face.n[0] + face.n[1] <= 0.01) continue;
      const lt = faceLight(face.n[0], face.n[1]);
      const q = Pen.quad(face.fn, 0, 0, 1, 1);
      const bodyC = lt > 0.8 ? warm(shade(b.color, lt * 1.03), 0.05) : cool(shade(b.color, lt), 0.14);
      pen.fill(q, bodyC);
      if (face.kind === 'side') {
        if (b.stripe) pen.fill(Pen.quad(face.fn, 0, b.stripe.t0, 1, b.stripe.t1), shade(b.stripe.color, lt));
        if (b.windows) {
          const n = b.windows.n;
          for (let k = 0; k < n; k++) {
            const s0 = (k + 0.18) / n;
            const s1 = (k + 0.82) / n;
            pen.fill(Pen.quad(face.fn, s0, b.windows.t0, s1, b.windows.t1), shade(b.windows.color, lt));
            // reflexo sutil de céu no vidro
            pen.fill(Pen.quad(face.fn, s0, (b.windows.t0 + b.windows.t1) * 0.52, s0 + (s1 - s0) * 0.38, b.windows.t1), 0xd8ecff, 0.28);
          }
        }
      } else if (face.kind === 'front') {
        if (b.frontWin) {
          pen.fill(Pen.quad(face.fn, 0.14, b.frontWin.t0, 0.86, b.frontWin.t1), shade(b.frontWin.color, lt));
          pen.fill(Pen.quad(face.fn, 0.16, (b.frontWin.t0 + b.frontWin.t1) * 0.5, 0.46, b.frontWin.t1), 0xd8ecff, 0.3);
        } else if (b.stripe) {
          pen.fill(Pen.quad(face.fn, 0, b.stripe.t0, 1, b.stripe.t1), shade(b.stripe.color, lt));
        }
        if (b.headlight) {
          const [hx, hy] = face.fn(0.5, 0.32);
          // feixe suave de luz projetado na frente do veículo
          pen.fill([face.fn(0.32, 0.24), face.fn(0.68, 0.24), P(b.l1 + 0.18, b.w1 * 2.1, 1), P(b.l1 + 0.18, b.w0 * 2.1, 1)], 0xfff0b8, 0.14);
          pen.circle(hx, hy, 2.1, 0xffe8a3, 0.36);
          pen.circle(hx, hy, 0.9, 0xfffbe8, 0.98);
        }
      } else {
        if (b.stripe) pen.fill(Pen.quad(face.fn, 0, b.stripe.t0, 1, b.stripe.t1), shade(b.stripe.color, lt));
        if (b.taillight) {
          for (const sx of [0.22, 0.78]) {
            const [tx, ty] = face.fn(sx, 0.26);
            pen.circle(tx, ty, 0.7, 0xff5a4f, 0.92);
          }
        }
      }
      pen.stroke(q, outline, 0.32, 0.34);
    }
    const top = [P(b.l0, b.w0, b.z1), P(b.l1, b.w0, b.z1), P(b.l1, b.w1, b.z1), P(b.l0, b.w1, b.z1)];
    pen.fill(top, b.top ?? warm(shade(b.color, 1.12), 0.08));
    pen.stroke(top, outline, 0.32, 0.28);
  }
}

export function paintVehicle(kind: VehicleKind, dir: number): PaintedSprite {
  return paint(`veh.${kind}.${dir}`, 48, 40, 24, 27, (ctx) => {
    // sombra suave no chão (melhora o assentamento sobre trilhos e asfalto)
    const a = (dir * Math.PI) / 4;
    const len = kind.startsWith('wagon') || ['steam', 'steam_big', 'diesel', 'diesel_fast', 'railcar'].includes(kind) ? 0.26 : 0.14;
    const pen = new Pen(ctx, 24, 27);
    const fu = Math.cos(a) * len;
    const fv = Math.sin(a) * len;
    const ru = -Math.sin(a) * 0.105;
    const rv = Math.cos(a) * 0.105;
    pen.fill(
      [pen.p(-fu - ru + 0.04, -fv - rv + 0.012), pen.p(fu - ru + 0.04, fv - rv + 0.012), pen.p(fu + ru + 0.04, fv + rv + 0.012), pen.p(-fu + ru + 0.04, -fv + rv + 0.012)],
      0x13263d,
      0.16,
    );
    pen.fill(
      [pen.p(-fu - ru * 0.85 + 0.022, -fv - rv * 0.85), pen.p(fu - ru * 0.85 + 0.022, fv - rv * 0.85), pen.p(fu + ru * 0.85 + 0.022, fv + rv * 0.85), pen.p(-fu + ru * 0.85 + 0.022, -fv + rv * 0.85)],
      0x13263d,
      0.18,
    );
    drawVehicle(ctx, 24, 27, dir, VEHICLE_SHAPES[kind]);
  });
}

// ---------------------------------------------------------------- efeitos

export function paintSmoke(): PaintedSprite {
  return paint('fx.smoke', 16, 16, 8, 8, (ctx) => {
    const g = ctx.createRadialGradient(7, 7, 0.5, 8, 8, 8);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.55, 'rgba(240,240,240,0.6)');
    g.addColorStop(1, 'rgba(230,230,230,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 16, 16);
  });
}

export function paintSparkle(): PaintedSprite {
  return paint('fx.sparkle', 8, 4, 4, 2, (ctx) => {
    ctx.fillStyle = css(0xffffff, 0.9);
    ctx.beginPath();
    ctx.ellipse(4, 2, 3, 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

export function paintMissing(): PaintedSprite {
  return paint('fx.missing', 16, 16, 8, 16, (ctx) => {
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(0, 0, 16, 16);
  });
}
