import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyError } from 'fastify';
import type { Config } from './config';
import type { Db } from './database/db';
import { WorldHub } from './live/hub';
import { playRoutes } from './live/socket';
import { authRoutes } from './modules/auth/routes';
import { guards } from './modules/auth/session';
import { worldRoutes } from './modules/worlds/routes';
import { fail } from './shared/errors';

/** O que dizer quando duas coisas únicas se repetem (nome do índice no banco). */
const TAKEN: Record<string, string> = {
  users_email: 'Este e-mail já tem conta.',
  users_name: 'Este nome já está em uso. Escolha outro.',
  worlds_name: 'Já existe um mundo com este nome.',
};

export async function buildApp({ db, config }: { db: Db; config: Config }) {
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    // os pedidos que dão certo não interessam ao registro
    disableRequestLogging: true,
    trustProxy: config.trustedProxy,
    bodyLimit: 32 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  });
  app.decorateRequest('user', null);
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        'script-src': ["'self'"],
        'connect-src': ["'self'", ...config.origins.map((o) => o.replace(/^http/, 'ws'))],
        'img-src': ["'self'", 'data:', 'blob:'],
        // em http (desenvolvimento, rede local) isto quebraria tudo
        'upgrade-insecure-requests': config.production ? [] : null,
      },
    },
  });
  await app.register(compress, { encodings: ['gzip', 'deflate'], threshold: 1024 });
  await app.register(rateLimit, { max: 240, timeWindow: '1 minute', allowList: (request) => !request.url.startsWith('/api/') });
  // o maior comando é um trem de mil peças
  await app.register(websocket, { options: { maxPayload: 128 * 1024 } });

  // só as páginas do próprio jogo podem mudar algo ou entrar num mundo com a sessão de alguém
  app.addHook('onRequest', async (request) => {
    const changes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method) || request.headers.upgrade?.toLowerCase() === 'websocket';
    if (changes && !config.origins.includes(request.headers.origin ?? '')) fail(403, 'Este endereço não está liberado em APP_ORIGIN.');
  });
  app.addHook('onSend', async (request, reply) => {
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });
  app.setErrorHandler<FastifyError & { constraint?: string }>((error, request, reply) => {
    if (error.code === '23505') return reply.code(409).send({ message: TAKEN[error.constraint ?? ''] ?? 'Isto já existe.' });
    if (error.validation) return reply.code(400).send({ message: 'Confira os campos preenchidos.' });
    if (error.statusCode === 429) return reply.code(429).send({ message: 'Muitas tentativas. Espere um minuto e tente de novo.' });
    const status = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error, url: request.url }, 'pedido falhou');
    return reply.code(status).send({ message: status === 500 ? 'Não foi possível concluir. Tente de novo.' : error.message });
  });

  const hub = new WorldHub(db, config, app.log);
  const access = guards(db);
  await app.register(authRoutes, { db, config });
  await app.register(worldRoutes, { db, config, hub, ...access });
  await app.register(playRoutes, { db, hub });

  app.get('/api/health', async (request, reply) => {
    try {
      await db.query('SELECT 1');
      return { status: 'ok' };
    } catch (err) {
      request.log.error({ err }, 'o banco não respondeu');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  // o jogo pronto, no mesmo endereço; no desenvolvimento quem o serve é o Vite
  const root = resolve(config.publicDir);
  const hasPages = existsSync(resolve(root, 'index.html'));
  if (hasPages) {
    await app.register(files, {
      root,
      setHeaders: (reply, path) => void reply.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
  }
  app.setNotFoundHandler((request, reply) => {
    // as páginas são todas a mesma: quem escolhe o que mostrar é ela, pelo endereço
    if (hasPages && request.method === 'GET' && !/^\/(api|assets)\//.test(request.url)) return reply.sendFile('index.html');
    return reply.code(404).send({ message: 'Não encontrado.' });
  });

  app.addHook('onReady', async () => hub.start());
  // antes de fechar as conexões, para o último instante de cada mundo ser gravado
  app.addHook('preClose', async () => hub.stop());
  return { app, hub };
}
