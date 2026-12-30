import { CARGO, makeHold, type CargoId, type Hold } from '../economy/cargo';
import { OPEN_CARGO, type VehicleKind } from './vehicleKinds';

/**
 * Catálogo de veículos ferroviários (como a janela "Construir veículo" do OpenTTD).
 * Locomotivas puxam; vagões carregam. Cada vagão pode ser "reformado" (refit) para outra carga
 * da sua lista. A automotriz é uma locomotiva que também leva passageiros.
 *
 * Unidades: velocidade em tiles/s (1 tile/s ≈ 40 km/h na interface), potência em hp, peso em t.
 */

export type EngineId = 'mogul' | 'pacific' | 'u20' | 'expresso' | 'automotriz';
export type WagonId = 'coach' | 'hopper' | 'boxcar' | 'flatcar' | 'stockcar' | 'tanker' | 'silo';
export type CarSpecId = EngineId | WagonId;

export interface CarSpec {
  id: CarSpecId;
  name: string;
  type: 'engine' | 'wagon';
  /** velocidade máxima (tiles/s) */
  speed: number;
  /** potência (hp) — só locomotivas */
  power: number;
  /** peso vazio (t) */
  weight: number;
  cost: number;
  /** confiabilidade máxima típica do modelo (%) */
  reliability: number;
  /** cargas possíveis e capacidade de cada uma (vazio = não leva carga) */
  capacity: Partial<Record<CargoId, number>>;
  /** fumaça da locomotiva */
  smoke?: 'steam' | 'diesel';
  /** descrição curta para a janela do depósito */
  blurb: string;
}

export const CAR_SPECS: Record<CarSpecId, CarSpec> = {
  mogul: {
    id: 'mogul',
    name: 'Vapor Mogul 2-6-0',
    type: 'engine',
    speed: 1.6,
    power: 700,
    weight: 48,
    cost: 18_000,
    reliability: 86,
    capacity: {},
    smoke: 'steam',
    blurb: 'Barata e valente, mas lenta nas subidas.',
  },
  pacific: {
    id: 'pacific',
    name: 'Vapor Pacific 4-6-2',
    type: 'engine',
    speed: 2.2,
    power: 1500,
    weight: 92,
    cost: 32_000,
    reliability: 89,
    capacity: {},
    smoke: 'steam',
    blurb: 'A vapor de linha principal: rápida para a época.',
  },
  u20: {
    id: 'u20',
    name: 'Diesel GE U20',
    type: 'engine',
    speed: 2.6,
    power: 2000,
    weight: 84,
    cost: 46_000,
    reliability: 93,
    capacity: {},
    smoke: 'diesel',
    blurb: 'Diesel-elétrica forte, ótima para carga pesada.',
  },
  expresso: {
    id: 'expresso',
    name: 'Diesel Expresso',
    type: 'engine',
    speed: 3.2,
    power: 3000,
    weight: 108,
    cost: 72_000,
    reliability: 95,
    capacity: {},
    smoke: 'diesel',
    blurb: 'Aerodinâmica, para expressos de passageiros.',
  },
  automotriz: {
    id: 'automotriz',
    name: 'Automotriz a diesel',
    type: 'engine',
    speed: 2.8,
    power: 900,
    weight: 40,
    cost: 30_000,
    reliability: 94,
    capacity: { pax: 50, mail: 40 },
    smoke: 'diesel',
    blurb: 'Carro motor com salão: leva passageiros sozinho.',
  },
  coach: {
    id: 'coach',
    name: 'Vagão de passageiros',
    type: 'wagon',
    speed: 4,
    power: 0,
    weight: 22,
    cost: 4_000,
    reliability: 100,
    capacity: { pax: 40, mail: 30 },
    blurb: 'Passageiros ou correio.',
  },
  hopper: {
    id: 'hopper',
    name: 'Vagão gôndola',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 14,
    cost: 3_000,
    reliability: 100,
    capacity: { coal: 30, grain: 30, iron: 30, stone: 30, cane: 30 },
    blurb: 'Tudo o que vai a granel: carvão, minério, pedra, grãos e cana.',
  },
  boxcar: {
    id: 'boxcar',
    name: 'Vagão fechado',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 18,
    cost: 3_500,
    reliability: 100,
    capacity: { goods: 25, food: 25, coffee: 28, roast: 26, grain: 28, mail: 35 },
    blurb: 'Mercadorias, alimentos, café e o que mais vai ensacado.',
  },
  flatcar: {
    id: 'flatcar',
    name: 'Vagão plataforma',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 13,
    cost: 2_800,
    reliability: 100,
    capacity: { wood: 30, steel: 26 },
    blurb: 'Aberto, com fueiros: toras de madeira ou bobinas de aço.',
  },
  stockcar: {
    id: 'stockcar',
    name: 'Vagão de gado',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 15,
    cost: 3_000,
    reliability: 100,
    capacity: { cattle: 24 },
    blurb: 'Gaiola de madeira ventilada para o gado.',
  },
  tanker: {
    id: 'tanker',
    name: 'Vagão-tanque',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 17,
    cost: 3_600,
    reliability: 100,
    capacity: { oil: 30, fuel: 28 },
    blurb: 'Petróleo ou combustível.',
  },
  silo: {
    id: 'silo',
    name: 'Vagão silo',
    type: 'wagon',
    speed: 2.8,
    power: 0,
    weight: 16,
    cost: 3_400,
    reliability: 100,
    capacity: { cement: 28 },
    blurb: 'Fechado por cima, para o cimento não molhar.',
  },
};

