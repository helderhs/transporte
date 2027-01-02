import { dirKey, SIG_BOTH, signalBit, signalFacing, signalFor } from '../sim/signals';
import { checkSignal, COST } from '../world/construction';
import { EDGE_MID } from '../world/types';
import type { World } from '../world/World';
import { nextSegs } from './graph';
import { across, circles, heading, isBarrier, MAX_LANES } from './layout';
import { Heap } from './route';
import { bit, LAYER_GROUND, makeSeg, PIECE_EDGES, reverseSeg, type Placement, type Seg } from './track';

/**
 * Onde ficam os sinais que o jogador coloca. Um clique põe um só (ou vira o que já está ali). Arrastar pela via põe vários, com o
 * espaço pedido e, se ele quiser, também nas vias ao lado. De mão única, no sentido do arrasto: metade das vias vai, a outra
 * metade volta. De mão dupla, com um semáforo para cada lado, tanto faz para onde se arrasta.
 *
 * Um sinal é um lugar onde um trem pode ficar parado, então o arrasto só põe onde isso não atrapalha: logo antes de cada desvio,
 * nunca logo depois (a cauda ficaria em cima dele; o de mão dupla pode, porque ali só espera quem vem do outro lado). O de mão
 * única também nunca num trecho por onde o trem tem de voltar, como a chegada de uma estação final.
 */

export type SignalKind = 'oneway' | 'twoway' | 'erase';
export const GAP_MIN = 1;
export const GAP_MAX = 20;
const EPS = 0.02;

export interface SignalSpot {
  x: number;
  y: number;
  piece: number;
  /** valor do sinal antes e depois (0 = sem sinal) */
  was: number;
  now: number;
}

export interface SignalPlan {
  /** as vias do arrasto (vazio = um clique) */
  lanes: Seg[][];
  /** sinais novos, mudados, tirados e os que ficam como estão */
  spots: SignalSpot[];
  cost: number;
  added: number;
  removed: number;
  /** o trem que passa por ali não tem outra via para voltar */
  noReturn: boolean;
  reason?: string;
}

const NONE: SignalPlan = { lanes: [], spots: [], cost: 0, added: 0, removed: 0, noReturn: false };

const pieceKey = (w: World, s: Placement) => w.idx(s.x, s.y) * 8 + s.piece;

