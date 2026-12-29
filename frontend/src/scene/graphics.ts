/** Escolha do jogador no menu; `auto` começa no alto e baixa sozinho se o computador não acompanhar. */
export type GraphicsPref = 'auto' | 'high' | 'medium' | 'low';

export interface GraphicsLevel {
  /** pontos desenhados por ponto da tela (telas de alta densidade ficam nesse teto) */
  pixelRatio: number;
  /** suavização das bordas */
  samples: number;
  shadowSize: number;
  bloom: boolean;
  /** capim e flores perto da câmera */
  cover: boolean;
  /** distância da câmera ao bloco em que ele passa para o nível de detalhe 1 e 2 */
  lod: [number, number];
}

export const GRAPHICS: Record<Exclude<GraphicsPref, 'auto'>, GraphicsLevel> = {
  high: { pixelRatio: 2, samples: 4, shadowSize: 2048, bloom: true, cover: true, lod: [42, 100] },
  medium: { pixelRatio: 1.25, samples: 4, shadowSize: 2048, bloom: true, cover: true, lod: [28, 70] },
  low: { pixelRatio: 0.85, samples: 0, shadowSize: 1024, bloom: false, cover: false, lod: [16, 45] },
};

const AUTO_STEPS = ['high', 'medium', 'low'] as const;
/** abaixo disso, por alguns segundos seguidos, o modo automático desce um degrau */
const SLOW_FPS = 40;
const SLOW_SECONDS = 3;

/** Acompanha os quadros por segundo e diz quando baixar a qualidade. */
export class AutoGraphics {
  private step = 0;
  private slow = 0;

  get level() {
    return GRAPHICS[AUTO_STEPS[this.step]];
  }

  /** Mais um trecho medido; `true` = desceu um degrau. */
  sample(fps: number, seconds: number) {
    if (this.step >= AUTO_STEPS.length - 1) return false;
    this.slow = fps < SLOW_FPS ? this.slow + seconds : 0;
    if (this.slow < SLOW_SECONDS) return false;
    this.slow = 0;
    this.step++;
    return true;
  }
}
