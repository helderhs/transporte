import { EDGE_MID, NE, NW, SE, SW } from '../world/types';

/**
 * As 6 peças de trilho possíveis num tile plano (mesmo modelo do OpenTTD).
 *  X     : liga NW <-> SE (reta ao longo do eixo x)
 *  Y     : liga NE <-> SW (reta ao longo do eixo y)
 *  UPPER : liga NE <-> NW (diagonal perto do canto N — horizontal na tela)
 *  LOWER : liga SE <-> SW (diagonal perto do canto S — horizontal na tela)
 *  LEFT  : liga SW <-> NW (diagonal perto do canto W — vertical na tela)
 *  RIGHT : liga NE <-> SE (diagonal perto do canto E — vertical na tela)
 */
export const TRACK_X = 0;
export const TRACK_Y = 1;
export const TRACK_UPPER = 2;
export const TRACK_LOWER = 3;
export const TRACK_LEFT = 4;
export const TRACK_RIGHT = 5;

export const PIECE_EDGES: readonly (readonly [number, number])[] = [
  [NW, SE],
  [NE, SW],
  [NE, NW],
  [SE, SW],
  [SW, NW],
  [NE, SE],
];

export const PIECE_NAMES = ['reta X', 'reta Y', 'diagonal superior', 'diagonal inferior', 'diagonal esquerda', 'diagonal direita'];

export const bit = (p: number) => 1 << p;

export function pieceLength(p: number) {
  return p < 2 ? 1 : Math.SQRT1_2;
}

export function pieceForEdges(a: number, b: number): number {
  for (let p = 0; p < 6; p++) {
    const [e0, e1] = PIECE_EDGES[p];
    if ((e0 === a && e1 === b) || (e0 === b && e1 === a)) return p;
  }
  return -1;
}

/** A peça não divide nenhuma borda com outra do mesmo tile (não faz parte de uma junção). */
export function pieceIsolated(bits: number, piece: number) {
  const [a, b] = PIECE_EDGES[piece];
  for (let q = 0; q < 6; q++) {
    if (q === piece || !(bits & bit(q))) continue;
    const [c, d] = PIECE_EDGES[q];
    if (c === a || c === b || d === a || d === b) return false;
  }
  return true;
}

export function countPieces(bits: number) {
  let n = 0;
  for (let p = 0; p < 6; p++) if (bits & (1 << p)) n++;
  return n;
}

export interface PieceGeom {
  a: readonly [number, number];
  b: readonly [number, number];
  d: [number, number];
  n: [number, number];
  len: number;
}

export function pieceGeom(p: number): PieceGeom {
  const [e0, e1] = PIECE_EDGES[p];
  const a = EDGE_MID[e0];
  const b = EDGE_MID[e1];
  const du = b[0] - a[0];
  const dv = b[1] - a[1];
  const len = Math.sqrt(du * du + dv * dv);
  return { a, b, d: [du / len, dv / len], n: [-dv / len, du / len], len };
}

/** Peça sugerida pela posição do mouse dentro do tile (estilo "autorail" do OpenTTD). */
export function pickPiece(fu: number, fv: number): number {
  const dN = fu + fv;
  const dE = 1 - fu + fv;
  const dS = 2 - fu - fv;
  const dW = fu + 1 - fv;
  const m = Math.min(dN, dE, dS, dW);
  if (m < 0.62) {
    if (m === dN) return TRACK_UPPER;
    if (m === dE) return TRACK_RIGHT;
    if (m === dS) return TRACK_LOWER;
    return TRACK_LEFT;
  }
  return Math.abs(fv - 0.5) < Math.abs(fu - 0.5) ? TRACK_X : TRACK_Y;
}

export interface Placement {
  x: number;
  y: number;
  piece: number;
}

