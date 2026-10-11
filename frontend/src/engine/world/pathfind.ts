import { EDGE_DX, EDGE_DY, opposite } from './types';

export interface PathNode {
  x: number;
  y: number;
  /** direção com que se chegou neste tile */
  dir: number;
}

export interface PathOpts {
  size: number;
  start: { x: number; y: number; dir: number }; // dir = -1: qualquer
  goal: { x: number; y: number; exitDir?: number };
  /** custo para entrar no tile movendo-se na direção dir; Infinity = bloqueado */
  enter(x: number, y: number, dir: number): number;
  /** permite restringir curvas dentro de um tile (ex.: passagem de nível só reta) */
  canLeave?(x: number, y: number, inDir: number, outDir: number): boolean;
  turnCost?: number;
  maxExpanded?: number;
}

class Heap {
  private f: number[] = [];
  private s: number[] = [];
  get size() {
    return this.f.length;
  }
  push(f: number, s: number) {
    const F = this.f;
    const S = this.s;
    let i = F.length;
    F.push(f);
    S.push(s);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (F[p] <= F[i]) break;
      [F[p], F[i]] = [F[i], F[p]];
      [S[p], S[i]] = [S[i], S[p]];
      i = p;
    }
  }
  pop(): number {
    const F = this.f;
    const S = this.s;
    const top = S[0];
    const lf = F.pop()!;
    const ls = S.pop()!;
    if (F.length) {
      F[0] = lf;
      S[0] = ls;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < F.length && F[l] < F[m]) m = l;
        if (r < F.length && F[r] < F[m]) m = r;
        if (m === i) break;
        [F[m], F[i]] = [F[i], F[m]];
        [S[m], S[i]] = [S[i], S[m]];
        i = m;
      }
    }
    return top;
  }
}

/** A* em grade com estado (tile, direção de chegada) — permite custo de curva. */
export function findPath(o: PathOpts): PathNode[] | null {
  const N = o.size;
  const total = N * N * 4;
  const g = new Float32Array(total).fill(Infinity);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const heap = new Heap();
  const turn = o.turnCost ?? 0;
  const h = (x: number, y: number) => Math.abs(x - o.goal.x) + Math.abs(y - o.goal.y);

  const startDirs = o.start.dir >= 0 ? [o.start.dir] : [0, 1, 2, 3];
  for (const d of startDirs) {
    const s = (o.start.y * N + o.start.x) * 4 + d;
    g[s] = 0;
    heap.push(h(o.start.x, o.start.y), s);
  }

  let expanded = 0;
  const maxExp = o.maxExpanded ?? 200_000;
  while (heap.size) {
    const s = heap.pop();
    if (closed[s]) continue;
    closed[s] = 1;
    const dir = s & 3;
    const ti = s >> 2;
    const x = ti % N;
    const y = (ti / N) | 0;

    if (x === o.goal.x && y === o.goal.y) {
      const ex = o.goal.exitDir;
      const ok =
        ex === undefined || (ex !== opposite(dir) && (!o.canLeave || o.canLeave(x, y, dir, ex)));
      if (ok) {
        const out: PathNode[] = [];
        let c = s;
        while (c >= 0) {
          const cti = c >> 2;
          out.push({ x: cti % N, y: (cti / N) | 0, dir: c & 3 });
          c = parent[c];
        }
        return out.reverse();
      }
    }
    if (++expanded > maxExp) break;

    for (let nd = 0; nd < 4; nd++) {
      if (nd === opposite(dir)) continue;
      if (o.canLeave && !o.canLeave(x, y, dir, nd)) continue;
      const nx = x + EDGE_DX[nd];
      const ny = y + EDGE_DY[nd];
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
      const c = o.enter(nx, ny, nd);
      if (!Number.isFinite(c)) continue;
      const ns = (ny * N + nx) * 4 + nd;
      if (closed[ns]) continue;
      const ng = g[s] + c + (nd !== dir ? turn : 0);
      if (ng < g[ns]) {
        g[ns] = ng;
        parent[ns] = s;
        heap.push(ng + h(nx, ny), ns);
      }
    }
  }
  return null;
}
