import type { CargoId } from '../economy/cargo';

/** Cargas que viajam à vista: o vagão e o caminhão têm um modelo cheio e um vazio (`_e`). */
export const OPEN_CARGO: ReadonlySet<CargoId> = new Set<CargoId>(['coal', 'iron', 'stone', 'grain', 'cane', 'wood', 'steel', 'cattle']);

/** Identificadores de tipo visual de veículo compartilhados entre simulação e renderer 3D. */
export type VehicleKind =
  | 'steam'
  | 'steam_big'
  | 'diesel'
  | 'diesel_fast'
  | 'railcar'
  | `wagon_${CargoId}`
  | `wagon_${CargoId}_e`
  | `car_${0 | 1 | 2 | 3 | 4 | 5}`
  | 'bus'
  | 'truck'
  | 'bus_co'
  | `truck_${CargoId}`
  | `truck_${CargoId}_e`;