/** Próxima peça numa linha diagonal (horizontal ou vertical na tela). */
function stepDiagonal(pl: Placement, forward: boolean): Placement {
  const { x, y, piece } = pl;
  switch (piece) {
    // horizontal: forward = para a direita na tela
    case TRACK_LOWER:
      return forward ? { x: x + 1, y, piece: TRACK_UPPER } : { x, y: y + 1, piece: TRACK_UPPER };
    case TRACK_UPPER:
      return forward ? { x, y: y - 1, piece: TRACK_LOWER } : { x: x - 1, y, piece: TRACK_LOWER };
    // vertical: forward = para baixo na tela
    case TRACK_RIGHT:
      return forward ? { x: x + 1, y, piece: TRACK_LEFT } : { x, y: y - 1, piece: TRACK_LEFT };
    case TRACK_LEFT:
      return forward ? { x, y: y + 1, piece: TRACK_RIGHT } : { x: x - 1, y, piece: TRACK_RIGHT };
  }
  return pl;
}

const MAX_DRAG = 64;

/**
 * Converte um arrasto do mouse (início e fim em coordenadas fracionárias de tile)
 * numa lista de peças, como a ferramenta de trilho do OpenTTD:
 *  - arrasto ao longo de um eixo -> retas X ou Y
 *  - arrasto horizontal/vertical na tela -> diagonal alternando peças de canto
 */
export function railDragPath(sx: number, sy: number, ex: number, ey: number): Placement[] {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fu = sx - x0;
  const fv = sy - y0;
  const dtx = ex - sx;
  const dty = ey - sy;
  if (Math.hypot(dtx, dty) < 0.45) return [{ x: x0, y: y0, piece: pickPiece(fu, fv) }];

  const oct = ((Math.round(Math.atan2(dty, dtx) / (Math.PI / 4)) % 8) + 8) % 8;
  const out: Placement[] = [];
  switch (oct) {
    case 0:
    case 4: {
      const x1 = Math.floor(ex);
      const step = x1 >= x0 ? 1 : -1;
      for (let x = x0, i = 0; i < MAX_DRAG; x += step, i++) {
        out.push({ x, y: y0, piece: TRACK_X });
        if (x === x1) break;
      }
      break;
    }
    case 2:
    case 6: {
      const y1 = Math.floor(ey);
      const step = y1 >= y0 ? 1 : -1;
      for (let y = y0, i = 0; i < MAX_DRAG; y += step, i++) {
        out.push({ x: x0, y, piece: TRACK_Y });
        if (y === y1) break;
      }
      break;
    }
    case 1:
    case 5: {
      // vertical na tela
      const down = oct === 1;
      let pl: Placement = { x: x0, y: y0, piece: fu > fv ? TRACK_RIGHT : TRACK_LEFT };
      const n = Math.min(MAX_DRAG, Math.round(Math.abs(dtx + dty)) + 1);
      for (let i = 0; i < n; i++) {
        out.push(pl);
        pl = stepDiagonal(pl, down);
      }
      break;
    }
    default: {
      // horizontal na tela
      const right = oct === 7;
      let pl: Placement = { x: x0, y: y0, piece: fu + fv < 1 ? TRACK_UPPER : TRACK_LOWER };
      const n = Math.min(MAX_DRAG, Math.round(Math.abs(dtx - dty)) + 1);
      for (let i = 0; i < n; i++) {
        out.push(pl);
        pl = stepDiagonal(pl, right);
      }
    }
  }
  return out;
}

/** Camada da via: superfície, dentro de túnel ou sobre ponte. */
export const LAYER_GROUND = 0;
export const LAYER_TUNNEL = 1;
export const LAYER_BRIDGE = 2;
/** dentro do galpão do depósito (invisível) */
export const LAYER_DEPOT = 3;

/** Um trecho percorrido por um trem: peça de um tile, entrando por `from` e saindo por `to`. */
export interface Seg {
  x: number;
  y: number;
  piece: number;
  from: number;
  to: number;
  len: number;
  layer: number;
}

export function makeSeg(x: number, y: number, piece: number, from: number, to: number, layer = LAYER_GROUND): Seg {
  return { x, y, piece, from, to, len: pieceLength(piece), layer };
}

export function reverseSeg(s: Seg): Seg {
  return { ...s, from: s.to, to: s.from };
}

export function axisPiece(dir: number) {
  return dir === SE || dir === NW ? TRACK_X : TRACK_Y;
}
