import { hash2 } from '@engine/core/rng';
import type { HouseDef } from '@engine/world/houses';
import type { FacadeKind } from './facades';
import type { Item } from './industries';
import { HOTELS, MURALS, type SignKind } from './signs';

/**
 * Os prédios da cidade: a tabela do jogo (`HOUSES`) diz se é residencial ou comercial e quantos andares tem; aqui, o lugar no mapa
 * escolhe a forma, a fachada, a cor e o que há em cima da laje. É só desenho: o mesmo tile dá sempre o mesmo prédio, em toda tela.
 *
 * Tudo em medidas a partir do meio do lote, com a frente (a rua) em +z. Cada corpo começa no chão, mesmo o que só aparece lá em
 * cima, porque a fachada conta os andares de baixo para cima.
 */

export interface CityKit {
  /** centro, tamanho, cor e giro */
  put: (list: Item[], x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number, rx?: number, ry?: number, rz?: number) => void;
  /** a altura do piso para a sombra no pé das peças seguintes (nulo: sem sombra) */
  stand: (floor: number | null) => void;
  sign: (kind: SignKind, x: number, y: number, z: number, sx: number, sy: number, ry: number) => void;
  skins: Record<FacadeKind, Item[]>;
  wall: Item[];
  flat: Item[];
  gable: Item[];
  ends: Item[];
  cyl: Item[];
  dome: Item[];
  cone: Item[];
  bush: Item[];
}

export interface Lot {
  def: HouseDef;
  x: number;
  y: number;
  /** altura do piso */
  base: number;
  /** giro que leva +z para a rua */
  front: number;
  floors: number;
  /** altura do vizinho (ou 0) na direção do mapa (dx, dy) */
  beside: (dx: number, dy: number) => number;
}

/** Sorteio espalhado: vizinhos caem longe um do outro, então não se repetem lado a lado. */
const spread = (x: number, y: number, k: number, a = 0.7548776662, b = 0.569840291) => {
  const v = x * a + y * b + hash2(x, y, k) * 0.3 + k * 0.137;
  return v - Math.floor(v);
};
const pick = <T>(list: readonly T[], u: number): T => list[Math.min(list.length - 1, Math.floor(u * list.length))];

type Skin = readonly [FacadeKind, readonly number[]];
const BRICKS = [0x9a5442, 0xb5694f, 0x83483a, 0xc08258, 0xa8604a, 0xcba680] as const;
const OFFICE_SKINS: readonly Skin[] = [
  ['deco', [0xcf9d63, 0xb98068, 0xdcc49a, 0x8fa08f, 0xc4a98a]],
  ['officeBrick', BRICKS],
  ['ribbon', [0xeae3d4, 0x6f949a, 0xcb8b60, 0x93a077, 0xdcb56c, 0x8298ab]],
  ['officeBrick', BRICKS],
  ['office', [0xcdb996, 0xb7a58c, 0xd9cbb0, 0x9ba896, 0xc99f7c]],
];
const HOME_SKINS: readonly Skin[] = [
  ['apt', [0xdcae6c, 0xcf8463, 0xe2b59f, 0xa5b592, 0x9db6c3, 0xeee2cc]],
  ['aptBrick', BRICKS],
  ['apt', [0xd3a297, 0xc9b688, 0xf0ebe0, 0x8fafa8, 0xe0c088, 0xb7a2ab]],
  ['apt', [0x9db6c3, 0xe2b59f, 0xdcae6c, 0xb9c3a4, 0xe6d3c4, 0xcf9a78]],
  ['aptBrick', BRICKS],
];
/** manta, cascalho, cerâmica, cobre velho, cimento */
const ROOFS = [0x6d6a66, 0xa89f8e, 0x9c6450, 0x71887c, 0x8a857c, 0x57585c];
const TILES = [0xb85842, 0x9e4b3c, 0x4f5a66, 0xa85f46, 0x5d6a5f];
const TRIMS = [0xe6dcc8, 0xc9b999, 0xb09a7e, 0xd6d2c8, 0x8f7d6b, 0xdcc7a6];
const COPPER = 0x6f9c8a;

/** Casas e sobrados: a parede clara de sempre em boa parte deles, e tinta pastel nos outros. */
const PASTELS = [0xf0dfb6, 0xecd0c2, 0xc3d5de, 0xc5d0b4, 0xa9c1d0, 0xbfd6c6, 0xdcb8ac, 0xd9cfc4];
export function homeWall(def: HouseDef, x: number, y: number) {
  return hash2(x, y, 307) < 0.5 ? def.wall : pick(PASTELS, spread(x, y, 9));
}

