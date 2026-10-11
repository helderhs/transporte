import { Obj, Terrain } from './types';
import type { World } from './World';

/**
 * Terraplanagem (como no OpenTTD): subir/baixar cantos ou nivelar uma área. A regra de 1 nível entre
 * cantos vizinhos (inclusive diagonais) é mantida em cascata: subir um canto pode puxar os vizinhos.
 * Tiles com construções, água, fundações, ou sob pontes / sobre túneis limitam o que pode mudar.
 */

export const TERRAFORM_COST = 320;
export const MAX_HEIGHT = 15;

export interface TerraPlan {
  ok: boolean;
  reason?: string;
  cost: number;
  /** canto (índice na grade (N+1)²) → nova altura */
  changes: Map<number, number>;
  /** tiles afetados */
  tiles: Set<number>;
}

/** Cantos vizinhos (8 direções) na grade de cantos. */
function cornerNeighbors(n1: number, c: number): number[] {
  const x = c % n1;
  const y = (c / n1) | 0;
  const out: number[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < n1 && ny < n1) out.push(ny * n1 + nx);
    }
  return out;
}

/** O que impede mexer no terreno deste tile (null = pode). */
function tileBlocker(w: World, x: number, y: number): string | null {
  const i = w.idx(x, y);
  if (w.terrain[i] === Terrain.Water) return 'Água no caminho';
  const o = w.obj[i];
  if (o === Obj.House) return 'Edifício no caminho';
  if (o === Obj.Industry) return 'Indústria no caminho';
  if (o !== Obj.None && o !== Obj.Trees) return 'Construção no caminho';
  if (w.track[i]) return 'Trilho no caminho';
  if (w.road[i]) return 'Estrada no caminho';
  if (w.foundation[i]) return 'Fundação no caminho';
  return null;
}

/**
 * Planeja mudar os cantos `seeds` para as alturas dadas, ajustando os vizinhos em cascata.
 * Valida os tiles afetados e calcula o custo.
 */
export function planHeights(w: World, seeds: Map<number, number>): TerraPlan {
  const n1 = w.size + 1;
  const changes = new Map<number, number>();
  const get = (c: number) => changes.get(c) ?? w.heights[c];
  const queue: number[] = [];
  const fail = (reason: string): TerraPlan => ({ ok: false, reason, cost: 0, changes, tiles: new Set() });
  for (const [c, h] of seeds) {
    if (h < 0) return fail('Não dá para baixar mais (nível do mar)');
    if (h > MAX_HEIGHT) return fail('Altura máxima atingida');
    if (h !== w.heights[c]) changes.set(c, h);
    queue.push(c);
  }
  let guard = 0;
  while (queue.length && guard++ < 200000) {
    const c = queue.pop()!;
    const v = get(c);
    for (const n of cornerNeighbors(n1, c)) {
      const cur = get(n);
      let nv = cur;
      if (cur > v + 1) nv = v + 1;
      else if (cur < v - 1) nv = v - 1;
      if (nv === cur) continue;
      if (seeds.has(n)) continue; // cantos pedidos não são puxados
      if (nv < 0) return fail('Não dá para baixar mais (nível do mar)');
      if (nv > MAX_HEIGHT) return fail('Altura máxima atingida');
      changes.set(n, nv);
      queue.push(n);
    }
  }
  if (!changes.size) return { ok: true, cost: 0, changes, tiles: new Set() };
  // tiles que tocam algum canto alterado
  const tiles = new Set<number>();
  for (const c of changes.keys()) {
    const cx = c % n1;
    const cy = (c / n1) | 0;
    for (const [tx, ty] of [
      [cx - 1, cy - 1],
      [cx, cy - 1],
      [cx - 1, cy],
      [cx, cy],
    ]) {
      if (w.inside(tx, ty)) tiles.add(w.idx(tx, ty));
    }
  }
  for (const i of tiles) {
    const x = i % w.size;
    const y = (i / w.size) | 0;
    const b = tileBlocker(w, x, y);
    if (b) return { ...fail(b), changes, tiles };
    // estruturas: terreno sob a ponte não pode subir até o tabuleiro; sobre o túnel não pode baixar até ele
    const hs = [c4(w, x, y, 0, 0, get), c4(w, x, y, 1, 0, get), c4(w, x, y, 1, 1, get), c4(w, x, y, 0, 1, get)];
    const bid = w.bridgeAt[i];
    if (bid >= 0 && Math.max(...hs) > w.bridges[bid].base) return { ...fail('A ponte passa por cima'), changes, tiles };
    const tid = w.tunnelAt[i];
    if (tid >= 0 && Math.min(...hs) < w.tunnels[tid].h + 1) return { ...fail('Há um túnel por baixo'), changes, tiles };
  }
  return { ok: true, cost: changes.size * TERRAFORM_COST, changes, tiles };
}

function c4(w: World, x: number, y: number, dx: number, dy: number, get: (c: number) => number) {
  return get((y + dy) * (w.size + 1) + x + dx);
}

/** Sobe/baixa os cantos dados em `delta` níveis. */
export function planRaise(w: World, corners: number[], delta: number): TerraPlan {
  const seeds = new Map<number, number>();
  for (const c of corners) seeds.set(c, w.heights[c] + delta);
  return planHeights(w, seeds);
}

/** Nivela todos os cantos do retângulo (em cantos) na altura h. */
export function planLevel(w: World, cx0: number, cy0: number, cx1: number, cy1: number, h: number): TerraPlan {
  const n1 = w.size + 1;
  const seeds = new Map<number, number>();
  for (let y = Math.min(cy0, cy1); y <= Math.max(cy0, cy1); y++) {
    for (let x = Math.min(cx0, cx1); x <= Math.max(cx0, cx1); x++) seeds.set(y * n1 + x, h);
  }
  return planHeights(w, seeds);
}

export function applyTerra(w: World, plan: TerraPlan) {
  for (const [c, h] of plan.changes) w.heights[c] = h;
  let max = 0;
  for (let i = 0; i < w.heights.length; i++) if (w.heights[i] > max) max = w.heights[i];
  w.maxHeight = max;
  for (const i of plan.tiles) {
    const x = i % w.size;
    const y = (i / w.size) | 0;
    w.touch(x, y);
  }
}
