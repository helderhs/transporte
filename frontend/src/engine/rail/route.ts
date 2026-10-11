import { signalAgainst } from '../sim/signals';
import type { World } from '../world/World';
import { nextSegs } from './graph';
import type { Seg } from './track';

/** Chave de um trecho com sentido (tile, peça, camada, borda de entrada). */
const dirKey = (w: World, s: Seg) => (((w.idx(s.x, s.y) * 8 + s.piece) * 4 + s.layer) * 4) + s.from;

/**
 * Caminho mais curto (em distância de trilho) a partir de `start` — sem contar o próprio
 * start — até um trecho que satisfaça `isGoal` (estação ou portão de depósito). O trem não pode
 * dar ré no meio do caminho, então a busca só anda para a frente (como o YAPF do OpenTTD,
 * simplificado). Respeita sinais de mão única. Retorna a lista de trechos ou null.
 */
export function findRoute(
  w: World,
  start: Seg,
  isGoal: (s: Seg) => boolean,
  maxNodes = 40000,
  blocked?: (s: Seg) => boolean,
  /** custo extra de entrar num trecho (ex.: sinal vermelho, como as penalidades do YAPF) */
  extra?: (s: Seg) => number,
): Seg[] | null {
  const dist = new Map<number, number>();
  const prev = new Map<number, { key: number; seg: Seg } | null>();
  const segOf = new Map<number, Seg>();
  // fila de prioridade simples (heap binário) por distância
  const hk: number[] = [];
  const hd: number[] = [];
  const push = (d: number, k: number) => {
    let i = hk.length;
    hk.push(k);
    hd.push(d);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hd[p] <= hd[i]) break;
      [hd[p], hd[i]] = [hd[i], hd[p]];
      [hk[p], hk[i]] = [hk[i], hk[p]];
      i = p;
    }
  };
  const pop = () => {
    const k = hk[0];
    const d = hd[0];
    const lk = hk.pop()!;
    const ld = hd.pop()!;
    if (hk.length) {
      hk[0] = lk;
      hd[0] = ld;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < hd.length && hd[l] < hd[m]) m = l;
        if (r < hd.length && hd[r] < hd[m]) m = r;
        if (m === i) break;
        [hd[m], hd[i]] = [hd[i], hd[m]];
        [hk[m], hk[i]] = [hk[i], hk[m]];
        i = m;
      }
    }
    return { k, d };
  };

  const k0 = dirKey(w, start);
  dist.set(k0, 0);
  prev.set(k0, null);
  segOf.set(k0, start);
  push(0, k0);
  let expanded = 0;
  while (hk.length && expanded++ < maxNodes) {
    const { k, d } = pop();
    if (d > (dist.get(k) ?? Infinity)) continue;
    const s = segOf.get(k)!;
    if (k !== k0 && isGoal(s)) {
      const path: Seg[] = [];
      let cur: number | undefined = k;
      while (cur !== undefined && cur !== k0) {
        path.push(segOf.get(cur)!);
        cur = prev.get(cur)?.key;
      }
      return path.reverse();
    }
    for (const n of nextSegs(w, s)) {
      if (signalAgainst(w, n) || (blocked && blocked(n))) continue;
      const nk = dirKey(w, n);
      // curvas fechadas custam um pouco mais (o trem desacelera nelas)
      const nd = d + n.len + (n.piece >= 2 ? 0.15 : 0) + (extra ? extra(n) : 0);
      if (nd < (dist.get(nk) ?? Infinity)) {
        dist.set(nk, nd);
        prev.set(nk, { key: k, seg: s });
        segOf.set(nk, n);
        push(nd, nk);
      }
    }
  }
  return null;
}

/** Comprimento (em tiles) de um caminho. */
export const routeLength = (r: Seg[]) => r.reduce((a, s) => a + s.len, 0);

export const sameSeg =(a: Seg, b: Seg) => a.x === b.x && a.y === b.y && a.piece === b.piece && a.from === b.from && a.layer === b.layer;