export const isBrick = (wall: number) => (wall >> 16) > (wall & 255) * 1.35;

export const roofTone = (x: number, y: number) => pick(ROOFS, hash2(x, y, 401));

const FLOOR = 0.225;
/** altura do piso do lote */
const GROUND = 0.022;
/** altura de um corpo de `n` andares, com a platibanda */
export const rise = (n: number) => n * FLOOR + 0.09;

export function cityBuilding(kit: CityKit, lot: Lot) {
  const { def, x, y, base, front } = lot;
  const office = def.kind === 'office';
  const [c, s] = [Math.cos(front), Math.sin(front)];
  const [cx, cz] = [x + 0.5, y + 0.5];
  const at = (list: Item[], lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, color: number, turn = 0) =>
    kit.put(list, cx + lx * c + lz * s, base + ly, cz - lx * s + lz * c, sx, sy, sz, color, 0, front + turn);
  const sign = (kind: SignKind, lx: number, ly: number, lz: number, sx: number, sy: number, turn = 0) =>
    kit.sign(kind, cx + lx * c + lz * s, base + ly, cz - lx * s + lz * c, sx, sy, front + turn);

  const form = spread(x, y, 1);
  const paint = spread(x, y, 5, 0.8191725134, 0.6710436067);
  const luck = (k: number) => hash2(x, y, 400 + k);
  const size = 1 - def.inset * 2;
  const roof = roofTone(x, y);
  const trim = pick(TRIMS, luck(11));
  // um andar a mais ou a menos, para a linha dos telhados não ficar reta
  const n = Math.max(3, lot.floors + (luck(2) < 0.3 ? -1 : luck(2) > 0.7 ? 1 : 0));

  let [skin, walls]: Skin = pick(office ? OFFICE_SKINS : HOME_SKINS, paint);
  let wall = pick(walls, luck(3));

  /** Um corpo do chão até `top`; os de cima fazem sombra na laje de baixo (`on`). */
  const body = (lx: number, lz: number, sx: number, sz: number, top: number, on = GROUND) => {
    kit.stand(base + on);
    at(kit.skins[skin], lx, top / 2, lz, sx, top, sz, wall);
    kit.stand(null);
  };
  const slab = (lx: number, lz: number, sx: number, sz: number, top: number, cornice = false) => {
    if (cornice) at(kit.wall, lx, top - 0.012, lz, sx + 0.075, 0.034, sz + 0.075, trim);
    at(kit.flat, lx, top + 0.02, lz, sx + 0.05, 0.04, sz + 0.05, roof);
    kit.stand(base + top + 0.04);
  };

  const box = (lx: number, ly: number, lz: number, sx: number, sy: number, sz: number, color: number) => at(kit.wall, lx, ly, lz, sx, sy, sz, color);
  /** Casa de máquinas do elevador. */
  const machine = (lx: number, lz: number, top: number, k = 1) => {
    box(lx, top + 0.07 * k, lz, 0.22 * k, 0.14 * k, 0.19 * k, 0xb8ad9c);
    box(lx, top + 0.147 * k, lz, 0.25 * k, 0.014, 0.22 * k, 0x7d7a74);
  };
  const tank = (lx: number, lz: number, top: number) => {
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(lx + px * 0.042, top + 0.035, lz + pz * 0.042, 0.012, 0.07, 0.012, 0x4b4038);
    at(kit.cyl, lx, top + 0.13, lz, 0.14, 0.13, 0.14, 0x8a6244);
    at(kit.cyl, lx, top + 0.13, lz, 0.147, 0.01, 0.147, 0x4b4038);
    at(kit.cone, lx, top + 0.215, lz, 0.31, 0.12, 0.31, 0x59483d);
  };
  /** Jardim na laje: canteiros, arbustos e um toldo. */
  const garden = (lx: number, lz: number, wide: number, deep: number, top: number) => {
    box(lx, top + 0.008, lz, wide, 0.016, deep, 0x7da05c);
    for (const [px, pz] of [[-0.36, -0.34], [0.36, 0.34], [0.36, -0.3]]) at(kit.bush, lx + px * wide, top + 0.045, lz + pz * deep, 0.34, 0.3, 0.34, 0x4a874f);
    box(lx - wide * 0.14, top + 0.085, lz + deep * 0.18, 0.16, 0.012, 0.13, luck(9) < 0.5 ? 0xd9694f : 0xe9c46a);
    for (const px of [-0.07, 0.07]) box(lx - wide * 0.14 + px, top + 0.045, lz + deep * 0.18, 0.01, 0.08, 0.01, 0xefe7d6);
  };
  /** O que houver em cima de uma laje comum. */
  const clutter = (wide: number, top: number) => {
    const what = luck(4);
    machine(-wide * 0.17, -wide * 0.16, top, office ? 1 : 0.85);
    if (what < 0.36) tank(wide * 0.22, wide * 0.18, top);
    else if (what < 0.62) garden(wide * 0.14, wide * 0.12, wide * 0.52, wide * 0.5, top);
    else if (what < 0.8) at(kit.cyl, wide * 0.24, top + 0.17, wide * 0.2, 0.022, 0.34, 0.022, 0x525c68);
    else for (const k of [0, 1, 2]) at(kit.cyl, wide * (0.08 + k * 0.13), top + 0.03, wide * 0.24, 0.036, 0.06, 0.036, 0x8d9298);
    kit.stand(null);
  };

  /** Propaganda na parede do lado que dá para a câmera, se ela aparece por cima do vizinho. */
  const mural = (half: number, top: number, wide: number) => {
    if (luck(5) > 0.3 || skin === 'ribbon' || skin === 'cinema') return;
    for (const side of [1, -1]) {
      const [dx, dy] = [Math.round(side * c), Math.round(-side * s)];
      if (dx + dy < 1 || top - lot.beside(dx, dy) < 0.72) continue;
      const w = Math.min(0.6, wide * 0.84);
      sign(pick(MURALS, spread(x, y, 13)), side * (half + 0.004), top - 0.1 - w / 2, 0, w, w, (side * Math.PI) / 2);
      return;
    }
  };

  const plain = (floors = n, wide = size, cornice = true) => {
    const top = rise(floors);
    body(0, 0, wide, wide, top);
    slab(0, 0, wide, wide, top, cornice);
    clutter(wide, top + 0.04);
    mural(wide / 2, top, wide);
    return top;
  };

  /** Afina em degraus até o mastro. */
  const steps = () => {
    const wide = Math.max(size, 0.78);
    const tiers: [number, number][] = [[wide, rise(Math.round(n * 0.5))], [wide * 0.76, rise(Math.round(n * 0.8))], [wide * 0.52, rise(n + 1)]];
    tiers.forEach(([w, top], k) => {
      body(0, 0, w, w, top, k ? tiers[k - 1][1] + 0.04 : GROUND);
      slab(0, 0, w, w, top, true);
      kit.stand(null);
    });
    const top = tiers[2][1] + 0.04;
    box(0, top + 0.05, 0, 0.2, 0.1, 0.2, wall);
    box(0, top + 0.115, 0, 0.12, 0.05, 0.12, trim);
    at(kit.cyl, 0, top + 0.3, 0, 0.022, 0.36, 0.022, 0x5b6570);
  };

  /** Corpo inteiro e, em cima, uma torre menor com relógio ou cúpula. */
  const crown = () => {
    const top = rise(n - 1);
    body(0, 0, size, size, top);
    slab(0, 0, size, size, top, true);
    kit.stand(base + top + 0.04);
    const w = size * 0.5;
    const high = 0.34;
    const deck = top + 0.04;
    box(0, deck + high / 2, 0, w, high, w, wall);
    kit.stand(null);
    for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box((px * w) / 2, deck + high / 2 + 0.01, (pz * w) / 2, 0.036, high + 0.02, 0.036, trim);
    box(0, deck + high + 0.014, 0, w + 0.07, 0.03, w + 0.07, trim);
    if (luck(7) < 0.4) {
      for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) sign('clock', Math.sin(turn) * (w / 2 + 0.004), deck + high * 0.52, Math.cos(turn) * (w / 2 + 0.004), w * 0.72, w * 0.72, turn);
    } else {
      for (const px of [-0.09, 0.09]) for (const turn of [0, 1, 2, 3]) {
        const [q, r] = [Math.round(Math.cos((turn * Math.PI) / 2)), Math.round(Math.sin((turn * Math.PI) / 2))];
        box(px * q + (w / 2) * r, deck + high * 0.5, px * r + (w / 2) * q, q ? 0.07 : 0.012, high * 0.6, q ? 0.012 : 0.07, 0x3a4650);
      }
    }
    at(kit.dome, 0, deck + high + 0.028, 0, w * 0.46, w * 0.5, w * 0.46, COPPER);
    at(kit.cyl, 0, deck + high + w * 0.5 + 0.09, 0, 0.018, 0.14, 0.018, 0xd9b45c);
  };

  /** Duas torres coladas, de alturas e cores diferentes. */
  const twin = () => {
    const wide = Math.max(size, 0.76);
    const flip = luck(8) < 0.5 ? -1 : 1;
    const [a, b] = [wide * 0.52, wide * 0.48];
    const tall = rise(n + 1);
    const low = rise(Math.max(2, Math.round(n * 0.62)));
    body(flip * (wide / 2 - a / 2), 0, a, wide, tall);
    mural(wide / 2, tall, wide);
    slab(flip * (wide / 2 - a / 2), 0, a, wide, tall, true);
    machine(flip * (wide / 2 - a / 2), -wide * 0.2, tall + 0.04, 0.9);
    kit.stand(null);
    [skin, walls] = pick(office ? OFFICE_SKINS : HOME_SKINS, (paint + 0.45) % 1);
    wall = pick(walls, luck(10));
    body(-flip * (wide / 2 - b / 2), 0, b, wide * 0.92, low);
    slab(-flip * (wide / 2 - b / 2), 0, b, wide * 0.92, low, true);
    if (luck(4) < 0.6) garden(-flip * (wide / 2 - b / 2), 0, b * 0.8, wide * 0.6, low + 0.04);
    else tank(-flip * (wide / 2 - b / 2), wide * 0.16, low + 0.04);
    kit.stand(null);
  };

  /** Baixo, ocupando o lote todo, com cartaz ou jardim em cima. */
  const block = () => {
    const wide = 0.88;
    const top = rise(Math.max(3, Math.round(n * 0.55)));
    body(0, 0, wide, wide, top);
    slab(0, 0, wide, wide, top, true);
    const deck = top + 0.04;
    if (luck(7) < 0.5) {
      // cartaz na beirada, com os pés de ferro
      for (const px of [-0.24, 0, 0.24]) box(px, deck + 0.16, 0.24, 0.014, 0.32, 0.014, 0x3a4650);
      sign('travel', 0, deck + 0.2, 0.256, 0.62, 0.31);
      machine(-0.2, -0.2, deck);
      tank(0.22, -0.2, deck);
    } else {
      garden(0.1, 0.1, 0.52, 0.5, deck);
      machine(-0.24, -0.24, deck);
    }
    kit.stand(null);
  };

  /** Torreão de cúpula na esquina. */
  const turret = () => {
    const top = plain(n, size);
    const [lx, lz] = [size / 2 - 0.1, size / 2 - 0.1];
    at(kit.cyl, lx, top + 0.15, lz, 0.2, 0.26, 0.2, wall);
    at(kit.cyl, lx, top + 0.285, lz, 0.24, 0.02, 0.24, trim);
    at(kit.dome, lx, top + 0.29, lz, 0.108, 0.15, 0.108, COPPER);
    at(kit.cyl, lx, top + 0.48, lz, 0.014, 0.1, 0.014, 0xd9b45c);
  };

  const hotel = () => {
    if (skin === 'ribbon') [skin, walls] = OFFICE_SKINS[0];
    wall = pick(walls, luck(3));
    const top = rise(n);
    body(0, 0, size, size, top);
    slab(0, 0, size, size, top, true);
    const deck = top + 0.04;
    machine(-size * 0.2, -size * 0.2, deck);
    kit.stand(null);
    // letreiro em pé, saindo da parede da frente, que se lê dos dois lados da rua
    const high = Math.min(0.92, top * 0.62);
    sign('hotel', size / 2 - 0.07, top - 0.08 - high / 2, size / 2 + 0.085, high / 4, high, Math.PI / 2);
    for (const k of [0.32, -0.32]) box(size / 2 - 0.07, top - 0.08 - high / 2 + k * high, size / 2 + 0.03, 0.01, 0.012, 0.08, 0x3a4650);
    // e o da laje
    for (const px of [-0.24, 0.24]) box(px * size, deck + 0.08, size * 0.4, 0.014, 0.16, 0.014, 0x3a4650);
    sign(pick(HOTELS, spread(x, y, 13)), 0, deck + 0.14, size * 0.42, size * 0.84, size * 0.21);
    // toldo da entrada
    box(0, 0.215, size / 2 + 0.07, 0.24, 0.016, 0.14, 0x8e2a26);
  };

  const cinema = () => {
    skin = 'cinema';
    wall = pick([0xd9b07a, 0xc98a70, 0x9fb0a6, 0xd8c29a], luck(3));
    const wide = 0.88;
    const top = rise(3);
    body(0, 0, wide, wide, top);
    slab(0, 0, wide, wide, top, true);
    kit.stand(null);
    // marquise com o filme de hoje e o letreiro em pé
    box(0, 0.255, wide / 2 + 0.05, 0.72, 0.1, 0.1, 0x8e2a26);
    sign('marquee', 0, 0.262, wide / 2 + 0.104, 0.7, 0.13);
    box(0, top * 0.62, wide / 2 + 0.018, 0.2, top * 0.86, 0.036, trim);
    sign('cine', 0, top * 0.8 + 0.045, wide / 2 + 0.1, 0.17, 0.62, Math.PI / 2);
  };

  /** Alas dos dois lados de um pátio que se abre para a rua. */
  const court = () => {
    const wide = Math.max(size, 0.8);
    const top = rise(n);
    body(0, -wide * 0.26, wide, wide * 0.48, top);
    for (const k of [-1, 1]) body(k * wide * 0.34, wide * 0.24, wide * 0.32, wide * 0.52, top);
    slab(0, -wide * 0.26, wide, wide * 0.48, top);
    tank(wide * 0.26, -wide * 0.26, top + 0.04);
    machine(-wide * 0.2, -wide * 0.28, top + 0.04, 0.85);
    kit.stand(null);
    for (const k of [-1, 1]) at(kit.flat, k * wide * 0.34, top + 0.018, wide * 0.24, wide * 0.32 + 0.05, 0.036, wide * 0.52 + 0.05, roof);
    box(0, 0.018, wide * 0.24, wide * 0.34, 0.022, wide * 0.5, 0x7da05c);
    at(kit.bush, 0, 0.06, wide * 0.14, 0.5, 0.42, 0.5, 0x4a874f);
  };

  /** Coluna de janelas saliente no meio da frente, com um frontão. */
  const bay = () => {
    const top = plain(n, size);
    const w = 0.38;
    body(0, size / 2 - 0.05, w, 0.19, top + 0.05);
    box(0, top + 0.065, size / 2 - 0.05, w + 0.05, 0.03, 0.24, trim);
    box(0, top + 0.105, size / 2 - 0.05, w * 0.6, 0.05, 0.16, wall);
  };

  /** Último andar recuado, com jardim em volta. */
  const terrace = () => {
    const top = rise(n - 1);
    body(0, 0, size, size, top);
    slab(0, 0, size, size, top, true);
    const deck = top + 0.04;
    garden(0, 0, size * 0.9, size * 0.9, deck);
    const w = 0.4;
    body(-size * 0.12, -size * 0.12, w, w, rise(n), deck);
    slab(-size * 0.12, -size * 0.12, w, w, rise(n));
    kit.stand(null);
  };

  /** Telhado de telha em vez de laje. */
  const pitched = () => {
    if (skin === 'apt' && isBrick(wall)) wall = 0xefe2ca;
    const top = rise(n);
    body(0, 0, size * 1.004, size, top);
    at(kit.gable, 0, top, 0, size + 0.1, 0.3, size + 0.1, pick(TILES, luck(1)));
    at(kit.ends, 0, top, 0, size, 0.3 * (size / (size + 0.1) - 0.05), size, wall);
    box(-size * 0.22, top + 0.24, -size * 0.14, 0.08, 0.2, 0.08, 0x8c5244);
  };

  type Form = readonly [number, () => unknown];
  const forms: readonly Form[] = office
    ? n >= 9
      ? [[0.3, steps], [0.1, crown], [0.22, twin], [0.06, hotel], [0.08, turret], [0.24, plain]]
      : [[0.24, block], [0.18, twin], [0.16, turret], [0.08, hotel], [0.1, cinema], [0.24, plain]]
    : [[0.2, bay], [0.18, court], [0.18, terrace], [0.16, n > 6 ? bay : pitched], [0.12, twin], [0.16, plain]];
  let left = form;
  for (const [share, build] of forms) {
    if ((left -= share) > 0 && build !== forms[forms.length - 1][1]) continue;
    // `plain` tem medidas próprias
    if (build === plain) plain();
    else build();
    return;
  }
}
