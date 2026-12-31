import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { CLOSE } from '@engine/game/protocol';
import { Browser, flatRow, form, Player, serve, sleep } from './helpers';

let s: Awaited<ReturnType<typeof serve>>;
let ana: Browser;
let bia: Browser;
let id: string;

before(async () => {
  s = await serve();
  ana = new Browser(s.url);
  bia = new Browser(s.url);
  await ana.register('Ana');
  await bia.register('Bia');
});
after(async () => {
  await s.app.close();
  await s.db.close();
});

test('só quem administra cria mundo, com valores dentro dos limites', async () => {
  assert.equal((await bia.call('POST', '/api/admin/worlds', form())).status, 403);
  assert.equal((await new Browser(s.url).call('GET', '/api/worlds')).status, 401);
  assert.match((await ana.call('POST', '/api/admin/worlds', form({}, { trainSpeed: 99 }))).body.message!, /Velocidade/);
  assert.match((await ana.call('POST', '/api/admin/worlds', form({}, { mapSize: 300 }))).body.message!, /mapa/);
  const r = await ana.call<{ id: string }>('POST', '/api/admin/worlds', form({ maxPlayers: 2 }, { trainIncome: 1.1, maxCars: 5 }));
  assert.equal(r.status, 201);
  id = r.body.id;
  const { worlds } = (await bia.call<{ worlds: { name: string; joined: boolean; players: number }[] }>('GET', '/api/worlds')).body;
  assert.deepEqual(worlds.map((w) => [w.name, w.joined, w.players]), [['Vale do Teste', false, 0]]);
});

test('dois jogadores no mesmo mundo: cada um com a sua companhia, e o que um faz aparece para o outro', async () => {
  const a = new Player(ana, id);
  const b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
  assert.notEqual(a.me, b.me);
  assert.equal(a.admin, true);
  assert.equal(b.admin, false);
  await b.until('as duas companhias', () => b.game.world.companies.length === 2);
  const colors = b.game.world.companies.map((c) => c.color);
  assert.notEqual(colors[0], colors[1], 'cores diferentes');
  assert.deepEqual(b.game.world.companies.map((c) => c.name).sort(), ['Ana', 'Bia']);

  const at = flatRow(a.game, 12);
  const pieces = Array.from({ length: 8 }, (_, k) => ({ x: at.x + k, y: at.y, piece: 0 }));
  const t0 = performance.now();
  assert.equal((await a.send({ type: 'track', pieces })).ok, true);
  const took = performance.now() - t0;
  assert.ok(took < 150, `a obra voltou em ${took.toFixed(0)} ms`);
  const i = a.game.world.idx(at.x, at.y);
  await b.until('a obra da Ana na tela da Bia', () => b.game.world.railOwner[i] === a.me);
  assert.ok(a.game.company(a.me)!.money < 750_000);
  assert.equal(b.game.company(b.me)!.money, 750_000);

  // cada um só mexe no que é seu
  const no = await b.send({ type: 'demolish', x0: at.x, y0: at.y, x1: at.x, y1: at.y });
  assert.equal(no.ok, false);
  assert.equal((await b.send({ type: 'track', pieces: [{ x: at.x + 2, y: at.y, piece: 1 }] })).ok, false, 'não cruza o trilho da outra');
  assert.equal((await b.send({ type: 'road', pieces: [{ x: at.x + 3, y: at.y - 1, edge: 2 }] })).ok, false, 'nem com rua');
  assert.equal(b.game.world.track[i] > 0, true);

  // pedidos tortos nem chegam ao mundo
  assert.equal((await b.send({ type: 'track', pieces: [{ x: 'a', y: 1, piece: 0 }] })).error, 'Pedido inválido');
  assert.equal((await b.send({ type: 'settings', patch: { money: 1e9 } })).error, 'Pedido inválido', 'comando do servidor não vem de jogador');
  assert.equal((await b.send({ type: 'join', name: 'x', color: 1 })).error, 'Pedido inválido');

  await a.until('um passo a mais', () => a.game.tick > 40);
  await Promise.all([a.leave(), b.leave()]);
});

test('mundo cheio, e a companhia continua lá na volta', async () => {
  const caio = new Browser(s.url);
  await caio.register('Caio');
  const c = new Player(caio, id);
  await c.until('ser recusado', () => !!c.closed);
  assert.equal(c.closed!.code, CLOSE.full);
  const b = new Player(bia, id);
  await b.ready();
  assert.equal(b.game.company(b.me)!.name, 'Bia');
  await b.leave();
  const anon = new Player(new Browser(s.url), id);
  await anon.until('ser recusado', () => !!anon.closed);
  assert.equal(anon.closed!.code, CLOSE.auth);
});

