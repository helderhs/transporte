import { css, shade } from '../core/color';
import { mulberry32 } from '../core/rng';
import { bit, pieceGeom, TRACK_X, TRACK_Y } from '../rail/track';
import { paint, type PaintedSprite } from './atlas';
import { Pen, type Pt } from './iso';

/** Sobra (bleed) ao redor do losango para não aparecerem frestas entre tiles. */
const GB = 1;
const OX = 32 + GB;
const OY = GB;
const GW = 64 + GB * 2;
const GH = 32 + GB * 2;

type Rand = () => number;

function diamondPath(ctx: CanvasRenderingContext2D, grow: number) {
  ctx.beginPath();
  ctx.moveTo(OX, OY - grow);
  ctx.lineTo(OX + 32 + grow * 2, OY + 16);
  ctx.lineTo(OX, OY + 32 + grow);
  ctx.lineTo(OX - 32 - grow * 2, OY + 16);
  ctx.closePath();
}

/** Sprite de chão: losango com cor base opcional; o conteúdo é recortado ao losango. */
export function ground(key: string, fn: (pen: Pen, ctx: CanvasRenderingContext2D) => void, base?: number): PaintedSprite {
  return paint(key, GW, GH, OX, OY, (ctx) => {
    const pen = new Pen(ctx, OX, OY);
    ctx.save();
    diamondPath(ctx, 0.9);
    if (base !== undefined) {
      ctx.fillStyle = css(base);
      ctx.fill();
    }
    ctx.clip();
    fn(pen, ctx);
    ctx.restore();
  });
}

function speckle(pen: Pen, r: Rand, n: number, colors: number[], min: number, max: number, alpha = 1, area?: (u: number, v: number) => boolean) {
  const ctx = pen.ctx;
  for (let k = 0; k < n; k++) {
    const u = r() * 1.04 - 0.02;
    const v = r() * 1.04 - 0.02;
    if (area && !area(u, v)) continue;
    const [x, y] = pen.p(u, v);
    const s = min + r() * (max - min);
    ctx.fillStyle = css(colors[Math.floor(r() * colors.length)], alpha);
    ctx.fillRect(x, y, s, s * 0.75);
  }
}

function blotches(pen: Pen, r: Rand, n: number, colors: number[], alpha: number, size = 1, margin = 0) {
  for (let k = 0; k < n; k++) {
    const [x, y] = pen.p(margin + r() * (1 - 2 * margin), margin + r() * (1 - 2 * margin));
    pen.ellipse(x, y, (5 + r() * 9) * size, (2.5 + r() * 4) * size, colors[Math.floor(r() * colors.length)], alpha);
  }
}

// ---------------------------------------------------------------- fundação

/**
 * Fundação: muros de pedra nas duas faces da frente (SW e SE), do terreno até o plano do alto.
 * `mask` = cantos que já estão no alto (1 N, 2 E, 4 S, 8 W); os outros ficam 1 nível abaixo.
 * A origem é o canto N no plano do alto (igual aos sprites de chão).
 */
