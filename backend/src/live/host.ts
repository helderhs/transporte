import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import type { FastifyBaseLogger } from 'fastify';
import { readCommand, type Command, type SystemCommand } from '@engine/game/commands';
import type { Game, Outcome } from '@engine/game/Game';
import { CHAT_KEPT, cleanChat, SPEEDS, TICKS_PER_SECOND, type ChatLine, type Entry, type ServerMessage, type WorldState } from '@engine/game/protocol';
import { loadGame, saveGame } from '@engine/game/snapshot';
import type { Db } from '../database/db';
import { hoursText, isOpen, minuteOfDay } from '../modules/worlds/hours';
import { CommandLog, readChat, readSaved, readSeen, writeChat, writeSeen, writeSnapshot, type WorldRow } from './store';

const zip = promisify(gzip);
const unzip = promisify(gunzip);

/** Quem está assistindo ou jogando, visto daqui. */
export interface Client {
  conn: number;
  company: number;
  admin: boolean;
  send(data: string | Uint8Array): void;
}

interface Seat extends Client {
  /** já recebeu o mundo: pode acompanhar os avisos */
  ready: boolean;
  /** comandos que ainda pode dar agora; volta a encher com o tempo */
  tokens: number;
  filled: number;
  /** o mesmo, para as falas do chat */
  words: number;
  spoke: number;
}

/** comandos por segundo de cada conexão, e quantos de uma vez */
const RATE = 20;
const BURST = 60;
/** falas do chat: uma a cada tantos ms, e quantas de uma vez */
const TALK_EVERY = 1500;
const TALK_BURST = 6;
/** quem entra logo depois de outro recebe a mesma cópia do mundo, e só o que veio depois dela */
const COPY_LIFE = 30_000;
/** comandos lembrados para quem perdeu a conexão por pouco tempo retomar de onde parou */
const MEMORY = 4000;
/** de quanto em quanto tempo vai um resumo do mundo, para cada tela conferir se está igual */
const CHECK_EVERY = 10_000;
/** de quanto em quanto tempo o banco fica sabendo até que passo o mundo andou */
const MARK_EVERY = 10_000;
/** passos que uma tela refaz sozinha ao voltar: mais que isso, receber o mundo é mais rápido */
const RESUME_TICKS = 6000;
/** passos por vez ao refazer um mundo, para os outros não esperarem */
const REPLAY_SLICE = 200;

const breathe = () => new Promise<void>((r) => setImmediate(r));

export interface HostContext {
  db: Db;
  log: FastifyBaseLogger;
  timezone: string;
  saveEvery: number;
  /** o servidor desligou e tudo já foi guardado: a conexão que ainda cair não tem mais onde anotar */
  closed?: boolean;
}

/**
 * Um mundo em andamento no servidor: é ele que vale. Anda no relógio, cumpre os comandos na ordem em que chegam, avisa a todos até onde
 * andou e guarda tudo no banco. Quem joga roda o mesmo `Game` e só acompanha.
 */
export class WorldHost {
  private seats = new Map<number, Seat>();
  /** comandos aceitos ainda não avisados */
  private news: Entry[] = [];
  /** os últimos comandos, com o número de ordem de cada um */
  private recent: { seq: number; entry: Entry }[] = [];
  private copy: { seq: number; at: number; data: Promise<Buffer> } | null = null;
  private log: CommandLog;
  private last = 0;
  private debt = 0;
  private open: boolean;
  /** um erro no meio de um passo: melhor parar do que seguir com o mundo torto */
  private broken = false;
  private checked = 0;
  private marked = 0;
  private markedTick: number;
  private savedTick: number;
  private savedSeq: number;
  private nextSave: number;
  private saving: Promise<void> | null = null;
  /** o que não faz parte do mundo (falas, quem esteve aqui) a caminho do banco */
  private jotting: Promise<void> = Promise.resolve();
  private dropped = false;
  /** desde quando não há ninguém aqui */
  emptySince = Date.now();

