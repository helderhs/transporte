import { css, shade } from '../core/color';
import { axisPiece, bit } from '../rail/track';
import { HEIGHT_PX } from '../world/World';
import { paint, type PaintedSprite } from './atlas';
import { LIGHT_LEFT, LIGHT_RIGHT, Pen, type Pt } from './iso';
import { drawRails, ground } from './paintTerrain';

/**
 * Túneis e pontes ferroviárias. Coordenadas (a, b):
 *  a = ao longo da obra (0 = borda de fora, 1 = borda de dentro / em direção à estrutura)
 *  b = atravessando a via (0..1)
 * `dir` = direção que aponta para dentro da estrutura (0 NE, 1 SE, 2 SW, 3 NW).
 */
function mapAB(dir: number) {
  return (a: number, b: number): [number, number] => {
    switch (dir) {
      case 1:
        return [a, b]; // SE: u = a
      case 3:
        return [1 - a, b]; // NW: u = 1 - a
      case 2:
        return [b, a]; // SW: v = a
      default:
        return [b, 1 - a]; // NE: v = 1 - a
    }
  };
}

const STONE = 0xb5aa98;
const STONE_DARK = 0x7e7669;
const STEEL = 0xa04535;
const H = HEIGHT_PX;

/** Objeto ocupando um tile (origem = canto N), com espaço extra acima e abaixo. */
function tileSprite(key: string, above: number, below: number, fn: (pen: Pen, ctx: CanvasRenderingContext2D) => void): PaintedSprite {
  return paint(key, 68, 34 + above + below, 34, above, (ctx) => fn(new Pen(ctx, 34, above), ctx));
}

/** Caixa em coordenadas (a, b), convertida para u/v. */
function boxAB(pen: Pen, M: ReturnType<typeof mapAB>, a0: number, b0: number, a1: number, b1: number, z0: number, z1: number, color: number, top?: number) {
  const p = M(a0, b0);
  const q = M(a1, b1);
  pen.box(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), z0, z1, color, { top });
}

// ------------------------------------------------------------------ túnel

/** Trilho na boca do túnel: plano (no nível do túnel), só até o portal. */
export function paintTunnelRail(dir: number): PaintedSprite {
  const M = mapAB(dir);
  return ground(`tunnel.rail.${dir}`, (pen, ctx) => {
    const P = (a: number, b: number) => pen.p(...M(a, b));
    ctx.save();
    pen.path([P(-0.2, -0.2), P(0.7, -0.2), P(0.7, 1.2), P(-0.2, 1.2)]);
    ctx.clip();
    drawRails(pen, bit(axisPiece(dir)), 0.2, true, 31);
    ctx.restore();
  });
}

