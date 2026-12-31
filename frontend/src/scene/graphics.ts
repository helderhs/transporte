/** Escolha do jogador no menu; `auto` acha sozinho o nível que o aparelho aguenta (`AutoGraphics`). */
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
/** pontos da tela em que as medidas acima foram acertadas (a de um computador) */
const DESK_AREA = 1440 * 900;

/**
 * Quantos pontos desenhar por ponto da tela. Numa tela pequena cabe mais nitidez pelo mesmo preço: o total desenhado é o que pesa,
 * e no celular a densidade alta deixa o desenho borrado se ela não acompanhar.
 */
export const pixelRatioFor = (level: GraphicsLevel, w: number, h: number) =>
  Math.min(window.devicePixelRatio || 1, level.pixelRatio * Math.max(1, Math.min(2, Math.sqrt(DESK_AREA / (w * h)))));
/** abaixo disso, por alguns segundos seguidos, o modo automático desce um degrau */
const SLOW_FPS = 40;
const SLOW_SECONDS = 3;
/** e acima disso, por mais tempo, sobe um (só onde começou de baixo) */
const FAST_FPS = 55;
const FAST_SECONDS = 10;

/**
 * Acompanha os quadros por segundo e diz quando mudar a qualidade. O computador começa no alto e só desce. O celular começa no leve,
 * porque três segundos no alto já o travariam, e sobe se sobrar folga; o degrau que não aguentou ele não tenta de novo.
 */
export class AutoGraphics {
  private step: number;
  /** o degrau mais alto que ainda vale tentar */
  private best = 0;
  private slow = 0;
  private fast = 0;

  constructor(private phone = false) {
    this.step = phone ? AUTO_STEPS.length - 1 : 0;
  }

  get level() {
    return GRAPHICS[AUTO_STEPS[this.step]];
  }

  /** Mais um trecho medido; `true` = mudou de degrau. */
  sample(fps: number, seconds: number) {
    this.slow = fps < SLOW_FPS ? this.slow + seconds : 0;
    this.fast = this.phone && fps >= FAST_FPS ? this.fast + seconds : 0;
    let by = 0;
    if (this.slow >= SLOW_SECONDS && this.step < AUTO_STEPS.length - 1) {
      by = 1;
      this.best = this.step + 1;
    } else if (this.fast >= FAST_SECONDS && this.step > this.best) by = -1;
    if (!by) return false;
    this.slow = this.fast = 0;
    this.step += by;
    return true;
  }
}
