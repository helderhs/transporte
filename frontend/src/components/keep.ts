import { memo, type FunctionComponent } from 'react';

/** Têm o mesmo conteúdo? Compara listas e objetos simples por dentro; função e componente, só se forem o mesmo. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  let n = 0;
  for (const k in x) {
    if (!same(x[k], y[k])) return false;
    n++;
  }
  for (const _ in y) n--;
  return n === 0;
}

/**
 * Um componente que só se refaz quando muda o conteúdo do que ele recebe. A cena manda o estado inteiro do jogo 5 vezes por segundo,
 * sempre em objetos novos: sem isto, cada linha da frota e cada desenho de trem era refeito a cada vez, quase sempre igual. As
 * funções que ele recebe têm de ser sempre as mesmas (`useCallback`), senão não adianta.
 */
export const keep = <P extends object>(component: FunctionComponent<P>) => memo(component, same);
