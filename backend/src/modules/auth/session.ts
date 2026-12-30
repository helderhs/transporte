import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config';
import type { Db, Queryable } from '../../database/db';
import { fail } from '../../shared/errors';

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'player' | 'admin';
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
  }
}

export const COOKIE = 'kargo_session';
/** O banco guarda só o resumo: quem lesse a tabela não conseguiria entrar na conta de ninguém. */
export const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
export const publicUser = ({ id, name, email, role }: User): User => ({ id, name, email, role });
export const cookieOptions = (c: Config) => ({ path: '/', httpOnly: true, secure: c.production, sameSite: 'lax' as const });

export async function issueSession(db: Queryable, userId: string, reply: FastifyReply, config: Config, old?: string) {
  if (old) await db.query('DELETE FROM sessions WHERE token_hash = $1', [digest(old)]);
  const token = newToken();
  const maxAge = config.sessionDays * 86_400;
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [digest(token), userId, new Date(Date.now() + maxAge * 1000)]);
  reply.setCookie(COOKIE, token, { ...cookieOptions(config), maxAge });
}

/** Quem é o dono desta sessão, se ela ainda vale. */
export async function userOf(db: Queryable, token: string | undefined): Promise<User | null> {
  if (!token) return null;
  const { rows } = await db.query<User>('SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()', [digest(token)]);
  return rows[0] ?? null;
}

export function guards(db: Db) {
  async function signedIn(request: FastifyRequest) {
    request.user = await userOf(db, request.cookies[COOKIE]);
    if (!request.user) fail(401, 'Entre na sua conta para continuar.');
  }
  async function admin(request: FastifyRequest) {
    await signedIn(request);
    if (request.user!.role !== 'admin') fail(403, 'Só quem administra pode fazer isto.');
  }
  return { signedIn, admin };
}

export type Guards = ReturnType<typeof guards>;
