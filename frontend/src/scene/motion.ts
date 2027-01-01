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

/** Devolve o registro de `id` no passo que está sendo anotado, para ser preenchido por inteiro. */
export type Slot = (id: string) => Body;

interface Noted extends Body {
  /** em que anotação foi escrito: quem ficou para trás não existe mais */
  round: number;
}

interface Frame {
  tick: number;
  bodies: Map<string, Noted>;
}

const blank = (): Noted => ({ x: 0, y: 0, z: 0, yaw: 0, kind: '', hidden: true, scale: 1, roll: 0, owner: 0, round: 0 });

export class Motion {
  private frames: Frame[] = [];
  private from: Frame | null = null;
  private to: Frame | null = null;
  private k = 1;
  private round = 0;
  private now: Body = blank();

  /**
   * Anota onde tudo está no passo `tick`; chamar de novo no mesmo passo corrige o que foi anotado. São centenas de veículos, 20 vezes
   * por segundo: os registros de um passo antigo são reaproveitados no novo.
   */
  record(tick: number, read: (slot: Slot) => void) {
    let f = this.frames[this.frames.length - 1];
    if (f?.tick !== tick) {
      const old = this.frames.length >= KEEP ? this.frames.shift() : undefined;
      f = { tick, bodies: old?.bodies ?? new Map() };
      this.frames.push(f);
    }
    const { bodies } = f;
    const round = ++this.round;
    read((id) => {
      let b = bodies.get(id);
      if (!b) bodies.set(id, (b = blank()));
      b.round = round;
      return b;
    });
    for (const [id, b] of bodies) if (b.round !== round) bodies.delete(id);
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

  has(id: string) {
    return !!this.to?.bodies.has(id);
  }

  /** Cada coisa, onde está agora. O `Body` é sempre o mesmo objeto: vale só durante a chamada. */
  each(see: (id: string, b: Readonly<Body>) => void) {
    this.to?.bodies.forEach((b, id) => see(id, this.between(id, b, this.now)));
  }

  at(id: string): Body | undefined {
    const b = this.to?.bodies.get(id);
    return b && { ...this.between(id, b, this.now) };
  }

  /** Onde está entre um passo e o outro: o próprio `b`, se não há o que misturar, ou `out`. */
  private between(id: string, b: Body, out: Body) {
    const { from, to, k } = this;
    if (k >= 1 || from === to) return b;
    const a = from!.bodies.get(id);
    if (!a) return b;
    const reach = JUMP + JUMP_PER_TICK * (to!.tick - from!.tick);
    if (Math.abs(b.x - a.x) + Math.abs(b.z - a.z) > reach) return b;
    let turn = b.yaw - a.yaw;
    if (Math.abs(turn) > Math.PI) turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(turn) > SPIN) return b;
    out.kind = b.kind;
    out.hidden = b.hidden;
    out.scale = b.scale;
    out.roll = b.roll;
    out.owner = b.owner;
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.z = a.z + (b.z - a.z) * k;
    out.yaw = a.yaw + turn * k;
    return out;
  }
}
