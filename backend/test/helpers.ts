import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import WebSocket from 'ws';
import type { Command } from '@engine/game/commands';
import type { Game } from '@engine/game/Game';
import type { ChatLine, ClientMessage, ServerMessage, WorldState } from '@engine/game/protocol';
import { WORLD_DEFAULTS, type WorldSettings } from '@engine/game/settings';
import { loadGame } from '@engine/game/snapshot';
import { Obj } from '@engine/world/types';
import { buildApp } from '../src/app';
import { readConfig, type Config } from '../src/config';
import { openLocal, openPostgres, type Db } from '../src/database/db';
import { migrate } from '../src/database/migrations';

export const ORIGIN = 'http://localhost:5181';

/** Banco vazio só deste teste. Com `TEST_DATABASE_URL`, num PostgreSQL de verdade (cada arquivo num esquema próprio); sem ela, na memória. */
export async function openTest(): Promise<Db> {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openLocal(null);
  const schema = `teste_${randomBytes(6).toString('hex')}`;
  const first = openPostgres(url, 1);
  await first.exec(`CREATE SCHEMA ${schema}`);
  const own = new URL(url);
  own.searchParams.set('options', `-c search_path=${schema}`);
  const db = openPostgres(own.href, 4);
  return {
    ...db,
    async close() {
      await db.close();
      await first.exec(`DROP SCHEMA ${schema} CASCADE`);
      await first.close();
    },
  };
}

export async function serve(over: Partial<Config> = {}, db?: Db) {
  const config = { ...readConfig({ LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent' }), publicDir: 'nao-existe', port: 0, ...over };
  const own = db ?? (await openTest());
  await migrate(own);
  const { app, hub } = await buildApp({ db: own, config });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address() as AddressInfo;
  return { app, hub, db: own, config, url: `http://127.0.0.1:${port}` };
}

/** Um navegador: guarda o cookie e fala com a API. */
export class Browser {
  cookie = '';
  constructor(readonly url: string) {}

  async call<T = Record<string, unknown>>(method: string, path: string, body?: unknown, origin = ORIGIN): Promise<{ status: number; body: T & { message?: string } }> {
    const r = await fetch(this.url + path, {
      method,
      headers: { origin, cookie: this.cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    return { status: r.status, body: (await r.json()) as T & { message?: string } };
  }

  async register(name: string) {
    return this.call('POST', '/api/auth/register', { name, email: `${name.toLowerCase().replace(/\W/g, '')}@teste.dev`, password: 'segredo1' });
  }
}

export const form = (over: Record<string, unknown> = {}, settings: Partial<WorldSettings> = {}) => ({
  name: 'Vale do Teste',
  maxPlayers: 4,
  open: 0,
  close: 0,
  runsEmpty: false,
  seed: 77,
  settings: { ...WORLD_DEFAULTS, mapSize: 256, ...settings },
  ...over,
});

/** Um jogador ligado a um mundo: anda como a tela dele andaria. */
export class Player {
  game!: Game;
  me = 0;
  conn = 0;
  seq = 0;
  admin = false;
  state!: WorldState;
  resumed = false;
  copies = 0;
  notes: string[] = [];
  chat: ChatLine[] = [];
  refused: { n: number; error: string }[] = [];
  mismatch = 0;
  checked = 0;
  closed: { code: number; reason: string } | null = null;
  private socket: WebSocket;
  private n = 0;
  private waiting = new Map<number, (r: { ok: boolean; error?: string; id?: number; key?: string }) => void>();
  private watchers = new Set<() => void>();

  constructor(browser: Browser, world: string, from?: Player) {
    const query = from ? `?seq=${from.seq}&tick=${from.game.tick}` : '';
    if (from) this.game = from.game;
    this.seq = from?.seq ?? 0;
    this.socket = new WebSocket(`${browser.url.replace('http', 'ws')}/api/worlds/${world}/play${query}`, { headers: { cookie: browser.cookie, origin: ORIGIN } });
    this.socket.on('message', (data: Buffer, binary: boolean) => {
      if (binary) {
        this.game = loadGame(gunzipSync(data));
        this.copies++;
      } else this.read(JSON.parse(data.toString()) as ServerMessage);
      for (const w of this.watchers) w();
    });
    this.socket.on('close', (code: number, reason: Buffer) => {
      this.closed = { code, reason: reason.toString() };
      for (const w of this.watchers) w();
    });
    this.socket.on('error', () => {});
  }

  private read(m: ServerMessage) {
    if (m.t === 'hello') {
      this.me = m.me;
      this.conn = m.conn;
      this.admin = m.admin;
      this.state = m.state;
      this.resumed = m.resume;
      this.seq = m.seq;
    } else if (m.t === 'state') this.state = m.state;
    else if (m.t === 'note') this.notes.push(m.text);
    else if (m.t === 'chat') this.chat.push(...m.lines);
    else if (m.t === 'no') {
      this.refused.push(m);
      this.waiting.get(m.n)?.({ ok: false, error: m.error });
    } else {
      for (const [tick, company, conn, n, cmd] of m.c ?? []) {
        while (this.game.tick < tick) this.game.step();
        const out = this.game.obey(cmd, company);
        if (conn === this.conn) this.waiting.get(n)?.(out ?? { ok: false });
      }
      while (this.game.tick < m.to) this.game.step();
      this.seq = m.seq;
      if (m.h !== undefined) {
        this.checked++;
        if (m.h !== this.game.hash()) this.mismatch++;
      }
    }
  }

  tell(m: ClientMessage) {
    this.socket.send(JSON.stringify(m));
  }

  send(c: Command | unknown) {
    const n = ++this.n;
    this.tell({ t: 'cmd', n, c: c as Command });
    return new Promise<{ ok: boolean; error?: string; id?: number; key?: string }>((r) => this.waiting.set(n, r));
  }

  /** Espera algo acontecer, conferindo a cada aviso do servidor. */
  async until(what: string, test: () => boolean, ms = 8000) {
    if (test()) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => (this.watchers.delete(look), reject(new Error(`não aconteceu: ${what}`))), ms);
      const look = () => {
        if (!test()) return;
        clearTimeout(timer);
        this.watchers.delete(look);
        resolve();
      };
      this.watchers.add(look);
    });
  }

  ready() {
    return this.until('entrar no mundo', () => !!this.game && !!this.state);
  }

  async leave() {
    if (this.socket.readyState === WebSocket.CLOSED) return;
    const gone = once(this.socket, 'close');
    this.socket.close();
    await gone;
  }

  /** Some sem se despedir, como numa queda de rede. */
  drop() {
    this.socket.terminate();
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Um trecho reto de `n` quadros de terra plana, só com mato ou árvores, e `side` quadros assim de cada lado. */
export function flatRow(g: Game, n: number, skip = 0, side = 2): { x: number; y: number } {
  const w = g.world;
  for (let y = 10; y < w.size - 10; y++) {
    for (let x = 10; x < w.size - n - 10; x++) {
      let ok = true;
      const base = w.tileBase(x, y);
      for (let k = 0; ok && k < n; k++) for (let j = -side; ok && j <= side; j++) {
        const i = w.idx(x + k, y + j);
        ok = w.isFlat(x + k, y + j) && w.tileBase(x + k, y + j) === base && !w.isWater(x + k, y + j) && (!w.obj[i] || w.obj[i] === Obj.Trees) && !w.road[i] && !w.track[i];
      }
      if (!ok) continue;
      if (skip-- > 0) {
        x += n;
        continue;
      }
      return { x, y };
    }
  }
  throw new Error('sem terreno plano neste mapa');
}
