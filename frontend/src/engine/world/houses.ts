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

const HOUSE_WALLS = [0xf2ece0, 0xf6f3ec, 0xe8dcc4, 0xede2cb, 0xd8e0e6, 0xf1e1be, 0xe6cec0];
const HOUSE_ROOFS = [0xb85842, 0x9e4b3c, 0x71574c, 0x4f5a66, 0xc46b44, 0x8f463c];
const BRICK_WALLS = [0xb86d54, 0xc47f62, 0xa8604a, 0xd5c5ae, 0xe3d6c1, 0xc99268];
const APT_WALLS = [0xdcd0be, 0xc88d70, 0xe6e0d6, 0xba7c62, 0xd8b89a, 0xeae5dc];
const OFFICE_WALLS = [0x4c6f91, 0x949fa8, 0x567b87, 0x6c8094, 0xb8b3aa];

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