test('só quem administra pausa, acelera e salva', async () => {
  const a = new Player(ana, id);
  const b = new Player(bia, id);
  await Promise.all([a.ready(), b.ready()]);
  b.tell({ t: 'speed', v: 0 });
  b.tell({ t: 'save' });
  await sleep(200);
  assert.equal(a.state.speed, 1);
  assert.equal(b.notes.length, 0);
  a.tell({ t: 'speed', v: 0 });
  await b.until('a pausa', () => b.state.speed === 0);
  const still = b.game.tick;
  await sleep(200);
  assert.equal(b.game.tick, still);
  // pausado ainda dá para construir
  assert.equal((await b.send({ type: 'company', name: 'Bia Cargas' })).ok, true);
  assert.equal(b.game.company(b.me)!.name, 'Bia Cargas');
  a.tell({ t: 'speed', v: 4 });
  await b.until('andar de novo', () => b.game.tick > still + 40);
  const before = a.state.savedAt;
  a.tell({ t: 'save' });
  await a.until('salvar', () => a.notes.includes('Mundo salvo.'));
  assert.notEqual(a.state.savedAt, before);
  a.tell({ t: 'speed', v: 1 });
  await b.until('velocidade normal', () => b.state.speed === 1);
  await Promise.all([a.leave(), b.leave()]);
});

test('os multiplicadores mudam com o mundo rodando; o que nasce com o mapa, não', async () => {
  const b = new Player(bia, id);
  await b.ready();
  // mundo criado antes de as indústrias crescerem: a página de editar recebe o valor de sempre
  await s.db.query("UPDATE worlds SET settings = settings - 'industryGrowth' - 'industryMax' - 'workers' - 'workerBonus' - 'workerGoal' WHERE id = $1", [id]);
  const { world } = (await ana.call<{ world: { settings: Record<string, number> } & Record<string, unknown> }>('GET', `/api/admin/worlds/${id}`)).body;
  const { id: _, seed: __, ...rest } = world;
  assert.deepEqual([world.settings.industryGrowth, world.settings.industryMax, world.settings.trainIncome], [1, 3, 1.1]);
  assert.deepEqual([world.settings.workers, world.settings.workerBonus, world.settings.workerGoal], [1, 50, 100]);
  assert.equal((await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, settings: { industryGrowth: 3, industryMax: 5, workers: 2, workerBonus: 80, workerGoal: 300 } })).status, 200);
  await b.until('as indústrias crescendo mais', () => b.game.world.settings.industryGrowth === 3 && b.game.world.settings.industryMax === 5);
  assert.deepEqual([b.game.world.settings.workers, b.game.world.settings.workerBonus, b.game.world.settings.workerGoal], [2, 80, 300]);
  assert.match((await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, settings: { mapSize: 416 } })).body.message!, /tamanho/i);
  assert.equal((await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, name: 'Vale Novo', settings: { production: 2.5 } })).status, 200);
  await b.until('a regra nova', () => b.game.world.settings.production === 2.5);
  assert.equal(b.game.world.settings.trainIncome, 1.1);
  await b.leave();
});

test('fora do horário entra só para olhar, e o mundo não anda', async () => {
  const now = new Date();
  // uma janela que com certeza não inclui agora, em nenhum fuso do teste
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: s.config.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
  const m = f[0] * 60 + f[1];
  const open = (m + 120) % 1440;
  const close = (m + 180) % 1440;
  const { world } = (await ana.call<{ world: Record<string, unknown> }>('GET', `/api/admin/worlds/${id}`)).body;
  const { id: _, seed: __, ...rest } = world;
  const b = new Player(bia, id);
  await b.ready();
  await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, open, close, settings: {} });
  await b.until('fechar', () => !b.state.open);
  assert.equal(b.state.speed, 0);
  const still = b.game.tick;
  const r = await b.send({ type: 'company', name: 'Tarde demais' });
  assert.equal(r.error, 'Fora do horário');
  await sleep(200);
  assert.equal(b.game.tick, still);
  await b.leave();
  const again = new Player(bia, id);
  await again.ready();
  assert.equal(again.state.open, false);
  await ana.call('PUT', `/api/admin/worlds/${id}`, { ...rest, open: 0, close: 0, settings: {} });
  await again.until('abrir', () => again.state.open && again.game.tick > still);
  await again.leave();
});

test('apagar o mundo tira quem está nele', async () => {
  const b = new Player(bia, id);
  await b.ready();
  assert.equal((await bia.call('DELETE', `/api/admin/worlds/${id}`)).status, 403);
  assert.equal((await ana.call('DELETE', `/api/admin/worlds/${id}`)).status, 200);
  await b.until('ser tirado', () => !!b.closed);
  assert.equal(b.closed!.code, CLOSE.gone);
  assert.equal((await s.db.query('SELECT 1 FROM world_commands')).rows.length, 0);
});
