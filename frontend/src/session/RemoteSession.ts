import type { Command } from '@engine/game/commands';
import { refused, type Game, type Outcome } from '@engine/game/Game';
import { CHAT_KEPT, CLOSE, ENGINE, PULSE, TICKS_PER_SECOND, type ClientMessage, type ServerMessage, type WorldState } from '@engine/game/protocol';
import { loadGame } from '@engine/game/snapshot';
import { renew } from '../renew';
import type { Session, SessionListener, WorldStatus } from './Session';

/** quanto a tela vem atrás do mundo (s): esconde a variação da rede sem se notar */
const LAG_MIN = 0.1;
const LAG_MAX = 0.3;
/** passos seguidos sem devolver a vez ao navegador, ao alcançar o mundo depois de uma ausência (ms) */
const SLICE = 10;
/** acima disto a tela está alcançando o mundo, não acompanhando */
const BEHIND = 40;
/** uma cópia nova do mundo, no máximo uma por minuto: ele pesa mais de um mega */
const RECOVER_EVERY = 60_000;
const RETRY = [1000, 2000, 3000, 5000];

const FINAL = new Set<number>(Object.values(CLOSE));
const LOST = refused('Sem conexão com o servidor', 'Assim que ela voltar, tente de novo.');

/** Devolve a vez ao navegador. Um `setTimeout` com a aba escondida levaria um segundo. */
const breathe = () =>
  new Promise<void>((done) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => done();
    c.port2.postMessage(0);
  });

const unzip = (data: ArrayBuffer) => new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();

/**
 * Um mundo que roda no servidor. Esta tela dá os mesmos passos que ele, com os mesmos comandos, então chega sempre ao mesmo lugar; pela
 * rede só passa até onde andar e o que cada um fez. O mundo daqui está sempre em dia: o que vem um instante atrás é só o desenho.
 */
export class RemoteSession implements Session {
  game!: Game;
  me = 0;
  status: WorldStatus;
  speed = 0;
  listener: SessionListener | null = null;

  private socket: WebSocket | null = null;
  private inbox: (ServerMessage | ArrayBuffer)[] = [];
  private busy = false;
  private closed = false;
  /** número desta conexão, dado pelo servidor */
  private conn = 0;
  private seq = 0;
  private n = 0;
  private waiting = new Map<string, (o: Outcome) => void>();
  /** o próximo `go` fecha a entrada: o que foi pedido antes dela e não veio, não vem mais */
  private entering = false;
  private tries = 0;
  private retry = 0;
  private asked = -RECOVER_EVERY;
  /** passo que a tela mostra */
  private clock = 0;
  private drift = 0;
  /** maior intervalo recente entre dois avisos (ms) */
  private gap = PULSE;
  private heard = 0;

  private constructor(
    private id: string,
    private color: number,
    private entered: { done(): void; fail(e: Error): void } | null,
  ) {
    this.status = { id, name: '', online: [], admin: false, open: true, hours: null, link: 'loading', savedAt: null, chat: [] };
    this.connect();
  }

  /** Entra num mundo. Resolve com ele já carregado, ou diz por que não deu. `color` = a cor desejada, para quem entra pela primeira vez. */
  static open(id: string, color: number): Promise<RemoteSession> {
    return new Promise((resolve, reject) => {
      const s: RemoteSession = new RemoteSession(id, color, { done: () => resolve(s), fail: reject });
    });
  }

  // ------------------------------------------------------------ conexão