export function paintFoundation(mask: number): PaintedSprite {
  const HP = 8;
  return paint(`found.${mask}`, GW, GH + HP + 2, OX, OY, (ctx) => {
    const top = { N: [OX, OY], E: [OX + 32, OY + 16], S: [OX, OY + 32], W: [OX - 32, OY + 16] } as const;
    const drop = (bit: number) => (mask & bit ? 0 : HP);
    const low = {
      E: [OX + 32, OY + 16 + drop(2)],
      S: [OX, OY + 32 + drop(4)],
      W: [OX - 32, OY + 16 + drop(8)],
    } as const;
    const face = (a: readonly number[], b: readonly number[], lb: readonly number[], la: readonly number[], color: number, mortar: number) => {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(lb[0], lb[1] + 0.5);
      ctx.lineTo(la[0], la[1] + 0.5);
      ctx.closePath();
      ctx.fillStyle = css(color);
      ctx.fill();
      ctx.save();
      ctx.clip();
      // fiadas de pedra
      ctx.strokeStyle = css(mortar, 0.55);
      ctx.lineWidth = 0.6;
      const dy = (b[1] - a[1]) / (b[0] - a[0]);
      for (let k = 1; k < 4; k++) {
        const off = k * 2.6;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1] + off);
        ctx.lineTo(b[0], b[1] + off);
        ctx.stroke();
        for (let x = Math.min(a[0], b[0]) + ((k * 5) % 9); x < Math.max(a[0], b[0]); x += 9) {
          const y = a[1] + (x - a[0]) * dy + off;
          ctx.beginPath();
          ctx.moveTo(x, y - 2.6);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      }
      ctx.restore();
      // sombra suave de contato na base do muro (azul-petróleo frio)
      ctx.strokeStyle = 'rgba(14, 28, 44, 0.34)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(la[0], la[1] + 0.2);
      ctx.lineTo(lb[0], lb[1] + 0.2);
      ctx.stroke();
      // capeamento de pedra calcária claro no topo da fundação
      ctx.strokeStyle = css(shade(color, 1.2), 0.94);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] + 0.45);
      ctx.lineTo(b[0], b[1] + 0.45);
      ctx.stroke();
      ctx.strokeStyle = css(shade(color, 0.6), 0.62);
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] + 1.05);
      ctx.lineTo(b[0], b[1] + 1.05);
      ctx.stroke();
    };
    if (!(mask & 8 && mask & 4)) face(top.W, top.S, low.S, low.W, 0xc2b7a5, 0x827868);
    if (!(mask & 4 && mask & 2)) face(top.S, top.E, low.E, low.S, 0x92897c, 0x625c52);
  });
}

// ---------------------------------------------------------------- terrenos

export const GRASS = 0x689c54;

export function paintGrass(i: number) {
  const r = mulberry32(1000 + i * 17);
  return ground(
    `g.grass.${i}`,
    (pen, ctx) => {
      blotches(pen, r, 7, [0x588a4a, 0x76aa5e, 0x619650, 0x70a255], 0.46, 1.15);
      speckle(pen, r, 110, [0x528244, 0x7bb062, 0x4b773f, 0x88ba6c, 0x639450], 0.55, 1.35, 0.55);
      ctx.lineWidth = 0.5;
      for (let k = 0; k < 12; k++) {
        const [x, y] = pen.p(r(), r());
        ctx.strokeStyle = css(r() < 0.5 ? 0x48763c : 0x96c776, 0.65);
        ctx.beginPath();
        ctx.moveTo(x - 1, y - 1.1);
        ctx.lineTo(x, y);
        ctx.lineTo(x + 1, y - 1.3);
        ctx.stroke();
      }
      if (r() < 0.42) {
        const n = 2 + Math.floor(r() * 3);
        for (let k = 0; k < n; k++) {
          const [x, y] = pen.p(0.12 + r() * 0.76, 0.12 + r() * 0.76);
          const col = r() < 0.55 ? 0xf7f2e4 : r() < 0.7 ? 0xf4df8c : 0xdfd3f2;
          pen.circle(x, y, 0.52, col, 0.88);
        }
      }
    },
    GRASS,
  );
}

export function paintRough(i: number) {
  const r = mulberry32(1300 + i * 13);
  return ground(
    `g.rough.${i}`,
    (pen) => {
      blotches(pen, r, 6, [0x588a4a, 0x74a35a, 0x7f8858], 0.42, 0.9);
      speckle(pen, r, 110, [0x528244, 0x79aa5e, 0x8c8762, 0x9f9975], 0.5, 1.25, 0.6);
      blotches(pen, r, 4, [0x928962, 0x857f59, 0x73764d], 0.42, 0.58, 0.2);
      for (let k = 0; k < 5; k++) {
        const [x, y] = pen.p(0.16 + r() * 0.68, 0.16 + r() * 0.68);
        pen.ellipse(x + 0.5, y + 0.6, 1.8, 0.85, 0x162638, 0.22);
        pen.ellipse(x, y, 1.5, 0.95, 0xb2afa4);
        pen.ellipse(x - 0.4, y - 0.35, 0.65, 0.38, 0xe2dfd5);
      }
    },
    GRASS,
  );
}

