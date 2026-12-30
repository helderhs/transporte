import { clearCost, clearTile } from './construction';
import { EDGE_DX, EDGE_DY, Obj, Terrain } from './types';
import type { World } from './World';

/**
 * Terraplanagem (como no OpenTTD): subir/baixar cantos ou nivelar uma área. A regra de 1 nível entre
 * cantos vizinhos (inclusive diagonais) é mantida em cascata: subir um canto pode puxar os vizinhos.
 * Tiles com construções, fundações, ou sob pontes / sobre túneis limitam o que pode mudar.
 * A água fica sempre no nível 0: tile de água com algum canto acima disso vira terra (aterro).
 */

/** por canto */
export const TERRAFORM_COST = 320;
/** por tile de água que vira terra: bem mais caro que um vão de ponte, senão ninguém faria ponte */
export const FILL_COST = 3_000;
/** por tile de terra que vira água */
export const DIG_COST = 1_280;
export const MAX_HEIGHT = 15;

export interface TerraPlan {
  ok: boolean;
  reason?: string;
  cost: number;
  /** canto (índice na grade (N+1)²) → nova altura */
  changes: Map<number, number>;
  /** tiles afetados */
  tiles: Set<number>;
  /** dos afetados, os que deixam de ser água */
  fill: Set<number>;
  /** dos afetados, os que viram água */
  dig: Set<number>;
}

const failed = (reason: string): TerraPlan => ({ ok: false, reason, cost: 0, changes: new Map(), tiles: new Set(), fill: new Set(), dig: new Set() });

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
 * Valida os tiles afetados e calcula o custo. `fill` = tiles de água a aterrar mesmo ficando no nível 0.
 */
export function planHeights(w: World, seeds: Map<number, number>, fill = new Set<number>()): TerraPlan {
  const n1 = w.size + 1;
  const changes = new Map<number, number>();
  const get = (c: number) => changes.get(c) ?? w.heights[c];
  const fail = (reason: string): TerraPlan => ({ ...failed(reason), changes });
  for (const [c, h] of seeds) {
    if (h < 0) return fail('Não dá para baixar mais (nível do mar)');
    if (h > MAX_HEIGHT) return fail('Altura máxima atingida');
    if (h !== w.heights[c]) changes.set(c, h);
  }
  // primeiro tudo o que precisa subir, depois tudo o que precisa descer: misturado, um canto era puxado por um vizinho que ainda
  // ia mudar, e sobrava degrau de 2 níveis ao nivelar terreno acidentado
  for (const up of [true, false]) {
    const queue = [...seeds.keys()];
    while (queue.length) {
      const c = queue.pop()!;
      const nv = get(c) + (up ? -1 : 1);
      for (const n of cornerNeighbors(n1, c)) {
        if (seeds.has(n) || (up ? get(n) >= nv : get(n) <= nv)) continue;
        changes.set(n, nv);
        queue.push(n);
      }
    }
  }
  for (const [c, h] of changes) if (h === w.heights[c]) changes.delete(c);
  // tiles que tocam algum canto alterado
  const tiles = new Set(fill);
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
    // canto de água que mudou só pode ter subido
    if (w.terrain[i] === Terrain.Water) fill.add(i);
    const b = tileBlocker(w, x, y);
    if (b) return { ...fail(b), changes, tiles };
    // estruturas: terreno sob a ponte não pode subir até o tabuleiro; sobre o túnel não pode baixar até ele
    const hs = [c4(w, x, y, 0, 0, get), c4(w, x, y, 1, 0, get), c4(w, x, y, 1, 1, get), c4(w, x, y, 0, 1, get)];
    const bid = w.bridgeAt[i];
    // (o barranco colado à cabeceira já pode estar na altura do tabuleiro: só não sobe mais)
    if (bid >= 0 && Math.max(...hs) > Math.max(w.bridges[bid].base, ...w.terrainCorners(x, y))) return { ...fail('A ponte passa por cima'), changes, tiles };
    const tid = w.tunnelAt[i];
    if (tid >= 0 && Math.min(...hs) < w.tunnels[tid].h + 1) return { ...fail('Há um túnel por baixo'), changes, tiles };
  }
  return { ok: true, cost: changes.size * TERRAFORM_COST + fill.size * FILL_COST, changes, tiles, fill, dig: new Set() };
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

/**
 * Baixa os cantos dados 1 nível. Se todos já estão no nível do mar, cava: os `ground` (tiles) ligados à água viram água também.
 * São dois passos de propósito: quem só quer aplainar a margem não a inunda.
 */
export function planLower(w: World, corners: number[], ground: number[]): TerraPlan {
  const high = corners.filter((c) => w.heights[c] > 0);
  return high.length ? planRaise(w, high, -1) : planDig(w, ground);
}