/** Distância do ponto à peça (em tiles). */
function pieceDistance(s: Placement, fx: number, fy: number) {
  const a = EDGE_MID[PIECE_EDGES[s.piece][0]];
  const b = EDGE_MID[PIECE_EDGES[s.piece][1]];
  const [ax, ay, dx, dy] = [s.x + a[0], s.y + a[1], b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((fx - ax) * dx + (fy - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(fx - ax - dx * t, fy - ay - dy * t);
}

/** O trilho seu mais perto do ponto: o mouse pode estar ao lado dele, até no tile vizinho. */
function trackNear(w: World, fx: number, fy: number, reach = 0.8): Placement | null {
  let best: Placement | null = null;
  let bd = reach;
  for (let y = Math.floor(fy) - 1; y <= Math.floor(fy) + 1; y++) {
    for (let x = Math.floor(fx) - 1; x <= Math.floor(fx) + 1; x++) {
      if (!w.inside(x, y) || !w.ownsRail(w.idx(x, y))) continue;
      const bits = w.track[w.idx(x, y)];
      for (let piece = 0; piece < 6; piece++) {
        if (!(bits & bit(piece))) continue;
        const d = pieceDistance({ x, y, piece }, fx, fy);
        if (d < bd) [bd, best] = [d, { x, y, piece }];
      }
    }
  }
  return best;
}

interface Walk {
  seg: Seg;
  /** do começo da caminhada até o começo deste trecho */
  len: number;
  /** desvios tomados */
  turns: number;
  prev: Walk | null;
}

/** Todos os trechos alcançáveis pelos trilhos, com ou contra os sinais, do mais perto para o mais longe. */
function explore(w: World, starts: Seg[], limit: number, allow?: (s: Seg) => boolean): Walk[] {
  const heap = new Heap<Walk>();
  const seen = new Set<number>();
  const out: Walk[] = [];
  for (const seg of starts) heap.push(0, { seg, len: 0, turns: 0, prev: null });
  while (heap.size && out.length < 6000) {
    const { item: at } = heap.pop();
    const k = dirKey(w, at.seg);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(at);
    const len = at.len + at.seg.len;
    if (len > limit) continue;
    const opts = nextSegs(w, at.seg);
    const [hx, hy] = heading(at.seg);
    for (const seg of opts) {
      if (allow && !allow(seg)) continue;
      const [nx, ny] = heading(seg);
      const turns = at.turns + (opts.length > 1 && Math.abs(hx * ny - hy * nx) > 0.01 ? 1 : 0);
      heap.push(len + turns, { seg, len, turns, prev: at });
    }
  }
  return out;
}

const trail = (end: Walk) => {
  const path: Seg[] = [];
  for (let q: Walk | null = end; q; q = q.prev) path.push(q.seg);
  return path.reverse();
};

/** O pedaço de via do começo do arrasto até onde o mouse está. O mouse pode sair um pouco dela sem que o arrasto pule de via. */
function dragPath(w: World, from: Placement, fx: number, fy: number): Seg[] {
  const [a, b] = PIECE_EDGES[from.piece];
  const start = makeSeg(from.x, from.y, from.piece, a, b);
  const far = Math.hypot(fx - from.x - 0.5, fy - from.y - 0.5);
  let best: Walk | null = null;
  let bs = Infinity;
  for (const q of explore(w, [start, reverseSeg(start)], far * 3 + 12)) {
    const score = pieceDistance(q.seg, fx, fy) + q.turns * 1.5 + q.len * 0.02;
    if (score < bs) [bs, best] = [score, q];
  }
  return trail(best!);
}

// ------------------------------------------------------------ vias ao lado

interface Cell {
  seg: Seg;
  /** posição ao longo da via arrastada, para os sinais ficarem lado a lado (-1 = não há) */
  col: number;
}

/** A via que corre ao lado de `lane`, no mesmo rumo, enquanto corre junto dela: a encostada ou, se não há, a que deixa um quadro no meio. */
const besideLane = (w: World, lane: Cell[], side: number, taken: Set<number>) => laneAt(w, lane, side, taken, 1) ?? laneAt(w, lane, side, taken, 2);

function laneAt(w: World, lane: Cell[], side: number, taken: Set<number>, step: number): Cell[] | null {
  const cols = new Map<number, number>();
  const beside: Seg[] = [];
  for (const c of lane) {
    const s = across(w, c.seg, side, step);
    if (!s || taken.has(pieceKey(w, s))) continue;
    cols.set(pieceKey(w, s), c.col);
    beside.push(s);
  }
  if (beside.length < 3) return null;
  const near = new Set<number>();
  for (const { seg } of lane) for (let y = seg.y - step; y <= seg.y + step; y++) for (let x = seg.x - step; x <= seg.x + step; x++) near.add(w.idx(x, y));
  const order = new Map(beside.map((s, k) => [dirKey(w, s), k]));
  let best: Walk | null = null;
  let far = 0;
  for (const q of explore(w, [beside[0]], Infinity, (s) => near.has(w.idx(s.x, s.y)) && !taken.has(pieceKey(w, s)))) {
    const k = order.get(dirKey(w, q.seg)) ?? -1;
    if (k > far) [far, best] = [k, q];
  }
  if (!best || far < 2) return null;
  return trail(best).map((seg) => ({ seg, col: cols.get(pieceKey(w, seg)) ?? -1 }));
}

// ------------------------------------------------------------ onde pôr

const canHold = (w: World, s: Seg) => s.layer === LAYER_GROUND && !isBarrier(w, s) && checkSignal(w, s.x, s.y, s.piece).ok;

/** Trecho de uma via entre dois desvios: do trecho `a` até antes do `b`, com os sinais escolhidos. */
interface Run {
  a: number;
  b: number;
  picks: number[];
  /** começa logo depois de um desvio */
  opens: boolean;
}

/**
 * Os sinais de uma via. `cols` = as posições já escolhidas na via arrastada; as outras se alinham por elas.
 */
function spread(w: World, lane: Cell[], gap: number, both: boolean, cols: Set<number> | null): Run[] {
  const at: number[] = [];
  let len = 0;
  for (const c of lane) {
    at.push(len);
    len += c.seg.len;
  }
  // o que há pouco antes do começo: um desvio, ou um sinal que continua a contagem
  let bar = -Infinity;
  let sig = -Infinity;
  for (let s = lane[0].seg, d = 0; ; ) {
    const back = nextSegs(w, reverseSeg(s));
    if (back.length !== 1) {
      if (back.length) bar = d;
      break;
    }
    s = reverseSeg(back[0]);
    if (isBarrier(w, s)) {
      bar = d;
      break;
    }
    d -= s.len;
    if (signalFacing(w, s) && (w.signalAt(w.idx(s.x, s.y), s.piece) === SIG_BOTH) === both) sig = Math.max(sig, d);
    if (d < -gap) break;
  }

  const runs: Run[] = [];
  let run: Run = { a: 0, b: 0, picks: [], opens: bar === 0 };
  const close = (b: number, junction: boolean) => {
    run.b = b;
    if (junction) {
      let j = b - 1;
      while (j >= run.a && !canHold(w, lane[j].seg)) j--;
      if (j >= run.a && at[j] - bar >= gap - EPS) {
        while (run.picks.length && at[j] - at[run.picks[run.picks.length - 1]] < gap * 0.7) run.picks.pop();
        run.picks.push(j);
      }
    }
    // de mão dupla, quem vem do outro lado também precisa do seu, antes do desvio de cá
    if (both && run.opens && b > run.a && at[b - 1] + lane[b - 1].seg.len - at[run.a] >= gap - EPS) {
      let j = run.a;
      while (j < b && !canHold(w, lane[j].seg)) j++;
      if (j < b) {
        while (run.picks.length && at[run.picks[0]] - at[j] < gap * 0.7) run.picks.shift();
        run.picks.unshift(j);
      }
    }
    if (b > run.a) runs.push(run);
  };
  for (let j = 0; j < lane.length; j++) {
    const { seg, col } = lane[j];
    if (isBarrier(w, seg)) {
      close(j, true);
      run = { a: j + 1, b: j + 1, picks: [], opens: true };
      bar = at[j] + seg.len;
      sig = -Infinity;
      continue;
    }
    if (at[j] - bar < gap - EPS) continue;
    const need = !cols ? gap : cols.has(col) ? gap * 0.6 : gap * 1.6;
    // sem nada antes, a via arrastada começa por um sinal; as outras esperam a primeira posição dela
    if (at[j] - Math.max(sig, cols && !cols.has(col) ? Math.max(bar, 0) : -Infinity) < need - EPS || !canHold(w, seg)) continue;
    run.picks.push(j);
    sig = at[j];
  }
  const beyond = nextSegs(w, lane[lane.length - 1].seg);
  close(lane.length, beyond.length > 1 || (beyond.length === 1 && isBarrier(w, beyond[0])));
  return runs;
}

const tally = (w: World, plan: SignalPlan): SignalPlan => {
  plan.added = plan.spots.filter((s) => !s.was && s.now).length;
  plan.removed = plan.spots.filter((s) => s.was && !s.now).length;
  plan.cost = plan.added * COST.signal;
  return plan;
};

/** Um clique: põe um sinal do lado do trilho em que o mouse está, ou vira, troca ou tira o que já existe. */
function clickPlan(w: World, p: Placement, fx: number, fy: number, kind: SignalKind): SignalPlan {
  const was = w.signalAt(w.idx(p.x, p.y), p.piece);
  if (kind === 'erase') return was ? tally(w, { ...NONE, spots: [{ ...p, was, now: 0 }] }) : { ...NONE, reason: 'Não há sinal aqui' };
  const c = checkSignal(w, p.x, p.y, p.piece);
  if (!c.ok) return { ...NONE, reason: c.reason };
  const both = kind === 'twoway';
  const [a, b] = PIECE_EDGES[p.piece];
  let from: number;
  if (was && was !== SIG_BOTH) from = was === signalBit(p.piece, a) ? b : a;
  else {
    // o sinal fica à direita de quem o obedece
    const [hx, hy] = heading(makeSeg(p.x, p.y, p.piece, a, b));
    const mx = p.x + (EDGE_MID[a][0] + EDGE_MID[b][0]) / 2;
    const my = p.y + (EDGE_MID[a][1] + EDGE_MID[b][1]) / 2;
    from = (fx - mx) * -hy + (fy - my) * hx >= 0 ? a : b;
  }
  const seg = makeSeg(p.x, p.y, p.piece, from, from === a ? b : a);
  return tally(w, { ...NONE, spots: [{ ...p, was, now: signalFor(p.piece, from, both) }], noReturn: !circles(w, seg) });
}

/** O que o clique ou o arrasto de (sx, sy) até (fx, fy) faz com os sinais. `lanes` = também nas vias ao lado. */
export function planSignals(w: World, sx: number, sy: number, fx: number, fy: number, kind: SignalKind, gap: number, lanes: boolean): SignalPlan {
  const from = trackNear(w, sx, sy);
  if (!from) return { ...NONE, reason: 'Clique perto de um trilho seu' };
  const path = Math.hypot(fx - sx, fy - sy) < 0.45 ? [] : dragPath(w, from, fx, fy);
  if (path.length < 2) return clickPlan(w, from, sx, sy, kind);

  const main: Cell[] = path.map((seg, col) => ({ seg, col }));
  // da esquerda para a direita, todas no rumo do arrasto
  const all = [main];
  const taken = new Set(path.map((s) => pieceKey(w, s)));
  let mine = 0;
  for (const side of lanes ? [-1, 1] : []) {
    for (let k = 0, lane = main; k < MAX_LANES; k++) {
      const next = besideLane(w, lane, side, taken);
      if (!next) break;
      for (const c of next) taken.add(pieceKey(w, c.seg));
      if (side < 0) {
        all.unshift(next);
        mine++;
      } else all.push(next);
      lane = next;
    }
  }
  const plan: SignalPlan = { ...NONE, lanes: [], spots: [] };
  const old = (s: Seg) => (s.layer === LAYER_GROUND ? w.signalAt(w.idx(s.x, s.y), s.piece) : 0);
  if (kind === 'erase') {
    for (const lane of all) {
      plan.lanes.push(lane.map((c) => c.seg));
      for (const { seg } of lane) if (old(seg)) plan.spots.push({ x: seg.x, y: seg.y, piece: seg.piece, was: old(seg), now: 0 });
    }
    return plan.spots.length ? tally(w, plan) : { ...plan, reason: 'Não há sinais neste trecho' };
  }

  // de mão única, metade das vias vai e a outra volta; a arrastada está na metade que vai
  const both = kind === 'twoway';
  const n = all.length;
  const go = mine < (n - 1) / 2 ? [0, Math.max(mine + 1, Math.floor(n / 2))] : [Math.min(mine, Math.ceil(n / 2)), n];
  const laid = all.map((cells, k) => ({ cells: both || (k >= go[0] && k < go[1]) ? cells : cells.map((c) => ({ ...c, seg: reverseSeg(c.seg) })).reverse(), runs: [] as Run[], main: k === mine }));
  const lead = laid[mine];
  lead.runs = spread(w, lead.cells, gap, both, null);
  const cols = new Set(lead.runs.flatMap((r) => r.picks.map((j) => lead.cells[j].col)));
  for (const lane of laid) if (!lane.main) lane.runs = spread(w, lane.cells, gap, both, cols);

  // onde o trem tem de voltar pela mesma via, um sinal de mão única fecharia a volta: só se for o arrasto inteiro
  const open = (lane: (typeof laid)[number], r: Run) => circles(w, lane.cells[r.a].seg);
  plan.noReturn = !laid.some((lane) => lane.runs.some((r) => r.picks.length && open(lane, r)));
  for (const lane of laid) {
    plan.lanes.push(lane.cells.map((c) => c.seg));
    for (const r of lane.runs) {
      if (!both && !plan.noReturn && !open(lane, r)) continue;
      const picks = new Set(r.picks);
      for (let j = r.a; j < r.b; j++) {
        const { seg } = lane.cells[j];
        const was = old(seg);
        const now = picks.has(j) ? signalFor(seg.piece, seg.from, both) : 0;
        if (was || now) plan.spots.push({ x: seg.x, y: seg.y, piece: seg.piece, was, now });
      }
    }
  }
  if (!plan.spots.some((s) => s.now)) return { ...tally(w, plan), reason: 'Trecho curto demais entre os desvios' };
  return tally(w, plan);
}

/** O último clique num sinal: em que trilho foi e o que ele deixou ali. */
export interface SignalClick {
  key: number;
  left: 'new' | 'turned' | 'none';
}

/**
 * A vez deste clique, como no OpenTTD: o primeiro põe o sinal, o segundo vira e o terceiro tira. Um que já estava ali vira no
 * primeiro e sai no segundo; o de mão dupla não tem o que virar. Conta o último clique, e não só o mapa, porque num mundo
 * compartilhado o jogador pode clicar de novo antes de o servidor responder.
 */
export function nextClick(w: World, at: SignalSpot, kind: SignalKind, last: SignalClick | null): SignalClick {
  const key = pieceKey(w, at);
  const there = at.was && (at.was === SIG_BOTH) === (kind === 'twoway') ? 'new' : 'none';
  const now = last?.key === key ? last.left : there;
  if (now === 'none') return { key, left: kind === 'erase' ? 'none' : 'new' };
  return { key, left: now === 'new' && kind === 'oneway' ? 'turned' : 'none' };
}

/** Aplica o plano ao mapa (o pagamento é de quem chama). */
export function applySignals(w: World, plan: SignalPlan) {
  for (const s of plan.spots) {
    if (s.was === s.now) continue;
    w.setSignal(s.x, s.y, s.piece, s.now);
    w.touch(s.x, s.y);
  }
}