export function paintWater(v: number, frame: number) {
  const r = mulberry32(2000 + v * 31);
  return ground(
    `g.water.${v}.${frame}`,
    (pen, ctx) => {
      blotches(pen, r, 5, [0x1f5375, 0x307ba3, 0x256185], 0.48, 1.2);
      const t = (frame / 4) * Math.PI * 2;
      // faixas orgânicas de cáustica/luz solar na água
      for (let k = 0; k < 4; k++) {
        const phase = r() * Math.PI * 2 + t;
        const [x, y] = pen.p(0.12 + r() * 0.76, 0.12 + r() * 0.76);
        const shift = Math.sin(phase) * 2.2;
        pen.ellipse(x + shift, y, 7.5 + r() * 5, 2.2 + r() * 1.4, 0x62b4cf, 0.12 + 0.08 * Math.sin(phase));
      }
      ctx.lineWidth = 0.75;
      for (let k = 0; k < 9; k++) {
        const [x, y] = pen.p(r(), r());
        const len = 2.8 + r() * 4.4;
        const phase = r() * Math.PI * 2 + t;
        const dx = Math.sin(phase) * 1.8;
        const glow = 0.5 + 0.5 * Math.sin(phase);
        ctx.strokeStyle = css(0x9ee0eb, 0.24 + 0.34 * glow);
        ctx.beginPath();
        ctx.moveTo(x + dx - len, y);
        ctx.quadraticCurveTo(x + dx, y - 1.2, x + dx + len, y);
        ctx.stroke();
        if (k % 3 === 0 && glow > 0.78) {
          ctx.fillStyle = css(0xf4fcff, 0.65 * (glow - 0.65));
          ctx.fillRect(x + dx - 1, y - 1.1, 2, 0.7);
        }
      }
    },
    0x26658c,
  );
}

export const CROPS = [
  { base: 0x7e5f40, row: 0x65482b, hi: 0xa27e58 },
  { base: 0xc2a357, row: 0xdcc06e, hi: 0xf4e3a2 },
  { base: 0x786544, row: 0x5c9449, hi: 0x8cc26c },
  { base: 0x8a7b4a, row: 0xa3b85a, hi: 0xd4e288 },
];

export function paintField(crop: number, orient: number) {
  const c = CROPS[crop];
  const r = mulberry32(2500 + crop * 7 + orient);
  return ground(
    `g.field.${crop}.${orient}`,
    (pen, ctx) => {
      const rows = 8;
      for (let k = 0; k < rows; k++) {
        const d = (k + 0.5) / rows;
        const a = orient === 0 ? pen.p(-0.05, d) : pen.p(d, -0.05);
        const b = orient === 0 ? pen.p(1.05, d) : pen.p(d, 1.05);
        pen.line(a, b, c.row, 2.1);
        for (let t = 0; t < 1; t += 0.045) {
          const p = orient === 0 ? pen.p(t + r() * 0.03, d + (r() - 0.5) * 0.04) : pen.p(d + (r() - 0.5) * 0.04, t + r() * 0.03);
          ctx.fillStyle = css(r() < 0.6 ? c.hi : shade(c.row, 0.8), 0.9);
          ctx.fillRect(p[0], p[1] - 0.6, 0.9, 0.9);
        }
      }
    },
    c.base,
  );
}

export function paintDirt(i: number) {
  const r = mulberry32(2700 + i * 5);
  return ground(
    `g.dirt.${i}`,
    (pen) => {
      blotches(pen, r, 6, [0x6c5c46, 0x8a775c, 0x5c4f3e], 0.5);
      speckle(pen, r, 170, [0x5e503e, 0x968268, 0x4a3f32, 0xa59479], 0.5, 1.2, 0.9);
    },
    0x7b6a52,
  );
}

