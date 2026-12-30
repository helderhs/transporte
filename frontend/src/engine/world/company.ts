import type { CargoCount } from '../economy/cargo';

/**
 * Companhias: cada jogador tem a sua, com nome, cor e caixa. A ferrovia é de quem construiu (`world.railOwner`) e nunca se liga à de
 * outra; nas ruas todos andam, mas só quem fez um trecho o demole (`world.roadOwner`).
 */
export interface Company {
  /** 1 em diante; 0 = sem dono */
  id: number;
  name: string;
  color: number;
  money: number;
  /** as contas de cada mês, do mais antigo ao que corre */
  books: Book[];
}

/** O que as linhas rendem e custam. É daqui que sai o lucro. */
export const OPERATION = ['trains', 'road', 'trainUpkeep', 'roadUpkeep', 'service'] as const;
/** O que se gasta (ou recupera) para crescer: não é lucro nem prejuízo. */
export const INVESTMENT = ['works', 'bought', 'sold', 'town'] as const;
export type Entry = (typeof OPERATION)[number] | (typeof INVESTMENT)[number];

/** As contas de um mês: o que entrou é positivo, o que saiu é negativo. Somadas, dão exatamente o que o caixa mudou. */
export interface Book extends Record<Entry, number> {
  /** a receita (`trains` + `road`) por carga */
  cargo: CargoCount;
}

/** Meses guardados, contando o que corre: dois anos, para comparar um com o outro. */
export const MONTHS_KEPT = 24;
export const YEAR = 12;

const sum = (b: Book, entries: readonly Entry[]) => entries.reduce((n, k) => n + b[k], 0);
export const profitOf = (b: Book) => sum(b, OPERATION);
export const cashOf = (b: Book) => sum(b, OPERATION) + sum(b, INVESTMENT);

/** Lucro por mês, em média, nos últimos doze. `elapsed` = quanto já passou do mês que corre (0 a 1). null = cedo para dizer. */
export function monthlyProfit(books: readonly Book[], elapsed: number): number | null {
  const year = books.slice(-YEAR);
  // quem começa gasta uns dias rodando antes da primeira entrega, e isso ainda não é prejuízo
  const paid = year.some((b) => b.trains + b.road);
  if (!paid && (books.length <= 3 || year.every((b) => !profitOf(b)))) return null;
  return year.reduce((n, b) => n + profitOf(b), 0) / Math.max(1, year.length - 1 + elapsed);
}

export const newBook = (): Book => ({ trains: 0, road: 0, trainUpkeep: 0, roadUpkeep: 0, service: 0, works: 0, bought: 0, sold: 0, town: 0, cargo: {} });
export const newCompany = (id: number, name: string, color: number, money: number): Company => ({ id, name, color, money, books: [newBook()] });

/** Movimenta o caixa e anota por quê (negativo = saiu). */
export function book(c: Company, why: Entry, amount: number) {
  c.money += amount;
  c.books[c.books.length - 1][why] += amount;
}

/** Anota de que cargas veio uma receita. `paid` = o que cada uma valeu antes do multiplicador; a soma fecha com `total`. */
export function bookCargo(c: Company, total: number, paid: CargoCount) {
  const into = c.books[c.books.length - 1].cargo;
  const parts = Object.entries(paid) as [keyof CargoCount, number][];
  const whole = parts.reduce((n, [, v]) => n + v, 0);
  let left = total;
  parts.forEach(([cargo, v], k) => {
    const part = k === parts.length - 1 ? left : Math.round((total * v) / whole);
    left -= part;
    into[cargo] = (into[cargo] ?? 0) + part;
  });
}

export function closeMonth(c: Company) {
  c.books = [...c.books, newBook()].slice(-MONTHS_KEPT);
}

export const COMPANY_COLORS: readonly { name: string; hex: number }[] = [
  { name: 'Azul', hex: 0x2468e8 },
  { name: 'Celeste', hex: 0x3fb8f2 },
  { name: 'Turquesa', hex: 0x12a594 },
  { name: 'Verde-limão', hex: 0xa4d422 },
  { name: 'Amarelo', hex: 0xf7c61b },
  { name: 'Laranja', hex: 0xf5791d },
  { name: 'Vermelho', hex: 0xd92d2a },
  { name: 'Rosa', hex: 0xee4f9b },
  { name: 'Roxo', hex: 0x7a3fd6 },
  { name: 'Branco', hex: 0xf4f3ee },
  { name: 'Verde', hex: 0x2f9e44 },
  { name: 'Vinho', hex: 0x8e2446 },
  { name: 'Marrom', hex: 0x8a5a33 },
  { name: 'Azul-marinho', hex: 0x24356e },
  { name: 'Lilás', hex: 0xb9a3f0 },
  { name: 'Grafite', hex: 0x474d57 },
];

/** Uma cor que ninguém usa ainda; com todas em uso, a menos repetida. `wish` = a preferida, se estiver livre. */
export function freeColor(companies: readonly Company[], wish?: number) {
  const uses = (hex: number) => companies.filter((c) => c.color === hex).length;
  if (wish !== undefined && COMPANY_COLORS.some((c) => c.hex === wish) && !uses(wish)) return wish;
  return COMPANY_COLORS.reduce((best, c) => (uses(c.hex) < uses(best) ? c.hex : best), COMPANY_COLORS[0].hex);
}