  private constructor(
    private ctx: HostContext,
    public row: WorldRow,
    readonly game: Game,
    private seq: number,
    saved: { seq: number; tick: number },
    /** as últimas falas do chat */
    private chat: ChatLine[],
    /** a última vez que cada companhia esteve aqui (ms desde 1970) */
    private seen: Map<number, number>,
  ) {
    this.log = new CommandLog(ctx.db, row.id, ctx.log);
    this.open = this.openNow();
    this.markedTick = row.tick;
    this.savedTick = saved.tick;
    this.savedSeq = saved.seq;
    this.nextSave = Date.now() + ctx.saveEvery;
  }

  /** Traz um mundo do banco: a última gravação e, por cima dela, tudo o que aconteceu depois. */
  static async load(ctx: HostContext, row: WorldRow): Promise<WorldHost> {
    const saved = await readSaved(ctx.db, row.id);
    if (!saved) throw new Error(`o mundo ${row.id} não tem gravação`);
    const game = loadGame(await unzip(saved.data));
    const walk = async (to: number) => {
      while (game.tick < to) {
        for (let n = Math.min(REPLAY_SLICE, to - game.tick); n > 0; n--) game.step();
        await breathe();
      }
    };
    let seq = saved.seq;
    for (const r of saved.log) {
      await walk(r.tick);
      game.obey(r.cmd, r.company);
      seq = r.seq;
    }
    await walk(row.tick);
    if (saved.log.length || game.tick > saved.tick) ctx.log.info({ world: row.name, commands: saved.log.length, ticks: game.tick - saved.tick }, 'mundo refeito a partir da última gravação');
    return new WorldHost(ctx, row, game, seq, saved, await readChat(ctx.db, row.id), await readSeen(ctx.db, row.id));
  }

  // ------------------------------------------------------------ relógio

  private openNow() {
    return isOpen({ open: this.row.open_minute, close: this.row.close_minute }, minuteOfDay(this.ctx.timezone));
  }

  get empty() {
    return this.seats.size === 0;
  }

  /** Precisa ficar na memória mesmo sem ninguém? */
  get wanted() {
    return this.row.runs_empty && this.open && this.row.speed > 0 && !this.broken;
  }

  private get speed() {
    return this.open && !this.broken ? this.row.speed : 0;
  }

  /** Companhias com alguém aqui agora. */
  private get present() {
    return [...new Set([...this.seats.values()].map((s) => s.company))];
  }

  get online() {
    return this.present.length;
  }

  /** Uma volta do relógio do servidor. */
  pulse(now: number) {
    // um tropeço do servidor atrasa o mundo, em vez de fazê-lo correr depois
    const dt = this.last ? Math.min(250, now - this.last) : 0;
    this.last = now;
    if (this.speed && (!this.empty || this.row.runs_empty)) {
      this.debt += (dt / 1000) * TICKS_PER_SECOND * this.speed;
      const steps = Math.floor(this.debt);
      this.debt -= steps;
      try {
        for (let n = 0; n < steps; n++) this.game.step();
      } catch (err) {
        this.broken = true;
        this.ctx.log.error({ err, world: this.row.name, tick: this.game.tick }, 'o mundo parou por um erro');
        this.tellState();
        this.tell({ t: 'note', text: 'O mundo parou por um erro. Quem administra o servidor precisa ver o registro.' });
      }
      this.flush(now);
    }
  }

  /** O que não precisa acontecer a cada passo: horário, gravação e a marca de até onde o mundo andou. */
  second(now: number) {
    const open = this.openNow();
    if (open !== this.open) {
      this.open = open;
      this.tellState();
      // fechou: guarda o dia
      if (!open) void this.save();
    }
    if (this.copy && now - this.copy.at > COPY_LIFE * 2) this.copy = null;
    if (now >= this.nextSave) {
      this.nextSave = now + this.ctx.saveEvery;
      if (this.game.tick !== this.savedTick || this.seq !== this.savedSeq) void this.save();
    }
    if (now - this.marked >= MARK_EVERY && this.game.tick !== this.markedTick) {
      this.marked = now;
      this.markedTick = this.game.tick;
      this.ctx.db
        .query('UPDATE worlds SET tick = $2, day = $3 WHERE id = $1', [this.row.id, this.game.tick, this.game.date])
        .catch((err) => this.ctx.log.error({ err, world: this.row.name }, 'a marca de tempo do mundo não foi gravada'));
    }
  }

