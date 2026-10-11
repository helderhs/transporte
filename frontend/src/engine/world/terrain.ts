import type { World } from './World';

/**
 * Utilidades de relevo. A regra do terreno (igual à do OpenTTD) é: cantos vizinhos — inclusive
 * na diagonal — diferem no máximo 1 nível. Em termos matemáticos, a altura é 1-Lipschitz na
 * distância de Chebyshev da grade de cantos. As funções abaixo mantêm essa regra.
 */

const BIG = 1 << 20;

/** h(c) = min(h(c), h(vizinho) + 1) — transforma em 1-Lipschitz só abaixando (2 passadas bastam). */
export function lipschitzDown(h: Int32Array, n1: number) {
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < n1; y++) {
      for (let x = 0; x < n1; x++) {
        const i = y * n1 + x;
        let v = h[i];
        if (x > 0) v = Math.min(v, h[i - 1] + 1);
        if (y > 0) {
          v = Math.min(v, h[i - n1] + 1);
          if (x > 0) v = Math.min(v, h[i - n1 - 1] + 1);
          if (x < n1 - 1) v = Math.min(v, h[i - n1 + 1] + 1);
        }
        h[i] = v;
      }
    }
    for (let y = n1 - 1; y >= 0; y--) {
      for (let x = n1 - 1; x >= 0; x--) {
        const i = y * n1 + x;
        let v = h[i];
        if (x < n1 - 1) v = Math.min(v, h[i + 1] + 1);
        if (y < n1 - 1) {
          v = Math.min(v, h[i + n1] + 1);
          if (x < n1 - 1) v = Math.min(v, h[i + n1 + 1] + 1);
          if (x > 0) v = Math.min(v, h[i + n1 - 1] + 1);
        }
        h[i] = v;
      }
    }
  }
}

/** Versão "subindo": h(c) = max(h(c), h(vizinho) - 1). */
export function lipschitzUp(h: Int32Array, n1: number) {
  for (let i = 0; i < h.length; i++) h[i] = -h[i];
  lipschitzDown(h, n1);
  for (let i = 0; i < h.length; i++) h[i] = -h[i];
}

/**
 * Prende alguns cantos em alturas fixas (fixed[c] >= 0) e ajusta o resto do terreno com a menor
 * mudança possível para manter a regra de 1 nível. Usado para aplainar cidades e indústrias na
 * geração — e reutilizável para terraplanagem / crescimento de cidades no futuro.
 */
export function applyFixedHeights(w: World, fixed: Int32Array) {
  const n1 = w.size + 1;
  const up = new Int32Array(n1 * n1);
  const down = new Int32Array(n1 * n1);
  for (let i = 0; i < up.length; i++) {
    up[i] = fixed[i] >= 0 ? fixed[i] : BIG;
    down[i] = fixed[i] >= 0 ? fixed[i] : -BIG;
  }
  lipschitzDown(up, n1);
  lipschitzUp(down, n1);
  const h = new Int32Array(n1 * n1);
  for (let i = 0; i < h.length; i++) {
    let v = w.heights[i];
    if (fixed[i] >= 0) v = fixed[i];
    else {
      if (v > up[i]) v = up[i];
      if (v < down[i]) v = Math.min(down[i], up[i]);
    }
    h[i] = v;
  }
  // garante a regra mesmo se houver fixos incompatíveis
  lipschitzDown(h, n1);
  let max = 0;
  for (let i = 0; i < h.length; i++) {
    const v = Math.max(0, Math.min(255, h[i]));
    w.heights[i] = v;
    if (v > max) max = v;
  }
  w.maxHeight = max;
}

/** Distância (Chebyshev, em cantos) de cada canto até o canto marcado mais próximo. */
export function cornerDistance(n1: number, marked: (i: number) => boolean) {
  const d = new Int32Array(n1 * n1);
  for (let i = 0; i < d.length; i++) d[i] = marked(i) ? 0 : BIG;
  lipschitzDown(d, n1);
  return d;
}
