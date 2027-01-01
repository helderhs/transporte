import { dirKey, segKey } from '../sim/signals';
import { EDGE_MID, Obj } from '../world/types';
import type { World } from '../world/World';
import { nextSegs } from './graph';
import { bit, LAYER_GROUND, makeSeg, PIECE_EDGES, pieceIsolated, reverseSeg, TRACK_LEFT, TRACK_LOWER, TRACK_RIGHT, TRACK_UPPER, type Seg } from './track';

/** O traçado das vias, sem olhar para sinais nem trens: vias paralelas e trechos corridos entre um desvio e outro. */

/** Rumo do trecho, sem normalizar. */
export const heading = (s: Seg): [number, number] => [EDGE_MID[s.to][0] - EDGE_MID[s.from][0], EDGE_MID[s.to][1] - EDGE_MID[s.from][1]];

// ------------------------------------------------------------ vias ao lado

/** A peça da via paralela encostada nesta: dx/dy = para que lado. */
const ACROSS: Record<number, { piece: number; dx: number; dy: number; sx: number; sy: number }[]> = {
  0: [{ piece: 0, dx: 0, dy: 1, sx: 0, sy: 1 }, { piece: 0, dx: 0, dy: -1, sx: 0, sy: -1 }],
  1: [{ piece: 1, dx: 1, dy: 0, sx: 1, sy: 0 }, { piece: 1, dx: -1, dy: 0, sx: -1, sy: 0 }],
  [TRACK_UPPER]: [{ piece: TRACK_LOWER, dx: 0, dy: 0, sx: 1, sy: 1 }, { piece: TRACK_LOWER, dx: -1, dy: -1, sx: -1, sy: -1 }],
  [TRACK_LOWER]: [{ piece: TRACK_UPPER, dx: 1, dy: 1, sx: 1, sy: 1 }, { piece: TRACK_UPPER, dx: 0, dy: 0, sx: -1, sy: -1 }],
  [TRACK_LEFT]: [{ piece: TRACK_RIGHT, dx: 0, dy: 0, sx: 1, sy: -1 }, { piece: TRACK_RIGHT, dx: -1, dy: 1, sx: -1, sy: 1 }],
  [TRACK_RIGHT]: [{ piece: TRACK_LEFT, dx: 1, dy: -1, sx: 1, sy: -1 }, { piece: TRACK_LEFT, dx: 0, dy: 0, sx: -1, sy: 1 }],
};

/**
 * O trecho da via vizinha do mesmo dono, no mesmo rumo, do lado `side` (1 = direita de quem anda, -1 = esquerda). `step` = 1 para a
 * encostada, 2 para a que deixa um quadro de espaço no meio; sem dizer, a primeira que houver.
 */
export function across(w: World, s: Seg, side: number, step?: number): Seg | null {
  if (!step) return across(w, s, side, 1) ?? across(w, s, side, 2);
  if (s.layer !== LAYER_GROUND) return null;
  const [hx, hy] = heading(s);
  let { x, y, piece } = s;
  for (let k = 0; k < step; k++) {
    const o = ACROSS[piece].find((c) => (c.sx * -hy + c.sy * hx) * side > 0)!;
    x += o.dx;
    y += o.dy;
    piece = o.piece;
  }
  if (!w.inside(x, y)) return null;
  const i = w.idx(x, y);
  if (!(w.track[i] & bit(piece)) || w.obj[i] === Obj.Station || w.obj[i] === Obj.RailDepot || w.railOwner[i] !== w.railOwner[w.idx(s.x, s.y)]) return null;
  const [a, b] = PIECE_EDGES[piece];
  const seg = makeSeg(x, y, piece, a, b);
  const [nx, ny] = heading(seg);
  return hx * nx + hy * ny > 0 ? seg : reverseSeg(seg);
}

/** Vias de cada lado que contam como parte do mesmo feixe. */
export const MAX_LANES = 7;

const halves = new WeakMap<World, { rev: number; of: Map<number, boolean> }>();

/** O trecho está na metade esquerda do feixe de vias, que é a de quem vem de frente? Fica guardado até a ferrovia mudar. */
export function onLeftHalf(w: World, s: Seg): boolean {
  let c = halves.get(w);
  if (!c || c.rev !== w.rev) halves.set(w, (c = { rev: w.rev, of: new Map() }));
  const key = dirKey(w, s);
  let left = c.of.get(key);
  if (left === undefined) c.of.set(key, (left = countLeftHalf(w, s)));
  return left;
}

function countLeftHalf(w: World, s: Seg): boolean {
  const count = (side: number, max: number) => {
    let n = 0;
    for (let q = across(w, s, side); q && n < max; q = across(w, q, side)) n++;
    return n;
  };
  const right = count(1, MAX_LANES);
  return right > 0 && count(-1, right) < right;
}

// ------------------------------------------------------------ trechos corridos

/** Lugar onde trens de caminhos diferentes se encontram: desvio, cruzamento ou plataforma. */
export function isBarrier(w: World, s: Seg) {
  if (s.layer !== LAYER_GROUND) return false;
  const i = w.idx(s.x, s.y);
  if (w.obj[i] === Obj.Station || w.obj[i] === Obj.RailDepot || !pieceIsolated(w.track[i], s.piece)) return true;
  return s.piece < 2 && (w.track[i] & bit(1 - s.piece)) !== 0;
}

