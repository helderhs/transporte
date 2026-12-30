import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '@engine/game/commands';
import { earnings, expenses, Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { book, bookCargo, cashOf, closeMonth, INVESTMENT, monthlyProfit, MONTHS_KEPT, newCompany, OPERATION, profitOf, YEAR, type Company, type Entry } from '@engine/world/company';
import { flatRow } from './helpers';

const total = (c: Company, k: Entry) => c.books.reduce((n, b) => n + b[k], 0);
const run = (g: Game, steps: number) => {
  for (let n = 0; n < steps; n++) g.step();
};
/** passos de um mês */
const MONTH = 1200;

/** As linhas de demonstração, que já dão dinheiro, com multiplicadores quebrados para o arredondamento aparecer. */
const demo = () => Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, trainIncome: 1.37, trainUpkeep: 3, trainCost: 1.1, buildCost: 0.9 }, true).game;

test('cada real que entra ou sai tem um motivo, e a soma dá o caixa', () => {
  const g = demo();
  const c = g.company(1)!;
  const start = c.money;
  const seen = () => assert.equal(start + c.books.reduce((n, b) => n + cashOf(b), 0), c.money);
  const act = (cmd: Command) => {
    const before = c.money;
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error}`);
    assert.equal(before - c.money, out.spent);
    seen();
    return out;
  };
  const at = flatRow(g, 12);
  act({ type: 'road', pieces: Array.from({ length: 6 }, (_, k) => ({ x: at.x + 1 + k, y: at.y, add: (k ? 8 : 0) | (k < 5 ? 2 : 0) })) });
  const depot = act({ type: 'garage', x: at.x, y: at.y, dir: 1 }).id!;
  const works = total(c, 'works');
  assert.ok(works < 0);
  const bus = act({ type: 'buyRoad', depot, cargo: 'bus' });
  assert.equal(total(c, 'bought'), -bus.spent);
  act({ type: 'sell', key: bus.key! });
  assert.ok(total(c, 'sold') > 0 && total(c, 'sold') < bus.spent, 'vender devolve só uma parte');
  act({ type: 'campaign', town: 0 });
  assert.ok(total(c, 'town') < 0);
  act({ type: 'demolish', x0: at.x + 6, y0: at.y, x1: at.x + 6, y1: at.y });
  assert.ok(total(c, 'works') < works, 'demolir também é obra');
  assert.equal(OPERATION.reduce((n, k) => n + total(c, k), 0), 0, 'nada disso é lucro nem prejuízo');

  const invested = INVESTMENT.map((k) => total(c, k));
  run(g, 8 * MONTH);
  seen();
  assert.deepEqual(INVESTMENT.map((k) => total(c, k)), invested, 'andar não é investimento');
  assert.ok(total(c, 'trains') > 0 && total(c, 'trainUpkeep') < 0);
  assert.equal(total(c, 'road') + total(c, 'roadUpkeep'), 0);
  assert.ok(c.books.length >= 8);
  // a receita aberta por carga fecha com a receita
  for (const b of c.books) assert.equal(Object.values(b.cargo).reduce((n, v) => n + v, 0), b.trains + b.road);
  assert.ok(Object.keys(Object.assign({}, ...c.books.map((b) => b.cargo))).length >= 2, 'carvão e passageiros');
  // o lucro da companhia é o dos veículos dela
  assert.equal(g.trains.reduce((n, t) => n + t.profit, 0), c.books.reduce((n, b) => n + profitOf(b), 0));
  assert.equal(g.trains.reduce((n, t) => n + earnings(t).month, 0), profitOf(c.books.at(-1)!));
  // e o que cada um recebeu e gastou também fecha com as contas dela
  assert.equal(g.trains.reduce((n, t) => n + t.costs, 0), 0 - total(c, 'trainUpkeep') - total(c, 'service'));
  assert.equal(g.trains.reduce((n, t) => n + t.profit + t.costs, 0), total(c, 'trains'));
  const now = c.books.at(-1)!;
  assert.equal(g.trains.reduce((n, t) => n + expenses(t).month, 0), 0 - now.trainUpkeep - now.service);
});

test('o que um veículo rendeu em doze meses', () => {
  const g = demo();
  const [t] = g.trains;
  const at: number[] = [];
  const spent: number[] = [];
  for (let m = 0; m < 14; m++) {
    const month = g.townMonth;
    while (g.townMonth === month || g.townMonth < 0) g.step();
    at.push(t.profit);
    spent.push(t.costs);
  }
  run(g, 300);
  // a virada anota antes de o mês novo render: a última é o começo deste mês
  assert.equal(earnings(t).month, t.profit - at.at(-1)!);
  assert.equal(earnings(t).year, t.profit - at.at(-YEAR)!);
  assert.equal(t.marks.length, YEAR);
  assert.deepEqual(expenses(t), { month: t.costs - spent.at(-1)!, year: t.costs - spent.at(-YEAR)!, total: t.costs });
  assert.ok(expenses(t).year > 0);
});

test('os meses mais velhos saem, e a receita repartida não perde centavo', () => {
  const c = newCompany(1, 'Ana', 0, 0);
  for (let n = 0; n < 40; n++) closeMonth(c);
  assert.equal(c.books.length, MONTHS_KEPT);
  bookCargo(c, 1000, { coal: 1, iron: 1, wood: 1 });
  const { cargo } = c.books.at(-1)!;
  assert.deepEqual(cargo, { coal: 333, iron: 333, wood: 334 });
});

test('o lucro médio por mês não assusta quem está começando', () => {
  const c = newCompany(1, 'Ana', 0, 1000);
  assert.equal(monthlyProfit(c.books, 0.5), null);
  book(c, 'works', -500);
  book(c, 'trainUpkeep', -30);
  assert.equal(monthlyProfit(c.books, 0.5), null, 'rodou, mas ainda não entregou nada');
  book(c, 'trains', 230);
  assert.equal(monthlyProfit(c.books, 0.5), 200, 'obra não entra, e um pedaço de mês conta como um');
  closeMonth(c);
  closeMonth(c);
  assert.equal(monthlyProfit(c.books, 0.5), 80);
  const idle = newCompany(2, 'Bia', 0, 1000);
  for (let n = 0; n < 5; n++) closeMonth(idle);
  assert.equal(monthlyProfit(idle.books, 0), null, 'sem veículo não há o que dizer');
  book(idle, 'roadUpkeep', -60);
  assert.equal(monthlyProfit(idle.books, 0), -12, 'meses rodando sem entregar: é prejuízo');
});

test('mundo gravado antes das finanças abre com as contas em branco e segue contando', () => {
  const g = demo();
  run(g, 3 * MONTH);
  for (const o of g.world.companies as unknown as Record<string, unknown>[]) {
    delete o.books;
    Object.assign(o, { profit: 5, months: [1, 2, 3] });
  }
  for (const t of g.trains as unknown as Record<string, unknown>[]) delete t.marks;
  const old = loadGame(saveGame(g));
  const c = old.company(1)!;
  assert.deepEqual(Object.keys(c), Object.keys(newCompany(1, '', 0, 0)));
  assert.equal(c.books.length, 1);
  assert.equal(c.money, g.company(1)!.money);
  assert.ok(old.trains.every((t) => earnings(t).year === 0 && earnings(t).month === 0));
  run(old, 2 * MONTH);
  assert.equal(c.money - g.company(1)!.money, c.books.reduce((n, b) => n + profitOf(b), 0));
  assert.equal(loadGame(saveGame(old)).hash(), old.hash());
});

test('mundo gravado antes de o gasto ser anotado: o saldo antigo fica, e o gasto conta daqui para a frente', () => {
  const g = demo();
  run(g, 5 * MONTH);
  const was = g.trains.map((t) => ({ profit: t.profit, ...earnings(t) }));
  for (const t of g.trains as unknown as Record<string, unknown>[]) for (const k of ['costs', 'costMarks', 'before']) delete t[k];
  const old = loadGame(saveGame(g));
  assert.deepEqual(old.trains.map((t) => ({ profit: t.profit, ...earnings(t) })), was);
  for (const t of old.trains) {
    assert.equal(t.before, t.profit);
    // o que recebeu (saldo + gasto) nunca fica negativo, em período nenhum
    const [net, out] = [earnings(t), expenses(t)];
    for (const got of [net.month + out.month, net.year + out.year, t.profit + out.total]) assert.ok(got >= 0, String(got));
  }
  const c = old.company(1)!;
  const spent = () => old.trains.reduce((n, t) => n + t.costs, 0);
  const paid = () => 0 - total(c, 'trainUpkeep') - total(c, 'service');
  const start = spent() - paid();
  run(old, 2 * MONTH);
  assert.equal(spent() - paid(), start);
  // vermelho no primeiro dia de vida, antes de qualquer virada de mês
  const young = demo();
  run(young, 60);
  for (const t of young.trains as unknown as Record<string, unknown>[]) for (const k of ['costs', 'costMarks', 'before']) delete t[k];
  assert.ok(young.trains[0].profit < 0);
  assert.ok(loadGame(saveGame(young)).trains.every((t) => t.profit + t.costs === 0));
  // quem entra agora recebe o mesmo que o servidor tem
  const joined = loadGame(saveGame(old));
  assert.deepEqual(joined.trains.map((t) => [t.costs, t.costMarks, t.before]), old.trains.map((t) => [t.costs, t.costMarks, t.before]));
});
