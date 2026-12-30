import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import { CLOSE, sameEngine, type ClientMessage } from '@engine/game/protocol';
import { COMPANY_COLORS } from '@engine/world/company';
import type { Db } from '../database/db';
import { COOKIE, userOf } from '../modules/auth/session';
import type { WorldHost } from './host';
import type { WorldHub } from './hub';

/** quem não responde a isto caiu */
const PING_EVERY = 20_000;
/** de quantos em quantos pings a sessão é conferida de novo (senha trocada, conta apagada) */
const RECHECK = 15;
/** bytes parados à espera de uma conexão lenta: acima disto ela não acompanha o mundo */
const STUCK = 16 * 1024 * 1024;

const sockets = new Map<number, WebSocket>();
let nextConn = 1;

export function kick(conns: readonly number[], code: number, reason: string) {
  for (const c of conns) sockets.get(c)?.close(code, reason);
}

const whole = (v: unknown) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

/** A porta de entrada de um mundo: `/api/worlds/<id>/play`. */
export async function playRoutes(app: FastifyInstance, { db, hub }: { db: Db; hub: WorldHub }) {
  app.get<{ Params: { id: string }; Querystring: { v?: string; color?: string; seq?: string; tick?: string } }>('/api/worlds/:id/play', { websocket: true }, (socket, request) => {
    const conn = nextConn++;
    let host: WorldHost | null = null;
    let alive = true;
    let pings = 0;
    let ended = false;
    const token = request.cookies[COOKIE];

    socket.on('pong', () => (alive = true));
    const ping = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
      if (++pings % RECHECK === 0) userOf(db, token).then((u) => u || socket.close(CLOSE.auth, 'Entre na sua conta de novo.'), () => {});
    }, PING_EVERY);

    socket.on('close', () => {
      ended = true;
      clearInterval(ping);
      sockets.delete(conn);
      host?.leave(conn);
    });
    socket.on('error', () => socket.terminate());

    socket.on('message', (raw, binary) => {
      if (!host || binary) return;
      let m: ClientMessage;
      try {
        m = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (typeof m !== 'object' || m === null) return;
      if (m.t === 'cmd') {
        const n = whole(m.n);
        if (n !== null) host.command(conn, n, m.c);
      } else if (m.t === 'speed') host.setSpeed(conn, m.v);
      else if (m.t === 'save') void host.askSave(conn);
      else if (m.t === 'chat') host.talk(conn, m.text);
      else if (m.t === 'lost') void host.resend(conn, whole(m.tick) ?? -1);
    });

    void (async () => {
      if (!sameEngine(request.query.v)) return socket.close(CLOSE.stale, 'O jogo foi atualizado. Recarregue a página para continuar.');
      const user = await userOf(db, token);
      if (!user) return socket.close(CLOSE.auth, 'Entre na sua conta para jogar.');
      if (!/^[0-9a-f-]{36}$/i.test(request.params.id)) return socket.close(CLOSE.gone, 'Este mundo não existe.');
      let h: WorldHost;
      try {
        h = await hub.get(request.params.id);
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode === 404) return socket.close(CLOSE.gone, 'Este mundo não existe mais.');
        throw err;
      }
      const wish = whole(request.query.color);
      const company = await hub.companyOf(h, user, COMPANY_COLORS.some((c) => c.hex === wish) ? wish! : COMPANY_COLORS[0].hex);
      if (company === null) return socket.close(CLOSE.full, 'Este mundo já está com todos os jogadores.');
      if (ended) return;
      sockets.set(conn, socket);
      host = h;
      const seq = whole(request.query.seq);
      const tick = whole(request.query.tick);
      await h.enter(
        {
          conn,
          company,
          admin: user.role === 'admin',
          send(data) {
            if (socket.readyState !== 1) return;
            if (socket.bufferedAmount > STUCK) return socket.terminate();
            socket.send(data);
          },
        },
        request.query.seq !== undefined && seq !== null && tick !== null ? { seq, tick } : undefined,
      );
    })().catch((err) => {
      request.log.error({ err }, 'não deu para entrar no mundo');
      socket.close(1011, 'Não foi possível entrar agora.');
    });
  });
}
