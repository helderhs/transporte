import type { Command, SystemCommand } from '@engine/game/commands';
import { SIM_STEP, type Game, type Outcome } from '@engine/game/Game';
import type { ChatLine } from '@engine/game/protocol';

/** Um comando que acabou de valer no mundo. */
export interface Applied {
  cmd: Command | SystemCommand;
  /** companhia que o deu (0 = o servidor) */
  by: number;
  out: Outcome;
  /** foi dado nesta tela */
  mine: boolean;
}

/** Situação de um mundo compartilhado. */
export interface WorldStatus {
  id: string;
  name: string;
  /** companhias com alguém jogando agora */
  online: number[];
  /** a última vez que cada companhia esteve aqui (ms desde 1970); só quem administra recebe */
  seen?: Record<number, number>;
  /** pausa, acelera e grava o mundo */
  admin: boolean;
  /** dentro do horário? Fora dele dá para olhar, mas o mundo está parado */
  open: boolean;
  /** "das 8h às 22h" (null = sem horário) */
  hours: string | null;
  link: 'on' | 'lost' | 'loading';
  /** a conexão acabou de vez, e por quê */
  reason?: string;
  /** última gravação (relógio do navegador) */
  savedAt: number | null;
  /** as últimas falas do chat; a cada fala nova, uma lista nova */
  chat: readonly ChatLine[];
}

export interface SessionListener {
  /** o mundo deu um passo: hora de anotar onde cada coisa está */
  stepped(): void;
  applied(a: Applied): void;
  /** o mundo foi trocado por uma cópia nova do servidor */
  replaced(): void;
  /** recado do servidor */
  told(text: string): void;
  /** falas novas no chat (já em `status.chat`) */
  talked(lines: ChatLine[]): void;
}

/** Quem faz o mundo andar: esta própria tela, ou um servidor que vários acompanham. */
export interface Session {
  readonly game: Game;
  /** companhia de quem joga nesta tela */
  readonly me: number;
  /** null = jogando sozinho */
  readonly status: WorldStatus | null;
  readonly speed: number;
  setSpeed(v: number): void;
  /** Dá um comando. `then` recebe o que ele fez, quando valer. */
  send(cmd: Command, then?: (o: Outcome) => void): void;
  /** Faz passar `dt` segundos. Devolve o passo, com fração, que a tela deve mostrar (nunca à frente de `game.tick`). */
  advance(dt: number): number;
  /** grava o mundo agora (só quem administra) */
  save?(): void;
  /** Diz algo no chat. false = sem conexão, não foi. */
  talk?(text: string): boolean;
  listener: SessionListener | null;
  close(): void;
}

/** Jogar sozinho: o mundo anda nesta tela, sem servidor. */
export class SoloSession implements Session {
  readonly me = 1;
  readonly status = null;
  speed = 1;
  listener: SessionListener | null = null;
  private debt = 0;

  constructor(readonly game: Game) {}

  setSpeed(v: number) {
    this.speed = v;
  }

  send(cmd: Command, then?: (o: Outcome) => void) {
    const out = this.game.apply(cmd, this.me);
    this.listener?.applied({ cmd, by: this.me, out, mine: true });
    then?.(out);
  }

  advance(dt: number) {
    this.debt += dt * this.speed;
    // a folga evita que o arredondamento deixe um quadro sem passo e o seguinte com dois
    for (let n = Math.floor(this.debt / SIM_STEP + 1e-6); n > 0; n--) {
      this.debt = Math.max(0, this.debt - SIM_STEP);
      this.game.step();
      this.listener?.stepped();
    }
    return this.game.tick - 1 + this.debt / SIM_STEP;
  }

  close() {}
}
