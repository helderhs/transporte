import { dirKey, SIG_BOTH, signalAgainst, signalOn } from '../sim/signals';
import type { World } from '../world/World';
import { nextSegs } from './graph';
import { across, onLeftHalf } from './layout';
import { LAYER_GROUND, type Seg } from './track';

/** A cada sinal de mão dupla, andar nas vias da esquerda: pode, mas elas ficam melhor para quem vem de frente. */
export const LEFT_COST = 15;

/** Quanto custa percorrer o trecho; curvas fechadas custam um pouco mais (o trem desacelera nelas). */
const segCost = (w: World, s: Seg) => s.len + (s.piece >= 2 ? 0.15 : 0) + (signalOn(w, s) === SIG_BOTH && onLeftHalf(w, s) ? LEFT_COST : 0);

/** Quanto se pagaria a mais para fazer estes trechos pela via da esquerda, se há uma ao lado. */
export const leftToll = (w: World, r: readonly Seg[]) => r.reduce((a, s) => a + (signalOn(w, s) === SIG_BOTH && across(w, s, -1) ? LEFT_COST : 0), 0);

export const routeCost = (w: World, r: readonly Seg[]) => r.reduce((a, s) => a + segCost(w, s), 0);

/** Fila de prioridade simples (heap binário). */
export class Heap<T> {
  private items: T[] = [];
  private ds: number[] = [];

  get size() {
    return this.items.length;
  }

  push(d: number, item: T) {
    const { items, ds } = this;
    let i = items.length;
    items.push(item);
    ds.push(d);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ds[p] <= ds[i]) break;
      this.swap(p, i);
      i = p;
    }
  }

  pop(): { d: number; item: T } {
    const { items, ds } = this;
    const out = { d: ds[0], item: items[0] };
    const item = items.pop()!;
    const d = ds.pop()!;
    if (items.length) {
      items[0] = item;
      ds[0] = d;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < ds.length && ds[l] < ds[m]) m = l;
        if (r < ds.length && ds[r] < ds[m]) m = r;
        if (m === i) break;
        this.swap(m, i);
        i = m;
      }
    }
    return out;
  }

  private swap(a: number, b: number) {
    const { items, ds } = this;
    [items[a], items[b]] = [items[b], items[a]];
    [ds[a], ds[b]] = [ds[b], ds[a]];
  }
}

/**
 * Os pedaços de um caminho: 0 = o que o trem precisa reservar para andar; 1 = o resto de uma via única, combinado de antemão mas
 * dividido com quem vai no mesmo sentido (ver pbs.ts); 2 = dali em diante, só uma previsão.
 */
export type Phase = 0 | 1 | 2;

interface Node {
  seg: Seg;
  phase: Phase;
  key: number;
  prev: Node | null;
}

/**
 * Busca (Dijkstra) só para frente: o trem não dá ré no meio do caminho. Respeita os sinais de mão única. `enter` diz como se
 * entra num trecho: `null` = não pode; `phase` = o pedaço em que se passa a estar; `cost` = custo a mais.
 */
export function search(
  w: World,
  start: Seg,
  phase: Phase,
  isGoal: (s: Seg, phase: Phase) => boolean,
  enter: ((n: Seg, from: Seg, phase: Phase) => { phase: Phase; cost: number } | null) | null,
  maxNodes = 40000,
): { path: Seg[]; phases: Phase[] } | null {
  const best = new Map<number, number>();
  const heap = new Heap<Node>();
  const keyOf = (s: Seg, p: Phase) => dirKey(w, s) * 3 + p;
  const root: Node = { seg: start, phase, key: keyOf(start, phase), prev: null };
  best.set(root.key, 0);
  heap.push(0, root);
  for (let n = 0; heap.size && n < maxNodes; n++) {
    const { d, item: at } = heap.pop();
    if (d > best.get(at.key)!) continue;
    if (at !== root && isGoal(at.seg, at.phase)) {
      const path: Seg[] = [];
      const phases: Phase[] = [];
      for (let q: Node = at; q.prev; q = q.prev) {
        path.push(q.seg);
        phases.push(q.phase);
      }
      return { path: path.reverse(), phases: phases.reverse() };
    }
    for (const seg of nextSegs(w, at.seg)) {
      if (signalAgainst(w, seg)) continue;
      const e = enter ? enter(seg, at.seg, at.phase) : { phase: at.phase, cost: 0 };
      if (!e) continue;
      const nd = d + segCost(w, seg) + e.cost;
      const key = keyOf(seg, e.phase);
      if (nd >= (best.get(key) ?? Infinity)) continue;
      best.set(key, nd);
      heap.push(nd, { seg, phase: e.phase, key, prev: at });
    }
  }
  return null;
}

/**
 * Caminho mais curto a partir de `start` — sem contar o próprio start — até um trecho que satisfaça `isGoal` (estação ou
 * portão de depósito). `extra` = custo a mais de entrar num trecho.
 */
export function findRoute(w: World, start: Seg, isGoal: (s: Seg) => boolean, maxNodes = 40000, extra?: (s: Seg) => number): Seg[] | null {
  return search(w, start, 2, isGoal, extra ? (n) => ({ phase: 2, cost: extra(n) }) : null, maxNodes)?.path ?? null;
}

/** Portões de depósito a que se chega andando para a frente a partir de `start`, do mais perto ao mais longe, até `limit` tiles. */
export function depotsAhead(w: World, start: Seg, limit: number): { id: number; gate: Seg; dist: number }[] {
  const out: { id: number; gate: Seg; dist: number }[] = [];
  const best = new Map<number, number>([[dirKey(w, start), 0]]);
  const heap = new Heap<Seg>();
  heap.push(0, start);
  while (heap.size) {
    const { d, item: at } = heap.pop();
    if (d > best.get(dirKey(w, at))!) continue;
    const depot = at !== start && at.layer === LAYER_GROUND ? w.railDepotAt(at.x, at.y) : undefined;
    if (depot && at.from === depot.dir) out.push({ id: depot.id, gate: at, dist: d });
    for (const n of nextSegs(w, at)) {
      const nd = d + n.len;
      const key = dirKey(w, n);
      if (nd > limit || nd >= (best.get(key) ?? Infinity) || signalAgainst(w, n)) continue;
      best.set(key, nd);
      heap.push(nd, n);
    }
  }
  return out;
}

/** Comprimento (em tiles) de um caminho. */
export const routeLength = (r: Seg[]) => r.reduce((a, s) => a + s.len, 0);

export const sameSeg = (a: Seg, b: Seg) => a.x === b.x && a.y === b.y && a.piece === b.piece && a.from === b.from && a.layer === b.layer;