export function paintPaved(i: number) {
  const r = mulberry32(2900 + i * 3);
  return ground(
    `g.paved.${i}`,
    (pen) => {
      for (let k = 1; k < 4; k++) {
        const t = k / 4;
        pen.line(pen.p(t, 0), pen.p(t, 1), 0x8a867a, 0.5, 0.8);
        pen.line(pen.p(0, t), pen.p(1, t), 0x8a867a, 0.5, 0.8);
      }
      speckle(pen, r, 90, [0x8c887d, 0xaeaa9e, 0x7e7a70], 0.5, 1, 0.7);
    },
    0x9d998e,
  );
}

// ---------------------------------------------------------------- bordas (costa, cercas)

/** Mapeia (s ao longo da borda, d para dentro do tile) -> (u, v). */
function edgeUV(e: number, s: number, d: number): [number, number] {
  switch (e) {
    case 0:
      return [s, d];
    case 1:
      return [1 - d, s];
    case 2:
      return [s, 1 - d];
    default:
      return [d, s];
  }
}

/** Mapeia (a, b) a partir de um canto -> (u, v). */
function cornerUV(c: number, a: number, b: number): [number, number] {
  switch (c) {
    case 0:
      return [a, b];
    case 1:
      return [1 - a, b];
    case 2:
      return [1 - a, 1 - b];
    default:
      return [a, 1 - b];
  }
}

function edgeBand(pen: Pen, e: number, d0: number, d1: (s: number) => number, color: number, alpha = 1) {
  const pts: Pt[] = [];
  const n = 12;
  for (let k = 0; k <= n; k++) pts.push(pen.p(...edgeUV(e, k / n, d0)));
  for (let k = n; k >= 0; k--) pts.push(pen.p(...edgeUV(e, k / n, d1(k / n))));
  pen.fill(pts, color, alpha);
}

function cornerBlob(pen: Pen, c: number, rad: number, color: number, alpha = 1) {
  const pts: Pt[] = [pen.p(...cornerUV(c, -0.05, -0.05))];
  for (let k = 0; k <= 8; k++) {
    const a = (k / 8) * (Math.PI / 2);
    pts.push(pen.p(...cornerUV(c, Math.cos(a) * rad, Math.sin(a) * rad)));
  }
  pen.fill(pts, color, alpha);
}

const wave = (s: number) => Math.sin(s * Math.PI * 4) * 0.025;

export function paintShoreEdge(e: number) {
  const r = mulberry32(3100 + e);
  return ground(`o.shore.e${e}`, (pen) => {
    edgeBand(pen, e, -0.05, (s) => 0.22 + wave(s), 0x839e5c, 0.5);
    edgeBand(pen, e, -0.05, (s) => 0.17 + wave(s), 0xe6d5a6);
    edgeBand(pen, e, -0.05, () => 0.055, 0xc0aa7c, 0.92);
    speckle(pen, r, 36, [0xcab586, 0xf2e6c4], 0.5, 1, 0.82, (u, v) => {
      const d = [v, 1 - u, 1 - v, u][e];
      return d > 0.05 && d < 0.16;
    });
  });
}

export function paintShoreCorner(c: number) {
  return ground(`o.shore.c${c}`, (pen) => {
    cornerBlob(pen, c, 0.25, 0x839e5c, 0.5);
    cornerBlob(pen, c, 0.2, 0xe6d5a6);
    cornerBlob(pen, c, 0.085, 0xc0aa7c, 0.92);
  });
}

export function paintShallowEdge(e: number) {
  const r = mulberry32(3300 + e);
  return ground(`o.shallow.e${e}`, (pen, ctx) => {
    edgeBand(pen, e, -0.05, (s) => 0.28 + wave(s) * 1.4, 0x4ba3b8, 0.5);
    edgeBand(pen, e, -0.05, (s) => 0.14 + wave(s), 0x88d4db, 0.58);
    ctx.lineWidth = 0.75;
    for (let k = 0; k < 8; k++) {
      const s = (k + r() * 0.6) / 8;
      const a = pen.p(...edgeUV(e, s, 0.032));
      const b = pen.p(...edgeUV(e, s + 0.065, 0.032));
      pen.line(a, b, 0xf4fcff, 0.95, 0.82);
    }
  });
}

