import type { FastifyInstance } from 'fastify';
import { CLOSE } from '@engine/game/protocol';
import { readSettings, SOLO, WORLD_DEFAULTS, type WorldSettings } from '@engine/game/settings';
import type { Config } from '../../config';
import type { Db } from '../../database/db';
import type { WorldForm, WorldHub } from '../../live/hub';
import { kick } from '../../live/socket';
import { readWorlds, type WorldRow } from '../../live/store';
import { fail } from '../../shared/errors';
import type { Guards } from '../auth/session';
import { DAY, hoursText, isOpen, minuteOfDay } from './hours';

/** jogadores que um mundo aceita, no máximo */
export const PLAYERS_MAX = 64;

const minute = { type: 'integer', minimum: 0, maximum: DAY - 1 };
const form = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'maxPlayers', 'open', 'close', 'runsEmpty', 'settings'],
  properties: {
    name: { type: 'string', minLength: 2, maxLength: 40 },
    maxPlayers: { type: 'integer', minimum: 1, maximum: PLAYERS_MAX },
    open: minute,
    close: minute,
    runsEmpty: { type: 'boolean' },
    seed: { type: 'integer', minimum: 1, maximum: 999_999_999 },
    // conferidas uma a uma por readSettings
    settings: { type: 'object' },
  },
};
const params = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } };

type Body = WorldForm & { seed?: number; settings: Record<string, unknown> };

const clean = (b: Body): WorldForm => {
  const name = b.name.replace(/\s+/g, ' ').trim();
  if (name.length < 2) fail(400, 'Dê um nome ao mundo.');
  return { name, maxPlayers: b.maxPlayers, open: b.open, close: b.close, runsEmpty: b.runsEmpty };
};

export async function worldRoutes(app: FastifyInstance, { db, config, hub, signedIn, admin }: { db: Db; config: Config; hub: WorldHub } & Guards) {
  const card = (w: WorldRow, players: number, company: number | null) => {
    const live = hub.live(w.id);
    return {
      id: w.id,
      name: w.name,
      size: w.settings.mapSize,
      players,
      maxPlayers: w.max_players,
      online: live?.online ?? 0,
      /** já tem companhia nele */
      joined: company !== null,
      open: isOpen({ open: w.open_minute, close: w.close_minute }, minuteOfDay(config.timezone)),
      hours: hoursText({ open: w.open_minute, close: w.close_minute }),
      paused: (live?.row.speed ?? w.speed) === 0,
      /** data do calendário do mundo, em dias */
      day: Math.floor(live?.game.date ?? w.day),
    };
  };

  app.get('/api/worlds', { preHandler: signedIn }, async (request) => {
    const worlds = await readWorlds(db);
    const { rows } = await db.query<{ world_id: string; n: number; mine: number | null }>(
      'SELECT world_id, count(*)::int AS n, max(CASE WHEN user_id = $1 THEN company END) AS mine FROM world_players GROUP BY world_id',
      [request.user!.id],
    );
    const by = new Map(rows.map((r) => [r.world_id, r]));
    return { worlds: worlds.map((w) => card(w, by.get(w.id)?.n ?? 0, by.get(w.id)?.mine ?? null)) };
  });

  app.get<{ Params: { id: string } }>('/api/admin/worlds/:id', { preHandler: admin, schema: { params } }, async (request) => {
    const [w] = await readWorlds(db, request.params.id);
    if (!w) fail(404, 'Este mundo não existe mais.');
    // configuração criada depois do mundo: vale a de sempre, como em `loadGame`
    return { world: { id: w.id, name: w.name, seed: w.seed, maxPlayers: w.max_players, open: w.open_minute, close: w.close_minute, runsEmpty: w.runs_empty, settings: { ...SOLO, ...w.settings } } };
  });

  app.post<{ Body: Body }>('/api/admin/worlds', { preHandler: admin, schema: { body: form } }, async (request, reply) => {
    const patch = readSettings(request.body.settings, true);
    if (typeof patch === 'string') fail(400, patch);
    const settings: WorldSettings = { ...WORLD_DEFAULTS, ...patch };
    const id = await hub.create(clean(request.body), settings, request.body.seed);
    request.log.info({ world: id, by: request.user!.id }, 'mundo criado');
    return reply.code(201).send({ id });
  });

  app.put<{ Params: { id: string }; Body: Body }>('/api/admin/worlds/:id', { preHandler: admin, schema: { params, body: form } }, async (request) => {
    const patch = readSettings(request.body.settings, false);
    if (typeof patch === 'string') fail(400, patch);
    await hub.update(request.params.id, clean(request.body), patch);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/admin/worlds/:id', { preHandler: admin, schema: { params } }, async (request) => {
    kick(await hub.remove(request.params.id), CLOSE.gone, 'Este mundo foi apagado.');
    request.log.info({ world: request.params.id, by: request.user!.id }, 'mundo apagado');
    return { ok: true };
  });
}