export function paintTunnelPortal(dir: number): PaintedSprite {
  const M = mapAB(dir);
  return tileSprite(`tunnel.portal.${dir}`, 34, 0, (pen) => {
    const P = (a: number, b: number, z: number): Pt => pen.p(...M(a, b), z);
    const top = H + 7;
    // muros laterais do corte (do chão até o portal, acompanhando a encosta)
    for (const b of [0.1, 0.9]) {
      pen.fill([P(0.05, b, 0), P(0.68, b, 0), P(0.68, b, H + 2), P(0.3, b, 2)], shade(STONE, 0.82));
      pen.stroke([P(0.05, b, 0), P(0.68, b, 0), P(0.68, b, H + 2), P(0.3, b, 2)], STONE_DARK, 0.4);
    }
    // parede do portal
    boxAB(pen, M, 0.62, 0.02, 0.76, 0.98, 0, top, STONE, shade(STONE, 1.08));
    // arco (só aparece quando a face do portal está virada para quem olha)
    const outward = (dir + 2) & 3;
    if (outward === 1 || outward === 2) {
      const p = M(0.62, 0);
      const q = M(0.62, 1);
      const face =
        outward === 1
          ? pen.rightFace(Math.min(p[1], q[1]), Math.max(p[1], q[1]), Math.max(M(0.62, 0.5)[0], M(0.76, 0.5)[0]), 0, top)
          : pen.leftFace(Math.min(p[0], q[0]), Math.max(p[0], q[0]), Math.max(M(0.62, 0.5)[1], M(0.76, 0.5)[1]), 0, top);
      const light = outward === 1 ? LIGHT_RIGHT : LIGHT_LEFT;
      const arch: Pt[] = [face(0.3, 0)];
      for (let k = 0; k <= 12; k++) {
        const ang = Math.PI - (k / 12) * Math.PI;
        arch.push(face(0.5 + Math.cos(ang) * 0.2, 0.52 + Math.sin(ang) * 0.3));
      }
      arch.push(face(0.7, 0));
      pen.fill(arch, 0x15130f);
      // pedras do arco
      for (let k = 0; k <= 8; k++) {
        const ang = Math.PI - (k / 8) * Math.PI;
        const r0 = face(0.5 + Math.cos(ang) * 0.2, 0.52 + Math.sin(ang) * 0.3);
        const r1 = face(0.5 + Math.cos(ang) * 0.27, 0.52 + Math.sin(ang) * 0.4);
        pen.line(r0, r1, shade(STONE_DARK, light), 0.5);
      }
      for (const t of [0.25, 0.85]) pen.line(face(0, t), face(1, t), shade(STONE_DARK, light), 0.35, 0.6);
    }
  });
}

// ------------------------------------------------------------------ ponte

/** Cabeceira: rampa de pedra subindo um nível até o tabuleiro. */
export function paintBridgeHead(dir: number, kind: 'rail' | 'road' = 'rail'): PaintedSprite {
  const M = mapAB(dir);
  return tileSprite(kind === 'road' ? `bridge.head.road.${dir}` : `bridge.head.${dir}`, 30, 0, (pen) => {
    const P = (a: number, b: number, z: number): Pt => pen.p(...M(a, b), z);
    const z = (a: number) => H * Math.max(0, Math.min(1, a / 0.9));
    const b0 = 0.18;
    const b1 = 0.82;
    // parede de fundo (só o contorno) e lateral visível (b = b1 aponta para +u/+v)
    const wedge = (b: number, color: number) => {
      const pts: Pt[] = [P(0, b, 0), P(1, b, 0), P(1, b, z(1)), P(0.9, b, z(0.9))];
      for (let k = 8; k >= 0; k--) pts.push(P(k / 10, b, z(k / 10)));
      pen.fill(pts, color);
      pen.stroke(pts, STONE_DARK, 0.4);
    };
    wedge(b0, shade(STONE, 0.7));
    // pista de cascalho (ferrovia) ou asfalto (rodovia)
    const deck: Pt[] = [];
    for (let k = 0; k <= 10; k++) deck.push(P(k / 10, b0, z(k / 10)));
    for (let k = 10; k >= 0; k--) deck.push(P(k / 10, b1, z(k / 10)));
    pen.fill(deck, kind === 'road' ? 0x55595f : 0x8b806c);
    if (kind === 'road') {
      // faixa central tracejada
      for (let k = 0; k < 4; k++) {
        const a0 = k / 4 + 0.04;
        const a1 = a0 + 0.12;
        pen.line(P(a0, 0.5, z(a0) + 0.2), P(a1, 0.5, z(a1) + 0.2), 0xf2efe2, 0.7);
      }
    }
    // dormentes e trilhos subindo a rampa
    for (let k = 0; k < (kind === 'road' ? 0 : 8); k++) {
      const a = (k + 0.5) / 8;
      pen.line(P(a, 0.33, z(a) + 0.3), P(a, 0.67, z(a) + 0.3), 0x6b4a2c, 1.1);
    }
    for (const b of kind === 'road' ? [] : [0.42, 0.58]) {
      const pts: Pt[] = [];
      for (let k = 0; k <= 10; k++) pts.push(P(k / 10, b, z(k / 10) + 0.8));
      pen.stroke(pts, 0x3b3836, 1.2, 1, false);
      pen.stroke(
        pts.map(([x, y]) => [x, y - 0.35] as Pt),
        0xdcdce2,
        0.5,
        1,
        false,
      );
    }
    wedge(b1, STONE);
    // guarda-corpo baixo
    for (const b of [b0, b1]) {
      const pts: Pt[] = [];
      for (let k = 3; k <= 10; k++) pts.push(P(k / 10, b, z(k / 10) + 3));
      pen.stroke(pts, STEEL, 0.9, 1, false);
    }
  });
}

