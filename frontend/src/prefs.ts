import { useEffect, useState } from 'react';

/** Preferências de interface, guardadas neste navegador. */
export interface Prefs {
  /** tamanho da interface: a raiz do CSS é em rem, então tudo acompanha */
  scale: number;
  fps: boolean;
}

export const SCALES: [number, string][] = [
  [0.9, 'Pequena'],
  [1, 'Normal'],
  [1.15, 'Grande'],
];

const KEY = 'ferrovias.interface';
const DEFAULTS: Prefs = { scale: 1, fps: import.meta.env.DEV };

function load(): Prefs {
  try {
    const p = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    return { scale: SCALES.some(([k]) => k === p.scale) ? p.scale : 1, fps: !!p.fps };
  } catch {
    return DEFAULTS;
  }
}

export function usePrefs() {
  const [prefs, setPrefs] = useState(load);
  useEffect(() => {
    document.documentElement.style.fontSize = `${16 * prefs.scale}px`;
    document.documentElement.dataset.ui = prefs.scale > 1 ? 'large' : prefs.scale < 1 ? 'small' : 'normal';
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      // navegação privada: vale só para esta sessão
    }
  }, [prefs]);
  return [prefs, (p: Partial<Prefs>) => setPrefs((old) => ({ ...old, ...p }))] as const;
}
