import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { loadGame } from '@engine/game/snapshot';
import { gunzipSync } from 'node:zlib';
import type { Db } from '../src/database/db';
import { WorldHost, type HostContext } from '../src/live/host';
import { readSaved, readWorlds } from '../src/live/store';
import { Browser, flatRow, form, openTest, Player, serve, sleep } from './helpers';

let db: Db;
let s: Awaited<ReturnType<typeof serve>>;
let ana: Browser;
let bia: Browser;
let id: string;

const on = (b: Browser) => Object.assign(new Browser(s.url), { cookie: b.cookie });
/** a última vez que a companhia esteve no mundo, como está no banco */
const lastSeen = async (company: number) => (await db.query<{ last_seen: Date | null }>('SELECT last_seen FROM world_players WHERE world_id = $1 AND company = $2', [id, company])).rows[0].last_seen?.getTime() ?? 0;
const context = (): HostContext => ({ db, log: s.app.log, timezone: s.config.timezone, saveEvery: 900_000 });

before(async () => {
  db = await openTest();
  s = await serve({}, db);
  ana = new Browser(s.url);
  bia = new Browser(s.url);
  await ana.register('Ana');
  await bia.register('Bia');
  id = (await ana.call<{ id: string }>('POST', '/api/admin/worlds', form())).body.id;
});
after(async () => {
  await s.app.close();
  await db.close();
});

test('uma queda do servidor não perde nada do que foi aceito', async () => {
  const a = new Player(ana, id);
  const b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
  a.tell({ t: 'speed', v: 4 });
  const at = flatRow(a.game, 12);
  for (let k = 0; k < 10; k++) {
    const p = k % 2 ? a : b;
    const y = at.y + (k % 2 ? 1 : -1);
    assert.equal((await p.send({ type: 'track', pieces: [{ x: at.x + k, y, piece: 0 }] })).ok, true);
    await sleep(60);
  }
  await a.until('andar mais um pouco', () => a.game.tick > 200);
  // o que o banco tem agora é tudo o que sobraria de uma queda: a gravação do começo e os comandos aceitos desde então
  const saved = await readSaved(db, id);
  assert.equal(saved!.tick, 0, 'ainda não houve gravação nenhuma');
  assert.ok(saved!.log.length >= 12, `${saved!.log.length} comandos`);
  const [row] = await readWorlds(db, id);
  const back = await WorldHost.load(context(), row);
  const w = back.game.world;
  for (let k = 0; k < 10; k++) assert.equal(w.railOwner[w.idx(at.x + k, at.y + (k % 2 ? 1 : -1))], k % 2 ? a.me : b.me);
  // o mundo refeito é o mesmo que estava rodando
  while (back.game.tick < a.game.tick) back.game.step();
  assert.equal(back.game.tick, a.game.tick);
  assert.equal(back.game.hash(), a.game.hash());
  await Promise.all([a.leave(), b.leave()]);
});

test('quem perde a conexão retoma de onde parou, sem receber o mundo de novo', async () => {
  const a = new Player(ana, id);
  let b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
  const at = flatRow(a.game, 12, 3);
  b.drop();
  await a.until('notar a saída', () => !a.state.online.includes(b.me));
  assert.equal((await a.send({ type: 'track', pieces: [{ x: at.x, y: at.y, piece: 0 }] })).ok, true);
  await sleep(150);
  b = new Player(bia, id, b);
  await b.until('ver o que perdeu', () => b.game.world.railOwner[b.game.world.idx(at.x, at.y)] === a.me);
  assert.equal(b.resumed, true);
  assert.equal(b.copies, 0);
  const t = Math.max(a.game.tick, b.game.tick);
  await Promise.all([a, b].map((p) => p.until('uma conferência', () => p.checked > 0 && p.game.tick > t, 15_000)));
  assert.equal(a.mismatch + b.mismatch, 0);

  // perdeu o passo de verdade: pede o mundo e volta a bater
  b.game.rng.state ^= 5;
  b.tell({ t: 'lost', tick: b.game.tick });
  await b.until('outra cópia', () => b.copies === 1);
  b.checked = 0;
  await b.until('outra conferência', () => b.checked > 0, 15_000);
  assert.equal(b.mismatch, 0);
  await Promise.all([a.leave(), b.leave()]);
});

