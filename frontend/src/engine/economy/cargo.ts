/**
 * Tipos de carga e tabela de pagamento (inspirada no OpenTTD clima temperado).
 *
 * Pagamento por unidade = taxa × distância (tiles, entre estações) × fator de tempo.
 * O fator de tempo começa em 1 e cai depois de `days1` dias de viagem (mais rápido depois de days1+days2),
 * como no OpenTTD — passageiros "estragam" rápido, carvão quase não.
 */
export type CargoId =
  | 'pax'
  | 'mail'
  | 'coal'
  | 'iron'
  | 'stone'
  | 'oil'
  | 'grain'
  | 'cattle'
  | 'wood'
  | 'cane'
  | 'coffee'
  | 'steel'
  | 'goods'
  | 'food'
  | 'fuel'
  | 'cement'
  | 'roast';

/** Quem viaja, o que sai da terra e o que sai pronto de uma fábrica (separa as listas de compra). */
export type CargoGroup = 'people' | 'raw' | 'product';

export interface CargoSpec {
  id: CargoId;
  name: string;
  group: CargoGroup;
  short: string;
  unit: string;
  /** cor nas listas, etiquetas e minimapa */
  css: string;
  rate: number;
  days1: number;
  days2: number;
}

const cargo = (id: CargoId, name: string, group: CargoGroup, short: string, unit: string, css: string, rate: number, days1: number, days2: number): CargoSpec => ({ id, name, group, short, unit, css, rate, days1, days2 });

export const CARGO: Record<CargoId, CargoSpec> = {
  pax: cargo('pax', 'Passageiros', 'people', 'pass.', 'passageiros', '#7fc8ff', 1.6, 0, 24),
  mail: cargo('mail', 'Correio', 'people', 'correio', 'sacos', '#f2f2f2', 2.2, 20, 90),
  coal: cargo('coal', 'Carvão', 'raw', 't carvão', 't', '#9a9a9a', 1.8, 7, 255),
  iron: cargo('iron', 'Minério de ferro', 'raw', 't minério', 't', '#d0714c', 1.75, 9, 255),
  stone: cargo('stone', 'Pedra', 'raw', 't pedra', 't', '#c9bfa9', 1.5, 30, 255),
  oil: cargo('oil', 'Petróleo', 'raw', 'm³ petróleo', 'm³', '#9382d8', 1.6, 25, 255),
  grain: cargo('grain', 'Grãos', 'raw', 't grãos', 't', '#e8c547', 1.75, 4, 40),
  cattle: cargo('cattle', 'Gado', 'raw', 'cab. gado', 'cabeças', '#e3b08f', 1.7, 4, 20),
  wood: cargo('wood', 'Madeira', 'raw', 't madeira', 't', '#9ccb86', 1.7, 15, 255),
  cane: cargo('cane', 'Cana', 'raw', 't cana', 't', '#c3e05f', 1.5, 3, 30),
  coffee: cargo('coffee', 'Café em grão', 'raw', 'sc café', 'sacas', '#78a86a', 1.9, 10, 90),
  steel: cargo('steel', 'Aço', 'product', 't aço', 't', '#8fb0d0', 2, 7, 255),
  goods: cargo('goods', 'Mercadorias', 'product', 'cx merc.', 'caixas', '#e09a6a', 2.4, 5, 28),
  food: cargo('food', 'Alimentos', 'product', 'cx alim.', 'caixas', '#f49bb0', 2.3, 1, 30),
  fuel: cargo('fuel', 'Combustível', 'product', 'm³ comb.', 'm³', '#ff6b5c', 2.2, 20, 120),
  cement: cargo('cement', 'Cimento', 'product', 't cimento', 't', '#a5cdd0', 2, 20, 120),
  roast: cargo('roast', 'Café torrado', 'product', 'sc torrado', 'sacas', '#bd7a4a', 2.5, 8, 60),
};

export const CARGO_IDS = Object.keys(CARGO) as CargoId[];

/** Quantidade por tipo de carga (só o que existe). */
export type CargoCount = Partial<Record<CargoId, number>>;

/** Fator 0..1 pelo tempo de viagem (fórmula do OpenTTD, em 255 avos). */
export function timeFactor(c: CargoSpec, days: number) {
  let f: number;
  if (days <= c.days1) f = 255;
  else if (days <= c.days1 + c.days2) f = 255 - (days - c.days1);
  else f = 255 - 2 * (days - c.days1) + c.days2;
  return Math.max(31, f) / 255;
}

export function payment(cargo: CargoId, amount: number, distance: number, days: number) {
  const c = CARGO[cargo];
  return Math.round(amount * c.rate * Math.max(1, distance) * timeFactor(c, days));
}

/** Um compartimento de carga (vagão, ônibus, caminhão). */
export interface Hold {
  cargo: CargoId;
  capacity: number;
  amount: number;
  /** estação de origem da carga a bordo */
  source: number;
  /** dia (médio) em que a carga embarcou */
  day: number;
}

export function makeHold(cargo: CargoId, capacity: number): Hold {
  return { cargo, capacity, amount: 0, source: -1, day: 0 };
}

export function fmtAmount(cargo: CargoId, amount: number) {
  const c = CARGO[cargo];
  return `${Math.round(amount).toLocaleString('pt-BR')} ${c.unit}`;
}