export function paintShallowCorner(c: number) {
  return ground(`o.shallow.c${c}`, (pen) => {
    cornerBlob(pen, c, 0.3, 0x4ba3b8, 0.5);
    cornerBlob(pen, c, 0.15, 0x88d4db, 0.58);
  });
}

export function paintFence(e: number) {
  const r = mulberry32(3500 + e);
  return ground(`o.fence.e${e}`, (pen) => {
    edgeBand(pen, e, 0, () => 0.065, 0x2c5634);
    for (let k = 0; k < 11; k++) {
      const [x, y] = pen.p(...edgeUV(e, (k + 0.5) / 11, 0.03));
      pen.circle(x, y - 0.5, 1.4 + r() * 0.32, 0x3b7040);
      pen.circle(x - 0.45, y - 1.05, 0.68, 0x72ad5d);
    }
  });
}

// ---------------------------------------------------------------- estradas

function roadShape(pen: Pen, mask: number, a: number, b: number, color: number) {
  const ctx = pen.ctx;
  const rects: [number, number, number, number][] = [[a, a, b, b]];
  if (mask & 1) rects.push([a, -0.03, b, a]);
  if (mask & 2) rects.push([b, a, 1.03, b]);
  if (mask & 4) rects.push([a, b, b, 1.03]);
  if (mask & 8) rects.push([-0.03, a, a, b]);
  ctx.beginPath();
  for (const [u0, v0, u1, v1] of rects) {
    const pts = pen.rect(u0, v0, u1, v1);
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
    ctx.closePath();
  }
  ctx.fillStyle = css(color);
  ctx.fill('nonzero');
}

function roadMarkings(pen: Pen, mask: number, a: number, b: number) {
  const dash = (u0: number, v0: number, u1: number, v1: number) => pen.line(pen.p(u0, v0), pen.p(u1, v1), 0xf4f1e6, 0.8, 0.8);
  const m = 0.5;
  if (mask & 1) dash(m, 0.06, m, a - 0.08);
  if (mask & 2) dash(b + 0.08, m, 0.94, m);
  if (mask & 4) dash(m, b + 0.08, m, 0.94);
  if (mask & 8) dash(0.06, m, a - 0.08, m);
  if (mask === 5) dash(m, 0.43, m, 0.57);
  if (mask === 10) dash(0.43, m, 0.57, m);
}

export function paintRoad(mask: number, town: boolean) {
  const r = mulberry32(3700 + mask * 3 + (town ? 1 : 0));
  return ground(`road.${town ? 't.' : ''}${mask}`, (pen) => drawRoad(pen, r, mask, town));
}

function drawRoad(pen: Pen, r: Rand, mask: number, town: boolean) {
  const a = town ? 0.3 : 0.33;
  const b = 1 - a;
  if (town) {
    roadShape(pen, mask, 0.16, 0.84, 0x9c968b);
    roadShape(pen, mask, 0.185, 0.815, 0xd4cec2);
    roadShape(pen, mask, a - 0.015, b + 0.015, 0x3c414a);
  } else {
    roadShape(pen, mask, a - 0.045, b + 0.045, 0x8d8974);
  }
  roadShape(pen, mask, a, b, 0x4b515c);
  speckle(pen, r, 48, [0x414650, 0x59606c], 0.5, 1, 0.65, (u, v) => {
    const inC = u > a && u < b && v > a && v < b;
    const arm =
      (u > a && u < b && ((!!(mask & 1) && v < a) || (!!(mask & 4) && v > b))) ||
      (v > a && v < b && ((!!(mask & 8) && u < a) || (!!(mask & 2) && u > b)));
    return inC || arm;
  });
  roadMarkings(pen, mask, a, b);
}