  // ------------------------------------------------------------ avisos

  private tell(m: ServerMessage) {
    const text = JSON.stringify(m);
    for (const s of this.seats.values()) if (s.ready) s.send(text);
  }

  private flush(now: number) {
    const go: ServerMessage = { t: 'go', to: this.game.tick, seq: this.seq };
    if (this.news.length) go.c = this.news;
    if (now - this.checked >= CHECK_EVERY) {
      this.checked = now;
      go.h = this.game.hash();
    }
    this.news = [];
    this.tell(go);
  }

  get state(): WorldState {
    return {
      speed: this.speed,
      open: this.open,
      hours: hoursText({ open: this.row.open_minute, close: this.row.close_minute }),
      online: this.present,
      savedAt: this.row.saved_at?.getTime() ?? null,
    };
  }

  /** O que esta pessoa pode saber: quando cada um jogou pela última vez é só para quem administra. */
  private stateFor(s: Seat): WorldState {
    return s.admin ? { ...this.state, seen: Object.fromEntries(this.seen) } : this.state;
  }

  private tellState() {
    for (const s of this.seats.values()) if (s.ready) s.send(JSON.stringify({ t: 'state', state: this.stateFor(s) } satisfies ServerMessage));
  }

  /** Grava algo que não faz parte do mundo, sem ninguém esperar por isso. */
  private jot(failed: string, write: () => Promise<void>) {
    this.jotting = this.jotting.then(write).catch((err) => {
      if (!this.dropped) this.ctx.log.error({ err, world: this.row.name }, failed);
    });
  }

  /** Estas companhias estiveram aqui até agora. */
  private sawNow(companies: readonly number[]) {
    if (!companies.length || this.dropped || this.ctx.closed) return;
    const at = Date.now();
    for (const c of companies) this.seen.set(c, at);
    this.jot('a última vez de um jogador não foi gravada', () => writeSeen(this.ctx.db, this.row.id, companies, at));
  }

  // ------------------------------------------------------------ comandos

  /** Cumpre um comando agora e o põe na história do mundo. */
  private obey(cmd: Command | SystemCommand, company: number, conn = 0, n = 0): Outcome | null {
    const entry: Entry = [this.game.tick, company, conn, n, cmd];
    const out = this.game.obey(cmd, company, (err) => this.ctx.log.error({ err, world: this.row.name, cmd: cmd.type }, 'um comando falhou no meio'));
    const seq = ++this.seq;
    this.news.push(entry);
    this.recent.push({ seq, entry });
    // o que veio depois da última cópia do mundo tem de ficar: é o que completa essa cópia
    if (this.recent.length > MEMORY * 1.25) this.recent = this.recent.filter((r) => r.seq > Math.min(this.seq - MEMORY, this.copy?.seq ?? Infinity));
    this.log.push({ seq, tick: entry[0], company, cmd });
    return out;
  }

  /** Companhia nova. Devolve o número dela, quando a entrada já estiver no banco. */
  async found(name: string, color: number): Promise<number> {
    const out = this.obey({ type: 'join', name, color }, 0);
    this.flush(Date.now());
    await this.log.settled();
    return out!.id!;
  }

  command(conn: number, n: number, raw: unknown) {
    const s = this.seats.get(conn);
    if (!s) return;
    const no = (error: string, hint?: string) => s.send(JSON.stringify({ t: 'no', n, error, hint } satisfies ServerMessage));
    const now = Date.now();
    s.tokens = Math.min(BURST, s.tokens + ((now - s.filled) / 1000) * RATE);
    s.filled = now;
    if (s.tokens < 1) return no('Devagar', 'São pedidos demais de uma vez. Espere um instante.');
    s.tokens--;
    if (this.broken) return no('O mundo está parado por um erro');
    if (!this.open) return no('Fora do horário', `O mundo abre ${this.state.hours}. Até lá dá para olhar, mas não para construir.`);
    const cmd = readCommand(raw);
    if (!cmd) return no('Pedido inválido', 'Atualize a página e tente de novo.');
    this.obey(cmd, s.company, conn, n);
    this.flush(now);
  }

