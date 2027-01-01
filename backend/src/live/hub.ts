import { randomInt, randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { PULSE } from '@engine/game/protocol';
import type { WorldSettings } from '@engine/game/settings';
import type { Config } from '../config';
import type { Db } from '../database/db';
import { isOpen, minuteOfDay, type Hours } from '../modules/worlds/hours';
import { fail } from '../shared/errors';
import { generate } from './generate';
import { WorldHost, type HostContext } from './host';
import { readWorlds, type WorldRow } from './store';

/** mundo sem ninguém sai da memória depois disto (quem voltar logo não espera ele carregar) */
const LINGER = 60_000;

export interface WorldForm extends Hours {
  name: string;
  maxPlayers: number;
  runsEmpty: boolean;
}

/** Todos os mundos: quais estão na memória, o relógio que os move e quando cada um pode dormir. */
export class WorldHub {
  private hosts = new Map<string, WorldHost>();
  private loading = new Map<string, Promise<WorldHost>>();
  private ctx: HostContext;
  private timers: NodeJS.Timeout[] = [];
  private busy = false;
  private closed = false;

  constructor(
    private db: Db,
    private config: Config,
    private log: FastifyBaseLogger,
  ) {
    this.ctx = { db, log, timezone: config.timezone, saveEvery: config.saveEvery };
  }

  start() {
    this.timers = [
      setInterval(() => {
        const now = Date.now();
        for (const h of this.hosts.values()) h.pulse(now);
      }, PULSE),
      setInterval(() => void this.second(), 1000),
    ];
    void this.wake();
  }

  private async second() {
    const now = Date.now();
    for (const h of this.hosts.values()) h.second(now);
    if (this.busy) return;
    this.busy = true;
    try {
      for (const [id, h] of this.hosts) if (h.empty && !h.wanted && now - h.emptySince > LINGER) await this.sleep(id);
      if (Math.floor(now / 1000) % 15 === 0) await this.wake();
    } catch (err) {
      this.log.error({ err }, 'falha ao cuidar dos mundos');
    } finally {
      this.busy = false;
    }
  }

  /** Traz para a memória os mundos que rodam mesmo sem ninguém e estão no horário. */
  private async wake() {
    const minute = minuteOfDay(this.config.timezone);
    for (const w of await readWorlds(this.db)) {
      if (this.closed) return;
      if (w.runs_empty && w.speed > 0 && !this.hosts.has(w.id) && isOpen({ open: w.open_minute, close: w.close_minute }, minute)) {
        await this.get(w.id).catch((err) => this.log.error({ err, world: w.name }, 'o mundo não abriu'));
      }
    }
  }

  private async sleep(id: string) {
    const h = this.hosts.get(id);
    if (!h) return;
    await h.close();
    // alguém pode ter entrado enquanto gravava
    if (h.empty && this.hosts.get(id) === h) this.hosts.delete(id);
  }

  /** O mundo na memória, carregado se preciso. */
  async get(id: string): Promise<WorldHost> {
    const live = this.hosts.get(id) ?? this.loading.get(id);
    if (live) return live;
    if (this.closed) fail(503, 'O servidor está reiniciando. Tente de novo em instantes.');
    const load = (async () => {
      const [row] = await readWorlds(this.db, id);
      if (!row) fail(404, 'Este mundo não existe mais.');
      const h = await WorldHost.load(this.ctx, row);
      this.hosts.set(id, h);
      return h;
    })().finally(() => this.loading.delete(id));
    this.loading.set(id, load);
    return load;
  }

  live(id: string) {
    return this.hosts.get(id);
  }

  async create(form: WorldForm, settings: WorldSettings, seed = randomInt(1, 1_000_000)): Promise<string> {
    const id = randomUUID();
    const data = await generate(seed, settings);
    await this.db.transaction(async (q) => {
      await q.query(
        `INSERT INTO worlds (id, name, seed, settings, max_players, open_minute, close_minute, runs_empty, saved_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, now())`,
        [id, form.name, seed, JSON.stringify(settings), form.maxPlayers, form.open, form.close, form.runsEmpty],
      );
      await q.query('INSERT INTO world_snapshots (world_id, seq, tick, data) VALUES ($1, 0, 0, $2)', [id, data]);
    });
    return id;
  }

  async update(id: string, form: WorldForm, patch: Partial<WorldSettings>) {
    const [row] = await readWorlds(this.db, id);
    if (!row) fail(404, 'Este mundo não existe mais.');
    const settings = { ...row.settings, ...patch };
    // só o que mudou mesmo vira comando no mundo
    const changed = Object.fromEntries(Object.entries(patch).filter(([k, v]) => row.settings[k as keyof WorldSettings] !== v));
    await this.db.query('UPDATE worlds SET name = $2, max_players = $3, open_minute = $4, close_minute = $5, runs_empty = $6, settings = $7::jsonb WHERE id = $1', [
      id,
      form.name,
      form.maxPlayers,
      form.open,
      form.close,
      form.runsEmpty,
      JSON.stringify(settings),
    ]);
    const next: WorldRow = { ...row, name: form.name, max_players: form.maxPlayers, open_minute: form.open, close_minute: form.close, runs_empty: form.runsEmpty, settings };
    if (Object.keys(changed).length || this.hosts.has(id)) await (await this.get(id)).update(next, changed);
  }

  /** Apaga o mundo e tudo o que há nele. Devolve as conexões que estavam nele. */
  async remove(id: string): Promise<number[]> {
    const h = this.hosts.get(id);
    h?.drop();
    this.hosts.delete(id);
    const { rows } = await this.db.query('DELETE FROM worlds WHERE id = $1 RETURNING id', [id]);
    if (!rows.length) fail(404, 'Este mundo não existe mais.');
    return h?.conns ?? [];
  }

  /** Companhia deste jogador neste mundo; na primeira vez, funda uma. null = o mundo está cheio. */
  async companyOf(h: WorldHost, user: { id: string; name: string }, color: number): Promise<number | null> {
    // um por vez: duas abas abrindo juntas não podem fundar duas companhias
    const before = this.founding.get(h) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(async () => {
      const { rows } = await this.db.query<{ user_id: string; company: number }>('SELECT user_id, company FROM world_players WHERE world_id = $1', [h.row.id]);
      const known = rows.find((r) => r.user_id === user.id);
      if (known) return known.company;
      if (rows.length >= h.row.max_players) return null;
      const company = await h.found(user.name, color);
      await this.db.query('INSERT INTO world_players (world_id, user_id, company) VALUES ($1, $2, $3)', [h.row.id, user.id, company]);
      return company;
    });
    this.founding.set(h, mine);
    return mine;
  }
  private founding = new WeakMap<WorldHost, Promise<number | null>>();

  /** Grava todos os mundos antes de o servidor parar. */
  async stop() {
    this.closed = true;
    this.timers.forEach(clearInterval);
    await Promise.allSettled(this.loading.values());
    await Promise.allSettled([...this.hosts.values()].map((h) => h.close()));
    this.ctx.closed = true;
    this.hosts.clear();
  }
}