/** Via corrida, de um desvio ao outro, num sentido. */
export interface Line {
  segs: Seg[];
  /** chave de cada trecho (`segKey`) */
  keys: number[];
  /** do começo da via até o começo de cada trecho; o último valor é o comprimento dela */
  at: number[];
  /** fecha em si mesma, sem nenhum desvio */
  ring: boolean;
  /** ver `circles` (`null` = ainda não calculado) */
  circles: boolean | null;
  /** o trem que espera para passar por aqui no sentido contrário (ver `askForTurn`, em pbs.ts) */
  askedBy: { asks: Line | null } | null;
}

const cache = new WeakMap<World, { rev: number; of: Map<number, { line: Line; k: number }> }>();

/** A via corrida de que o trecho faz parte e a posição dele nela (um desvio é sempre uma só dele). Fica guardada até a ferrovia mudar. */
export function lineOf(w: World, s: Seg): { line: Line; k: number } {
  let c = cache.get(w);
  if (!c || c.rev !== w.rev) cache.set(w, (c = { rev: w.rev, of: new Map() }));
  const home = dirKey(w, s);
  const known = c.of.get(home);
  if (known) return known;
  const run = (from: Seg) => {
    const out: Seg[] = [];
    for (let at = from; ; ) {
      const next = nextSegs(w, at);
      if (next.length !== 1 || isBarrier(w, next[0])) return { out, ring: false };
      at = next[0];
      if (dirKey(w, at) === home || dirKey(w, reverseSeg(at)) === home) return { out, ring: true };
      out.push(at);
    }
  };
  const alone = isBarrier(w, s);
  const fore = alone ? { out: [], ring: false } : run(s);
  const back = alone || fore.ring ? [] : run(reverseSeg(s)).out.map(reverseSeg).reverse();
  let segs = [...back, s, ...fore.out];
  let mine = back.length;
  if (fore.ring) {
    // numa volta sem desvios qualquer trecho poderia ser o primeiro: começa sempre pelo mesmo, não por onde se perguntou
    const keys = segs.map((q) => dirKey(w, q));
    const first = keys.indexOf(Math.min(...keys));
    segs = [...segs.slice(first), ...segs.slice(0, first)];
    mine = (segs.length - first) % segs.length;
  }
  const at = [0];
  for (const q of segs) at.push(at[at.length - 1] + q.len);
  const line: Line = { segs, keys: segs.map((q) => segKey(w, q)), at, ring: fore.ring, circles: null, askedBy: null };
  segs.forEach((q, k) => c.of.set(dirKey(w, q), { line, k }));
  return { line, k: mine };
}

/** Saindo do trecho `s` só se chega a um depósito ou a um fim de linha, sem nenhum outro desvio? */
function isStub(w: World, s: Seg): boolean {
  const [next] = nextSegs(w, s);
  if (!next) return true;
  if (isBarrier(w, next)) return false;
  const { line } = lineOf(w, next);
  return !line.ring && !nextSegs(w, line.segs[line.segs.length - 1]).length;
}

/** Neste desvio se encontra outra via que leva a algum lugar? A que só leva a um depósito não conta. */
function forks(w: World, s: Seg): boolean {
  const i = w.idx(s.x, s.y);
  if (w.obj[i] === Obj.Station || w.obj[i] === Obj.RailDepot) return true;
  return PIECE_EDGES.some(
    ([a, b], p) =>
      p !== s.piece && (w.track[i] & bit(p)) !== 0 && [makeSeg(s.x, s.y, p, a, b), makeSeg(s.x, s.y, p, b, a)].some((o) => o.to !== s.from && o.to !== s.to && !isStub(w, o)),
  );
}

const trunks = new WeakMap<World, { rev: number; of: Map<number, number> }>();

/** A via de `s`, nos dois sentidos, até onde ela encontra outra que leva a algum lugar: um número por via, guardado até a ferrovia mudar. */
export function trunkOf(w: World, s: Seg): number {
  let c = trunks.get(w);
  if (!c || c.rev !== w.rev) trunks.set(w, (c = { rev: w.rev, of: new Map() }));
  const id = segKey(w, s);
  const known = c.of.get(id);
  if (known !== undefined) return known;
  c.of.set(id, id);
  if (isBarrier(w, s) && forks(w, s)) return id;
  for (const from of [s, reverseSeg(s)]) {
    for (let at = from; ; ) {
      const next = nextSegs(w, at).find((o) => !isBarrier(w, o) || !forks(w, o));
      if (!next || c.of.has(segKey(w, next))) break;
      c.of.set(segKey(w, next), id);
      at = next;
    }
  }
  return id;
}

/**
 * Quem passa por `s` consegue voltar a passar por ali, no mesmo sentido, sem usar a mesma via ao contrário? Vale dar meia-volta
 * nas plataformas, nos depósitos e em fim de linha. Onde não consegue, a via serve à ida e à volta: um trem parado nela fica no
 * caminho de quem vem de frente.
 */
export function circles(w: World, s: Seg): boolean {
  const { line } = lineOf(w, s);
  if (line.circles !== null) return line.circles;
  const start = line.segs[0];
  const home = dirKey(w, start);
  const seen = new Set([dirKey(w, reverseSeg(start))]);
  const stack = nextSegs(w, start);
  let back = false;
  while (stack.length && !back) {
    const at = stack.pop()!;
    const k = dirKey(w, at);
    if (k === home) back = true;
    if (seen.has(k)) continue;
    seen.add(k);
    const opts = nextSegs(w, at);
    stack.push(...opts);
    if (!opts.length || (at.layer === LAYER_GROUND && w.obj[w.idx(at.x, at.y)] === Obj.Station)) stack.push(reverseSeg(at));
  }
  return (line.circles = back);
}