function planDig(w: World, ground: number[]): TerraPlan {
  const land = new Set(ground.filter((i) => w.terrain[i] !== Terrain.Water && Math.max(...w.terrainCorners(i % w.size, (i / w.size) | 0)) === 0));
  if (!land.size) return failed(ground.some((i) => w.terrain[i] !== Terrain.Water) ? 'Baixe primeiro até a altura 0' : 'Aqui já é água');
  // a água entra pelos lados: começa nos tiles encostados nela e segue pelos vizinhos
  const beside = (i: number) => [0, 1, 2, 3].map((e) => [(i % w.size) + EDGE_DX[e], ((i / w.size) | 0) + EDGE_DY[e]]).filter(([x, y]) => w.inside(x, y));
  const queue = [...land].filter((i) => beside(i).some(([x, y]) => w.isWater(x, y)));
  if (!queue.length) return failed('A água só entra encostada num rio, lago ou no mar');
  const dig = new Set(queue);
  for (const i of queue) {
    for (const [x, y] of beside(i)) {
      const n = w.idx(x, y);
      if (!land.has(n) || dig.has(n)) continue;
      dig.add(n);
      queue.push(n);
    }
  }
  let cost = 0;
  for (const i of dig) {
    const b = tileBlocker(w, i % w.size, (i / w.size) | 0);
    if (b) return { ...failed(b), tiles: dig };
    cost += DIG_COST + clearCost(w, i);
  }
  return { ok: true, cost, changes: new Map(), tiles: dig, fill: new Set(), dig };
}

/** Nivela todos os cantos do retângulo (em cantos) na altura h. No nível 0, aterra também os tiles de água em `ground`. */
export function planLevel(w: World, cx0: number, cy0: number, cx1: number, cy1: number, h: number, ground: number[] = []): TerraPlan {
  const n1 = w.size + 1;
  const seeds = new Map<number, number>();
  for (let y = Math.min(cy0, cy1); y <= Math.max(cy0, cy1); y++) {
    for (let x = Math.min(cx0, cx1); x <= Math.max(cx0, cx1); x++) seeds.set(y * n1 + x, h);
  }
  return planHeights(w, seeds, new Set(h === 0 ? ground.filter((i) => w.terrain[i] === Terrain.Water) : []));
}

export type TerraMode = 'raise' | 'lower' | 'level';

/** até onde vai um arrasto, em quadros: a conta cresce com a área, e no servidor todos esperam por ela */
const DRAG_MAX = 96;

/** O que o clique ou o arrasto da ferramenta de relevo faz, de um ponto do mapa a outro. */
export function planTerra(w: World, mode: TerraMode, sx: number, sy: number, ex: number, ey: number): TerraPlan {
  const n1 = w.size + 1;
  const corner = (v: number) => Math.max(0, Math.min(w.size, Math.round(v)));
  const tile = (v: number) => Math.max(0, Math.min(w.size - 1, Math.floor(v)));
  if (Math.abs(ex - sx) > DRAG_MAX || Math.abs(ey - sy) > DRAG_MAX) return failed('Área grande demais: faça em partes');
  const [cx0, cy0, cx1, cy1] = [corner(sx), corner(sy), corner(ex), corner(ey)];
  // para a água o que vale são os tiles inteiros, do começo do arrasto até o mouse
  const [tx0, ty0, tx1, ty1] = [tile(sx), tile(sy), tile(ex), tile(ey)];
  const ground: number[] = [];
  if (mode === 'lower' || (mode === 'level' && !w.isWater(tx0, ty0))) {
    for (let y = Math.min(ty0, ty1); y <= Math.max(ty0, ty1); y++) for (let x = Math.min(tx0, tx1); x <= Math.max(tx0, tx1); x++) ground.push(w.idx(x, y));
  }
  if (mode === 'level') return planLevel(w, cx0, cy0, cx1, cy1, w.corner(cx0, cy0), ground);
  const corners: number[] = [];
  for (let cy = Math.min(cy0, cy1); cy <= Math.max(cy0, cy1); cy++) for (let cx = Math.min(cx0, cx1); cx <= Math.max(cx0, cx1); cx++) corners.push(cy * n1 + cx);
  return mode === 'raise' ? planRaise(w, corners, 1) : planLower(w, corners, ground);
}

export function applyTerra(w: World, plan: TerraPlan) {
  for (const [c, h] of plan.changes) w.heights[c] = h;
  let max = 0;
  for (let i = 0; i < w.heights.length; i++) if (w.heights[i] > max) max = w.heights[i];
  w.maxHeight = max;
  for (const i of plan.fill) w.terrain[i] = Terrain.Grass;
  for (const i of plan.dig) {
    clearTile(w, i % w.size, (i / w.size) | 0);
    w.terrain[i] = Terrain.Water;
  }
  for (const i of plan.tiles) {
    const x = i % w.size;
    const y = (i / w.size) | 0;
    w.touch(x, y);
  }
}
