import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CHAT_KEPT, CHAT_MAX, cleanChat } from '@engine/game/protocol';
import type { Db } from '../src/database/db';
import { WorldHost } from '../src/live/host';
import { readChat, readWorlds } from '../src/live/store';
import { minuteOfDay } from '../src/modules/worlds/hours';
import { Browser, form, openTest, Player, serve } from './helpers';

let db: Db;
let s: Awaited<ReturnType<typeof serve>>;
let ana: Browser;
let bia: Browser;
let id: string;
let a: Player;
let b: Player;

const texts = (p: Player) => p.chat.map((l) => l.text);

before(async () => {
  db = await openTest();
  s = await serve({}, db);
  ana = new Browser(s.url);
  bia = new Browser(s.url);
  await ana.register('Ana');
  await bia.register('Bia');
  id = (await ana.call<{ id: string }>('POST', '/api/admin/worlds', form())).body.id;
  a = new Player(ana, id);
  b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
});
after(async () => {
  await s.app.close();
  await db.close();
});

test('uma fala é limpa antes de ser guardada', () => {
  assert.equal(cleanChat('  oi,\n\n  tudo   bem? '), 'oi, tudo bem?');
  assert.equal(cleanChat('vire \u202eoirártnoc oa'), 'vire oirártnoc oa');
  assert.equal(cleanChat('x\u0000y'), 'x y');
  assert.equal(cleanChat(' \u200b\u200d\u2060 \n'), '');
  assert.equal(cleanChat('á é ç ã'), 'á é ç ã');
  assert.equal(cleanChat(`z${'\u0301'.repeat(50)}`), `z${'\u0301'.repeat(3)}`);
  assert.equal(cleanChat('👩‍🌾 🚂'), '👩‍🌾 🚂');
  assert.equal(cleanChat('a'.repeat(5000)).length, CHAT_MAX);
});

test('o que um diz aparece para todos, com quem disse, e fica para quem entra depois', async () => {
  a.tell({ t: 'chat', text: 'bom dia!' });
  await b.until('ouvir a Ana', () => b.chat.length === 1);
  b.tell({ t: 'chat', text: '  <b>oi</b>  ' });
  await a.until('ouvir a Bia', () => a.chat.length === 2);
  await b.until('ouvir a si mesma', () => b.chat.length === 2);
  assert.deepEqual(a.chat, b.chat);
  assert.deepEqual(a.chat.map((l) => [l.company, l.text]), [[a.me, 'bom dia!'], [b.me, '<b>oi</b>']]);
  assert.ok(a.chat[1].at > a.chat[0].at);
  // nada disso vira história do mundo
  assert.equal(a.mismatch, 0);

  // o que não é fala não passa
  for (const text of ['', '   ', 5, null, { a: 1 }]) a.tell({ t: 'chat', text: text as string });
  a.tell({ t: 'chat', text: 'só isto' });
  await b.until('ouvir a próxima', () => b.chat.length > 2);
  assert.deepEqual(texts(b), ['bom dia!', '<b>oi</b>', 'só isto']);

  const caio = new Browser(s.url);
  await caio.register('Caio');
  const c = new Player(caio, id);
  await c.ready();
  await c.until('receber o que já foi dito', () => c.chat.length === 3);
  assert.deepEqual(c.chat, b.chat);
  await c.leave();
});

test('quem fala demais espera um pouco, e os outros não', async () => {
  const from = b.chat.length;
  for (let k = 0; k < 20; k++) b.tell({ t: 'chat', text: `spam ${k}` });
  await b.until('ser avisada', () => b.notes.length >= 10);
  a.tell({ t: 'chat', text: 'calma' });
  await b.until('ouvir a Ana', () => texts(b).at(-1) === 'calma');
  const got = b.chat.length - from - 1;
  assert.ok(got >= 4 && got <= 7, `passaram ${got}`);
});

test('fora do horário o mundo para, mas a conversa continua', async () => {
  const now = minuteOfDay(s.config.timezone);
  const { settings: _, seed: __, ...rest } = form();
  await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, open: (now + 120) % 1440, close: (now + 180) % 1440, settings: {} });
  await a.until('fechar', () => !a.state.open);
  a.tell({ t: 'chat', text: 'amanhã continuo' });
  await b.until('ouvir com o mundo fechado', () => texts(b).at(-1) === 'amanhã continuo');
  await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, settings: {} });
});

test('a conversa sobrevive ao servidor, e só as últimas falas ficam', async () => {
  const load = async () => WorldHost.load({ db, log: s.app.log, timezone: s.config.timezone, saveEvery: 900_000 }, (await readWorlds(db, id))[0]);
  const host = await load();
  const heard: string[] = [];
  const seat = (conn: number) => host.enter({ conn, company: 1, admin: false, send: (d) => typeof d === 'string' && d.startsWith('{"t":"chat"') && heard.push(...JSON.parse(d).lines.map((l: { text: string }) => l.text)) });
  await seat(1);
  assert.deepEqual(heard, texts(a), 'o servidor voltou com a mesma conversa');
  // cada conexão nova pode dizer algumas de uma vez
  for (let k = 0; k < CHAT_KEPT + 20; k++) {
    if (k % 5 === 0) await seat(2 + k);
    host.talk(2 + k - (k % 5), `fala ${k}`);
  }
  await host.close();
  const kept = await readChat(db, id);
  assert.equal(kept.length, CHAT_KEPT);
  assert.equal(kept[0].text, 'fala 20');
  assert.equal(kept.at(-1)!.text, `fala ${CHAT_KEPT + 19}`);
  assert.ok(kept.every((l, k) => !k || l.at > kept[k - 1].at), 'nenhum instante se repete');
  const { rows } = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM world_chat WHERE world_id = $1', [id]);
  assert.equal(rows[0].n, CHAT_KEPT);

  assert.equal((await ana.call('DELETE', `/api/admin/worlds/${id}`, { name: 'Vale do Teste' })).status, 200);
  assert.deepEqual(await readChat(db, id), [], 'apagar o mundo apaga a conversa');
});