  /** Uma fala no chat. Não mexe no mundo, então vale também com ele parado ou fora do horário. */
  talk(conn: number, raw: unknown) {
    const s = this.seats.get(conn);
    if (!s || this.dropped || typeof raw !== 'string') return;
    const text = cleanChat(raw);
    if (!text) return;
    const now = Date.now();
    s.words = Math.min(TALK_BURST, s.words + (now - s.spoke) / TALK_EVERY);
    s.spoke = now;
    if (s.words < 1) return s.send(JSON.stringify({ t: 'note', text: 'São mensagens demais de uma vez. Espere um instante.' } satisfies ServerMessage));
    s.words--;
    const line: ChatLine = { at: Math.max(now, (this.chat.at(-1)?.at ?? 0) + 1), company: s.company, text };
    this.chat = [...this.chat, line].slice(-CHAT_KEPT);
    this.tell({ t: 'chat', lines: [line] });
    const oldest = this.chat[0].at;
    this.jot('uma fala do chat não foi gravada', () => writeChat(this.ctx.db, this.row.id, line, oldest));
  }

  setSpeed(conn: number, v: unknown) {
    const s = this.seats.get(conn);
    if (!s?.admin || !SPEEDS.includes(v as (typeof SPEEDS)[number]) || v === this.row.speed) return;
    this.row.speed = v as number;
    this.debt = 0;
    this.ctx.db.query('UPDATE worlds SET speed = $2 WHERE id = $1', [this.row.id, v]).catch((err) => this.ctx.log.error({ err }, 'a velocidade do mundo não foi gravada'));
    this.tellState();
  }

  async askSave(conn: number) {
    const s = this.seats.get(conn);
    if (!s?.admin) return;
    const ok = await this.save();
    s.send(JSON.stringify({ t: 'note', text: ok ? 'Mundo salvo.' : 'O mundo não foi salvo: o banco de dados não respondeu.' } satisfies ServerMessage));
  }

  /** Quem administra mudou o nome, o horário, os limites ou os multiplicadores. */
  async update(row: WorldRow, patch: Extract<SystemCommand, { type: 'settings' }>['patch']) {
    this.row = { ...row, speed: this.row.speed, tick: this.row.tick, day: this.row.day, saved_at: this.row.saved_at };
    if (Object.keys(patch).length) {
      this.obey({ type: 'settings', patch }, 0);
      this.flush(Date.now());
      await this.log.settled();
    }
    this.open = this.openNow();
    this.tellState();
  }

  // ------------------------------------------------------------ entrar e sair

  /**
   * Põe alguém no mundo. `from` = onde a tela dele parou, se só perdeu a conexão: havendo ainda o que veio depois, ele retoma dali; senão
   * recebe o mundo inteiro.
   */
  async enter(client: Client, from?: { seq: number; tick: number }) {
    const s: Seat = { ...client, ready: false, tokens: BURST, filled: Date.now(), words: TALK_BURST, spoke: Date.now() };
    this.seats.set(client.conn, s);
    // também na entrada: se o servidor cair, ainda se sabe que ele veio
    this.sawNow([s.company]);
    this.tellState();
    await this.show(s, from);
  }

