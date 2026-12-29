import { makeHold, type CargoId, type Hold } from '../economy/cargo';
import type { VehicleKind } from './vehicleKinds';

/**
 * Catálogo de veículos ferroviários (como a janela "Construir veículo" do OpenTTD).
 * Locomotivas puxam; vagões carregam. Cada vagão pode ser "reformado" (refit) para outra carga
 * da sua lista. A automotriz é uma locomotiva que também leva passageiros.
 *
 * Unidades: velocidade em tiles/s (1 tile/s ≈ 40 km/h na interface), potência em hp, peso em t.
 */

export type EngineId = 'mogul' | 'pacific' | 'u20' | 'expresso' | 'automotriz';
export type WagonId = 'coach' | 'hopper' | 'boxcar';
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
    capacity: { coal: 30, grain: 30 },
    blurb: 'Carvão ou grãos a granel.',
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
    capacity: { goods: 25, grain: 28, mail: 35 },
    blurb: 'Mercadorias, grãos ensacados ou correio.',
  },
};

export const ENGINE_IDS: EngineId[] = ['mogul', 'pacific', 'u20', 'expresso', 'automotriz'];
export const WAGON_IDS: WagonId[] = ['coach', 'hopper', 'boxcar'];

/** Peso de uma unidade de carga (t) — valores do OpenTTD. */
export const CARGO_WEIGHT: Record<CargoId, number> = { pax: 1 / 16, mail: 1 / 4, coal: 1, grain: 1, goods: 1 / 2 };

/** Preço da reforma (troca de carga) de um vagão. */
export const REFIT_COST = 400;

/** Máximo de veículos num trem. */
export const MAX_CARS = 10;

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

export function makeCar(id: CarSpecId, day: number, cargo?: CargoId | null): Car {
  const spec = CAR_SPECS[id];
  const c = cargo !== undefined && cargo !== null && spec.capacity[cargo] ? cargo : defaultCargo(spec);
  return { spec: id, cargo: c, hold: c ? makeHold(c, spec.capacity[c]!) : null, flip: false, built: day, price: spec.cost };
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
    case 'coach':
      return car.cargo === 'mail' ? 'wagon_mail' : 'wagon_pass';
    case 'hopper':
      if (car.cargo === 'grain') return car.hold && car.hold.amount >= 1 ? 'wagon_grain' : 'wagon_grain_e';
      return car.hold && car.hold.amount >= 1 ? 'wagon_coal' : 'wagon_coal_e';
    case 'boxcar':
      return 'wagon_goods';
  }
}

// ------------------------------------------------------------ composições prontas

export type TrainKind = 'passenger' | 'mail' | 'coal' | 'grain' | 'goods';

export interface Preset {
  label: string;
  cars: [CarSpecId, CargoId | null][];
}

const n = <T>(k: number, v: T) => Array.from({ length: k }, () => v);

export const TRAIN_PRESETS: Record<TrainKind, Preset> = {
  passenger: { label: 'Passageiros', cars: [['mogul', null], ...n<[CarSpecId, CargoId]>(4, ['coach', 'pax'])] },
  mail: { label: 'Correio', cars: [['mogul', null], ...n<[CarSpecId, CargoId]>(4, ['coach', 'mail'])] },
  coal: { label: 'Carvão', cars: [['u20', null], ...n<[CarSpecId, CargoId]>(4, ['hopper', 'coal'])] },
  grain: { label: 'Grãos', cars: [['u20', null], ...n<[CarSpecId, CargoId]>(4, ['hopper', 'grain'])] },
  goods: { label: 'Mercadorias', cars: [['u20', null], ...n<[CarSpecId, CargoId]>(4, ['boxcar', 'goods'])] },
};

export function presetCars(kind: TrainKind, day: number): Car[] {
  return TRAIN_PRESETS[kind].cars.map(([id, cargo]) => makeCar(id, day, cargo));
}

export function presetCost(kind: TrainKind) {
  return TRAIN_PRESETS[kind].cars.reduce((s, [id]) => s + CAR_SPECS[id].cost, 0);
}