export const ENGINE_IDS: EngineId[] = ['mogul', 'pacific', 'u20', 'expresso', 'automotriz'];
export const WAGON_IDS: WagonId[] = ['coach', 'hopper', 'boxcar', 'flatcar', 'stockcar', 'tanker', 'silo'];

/** Peso de uma unidade de carga (t) — valores do OpenTTD. */
export const CARGO_WEIGHT: Record<CargoId, number> = {
  pax: 1 / 16,
  mail: 1 / 4,
  coal: 1,
  iron: 1,
  stone: 1,
  oil: 0.9,
  grain: 1,
  cattle: 1 / 2,
  wood: 1,
  cane: 1,
  coffee: 1 / 4,
  steel: 1,
  goods: 1 / 2,
  food: 1 / 2,
  fuel: 0.8,
  cement: 1,
  roast: 1 / 4,
};

/** Preço da reforma (troca de carga) de um vagão. */
export const REFIT_COST = 400;

/** Um veículo da composição. */
export interface Car {
  spec: CarSpecId;
  /** carga atual (null = locomotiva sem salão) */
  cargo: CargoId | null;
  hold: Hold | null;
  /** desenhado de costas: o trem inverteu e o vagão ficou onde estava (a locomotiva da frente nunca fica assim) */
  flip: boolean;
  /** dia da compra e preço pago (para o valor de revenda) */
  built: number;
  price: number;
}

export function defaultCargo(spec: CarSpec): CargoId | null {
  const list = Object.keys(spec.capacity) as CargoId[];
  return list[0] ?? null;
}

/** `k` = multiplicador do custo de compra neste mundo. */
export function makeCar(id: CarSpecId, day: number, cargo?: CargoId | null, k = 1): Car {
  const spec = CAR_SPECS[id];
  const c = cargo !== undefined && cargo !== null && spec.capacity[cargo] ? cargo : defaultCargo(spec);
  return { spec: id, cargo: c, hold: c ? makeHold(c, spec.capacity[c]!) : null, flip: false, built: day, price: Math.round(spec.cost * k) };
}

/** Troca a carga de um vagão (a carga a bordo se perde). Retorna false se o vagão não aceita a carga. */
export function refitCar(car: Car, cargo: CargoId) {
  const spec = CAR_SPECS[car.spec];
  const cap = spec.capacity[cargo];
  if (!cap) return false;
  car.cargo = cargo;
  car.hold = makeHold(cargo, cap);
  return true;
}

// ------------------------------------------------------------ montagem na oficina

/** Uma peça do trem que está sendo montado, da frente para trás. */
export interface Piece {
  spec: CarSpecId;
  cargo: CargoId | null;
  flip: boolean;
  /** lugar que ela ocupa hoje no trem (null = peça a comprar) */
  own: number | null;
}

export const isEngine = (id: CarSpecId) => CAR_SPECS[id].type === 'engine';

export function newPiece(id: CarSpecId, cargo: CargoId | null = defaultCargo(CAR_SPECS[id])): Piece {
  return { spec: id, cargo, flip: false, own: null };
}

