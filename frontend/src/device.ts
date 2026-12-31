import { useEffect, useState } from 'react';

/** O dedo é o jeito principal de apontar: celular e tablet. Um notebook com tela de toque continua sendo computador. */
export const TOUCH = window.matchMedia('(pointer: coarse)').matches;

/** Os textos do jogo falam com quem usa mouse e teclado; no toque, "clique" vira "toque" e as teclas saem. */
export const say = (text: string) =>
  TOUCH
    ? text
        .replace(/\bClique\b/g, 'Toque')
        .replace(/\bclique\b/g, 'toque')
        .replace(/ \((?:Esc|[0-9A-Z])\)/g, '')
    : text;

/**
 * Tela em que os painéis do computador não cabem lado a lado: `tall` = em pé (celular, ou janela estreita), `wide` = celular
 * deitado. `null` = computador.
 */
export type PhoneForm = 'tall' | 'wide' | null;

const SMALL = window.matchMedia('(max-width: 900px), (max-height: 520px)');

function read(before: PhoneForm): PhoneForm {
  if (!SMALL.matches) return null;
  // em alguns navegadores o teclado aberto encolhe a página: quem está digitando não pode ver a tela virar
  if (before && document.activeElement?.matches('input, textarea')) return before;
  return window.innerWidth > window.innerHeight ? 'wide' : 'tall';
}

export function usePhone(): PhoneForm {
  const [form, setForm] = useState(() => read(null));
  useEffect(() => {
    const sync = () => setForm(read);
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, []);
  return form;
}

/** Altura que o teclado do celular cobre, em `--keys`: o campo em que se escreve fica acima dele. */
export function useKeyboardInset() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view || !TOUCH) return;
    const sync = () => {
      // com zoom na página a conta não vale
      const covered = view.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
      document.documentElement.style.setProperty('--keys', `${Math.round(covered)}px`);
    };
    view.addEventListener('resize', sync);
    view.addEventListener('scroll', sync);
    return () => {
      view.removeEventListener('resize', sync);
      view.removeEventListener('scroll', sync);
    };
  }, []);
}