  private async show(s: Seat, from?: { seq: number; tick: number }) {
    const resume = !!from && from.seq <= this.seq && from.tick <= this.game.tick && this.game.tick - from.tick <= RESUME_TICKS && (from.seq === this.seq || (this.recent[0]?.seq ?? Infinity) <= from.seq + 1);
    let since = from?.seq ?? 0;
    let data: Buffer | null = null;
    if (!resume) {
      const c = this.freshCopy();
      since = c.seq;
      data = await c.data;
      // saiu enquanto o mundo era comprimido
      if (this.seats.get(s.conn) !== s) return;
    }
    const hello: ServerMessage = { t: 'hello', world: this.row.id, name: this.row.name, me: s.company, conn: s.conn, admin: s.admin, seq: since, resume, state: this.stateFor(s) };
    s.send(JSON.stringify(hello));
    if (data) s.send(data);
    if (this.chat.length) s.send(JSON.stringify({ t: 'chat', lines: this.chat } satisfies ServerMessage));
    const missing = this.recent.filter((r) => r.seq > since).map((r) => r.entry);
    s.send(JSON.stringify({ t: 'go', to: this.game.tick, seq: this.seq, c: missing } satisfies ServerMessage));
    s.ready = true;
    // o que estava para ser avisado já foi, junto com o que faltava a ele; aos outros, vai agora
    if (this.news.length) this.flushExcept(s);
  }

  /** Avisa os comandos pendentes a todos menos a quem acabou de recebê-los. */
  private flushExcept(s: Seat) {
    s.ready = false;
    this.flush(Date.now());
    s.ready = true;
  }

  /** O mundo como está agora, comprimido. Quem entra em seguida aproveita a mesma cópia. */
  private freshCopy() {
    const now = Date.now();
    const oldest = this.recent[0]?.seq ?? Infinity;
    const c = this.copy;
    if (c && now - c.at < COPY_LIFE && (c.seq === this.seq || oldest <= c.seq + 1)) return c;
    // todos esquecem o que tinham calculado: assim o mundo gravado segue igual ao que continua rodando
    this.obey({ type: 'sync' }, 0);
    return (this.copy = { seq: this.seq, at: now, data: zip(saveGame(this.game), { level: 4 }) });
  }

  /** A tela dele não bate com o mundo: manda de novo. */
  async resend(conn: number, tick: number) {
    const s = this.seats.get(conn);
    if (!s?.ready) return;
    this.ctx.log.warn({ world: this.row.name, company: s.company, tick }, 'uma tela saiu do passo e recebeu o mundo de novo');
    s.ready = false;
    await this.show(s);
  }

  leave(conn: number) {
    const s = this.seats.get(conn);
    if (!s) return;
    this.seats.delete(conn);
    if (this.empty) this.emptySince = Date.now();
    this.sawNow([s.company]);
    this.tellState();
  }

  get conns() {
    return [...this.seats.keys()];
  }

  // ------------------------------------------------------------ gravação

  /** Grava o mundo inteiro. Devolve false se o banco não respondeu (os comandos continuam guardados). */
  async save(): Promise<boolean> {
    // uma de cada vez
    while (this.saving) await this.saving;
    let ok = false;
    this.saving = (async () => {
      this.obey({ type: 'sync' }, 0);
      const at = { seq: this.seq, tick: this.game.tick, day: this.game.date };
      const raw = saveGame(this.game);
      this.flush(Date.now());
      const data = await zip(raw, { level: 6 });
      await this.log.settled();
      await writeSnapshot(this.ctx.db, this.row.id, { ...at, data });
      this.savedSeq = at.seq;
      this.savedTick = this.markedTick = at.tick;
      this.row.saved_at = new Date();
      this.nextSave = Date.now() + this.ctx.saveEvery;
      ok = true;
    })().catch((err) => this.ctx.log.error({ err, world: this.row.name }, 'a gravação do mundo falhou'));
    await this.saving;
    this.saving = null;
    this.tellState();
    return ok;
  }

  /** O mundo foi apagado. */
  drop() {
    this.broken = true;
    this.dropped = true;
    this.log.drop();
  }

  /** Para de rodar aqui: grava o que mudou. */
  async close() {
    if (this.game.tick !== this.savedTick || this.seq !== this.savedSeq) await this.save();
    await this.log.settled();
    // o servidor vai desligar com gente aqui
    this.sawNow(this.present);
    await this.jotting;
  }
}