/** O que falta para a montagem poder andar (null = nada). `max` = quantas peças um trem pode ter neste mundo. */
export function assemblyIssue(pieces: readonly Piece[], max = Infinity): string | null {
  if (!pieces.some((p) => isEngine(p.spec))) return 'Falta uma locomotiva';
  if (!isEngine(pieces[0].spec)) return 'Ponha uma locomotiva na frente do trem';
  if (pieces.length > max) return `Neste mundo um trem tem no máximo ${max} peças, contando as locomotivas`;
  return null;
}

/** Quanto custa ir do trem de hoje até a montagem: peças novas e reformas, menos a venda do que saiu (negativo = o jogador recebe). */
export function assemblyCost(pieces: readonly Piece[], today: readonly { cargo: CargoId | null; value: number }[] = [], k = 1) {
  let cost = 0;
  const kept = new Set<number>();
  for (const p of pieces) {
    if (p.own === null) cost += Math.round(CAR_SPECS[p.spec].cost * k);
    else {
      kept.add(p.own);
      if (today[p.own].cargo !== p.cargo) cost += Math.round(REFIT_COST * k);
    }
  }
  return today.reduce((sum, c, i) => (kept.has(i) ? sum : sum - c.value), cost);
}

/** A composição montada. As peças que já eram do trem continuam as mesmas, com a carga a bordo se ela não mudou. */
export function assemble(pieces: readonly Piece[], today: readonly Car[], day: number, k = 1): Car[] {
  return pieces.map((p, i) => {
    const car = p.own === null ? makeCar(p.spec, day, p.cargo, k) : today[p.own];
    if (p.cargo && car.cargo !== p.cargo) refitCar(car, p.cargo);
    car.flip = i > 0 && p.flip;
    return car;
  });
}

/** Valor de revenda: deprecia ~8% ao ano até 25% do preço. */
export function carValue(car: Car, day: number) {
  const years = Math.max(0, day - car.built) / 365;
  return Math.round(car.price * Math.max(0.25, 1 - years * 0.08));
}

/** Sprite de um veículo da composição, de acordo com a carga. */
export function carSprite(car: Car): VehicleKind {
  switch (car.spec) {
    case 'mogul':
      return 'steam';
    case 'pacific':
      return 'steam_big';
    case 'u20':
      return 'diesel';
    case 'expresso':
      return 'diesel_fast';
    case 'automotriz':
      return 'railcar';
    default: {
      const cargo = car.cargo ?? 'goods';
      return OPEN_CARGO.has(cargo) && (car.hold?.amount ?? 0) < 1 ? `wagon_${cargo}_e` : `wagon_${cargo}`;
    }
  }
}

// ------------------------------------------------------------ composições prontas

/** Uma composição pronta por carga. */
export type TrainKind = 'passenger' | Exclude<CargoId, 'pax'>;

export interface Preset {
  label: string;
  cars: [CarSpecId, CargoId | null][];
}

const preset = (engine: EngineId, wagon: WagonId, cargo: CargoId, label = CARGO[cargo].name): Preset => ({
  label,
  cars: [[engine, null], ...Array.from({ length: 4 }, (): [CarSpecId, CargoId] => [wagon, cargo])],
});

export const TRAIN_PRESETS: Record<TrainKind, Preset> = {
  passenger: preset('mogul', 'coach', 'pax'),
  mail: preset('mogul', 'coach', 'mail'),
  coal: preset('u20', 'hopper', 'coal'),
  iron: preset('u20', 'hopper', 'iron'),
  stone: preset('u20', 'hopper', 'stone'),
  oil: preset('u20', 'tanker', 'oil'),
  grain: preset('u20', 'hopper', 'grain'),
  cattle: preset('u20', 'stockcar', 'cattle'),
  wood: preset('u20', 'flatcar', 'wood'),
  cane: preset('u20', 'hopper', 'cane'),
  coffee: preset('u20', 'boxcar', 'coffee'),
  steel: preset('u20', 'flatcar', 'steel'),
  goods: preset('u20', 'boxcar', 'goods'),
  food: preset('u20', 'boxcar', 'food'),
  fuel: preset('u20', 'tanker', 'fuel'),
  cement: preset('u20', 'silo', 'cement'),
  roast: preset('u20', 'boxcar', 'roast'),
};

export function presetCars(kind: TrainKind, day: number): Car[] {
  return TRAIN_PRESETS[kind].cars.map(([id, cargo]) => makeCar(id, day, cargo));
}

export const presetPieces = (kind: TrainKind): Piece[] => TRAIN_PRESETS[kind].cars.map(([id, cargo]) => newPiece(id, cargo ?? undefined));