// ---------------------------------------------------------------- trilhos

const BALLAST = 0x9b9284;

export function drawRails(pen: Pen, bits: number, hw = 0.2, ballast = true, seed = 0) {
  const ctx = pen.ctx;
  const r = mulberry32(4000 + bits * 7 + seed);
  const geoms = [];
  for (let p = 0; p < 6; p++) if (bits & bit(p)) geoms.push(pieceGeom(p));
  const ext = 0.12;
  const at = (g: ReturnType<typeof pieceGeom>, t: number, o: number): [number, number] => [
    g.a[0] + g.d[0] * t + g.n[0] * o,
    g.a[1] + g.d[1] * t + g.n[1] * o,
  ];

  if (ballast) {
    ctx.save();
    ctx.beginPath();
    for (const g of geoms) {
      const pts = [at(g, -ext, hw + 0.03), at(g, g.len + ext, hw + 0.03), at(g, g.len + ext, -hw - 0.03), at(g, -ext, -hw - 0.03)].map((q) => pen.p(q[0], q[1]));
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
    }
    ctx.fillStyle = 'rgba(20, 32, 24, 0.18)';
    ctx.fill('nonzero');
    ctx.beginPath();
    for (const g of geoms) {
      const pts = [at(g, -ext, hw), at(g, g.len + ext, hw), at(g, g.len + ext, -hw), at(g, -ext, -hw)].map((q) => pen.p(q[0], q[1]));
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < 4; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.closePath();
    }
    ctx.fillStyle = css(BALLAST);
    ctx.fill('nonzero');
    ctx.clip('nonzero');
    speckle(pen, r, 140, [0x7c7466, 0xb8b0a0, 0x8c8476, 0xc7bfb0], 0.45, 1.05, 0.78);
    ctx.restore();
  }
  // dormentes
  for (const g of geoms) {
    const n = Math.round(g.len / 0.125);
    for (let k = 0; k < n; k++) {
      const t = ((k + 0.5) * g.len) / n;
      const q = [at(g, t - 0.026, 0.155), at(g, t + 0.026, 0.155), at(g, t + 0.026, -0.155), at(g, t - 0.026, -0.155)].map((c) =>
        pen.p(c[0], c[1]),
      );
      pen.fill(q, 0x6b4a2c);
      pen.stroke(q, 0x3e2a18, 0.3, 0.8);
    }
  }
  // trilhos
  for (const side of [-1, 1]) {
    for (const g of geoms) {
      const a = pen.p(...at(g, -ext * 0.9, 0.08 * side));
      const b = pen.p(...at(g, g.len + ext * 0.9, 0.08 * side));
      pen.line(a, b, 0x3b3836, 1.3);
    }
  }
  for (const side of [-1, 1]) {
    for (const g of geoms) {
      const a = pen.p(...at(g, -ext * 0.9, 0.08 * side));
      const b = pen.p(...at(g, g.len + ext * 0.9, 0.08 * side));
      pen.line([a[0], a[1] - 0.35], [b[0], b[1] - 0.35], 0xdcdce2, 0.55);
    }
  }
}

/** Chão do ponto de ônibus / terminal de carga: rua reta com faixas amarelas de parada. */
export function paintRoadStopGround(kind: 'bus' | 'truck', axis: number) {
  const r = mulberry32(3900 + axis + (kind === 'truck' ? 10 : 0));
  return ground(`roadstop.g.${kind}.${axis}`, (pen) => {
    drawRoad(pen, r, axis === 0 ? 10 : 5, true);
    const P = (a: number, b: number): Pt => (axis === 0 ? pen.p(a, b) : pen.p(b, a));
    const box = (b0: number, b1: number) => {
      const q = [P(0.12, b0), P(0.88, b0), P(0.88, b1), P(0.12, b1)];
      pen.stroke(q, 0xf2c230, 0.9, 0.95);
      if (kind === 'truck') {
        for (let k = 1; k < 6; k++) {
          const a = 0.12 + (0.76 * k) / 6;
          pen.line(P(a, b0), P(a - 0.06, b1), 0xf2c230, 0.6, 0.8);
        }
      }
    };
    box(0.32, 0.48);
    box(0.52, 0.68);
  });
}

