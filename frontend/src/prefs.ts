import { COMPANY_COLORS } from '@engine/world/company';
import { useEffect, useState } from 'react';
import type { GraphicsPref } from './scene/graphics';

/** Preferências de interface, guardadas neste navegador. */
export interface Prefs {
  /** tamanho da interface: a raiz do CSS é em rem, então tudo acompanha */
  scale: number;
  fps: boolean;
  graphics: GraphicsPref;
  /** volume do som (0 = mudo) */
  volume: number;
  /** cor da companhia do jogador */
  company: number;
  /** roteiro dos primeiros passos à vista */
  steps: boolean;
  /** aproximação do minimapa (1 = o mapa inteiro) */
  mapZoom: number;
  /** tamanho do chat aberto, em rem (0 = o que couber ao lado da barra) */
  chatW: number;
  chatH: number;
  /** no toque, a obra desenhada espera pelo botão Construir (o dedo erra mais que o mouse) */
  confirm: boolean;
}

export const SCALES: [number, string][] = [
  [0.9, 'Pequena'],
  [1, 'Normal'],
  [1.15, 'Grande'],
];

export const GRAPHICS_OPTS: [GraphicsPref, string][] = [
  ['auto', 'Automático'],
  ['high', 'Alto'],
  ['medium', 'Médio'],
  ['low', 'Leve'],
];

export const VOLUMES: [number, string][] = [
  [0, 'Mudo'],
  [0.35, 'Baixo'],
  [0.65, 'Médio'],
  [1, 'Alto'],
];
export const DEFAULT_VOLUME = 0.65;

/** quanto o minimapa aproxima, no máximo */
export const MINI_ZOOM = 14;

/** menor e maior tamanho do chat (rem); a tela pode limitar antes disso */
export const CHAT_W = [15, 40] as const;
export const CHAT_H = [12, 60] as const;
const within = (v: unknown, [min, max]: readonly [number, number]) => (Number(v) > 0 ? Math.max(min, Math.min(max, Number(v))) : 0);

const KEY = 'ferrovias.interface';
const DEFAULTS: Prefs = { scale: 1, fps: true, graphics: 'auto', volume: DEFAULT_VOLUME, company: COMPANY_COLORS[0].hex, steps: true, mapZoom: 1, chatW: 0, chatH: 0, confirm: true };

function load(): Prefs {
  try {
    const p = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
    return {
      scale: SCALES.some(([k]) => k === p.scale) ? p.scale : 1,
      fps: !!p.fps,
      graphics: GRAPHICS_OPTS.some(([k]) => k === p.graphics) ? p.graphics : 'auto',
      volume: VOLUMES.some(([k]) => k === p.volume) ? p.volume : DEFAULT_VOLUME,
      company: COMPANY_COLORS.some((c) => c.hex === p.company) ? p.company : COMPANY_COLORS[0].hex,
      steps: !!p.steps,
      mapZoom: Math.max(1, Math.min(MINI_ZOOM, Number(p.mapZoom) || 1)),
      chatW: within(p.chatW, CHAT_W),
      chatH: within(p.chatH, CHAT_H),
      confirm: !!p.confirm,
    };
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