  private connect() {
    const from = this.game ? `&seq=${this.seq}&tick=${this.game.tick}` : '';
    const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/worlds/${this.id}/play?v=${ENGINE}&color=${this.color}${from}`);
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    socket.onmessage = (e) => {
      this.inbox.push(typeof e.data === 'string' ? (JSON.parse(e.data) as ServerMessage) : (e.data as ArrayBuffer));
      if (!this.busy) void this.read();
    };
    socket.onclose = (e) => {
      if (this.closed || this.socket !== socket) return;
      this.socket = null;
      this.inbox.length = 0;
      // o jogo foi atualizado com esta página aberta: ela volta sozinha, neste mesmo mundo
      if (e.code === CLOSE.stale && renew()) return void (this.closed = true);
      const final = FINAL.has(e.code);
      const reason = (final && e.reason) || 'Não foi possível falar com o servidor. Confira a conexão e tente de novo.';
      if (this.entered && !this.game) {
        this.closed = true;
        return this.entered.fail(new Error(reason));
      }
      this.speed = 0;
      this.tell({ link: 'lost', reason: final ? reason : undefined });
      if (final) return;
      this.retry = window.setTimeout(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
    };
  }

  private tell(change: Partial<WorldStatus>) {
    this.status = { ...this.status, ...change };
  }

  private say(m: ClientMessage) {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(m));
    return true;
  }

  // ------------------------------------------------------------ o que chega

  /** Uma mensagem por vez, na ordem. Quase sempre termina na hora; só espera ao abrir uma cópia do mundo ou alcançá-lo. */
  private async read() {
    this.busy = true;
    try {
      while (this.inbox.length && !this.closed) {
        const m = this.inbox.shift()!;
        if (m instanceof ArrayBuffer) await this.load(m);
        else if (m.t === 'go') {
          const wait = this.go(m);
          if (wait) await wait;
        } else this.hear(m);
      }
    } catch (err) {
      // um passo que falha aqui e não no servidor: esta cópia do mundo se perdeu
      console.error(err);
      this.recover();
    } finally {
      this.busy = false;
    }
  }

  private hear(m: Exclude<ServerMessage, { t: 'go' }>) {
    if (m.t === 'hello') {
      this.conn = m.conn;
      this.me = m.me;
      if (!m.resume) this.seq = m.seq;
      this.entering = true;
      this.tell({ name: m.name, admin: m.admin });
      this.state(m.state);
    } else if (m.t === 'state') this.state(m.state);
    else if (m.t === 'note') this.listener?.told(m.text);
    else if (m.t === 'chat') {
      // ao voltar de uma queda a conversa vem inteira de novo
      const last = this.status.chat.at(-1)?.at ?? 0;
      const lines = m.lines.filter((l) => l.at > last);
      if (!lines.length) return;
      this.tell({ chat: [...this.status.chat, ...lines].slice(-CHAT_KEPT) });
      this.listener?.talked(lines);
    }
    else this.answer(`${this.conn}:${m.n}`, refused(m.error, m.hint));
  }

  private state(s: WorldState) {
    this.speed = s.speed;
    this.tell({ online: s.online, seen: s.seen, open: s.open, hours: s.hours, savedAt: s.savedAt });
  }

  private answer(key: string, out: Outcome) {
    const then = this.waiting.get(key);
    this.waiting.delete(key);
    then?.(out);
  }

  private async load(data: ArrayBuffer) {
    const game = loadGame(new Uint8Array(await unzip(data)));
    const again = !!this.game;
    this.game = game;
    this.clock = game.tick;
    if (again) this.listener?.replaced();
  }

  /** Anda até onde o servidor já andou, cumprindo cada comando no passo dele. Devolve uma promessa só quando não cabe num instante. */
  private go(m: Extract<ServerMessage, { t: 'go' }>): Promise<void> | void {
    const now = performance.now();
    if (this.heard) this.gap = Math.max(now - this.heard, this.gap - (this.gap - PULSE) * 0.02);
    this.heard = now;
    const steps = this.follow(m);
    const until = now + SLICE;
    for (;;) {
      if (steps.next().done) return this.arrived(m);
      if (performance.now() > until) break;
    }
    return (async () => {
      let start = performance.now();
      for (;;) {
        if (steps.next().done) return this.arrived(m);
        if (performance.now() - start < SLICE) continue;
        await breathe();
        if (this.closed) return;
        start = performance.now();
      }
    })();
  }

  private *follow(m: Extract<ServerMessage, { t: 'go' }>) {
    const { game } = this;
    const list = m.c ?? [];
    const far = m.to - game.tick > BEHIND;
    if (far && this.status.link === 'on') this.tell({ link: 'loading' });
    const step = () => {
      game.step();
      // alcançando o mundo, só os últimos passos serão vistos
      if (!far || m.to - game.tick < 4) this.listener?.stepped();
    };
    for (let k = 0; k < list.length; k++) {
      // já veio dentro da cópia do mundo
      const seq = m.seq - list.length + 1 + k;
      if (seq <= this.seq) continue;
      const [tick, by, conn, n, cmd] = list[k];
      while (game.tick < tick) {
        step();
        yield;
      }
      this.seq = seq;
      const out = game.obey(cmd, by, console.error);
      const key = `${conn}:${n}`;
      const mine = this.waiting.has(key);
      if (out) this.listener?.applied({ cmd, by, out, mine });
      if (mine) this.answer(key, out ?? refused('O pedido falhou no servidor'));
      yield;
    }
    while (game.tick < m.to) {
      step();
      yield;
    }
  }

  private arrived(m: Extract<ServerMessage, { t: 'go' }>) {
    if (this.entering) {
      this.entering = false;
      this.tries = 0;
      for (const key of [...this.waiting.keys()]) if (!key.startsWith(`${this.conn}:`)) this.answer(key, refused('A conexão caiu bem na hora', 'Este pedido pode não ter sido feito. Confira e, se preciso, tente de novo.'));
      this.entered?.done();
      this.entered = null;
    }
    if (this.status.link !== 'on' && this.socket) this.tell({ link: 'on' });
    if (m.h !== undefined && m.h !== this.game.hash()) this.recover();
  }

  /** O mundo daqui não bate com o do servidor: pede outra cópia. */
  private recover() {
    const now = performance.now();
    if (now - this.asked < RECOVER_EVERY) return;
    this.asked = now;
    console.warn(`o mundo desta tela saiu do passo (${this.game?.tick}); pedindo outra cópia`);
    this.say({ t: 'lost', tick: this.game?.tick ?? 0 });
  }

  // ------------------------------------------------------------ a tela

  send(cmd: Command, then?: (o: Outcome) => void) {
    const n = ++this.n;
    const key = `${this.conn}:${n}`;
    this.waiting.set(key, then ?? (() => {}));
    if (this.status.link === 'lost' || !this.say({ t: 'cmd', n, c: cmd })) this.answer(key, LOST);
  }

  setSpeed(v: number) {
    this.say({ t: 'speed', v });
  }

  save() {
    this.say({ t: 'save' });
  }

  talk(text: string) {
    return this.status.link !== 'lost' && this.say({ t: 'chat', text });
  }

  /** O relógio do desenho: anda por igual, um pouco atrás do mundo, e corrige aos poucos a diferença. */
  advance(dt: number) {
    const now = this.game.tick;
    const pace = TICKS_PER_SECOND * this.speed;
    if (!pace) return (this.clock = Math.min(now, this.clock + dt * TICKS_PER_SECOND * 2));
    const lag = Math.max(LAG_MIN, Math.min(LAG_MAX, (this.gap * 1.15 + 45) / 1000)) * pace;
    const off = now - this.clock - lag;
    if (Math.abs(off) > lag + pace * 0.4) {
      this.drift = 0;
      return (this.clock = Math.max(0, now - lag));
    }
    this.drift += (off - this.drift) * Math.min(1, dt * 4);
    const rate = 1 + Math.max(-0.2, Math.min(0.2, (this.drift / pace) * 1.5));
    return (this.clock = Math.min(now, this.clock + dt * pace * rate));
  }

  close() {
    this.closed = true;
    clearTimeout(this.retry);
    this.socket?.close();
    this.socket = null;
    this.waiting.clear();
  }
}
