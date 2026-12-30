import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { digest } from '../src/modules/auth/session';
import { Browser, serve } from './helpers';

let s: Awaited<ReturnType<typeof serve>>;
before(async () => (s = await serve()));
after(async () => {
  await s.app.close();
  await s.db.close();
});

test('cadastro, entrada e saída', async () => {
  const a = new Browser(s.url);
  const r = await a.register('Ana');
  assert.equal(r.status, 201);
  assert.deepEqual((r.body.user as { role: string }).role, 'admin', 'no desenvolvimento, a primeira conta administra');
  assert.ok((await a.call('GET', '/api/auth/me')).body.user);

  const b = new Browser(s.url);
  assert.equal(((await b.register('Bia')).body.user as { role: string }).role, 'player');
  assert.equal((await new Browser(s.url).register('Bia')).status, 409, 'nome ou e-mail repetido');

  const old = a.cookie;
  await a.call('POST', '/api/auth/logout');
  a.cookie = old;
  assert.equal((await a.call('GET', '/api/auth/me')).body.user, null, 'a sessão antiga não vale mais');
  assert.equal((await a.call('POST', '/api/auth/login', { email: 'ana@teste.dev', password: 'errada' })).status, 401);
  assert.equal((await a.call('POST', '/api/auth/login', { email: 'ANA@teste.dev', password: 'segredo1' })).status, 200);
});

test('o banco não guarda senha nem sessão legíveis', async () => {
  const c = new Browser(s.url);
  await c.register('Caio');
  const { rows } = await s.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE name = 'Caio'");
  assert.match(rows[0].password_hash, /^scrypt-v1:/);
  const token = decodeURIComponent(c.cookie.split('=')[1]);
  assert.equal((await s.db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [token])).rows.length, 0);
  assert.equal((await s.db.query('SELECT 1 FROM sessions WHERE token_hash = $1', [digest(token)])).rows.length, 1);
});

test('troca de senha: o link vale uma vez e derruba as sessões', async () => {
  const d = new Browser(s.url);
  await d.register('Davi');
  await s.db.query("INSERT INTO password_resets SELECT $1, id, now() + interval '1 hour' FROM users WHERE name = 'Davi'", [digest('token-de-teste')]);
  assert.equal((await d.call('POST', '/api/auth/reset', { token: 'token-de-teste', password: 'outra-senha' })).status, 200);
  assert.equal((await d.call('GET', '/api/auth/me')).body.user, null);
  assert.equal((await d.call('POST', '/api/auth/reset', { token: 'token-de-teste', password: 'mais-uma' })).status, 400);
  assert.equal((await d.call('POST', '/api/auth/login', { email: 'davi@teste.dev', password: 'outra-senha' })).status, 200);
});

test('outra página não age em nome do jogador', async () => {
  const e = new Browser(s.url);
  assert.equal((await e.call('POST', '/api/auth/login', { email: 'ana@teste.dev', password: 'segredo1' }, 'https://malicioso.dev')).status, 403);
});