/** Tabuleiro (lado de trás + pista + trilhos). axis: 0 = ao longo de x (u), 1 = ao longo de y (v). */
export function paintBridgeDeck(axis: number, kind: 'rail' | 'road' = 'rail'): PaintedSprite {
  const M = mapAB(axis === 0 ? 1 : 2);
  return tileSprite(kind === 'road' ? `bridge.deck.road.${axis}` : `bridge.deck.${axis}`, 22, 8, (pen) => {
    const P = (a: number, b: number, z: number): Pt => pen.p(...M(a, b), z);
    truss(pen, P, 0.16, 0.85);
    boxAB(pen, M, 0, 0.16, 1, 0.84, -3.5, 0, 0x4a4c50, kind === 'road' ? 0x55595f : 0x8b806c);
    if (kind === 'road') {
      for (const a of [0.1, 0.6]) pen.line(P(a, 0.5, 0.3), P(a + 0.25, 0.5, 0.3), 0xf2efe2, 0.7);
      return;
    }
    for (let k = 0; k < 8; k++) {
      const a = (k + 0.5) / 8;
      pen.line(P(a, 0.33, 0.4), P(a, 0.67, 0.4), 0x6b4a2c, 1.1);
    }
    for (const b of [0.42, 0.58]) {
      pen.line(P(-0.02, b, 1), P(1.02, b, 1), 0x3b3836, 1.2);
      pen.line(P(-0.02, b, 1.35), P(1.02, b, 1.35), 0xdcdce2, 0.5);
    }
  });
}

/** Treliça do lado da frente (desenhada por cima dos trens). */
export function paintBridgeNear(axis: number): PaintedSprite {
  const M = mapAB(axis === 0 ? 1 : 2);
  return tileSprite(`bridge.near.${axis}`, 22, 8, (pen) => {
    const P = (a: number, b: number, z: number): Pt => pen.p(...M(a, b), z);
    truss(pen, P, 0.84, 1);
  });
}

function truss(pen: Pen, P: (a: number, b: number, z: number) => Pt, b: number, alpha: number) {
  const top = 11;
  const col = shade(STEEL, b > 0.5 ? 1 : 0.8);
  pen.line(P(-0.02, b, top), P(1.02, b, top), col, 1.4, alpha);
  pen.line(P(-0.02, b, 0), P(1.02, b, 0), col, 1.4, alpha);
  for (const a of [0, 0.5, 1]) pen.line(P(a, b, 0), P(a, b, top), col, 1, alpha);
  pen.line(P(0, b, 0), P(0.5, b, top), col, 0.8, alpha);
  pen.line(P(0.5, b, top), P(1, b, 0), col, 0.8, alpha);
}

/** Pilar sob o tabuleiro, com `levels` níveis de altura até o chão. */
export function paintBridgePillar(axis: number, levels: number): PaintedSprite {
  const M = mapAB(axis === 0 ? 1 : 2);
  const depth = levels * H;
  return tileSprite(`bridge.pillar.${axis}.${levels}`, 4, depth + 4, (pen, ctx) => {
    const [x, y] = pen.p(...M(0.5, 0.5), -depth);
    ctx.fillStyle = 'rgba(14, 30, 46, 0.22)';
    ctx.beginPath();
    ctx.ellipse(x + 3.5, y + 1.2, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    boxAB(pen, M, 0.42, 0.3, 0.58, 0.7, -depth, -3.5, 0xbab3a6);
  });
}

export const MAX_PILLAR = 12;