export function paintRail(bits: number) {
  return ground(`rail.${bits}`, (pen) => drawRails(pen, bits));
}

/** Passagem de nível: axis 0 = trilho X sobre estrada no eixo Y; axis 1 = o inverso. */
export function paintCrossing(axis: number) {
  const r = mulberry32(4500 + axis);
  return ground(`crossing.${axis}`, (pen, ctx) => {
    const mask = axis === 0 ? 5 : 10;
    drawRoad(pen, r, mask, false);
    const piece = axis === 0 ? TRACK_X : TRACK_Y;
    const g = pieceGeom(piece);
    const hw = 0.13;
    const quad = (o0: number, o1: number) =>
      [
        [g.a[0] + g.n[0] * o0, g.a[1] + g.n[1] * o0],
        [g.b[0] + g.n[0] * o0, g.b[1] + g.n[1] * o0],
        [g.b[0] + g.n[0] * o1, g.b[1] + g.n[1] * o1],
        [g.a[0] + g.n[0] * o1, g.a[1] + g.n[1] * o1],
      ].map((q) => pen.p(q[0], q[1]));
    // tábuas
    ctx.save();
    pen.path(quad(-hw, hw));
    ctx.clip();
    pen.fill(quad(-hw, hw), 0x806544);
    for (let k = 0; k < 10; k++) {
      const t = k / 10;
      const a = pen.p(g.a[0] + g.d[0] * t - g.n[0] * hw, g.a[1] + g.d[1] * t - g.n[1] * hw);
      const b = pen.p(g.a[0] + g.d[0] * t + g.n[0] * hw, g.a[1] + g.d[1] * t + g.n[1] * hw);
      pen.line(a, b, 0x5e4a30, 0.4);
    }
    ctx.restore();
    drawRails(pen, bit(piece), 0, false);
    // faixas zebradas nas laterais da estrada
    for (const o of [-0.22, 0.22]) {
      for (let k = 0; k < 6; k++) {
        const t0 = 0.3 + k * 0.07;
        const p0 = pen.p(...([0, 1].map((j) => g.a[j] + g.d[j] * t0 + g.n[j] * o) as [number, number]));
        const p1 = pen.p(...([0, 1].map((j) => g.a[j] + g.d[j] * (t0 + 0.035) + g.n[j] * o) as [number, number]));
        pen.line(p0, p1, k % 2 ? 0xffffff : 0xd8342c, 1.1);
      }
    }
  });
}

export function paintStationGround(axis: number) {
  const r = mulberry32(4700 + axis);
  return ground(
    `station.g.${axis}`,
    (pen) => {
      const P = (a: number, b: number): Pt => (axis === 0 ? pen.p(a, b) : pen.p(b, a));
      speckle(pen, r, 70, [0x98938a, 0xbab6aa], 0.5, 1, 0.7);
      for (let k = 1; k < 8; k++) {
        const a = k / 8;
        pen.line(P(a, 0), P(a, 0.27), 0x8e8a80, 0.4, 0.8);
        pen.line(P(a, 0.73), P(a, 1), 0x8e8a80, 0.4, 0.8);
      }
      const band: Pt[] = [P(-0.05, 0.28), P(1.05, 0.28), P(1.05, 0.72), P(-0.05, 0.72)];
      pen.fill(band, 0x5a5448);
      drawRails(pen, bit(axis === 0 ? TRACK_X : TRACK_Y), 0.19, true, 9);
      for (const b of [0.27, 0.73]) pen.line(P(-0.05, b), P(1.05, b), 0xead04c, 0.9);
      for (const b of [0.255, 0.745]) pen.line(P(-0.05, b), P(1.05, b), 0xf6f2e6, 0.35, 0.8);
    },
    0xaca79a,
  );
}