test('quem administra vê quando cada um esteve ali pela última vez, e só ele', async () => {
  const a = new Player(ana, id);
  const b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
  await sleep(50);
  const before = Date.now();
  await b.leave();
  await a.until('ver a Bia sair', () => !a.state.online.includes(b.me) && (a.state.seen?.[b.me] ?? 0) >= before);
  assert.ok(Date.now() - a.state.seen![b.me] < 5000);

  // quem só joga não recebe nada disso, nem na entrada nem depois
  const again = new Player(bia, id);
  await again.ready();
  assert.equal(again.admin, false);
  assert.ok(!('seen' in again.state));
  await a.leave();
  await again.until('ver a Ana sair', () => !again.state.online.includes(a.me));
  assert.ok(!('seen' in again.state));
  const left = Date.now();
  await again.leave();
  for (let n = 0; n < 100 && (await lastSeen(b.me)) < left; n++) await sleep(20);
  assert.ok((await lastSeen(b.me)) >= left && (await lastSeen(a.me)) > before, 'está no banco');

  // ao carregar o mundo as datas voltam, e quem não tem nenhuma fica sem registro
  await db.query('UPDATE world_players SET last_seen = CASE WHEN company = $2 THEN NULL ELSE $3::timestamptz END WHERE world_id = $1', [id, b.me, new Date(1_700_000_000_000)]);
  const host = await WorldHost.load(context(), (await readWorlds(db, id))[0]);
  let state: { seen?: Record<number, number> } = {};
  await host.enter({ conn: 1, company: 99, admin: true, send: (data) => void (typeof data === 'string' && data.startsWith('{"t":"hello"') && (state = JSON.parse(data).state)) });
  assert.equal(state.seen![a.me], 1_700_000_000_000);
  assert.equal(state.seen![b.me], undefined);
});

test('sem ninguém o mundo para, ou segue, como foi escolhido', async () => {
  const tick = async () => (await readWorlds(db, id))[0].tick;
  const hub = s.hub;
  const host = await hub.get(id);
  const still = host.game.tick;
  await sleep(300);
  assert.equal(host.game.tick, still, 'parado');
  const { world } = (await ana.call<{ world: Record<string, unknown> }>('GET', `/api/admin/worlds/${id}`)).body;
  const { id: _, seed: __, ...rest } = world;
  await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, runsEmpty: true, settings: {} });
  await sleep(300);
  assert.ok(host.game.tick > still, 'andando');
  assert.ok((await tick()) <= host.game.tick);
});

test('gravar guarda só as últimas cópias, e o servidor que reinicia continua dali', async () => {
  const host = await s.hub.get(id);
  for (let n = 0; n < 5; n++) {
    await sleep(60);
    assert.equal(await host.save(), true);
  }
  const { rows } = await db.query<{ seq: number }>('SELECT seq FROM world_snapshots WHERE world_id = $1 ORDER BY seq', [id]);
  assert.equal(rows.length, 3);
  const { rows: old } = await db.query('SELECT 1 FROM world_commands WHERE world_id = $1 AND seq <= $2', [id, rows[0].seq]);
  assert.equal(old.length, 0, 'comandos velhos saem junto');

  await s.app.close();
  const saved = (await readSaved(db, id))!;
  assert.equal(saved.log.length, 0, 'parou gravando tudo');
  const kept = loadGame(gunzipSync(saved.data));
  s = await serve({}, db);
  const b = new Player(on(bia), id);
  await b.ready();
  assert.ok(b.game.tick >= kept.tick);
  assert.equal(b.game.world.companies.length, 2);
  while (kept.tick < b.game.tick) kept.step();
  assert.equal(b.game.company(b.me)!.name, 'Bia');
  assert.equal(b.game.world.rev > 0, true);
  await b.leave();
});

test('o servidor que desliga com gente dentro anota até quando ela esteve ali', async () => {
  const a = new Player(on(ana), id);
  await a.ready();
  await sleep(50);
  const before = Date.now();
  await s.app.close();
  assert.ok((await lastSeen(a.me)) >= before);
  s = await serve({}, db);
});
