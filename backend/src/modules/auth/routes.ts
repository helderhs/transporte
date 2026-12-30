import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../../config';
import type { Db } from '../../database/db';
import { sendResetEmail } from '../../shared/email';
import { fail } from '../../shared/errors';
import { hashPassword, verifyPassword } from './password';
import { COOKIE, cookieOptions, digest, issueSession, newToken, publicUser, userOf, type User } from './session';

const email = { type: 'string', format: 'email', maxLength: 254 };
const password = { type: 'string', minLength: 6, maxLength: 128 };
const body = (properties: Record<string, unknown>) => ({ body: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties } });
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

/** Contas novas destes e-mails já administram. */
export const isAdminEmail = (config: Config, e: string) => config.adminEmails.includes(e);

export async function authRoutes(app: FastifyInstance, { db, config }: { db: Db; config: Config }) {
  // conferir a senha custa o mesmo quando o e-mail não existe: o tempo de resposta não conta a ninguém quem tem conta
  const decoy = await hashPassword(randomUUID());

  app.post<{ Body: { name: string; email: string; password: string } }>(
    '/api/auth/register',
    { schema: body({ name: { type: 'string', minLength: 2, maxLength: 28 }, email, password }), config: limit(6) },
    async (request, reply) => {
      const name = request.body.name.replace(/\s+/g, ' ').trim();
      const mail = request.body.email.trim().toLowerCase();
      if (name.length < 2) fail(400, 'Escolha um nome com pelo menos 2 letras.');
      const hash = await hashPassword(request.body.password);
      const user = await db.transaction(async (q) => {
        const first = config.firstIsAdmin && !(await q.query('SELECT 1 FROM users LIMIT 1')).rows.length;
        const role = first || isAdminEmail(config, mail) ? 'admin' : 'player';
        const { rows } = await q.query<User>('INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, role', [randomUUID(), name, mail, hash, role]);
        await issueSession(q, rows[0].id, reply, config, request.cookies[COOKIE]);
        return rows[0];
      });
      return reply.code(201).send({ user: publicUser(user) });
    },
  );

  app.post<{ Body: { email: string; password: string } }>('/api/auth/login', { schema: body({ email, password: { type: 'string', maxLength: 128 } }), config: limit(10) }, async (request, reply) => {
    const { rows } = await db.query<User & { password_hash: string }>('SELECT * FROM users WHERE email = $1', [request.body.email.trim().toLowerCase()]);
    const valid = await verifyPassword(request.body.password, rows[0]?.password_hash ?? decoy);
    if (!rows[0] || !valid) fail(401, 'E-mail ou senha incorretos.');
    await issueSession(db, rows[0].id, reply, config, request.cookies[COOKIE]);
    return { user: publicUser(rows[0]) };
  });

  app.get('/api/auth/me', async (request) => {
    const user = await userOf(db, request.cookies[COOKIE]);
    return { user: user && publicUser(user) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[COOKIE];
    if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [digest(token)]);
    reply.clearCookie(COOKIE, cookieOptions(config));
    return { ok: true };
  });

  app.post<{ Body: { email: string } }>('/api/auth/forgot', { schema: body({ email }), config: limit(5) }, async (request) => {
    const { rows } = await db.query<{ id: string; email: string }>('SELECT id, email FROM users WHERE email = $1', [request.body.email.trim().toLowerCase()]);
    const user = rows[0];
    if (user) {
      const token = newToken();
      await db.transaction(async (q) => {
        await q.query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
        await q.query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [digest(token), user.id, new Date(Date.now() + 3_600_000)]);
      });
      // sem esperar o envio: a resposta sai no mesmo tempo com ou sem conta
      sendResetEmail(config, user.email, `${config.origins[0]}/senha?token=${token}`, request.log).catch((err) => request.log.error({ err }, 'o e-mail de troca de senha não saiu'));
    }
    return { message: 'Se este e-mail tiver conta, o link para trocar a senha chega em instantes.' };
  });

  app.post<{ Body: { token: string; password: string } }>('/api/auth/reset', { schema: body({ token: { type: 'string', minLength: 10, maxLength: 200 }, password }), config: limit(5) }, async (request) => {
    const hash = await hashPassword(request.body.password);
    await db.transaction(async (q) => {
      const { rows } = await q.query<{ user_id: string }>('DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [digest(request.body.token)]);
      if (!rows[0]) fail(400, 'Este link já foi usado ou venceu. Peça outro.');
      await q.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, rows[0].user_id]);
      await q.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].user_id]);
    });
    return { message: 'Senha trocada. Entre com a nova.' };
  });
}
