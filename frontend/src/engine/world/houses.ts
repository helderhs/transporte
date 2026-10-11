import { Rng } from '../core/rng';

export type HouseKind = 'house' | 'townhouse' | 'apartment' | 'office' | 'church' | 'park';
export type RoofType = 'gable-u' | 'gable-v' | 'hip' | 'flat';

export interface HouseDef {
  id: number;
  kind: HouseKind;
  density: 0 | 1 | 2 | 3;
  floors: number;
  wall: number;
  trim: number;
  roof: number;
  roofType: RoofType;
  inset: number;
  pop: number;
}

export const HOUSE_LABEL: Record<HouseKind, string> = {
  house: 'Casa',
  townhouse: 'Sobrado',
  apartment: 'Prédio residencial',
  office: 'Edifício comercial',
  church: 'Igreja',
  park: 'Praça',
};

const HOUSE_WALLS = [0xece2c8, 0xf3eee2, 0xdcc9a0, 0xe7d3a8, 0xc9d3dc, 0xecd68f, 0xd9b9a0];
const HOUSE_ROOFS = [0xa9432e, 0x8c3a2a, 0x6e4b3a, 0x525a63, 0xb4602f, 0x9a3b30];
const BRICK_WALLS = [0xa9583f, 0xb86b4b, 0x9a4d39, 0xc7ae8a, 0xd8c6a3, 0xb8794f];
const APT_WALLS = [0xcdb08e, 0xb47454, 0xdcd3c3, 0xa86449, 0xc9a27c, 0xe1d9cb];
const OFFICE_WALLS = [0x3d5f8f, 0x8c949c, 0x4d6d7f, 0x6f7f95, 0xa7a29a];

function build(): HouseDef[] {
  const rng = new Rng(4242);
  const out: HouseDef[] = [];
  const add = (d: Omit<HouseDef, 'id'>) => out.push({ ...d, id: out.length });

  for (let i = 0; i < 12; i++) {
    const floors = rng.chance(0.35) ? 2 : 1;
    add({
      kind: 'house',
      density: 0,
      floors,
      wall: HOUSE_WALLS[i % HOUSE_WALLS.length],
      trim: 0xf6f2ea,
      roof: rng.pick(HOUSE_ROOFS),
      roofType: rng.pick(['gable-u', 'gable-v', 'hip'] as const),
      inset: rng.float(0.2, 0.27),
      pop: 4 + floors * 4,
    });
  }
  for (let i = 0; i < 10; i++) {
    const floors = rng.int(2, 3);
    add({
      kind: 'townhouse',
      density: 1,
      floors,
      wall: BRICK_WALLS[i % BRICK_WALLS.length],
      trim: 0xefe7d6,
      roof: rng.pick([0x5a4038, 0x7a3a2c, 0x4d545c, 0x8f4430]),
      roofType: rng.pick(['gable-u', 'gable-v', 'hip', 'flat'] as const),
      inset: rng.float(0.1, 0.15),
      pop: floors * 11,
    });
  }
  for (let i = 0; i < 8; i++) {
    const floors = rng.int(4, 7);
    add({
      kind: 'apartment',
      density: 2,
      floors,
      wall: APT_WALLS[i % APT_WALLS.length],
      trim: 0xf0ebe0,
      roof: 0x7d7a74,
      roofType: 'flat',
      inset: rng.float(0.08, 0.13),
      pop: floors * 17,
    });
  }
  for (let i = 0; i < 6; i++) {
    const floors = rng.int(7, 12);
    add({
      kind: 'office',
      density: 2,
      floors,
      wall: OFFICE_WALLS[i % OFFICE_WALLS.length],
      trim: 0xd8dde3,
      roof: 0x6b6e72,
      roofType: 'flat',
      inset: rng.float(0.1, 0.16),
      pop: floors * 22,
    });
  }
  add({ kind: 'church', density: 3, floors: 2, wall: 0xeee6d4, trim: 0xffffff, roof: 0x9c3b2c, roofType: 'gable-u', inset: 0.2, pop: 0 });
  add({ kind: 'park', density: 3, floors: 0, wall: 0, trim: 0, roof: 0, roofType: 'flat', inset: 0, pop: 0 });
  return out;
}

export const HOUSES: HouseDef[] = build();
export const CHURCH_ID = HOUSES.find((h) => h.kind === 'church')!.id;
export const PARK_ID = HOUSES.find((h) => h.kind === 'park')!.id;

export function housesForDensity(d: number): HouseDef[] {
  if (d >= 2) return HOUSES.filter((h) => h.density === 2 || (h.density === 1 && h.floors === 3));
  return HOUSES.filter((h) => h.density === d);
}
