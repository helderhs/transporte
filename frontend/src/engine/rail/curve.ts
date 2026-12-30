import { EDGE_DX, EDGE_DY, EDGE_MID, Obj, opposite } from '../world/types';
import type { World } from '../world/World';
import { bit, LAYER_GROUND, PIECE_EDGES, type Seg } from './track';

/**
 * Curva suave da via. O desenho dos trilhos, a faixa da rota e a posição dos trens usam estas funções:
 * é o que mantém as rodas em cima do trilho. (A física continua medindo o trecho em linha reta.)
 */

type V2 = [number, number];

/** Tile em que a via é sempre reta: estação, depósito, túnel, ponte, ponto de passagem e passagem de nível. */
export function straightTrack(w: World, i: number) {
  const o = w.obj[i];
  return o === Obj.Station || o === Obj.RailDepot || o === Obj.Tunnel || o === Obj.BridgeHead || o === Obj.Waypoint || w.road[i] !== 0;
}

/** Quantas peças do tile tocam a borda e. */
export function piecesAtEdge(track: number, e: number) {
  let n = 0;
  for (let p = 0; p < 6; p++) if (track & bit(p) && (PIECE_EDGES[p][0] === e || PIECE_EDGES[p][1] === e)) n++;
  return n;
}

function chord(from: number, to: number): V2 {
  const a = EDGE_MID[from];
  const b = EDGE_MID[to];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
}

/** Direção (unitária) da via que continua do outro lado da borda e, afastando-se dela. null se não há via ou se ela se divide. */
function beyond(w: World, x: number, y: number, e: number): { d: V2; straight: boolean } | null {
  const nx = x + EDGE_DX[e];
  const ny = y + EDGE_DY[e];
  if (!w.inside(nx, ny)) return null;
  const i = w.idx(nx, ny);
  const t = w.track[i];
  const back = opposite(e);
  if (!t || piecesAtEdge(t, back) !== 1) return null;
  for (let p = 0; p < 6; p++) {
    if (!(t & bit(p))) continue;
    const [a, b] = PIECE_EDGES[p];
    if (a === back) return { d: chord(a, b), straight: straightTrack(w, i) };
    if (b === back) return { d: chord(b, a), straight: straightTrack(w, i) };
  }
  return null;
}

/** Várias vias podem acabar na mesma borda: é a peça de menor número que cuida do que se põe ali uma vez só. */
export function leadsEdge(track: number, p: number, e: number) {
  for (let q = 0; q < p; q++) if (track & bit(q) && PIECE_EDGES[q].includes(e)) return false;
  return true;
}

/** A via continua no tile vizinho pela borda e? (fora do mapa conta como sim: não precisa de para-choque) */
export function trackLinked(w: World, x: number, y: number, e: number) {
  const nx = x + EDGE_DX[e];
  const ny = y + EDGE_DY[e];
  return !w.inside(nx, ny) || piecesAtEdge(w.track[w.idx(nx, ny)], opposite(e)) > 0;
}

/**
 * Tangente da peça que liga as bordas `from` → `to` na sua ponta `at` (uma das duas), no sentido from → to.
 *  - emenda simples: bissetriz das duas peças; se a vizinha é sempre reta, a direção dela;
 *  - desvio: cada ramo sai na direção do tronco, e o tronco segue reto;
 *  - vias que se encontram em V, sem um tronco que as continue: todas chegam de frente para a borda, como se ele estivesse lá.
 */
export function trackTangent(w: World, x: number, y: number, from: number, to: number, at: number): V2 {
  const d = chord(from, to);
  const i = w.idx(x, y);
  if (straightTrack(w, i)) return d;
  const n = beyond(w, x, y, at);
  const s = at === to ? 1 : -1;
  const facing: V2 = [EDGE_DX[at] * s, EDGE_DY[at] * s];
  if (!n) return piecesAtEdge(w.track[i], at) > 1 ? facing : d;
  const ox = n.d[0] * s;
  const oy = n.d[1] * s;
  // duas diagonais em ângulo reto
  if (ox * d[0] + oy * d[1] <= 0.25) return facing;
  if (n.straight || piecesAtEdge(w.track[i], at) > 1) return [ox, oy];
  const l = Math.hypot(ox + d[0], oy + d[1]);
  return [(ox + d[0]) / l, (oy + d[1]) / l];
}

export interface TrackCurve {
  a: V2;
  b: V2;
  t0: V2;
  t1: V2;
  len: number;
  /** false: dá para desenhar com um trecho só */
  curved: boolean;
}

/** Curva da peça from → to do tile (coordenadas do mapa). */
export function trackCurve(w: World, x: number, y: number, from: number, to: number): TrackCurve {
  const d = chord(from, to);
  const t0 = trackTangent(w, x, y, from, to, from);
  const t1 = trackTangent(w, x, y, from, to, to);
  const a: V2 = [x + EDGE_MID[from][0], y + EDGE_MID[from][1]];
  const b: V2 = [x + EDGE_MID[to][0], y + EDGE_MID[to][1]];
  const curved = t0[0] * d[0] + t0[1] * d[1] < 0.996 || t1[0] * d[0] + t1[1] * d[1] < 0.996;
  return { a, b, t0, t1, len: Math.hypot(b[0] - a[0], b[1] - a[1]), curved };
}

/** Ponto e direção (unitária) na fração t da curva (Hermite). */
export function curveAt(c: TrackCurve, t: number): { x: number; y: number; dx: number; dy: number } {
  const m = c.len * 0.92;
  const t2 = t * t;
  const t3 = t2 * t;
  const h1 = t3 - 2 * t2 + t;
  const h2 = 3 * t2 - 2 * t3;
  const h3 = t3 - t2;
  const g1 = 3 * t2 - 4 * t + 1;
  const g2 = 6 * t - 6 * t2;
  const g3 = 3 * t2 - 2 * t;
  const dx = g1 * c.t0[0] * m + g2 * (c.b[0] - c.a[0]) + g3 * c.t1[0] * m;
  const dy = g1 * c.t0[1] * m + g2 * (c.b[1] - c.a[1]) + g3 * c.t1[1] * m;
  const l = Math.hypot(dx, dy) || 1;
  return {
    x: c.a[0] + h1 * c.t0[0] * m + h2 * (c.b[0] - c.a[0]) + h3 * c.t1[0] * m,
    y: c.a[1] + h1 * c.t0[1] * m + h2 * (c.b[1] - c.a[1]) + h3 * c.t1[1] * m,
    dx: dx / l,
    dy: dy / l,
  };
}

/** Curva de um trecho percorrido por trem (em túnel, ponte e depósito é reta). */
export function segCurve(w: World, s: Seg): TrackCurve {
  if (s.layer === LAYER_GROUND) return trackCurve(w, s.x, s.y, s.from, s.to);
  const d = chord(s.from, s.to);
  const a: V2 = [s.x + EDGE_MID[s.from][0], s.y + EDGE_MID[s.from][1]];
  const b: V2 = [s.x + EDGE_MID[s.to][0], s.y + EDGE_MID[s.to][1]];
  return { a, b, t0: d, t1: d, len: Math.hypot(b[0] - a[0], b[1] - a[1]), curved: false };
}
