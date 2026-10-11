/**
 * Tipos de carga e tabela de pagamento (inspirada no OpenTTD clima temperado).
 *
 * Pagamento por unidade = taxa × distância (tiles, entre estações) × fator de tempo.
 * O fator de tempo começa em 1 e cai depois de `days1` dias de viagem (mais rápido depois de days1+days2),
 * como no OpenTTD — passageiros "estragam" rápido, carvão quase não.
 */
export type CargoId = 'pax' | 'mail' | 'coal' | 'grain' | 'goods';

export interface CargoSpec {
  id: CargoId;
  name: string;
  short: string;
  unit: string;
  color: number;
  css: string;
  rate: number;
  days1: number;
  days2: number;
}

export const CARGO: Record<CargoId, CargoSpec> = {
  pax: { id: 'pax', name: 'Passageiros', short: 'pass.', unit: 'passageiros', color: 0x7fc8ff, css: '#7fc8ff', rate: 1.6, days1: 0, days2: 24 },
  mail: { id: 'mail', name: 'Correio', short: 'correio', unit: 'sacos', color: 0xf2f2f2, css: '#f2f2f2', rate: 2.2, days1: 20, days2: 90 },
  coal: { id: 'coal', name: 'Carvão', short: 't carvão', unit: 't', color: 0x6b6b6b, css: '#9a9a9a', rate: 1.8, days1: 7, days2: 255 },
  grain: { id: 'grain', name: 'Grãos', short: 't grãos', unit: 't', color: 0xe8c547, css: '#e8c547', rate: 1.75, days1: 4, days2: 40 },
  goods: { id: 'goods', name: 'Mercadorias', short: 'cx merc.', unit: 'caixas', color: 0xd0885a, css: '#e09a6a', rate: 2.4, days1: 5, days2: 28 },
};

export const CARGO_IDS = Object.keys(CARGO) as CargoId[];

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
