import type { FastifyBaseLogger } from 'fastify';
import type { WorldSettings } from '@engine/game/settings';
import type { Command, SystemCommand } from '@engine/game/commands';
import { CHAT_KEPT, type ChatLine } from '@engine/game/protocol';
import type { Db, Queryable } from '../database/db';

/** Um mundo na tabela. */
export interface WorldRow {
  id: string;
  name: string;
  seed: number;
  settings: WorldSettings;
  max_players: number;
  open_minute: number;
  close_minute: number;
  runs_empty: boolean;
  speed: number;
  tick: number;
  day: number;
  saved_at: Date | null;
}

export interface LogRow {
  seq: number;
  tick: number;
  company: number;
  cmd: Command | SystemCommand;
}

const COLUMNS = 'id, name, seed, settings, max_players, open_minute, close_minute, runs_empty, speed, tick, day, saved_at';
/** gravações inteiras guardadas de cada mundo */
const KEEP = 3;
/** linhas por INSERT */
const BATCH = 500;

// inteiros de 64 bits chegam como texto do PostgreSQL
const numbers = <T extends object>(r: T, ...keys: (keyof T)[]): T => {
  for (const k of keys) r[k] = Number(r[k]) as T[typeof k];
  return r;
};

export async function readWorlds(db: Queryable, id?: string): Promise<WorldRow[]> {
  const { rows } = await db.query<WorldRow>(`SELECT ${COLUMNS} FROM worlds ${id ? 'WHERE id = $1' : 'ORDER BY created_at'}`, id ? [id] : []);
  return rows.map((r) => numbers(r, 'tick'));
}

/** A última gravação de um mundo e os comandos aceitos depois dela. */
export async function readSaved(db: Queryable, id: string) {
  const snap = await db.query<{ seq: number; tick: number; data: Uint8Array }>('SELECT seq, tick, data FROM world_snapshots WHERE world_id = $1 ORDER BY seq DESC LIMIT 1', [id]);
  if (!snap.rows[0]) return null;
  const saved = numbers(snap.rows[0], 'seq', 'tick');
  const log = await db.query<{ seq: number; tick: number; company: number; payload: LogRow['cmd'] }>('SELECT seq, tick, company, payload FROM world_commands WHERE world_id = $1 AND seq > $2 ORDER BY seq', [id, saved.seq]);
  return { ...saved, log: log.rows.map((r): LogRow => ({ seq: Number(r.seq), tick: Number(r.tick), company: r.company, cmd: r.payload })) };
}

export async function writeSnapshot(db: Db, id: string, s: { seq: number; tick: number; day: number; data: Uint8Array }) {
  await db.transaction(async (q) => {
    await q.query('INSERT INTO world_snapshots (world_id, seq, tick, data) VALUES ($1, $2, $3, $4)', [id, s.seq, s.tick, s.data]);
    await q.query('DELETE FROM world_snapshots WHERE world_id = $1 AND seq NOT IN (SELECT seq FROM world_snapshots WHERE world_id = $1 ORDER BY seq DESC LIMIT $2)', [id, KEEP]);
    // os comandos anteriores à gravação mais velha não servem para mais nada
    await q.query('DELETE FROM world_commands WHERE world_id = $1 AND seq <= (SELECT min(seq) FROM world_snapshots WHERE world_id = $1)', [id]);
    await q.query('UPDATE worlds SET tick = $2, day = $3, saved_at = now() WHERE id = $1', [id, s.tick, s.day]);
  });
}

/** As últimas falas do chat, da mais antiga à mais nova. */
export async function readChat(db: Queryable, id: string): Promise<ChatLine[]> {
  const { rows } = await db.query<ChatLine>('SELECT at, company, body AS text FROM world_chat WHERE world_id = $1 ORDER BY at DESC LIMIT $2', [id, CHAT_KEPT]);
  return rows.map((r) => numbers(r, 'at')).reverse();
}

/** Guarda uma fala e apaga as anteriores a `oldest`. */
export async function writeChat(db: Queryable, id: string, line: ChatLine, oldest: number) {
  await db.query('INSERT INTO world_chat (world_id, at, company, body) VALUES ($1, $2, $3, $4)', [id, line.at, line.company, line.text]);
  await db.query('DELETE FROM world_chat WHERE world_id = $1 AND at < $2', [id, oldest]);
}

/** A última vez que cada companhia esteve no mundo (ms desde 1970). */
export async function readSeen(db: Queryable, id: string): Promise<Map<number, number>> {
  const { rows } = await db.query<{ company: number; last_seen: Date }>('SELECT company, last_seen FROM world_players WHERE world_id = $1 AND last_seen IS NOT NULL', [id]);
  return new Map(rows.map((r) => [r.company, r.last_seen.getTime()]));
}

export async function writeSeen(db: Queryable, id: string, companies: readonly number[], at: number) {
  await db.query('UPDATE world_players SET last_seen = $3 WHERE world_id = $1 AND company = ANY($2::int[])', [id, companies, new Date(at)]);
}

/**
 * Os comandos aceitos vão para o banco assim que ele estiver livre: o que chega durante uma gravação sai junto na próxima. Se o
 * banco falhar, ficam aqui e ele é tentado de novo.
 */
export class CommandLog {
  private queue: LogRow[] = [];
  private writing: Promise<void> | null = null;
  private dropped = false;

  constructor(
    private db: Db,
    private world: string,
    private log: FastifyBaseLogger,
  ) {}

  /** O mundo foi apagado: não há mais onde guardar. */
  drop() {
    this.dropped = true;
    this.queue = [];
  }

  push(row: LogRow) {
    if (this.dropped) return;
    this.queue.push(row);
    this.writing ??= this.drain();
  }

  /** Espera tudo o que já foi aceito estar no banco. */
  async settled() {
    while (this.writing) await this.writing;
  }

  private async drain() {
    // deixa os comandos que chegaram juntos saírem num INSERT só
    await new Promise((r) => setImmediate(r));
    for (let wait = 250; this.queue.length; ) {
      const rows = this.queue.slice(0, BATCH);
      try {
        const values = rows.map((_, i) => `($1, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4}, $${i * 4 + 5}::jsonb)`).join(', ');
        await this.db.query(`INSERT INTO world_commands (world_id, seq, tick, company, payload) VALUES ${values} ON CONFLICT DO NOTHING`, [
          this.world,
          ...rows.flatMap((r) => [r.seq, r.tick, r.company, JSON.stringify(r.cmd)]),
        ]);
        this.queue.splice(0, rows.length);
        wait = 250;
      } catch (err) {
        if (this.dropped) break;
        this.log.error({ err, world: this.world, waiting: this.queue.length }, 'comandos ainda não gravados: nova tentativa');
        await new Promise((r) => setTimeout(r, wait));
        wait = Math.min(wait * 2, 10_000);
      }
    }
    this.writing = null;
  }
}
