/**
 * O mundo anda em passos de 1/20 de segundo e a tela é desenhada bem mais vezes que isso. Aqui ficam os últimos instantes de cada
 * coisa que se mexe, para o desenho passar de um ao outro sem degraus. O relógio da tela (`seek`) pode vir um pouco atrás do mundo:
 * num mundo compartilhado é essa folga que esconde as variações da rede.
 */

/** Onde um modelo está num instante. `yaw` em radianos, `y` = altura na tela. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Body extends Spot {
  kind: string;
  hidden: boolean;
  scale: number;
  roll: number;
  owner: number;
}

/** acima disto (tiles, mais um tanto por passo) a coisa não andou: mudou de lugar */
const JUMP = 0.5;
const JUMP_PER_TICK = 0.4;
/** e acima disto (radianos) ela não fez uma curva: virou de frente para trás */
const SPIN = 1.5;
/** instantes guardados: a 4× a tela pode vir uns 25 passos atrás de um mundo compartilhado */
const KEEP = 36;

interface Frame {
  tick: number;
  bodies: Map<string, Body>;
}

export class Motion {
  private frames: Frame[] = [];
  private from: Frame | null = null;
  private to: Frame | null = null;
  private k = 1;

  /** Anota onde tudo está no passo `tick`. `read` preenche o mapa; chamar de novo no mesmo passo corrige o que foi anotado. */
  record(tick: number, read: (into: Map<string, Body>) => void) {
    let f = this.frames[this.frames.length - 1];
    if (f?.tick !== tick) {
      const old = this.frames.length >= KEEP ? this.frames.shift() : undefined;
      f = { tick, bodies: old?.bodies ?? new Map() };
      this.frames.push(f);
    }
    f.bodies.clear();
    read(f.bodies);
  }

  /** Último passo anotado. */
  get last() {
    return this.frames[this.frames.length - 1]?.tick ?? -1;
  }

  /** Põe o relógio da tela em `clock` (em passos, com fração). */
  seek(clock: number) {
    let i = this.frames.length - 1;
    while (i > 0 && this.frames[i].tick > clock) i--;
    this.from = this.frames[i] ?? null;
    this.to = this.frames[i + 1] ?? this.from;
    const span = this.to && this.from ? this.to.tick - this.from.tick : 0;
    this.k = span ? Math.max(0, Math.min(1, (clock - this.from!.tick) / span)) : 1;
  }

  clear() {
    this.frames = [];
    this.from = this.to = null;
  }

  get ids(): Iterable<string> {
    return this.to?.bodies.keys() ?? [];
  }

  has(id: string) {
    return !!this.to?.bodies.has(id);
  }

  at(id: string): Body | undefined {
    const b = this.to?.bodies.get(id);
    const a = this.from?.bodies.get(id);
    if (!a || !b || a === b || this.k >= 1) return b;
    const reach = JUMP + JUMP_PER_TICK * (this.to!.tick - this.from!.tick);
    if (Math.abs(b.x - a.x) + Math.abs(b.z - a.z) > reach) return b;
    const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
    if (Math.abs(turn) > SPIN) return b;
    const { k } = this;
    return { ...b, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + turn * k };
  }
}
