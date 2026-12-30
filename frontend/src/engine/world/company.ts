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
  /** o que o mês que corre rendeu: fretes menos o custo de cada dia e as revisões (obras e compras não entram) */
  profit: number;
  /** o mesmo nos últimos meses fechados, do mais antigo ao mais novo */
  months: number[];
}

/** Meses fechados que se guardam: com o que corre, um ano. */
const MONTHS_KEPT = 11;

export const newCompany = (id: number, name: string, color: number, money: number): Company => ({ id, name, color, money, profit: 0, months: [] });

export function closeMonth(c: Company) {
  c.months = [...c.months, c.profit].slice(-MONTHS_KEPT);
  c.profit = 0;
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
