import * as THREE from 'three';
import { CATCHMENT_RADIUS } from '@engine/economy/Economy';
import { TRACK_X } from '@engine/rail/track';
import { Obj, type Station } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { markShared } from './dispose';

/**
 * Estação de carga: um armazém só, no fundo, e dali para a frente plataformas abertas, para os trens e a carga ficarem à vista. O
 * guindaste atravessa todas as vias. Tudo em medidas a partir do meio do tile, com os trilhos ao longo de x e o fundo em -z.
 */

/**
 * Plataformas que alcançam uma indústria (a mesma área que decide a carga, em qualquer relevo), a não ser no meio de uma cidade. Conta
 * o quadro mais perto da indústria: uma estação comprida costuma ter a outra ponta longe dela.
 */
export function servesIndustry(w: World, tiles: readonly { x: number; y: number }[]) {
  let best = CATCHMENT_RADIUS.rail + 1;
  let at: { x: number; y: number } | null = null;
  for (const t of tiles) {
    for (const d of w.industries) {
      const far = Math.max(d.x - t.x, t.x - (d.x + d.w - 1), d.y - t.y, t.y - (d.y + d.h - 1));
      if (far < best) [best, at] = [far, t];
    }
  }
  return !!at && !w.towns.some((t) => Math.hypot(t.x - at!.x, t.y - at!.y) < 7);
}

const looks = new WeakMap<Station, { sign: number; freight: boolean }>();

export const platformsOf = (w: World, st: Station) => st.tiles.filter((t) => w.obj[w.idx(t.x, t.y)] === Obj.Station);

/** A estação deste quadro é de carga? A resposta é uma só para a estação inteira. */
export function isFreightStation(w: World, x: number, y: number) {
  const i = w.idx(x, y);
  const st = w.obj[i] === Obj.Station ? w.stations[w.station[i]] : undefined;
  if (!st) return servesIndustry(w, [{ x, y }]);
  let sign = w.industries.length;
  for (const t of st.tiles) sign = (sign * 31 + w.idx(t.x, t.y) * 8 + w.obj[w.idx(t.x, t.y)]) | 0;
  let look = looks.get(st);
  if (look?.sign !== sign) looks.set(st, (look = { sign, freight: servesIndustry(w, platformsOf(w, st)) }));
  return look.freight;
}

/** O trilho da plataforma corre ao longo de y (e não de x)? */
export const stationTurned = (w: World, x: number, y: number, axis: number) => axis !== 0 && w.track[w.idx(x, y)] !== 1 << TRACK_X;

/** Para onde fica o fundo (o lado do armazém): para longe da câmera na vista normal, senão o telhado taparia os trens. */
export const freightBack = (turned: boolean): [number, number] => (turned ? [-1, 0] : [0, -1]);

/** O que muda de um quadro da estação para o outro. */
export interface FreightTile {
  /** o armazém fica neste quadro (senão a plataforma do fundo continua na via de trás) */
  shed: boolean;
  /** a plataforma acaba em -x e em +x */
  ends: [boolean, boolean];
  /** há mais uma via da mesma estação para o lado da frente */
  more: boolean;
  crane: boolean;
  /** posição ao longo da plataforma, para as peças que não se repetem em todo quadro */
  step: number;
}

/** De quantos em quantos quadros há um guindaste. A ferrovia é refeita até 5 quadros além de uma obra: não passe disso. */
const CRANE_EVERY = 5;

export function freightTile(w: World, x: number, y: number): FreightTile {
  const kind = (tx: number, ty: number) => {
    if (!w.inside(tx, ty)) return '';
    const i = w.idx(tx, ty);
    if (w.obj[i] !== Obj.Station || !isFreightStation(w, tx, ty)) return '';
    return `${stationTurned(w, tx, ty, w.objData[i])} ${w.railOwner[i]} ${w.surfaceZ(tx + 0.5, ty + 0.5)}`;
  };
  const me = kind(x, y);
  const turned = stationTurned(w, x, y, w.objData[w.idx(x, y)]);
  const [bx, by] = freightBack(turned);
  // o +x do desenho
  const [ax, ay] = turned ? [0, -1] : [1, 0];
  const at = (k: number) => kind(x + ax * k, y + ay * k) === me;
  const reach = (dir: 1 | -1) => {
    let n = 0;
    while (n < CRANE_EVERY && at(dir * (n + 1))) n++;
    return n;
  };
  const [before, after] = [reach(-1), reach(1)];
  // a conta parte do mapa, e não da ponta: assim o guindaste cai na mesma coluna em todas as vias
  const step = turned ? -y : x;
  const slot = (s: number) => (((s % CRANE_EVERY) + CRANE_EVERY) % CRANE_EVERY) === 2;
  const length = before + after + 1;
  // na ponta só se não houver outro lugar
  let crane = slot(step) && !(!before && after >= CRANE_EVERY) && !(!after && before >= CRANE_EVERY);
  // plataforma curta que nenhum lugar certo alcança: no meio dela
  if (!slot(step) && length > 1 && length < CRANE_EVERY && before === length >> 1) crane = !Array.from({ length }, (_, k) => slot(step - before + k)).includes(true);
  return { shed: kind(x + bx, y + by) !== me, ends: [!before, !after], more: kind(x - bx, y - by) === me, crane: crane && length > 1, step };
}

const solid = (color: number, metal = false) => markShared(new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.45 : 0.85, metalness: metal ? 0.6 : 0 }));

const DECK = solid(0xb4aa99);
const DECK_JOINT = solid(0x948a7a);
const DECK_LIP = solid(0xd2cabb);
const DECK_SIDE = solid(0x8f8778);
const EDGE = solid(0xf0c24e);
const BRICK = solid(0xad5f47);
const BRICK_DARK = solid(0x8f4a38);
const STONE = solid(0xd9d0bf);
const ROOF = solid(0x7d8a91);
const ROOF_SEAM = solid(0x9ba7ac);
const ROOF_DARK = solid(0x59646c);
const WOOD = solid(0x7a5236);
const WOOD_LIGHT = solid(0xe4d6b8);
const STEEL = solid(0x3a4653, true);
const DARK = solid(0x2b323a);

/** Vidraças do armazém: acendem à noite com as das casas (`applyLook`). */
export const FREIGHT_GLASS = markShared(new THREE.MeshStandardMaterial({ color: 0x8fb4c4, emissive: 0xffd28a, emissiveIntensity: 0.02, roughness: 0.3, metalness: 0.1 }));

const CUBE = markShared(new THREE.BoxGeometry(1, 1, 1));

/** Corte do armazém (z, y): a parede da frente em -0,29, a cumeeira e o beiral que avança sobre a plataforma. */
const WALL = { back: -0.497, front: -0.29 };
const RIDGE = { z: -0.405, y: 0.72 };
const EAVE = { back: { z: -0.53, y: 0.572 }, front: { z: -0.15, y: 0.545 } };

/** Contorno (z, y) puxado ao longo de x. */
function extrude(points: [number, number][], length: number) {
  const s = new THREE.Shape();
  points.forEach(([z, y], k) => (k ? s.lineTo(-z, y) : s.moveTo(-z, y)));
  s.closePath();
  return markShared(new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false }).translate(0, 0, -length / 2).rotateY(Math.PI / 2));
}

/** altura do telhado (face de baixo) em cada z */
const under = (z: number) => {
  const e = z < RIDGE.z ? EAVE.back : EAVE.front;
  return RIDGE.y + ((e.y - RIDGE.y) * (z - RIDGE.z)) / (e.z - RIDGE.z);
};
const BODY = extrude([[WALL.back, 0.14], [WALL.front, 0.14], [WALL.front, under(WALL.front)], [RIDGE.z, RIDGE.y], [WALL.back, under(WALL.back)]], 1);
const THICK = 0.024;
const roofGeo = (length: number) =>
  extrude([[EAVE.back.z, EAVE.back.y], [RIDGE.z, RIDGE.y], [EAVE.front.z, EAVE.front.y], [EAVE.front.z, EAVE.front.y + THICK], [RIDGE.z, RIDGE.y + THICK * 1.3], [EAVE.back.z, EAVE.back.y + THICK]], length);
const ROOF_GEO = roofGeo(1);
/** no fim do armazém o telhado passa um pouco da parede */
const ROOF_LIP = roofGeo(0.03);

/** Um quadro da estação de carga. `paint` = a tinta da companhia; `fine` recebe as miudezas, que só se desenham de perto. */
export function freightModel(t: FreightTile, paint: THREE.Material, fine?: THREE.Group): THREE.Group {
  const g = new THREE.Group();
  let into = g;
  const small = (draw: () => void) => {
    into = fine ?? g;
    draw();
    into = g;
  };
  const box = (mat: THREE.Material, size: [number, number, number], at: [number, number, number], shadow = false, turn?: [number, number, number]) => {
    const m = new THREE.Mesh(CUBE, mat);
    m.scale.set(...size);
    m.position.set(...at);
    if (turn) m.rotation.set(...turn);
    m.castShadow = shadow;
    into.add(m);
    return m;
  };
  /** barra entre dois pontos, com a espessura dada */
  const beam = (mat: THREE.Material, a: [number, number, number], b: [number, number, number], w: number, h = w, shadow = false) => {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const m = box(mat, [w, h, p.distanceTo(q)], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], shadow);
    m.lookAt(q);
    return m;
  };
  const shape = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.x = x;
    m.castShadow = true;
    into.add(m);
  };

  // plataformas: laje clara sobre a mureta, com a faixa de segurança
  for (const s of [-1, 1]) {
    box(DECK_SIDE, [1, 0.122, 0.31], [0, 0.061, s * 0.345], true);
    box(DECK, [1, 0.018, 0.28], [0, 0.131, s * 0.36]);
    box(DECK_LIP, [1, 0.022, 0.045], [0, 0.131, s * 0.1975], true);
    small(() => {
      box(EDGE, [1, 0.003, 0.018], [0, 0.1412, s * 0.236]);
      // juntas da laje
      if (s > 0 || !t.shed) for (const x of [-0.25, 0.25]) box(DECK_JOINT, [0.009, 0.002, 0.255], [x, 0.1405, s * 0.3725]);
      // entre duas vias, a emenda das duas lajes
      if (s > 0 && t.more) box(DECK_JOINT, [1, 0.002, 0.009], [0, 0.1405, 0.4955]);
    });
  }

  if (t.shed) shed(t);
  if (t.crane) crane(t);
  return g;

  function shed({ ends, step }: FreightTile) {
    shape(BODY, BRICK);
    shape(ROOF_GEO, ROOF);
    box(STONE, [1.004, 0.05, 0.225], [0, 0.163, -0.392]);

    // cada junta do telhado, nas duas águas
    small(() => {
      for (let k = 0; k < 6; k++) {
        const x = (k + 0.5) / 6 - 0.5;
        beam(ROOF_SEAM, [x, RIDGE.y + THICK * 1.4, RIDGE.z], [x, EAVE.front.y + THICK, EAVE.front.z], 0.012, 0.014);
        beam(ROOF_SEAM, [x, RIDGE.y + THICK * 1.4, RIDGE.z], [x, EAVE.back.y + THICK, EAVE.back.z], 0.012, 0.014);
      }
    });
    // lanternim: a abertura de ventilação em cima da cumeeira
    box(DARK, [0.56, 0.05, 0.062], [0, 0.762, RIDGE.z]);
    box(ROOF_DARK, [0.62, 0.016, 0.105], [0, 0.794, RIDGE.z], true);
    // testeira do beiral na cor da companhia
    box(paint, [1.002, 0.036, 0.018], [0, EAVE.front.y + 0.006, EAVE.front.z + 0.006]);

    // pilares de tijolo entre um quadro e outro, com a mão francesa que segura o beiral
    for (const x of ends[1] ? [-0.5, 0.5] : [-0.5]) {
      const px = x + (x < 0 && ends[0] ? 0.03 : x > 0 ? -0.03 : 0);
      box(BRICK_DARK, [0.06, 0.4, 0.024], [px, 0.36, WALL.front + 0.01]);
      box(BRICK_DARK, [0.06, 0.4, 0.016], [px, 0.36, WALL.back - 0.004]);
      small(() => beam(WOOD, [px, 0.4, WALL.front + 0.02], [px, 0.545, EAVE.front.z - 0.03], 0.018));
    }
    // portão de correr em madeira, com o trilho dele e o X das tábuas
    const front = WALL.front + 0.008;
    box(WOOD, [0.36, 0.27, 0.016], [0, 0.275, front]);
    small(() => {
      box(STEEL, [0.42, 0.012, 0.012], [0, 0.424, front + 0.006]);
      for (const x of [-0.17, 0, 0.17]) box(WOOD_LIGHT, [0.016, 0.27, 0.008], [x, 0.275, front + 0.01]);
      for (const y of [0.15, 0.402]) box(WOOD_LIGHT, [0.36, 0.016, 0.008], [0, y, front + 0.01]);
      for (const x of [-0.085, 0.085]) box(WOOD_LIGHT, [0.012, 0.29, 0.006], [x, 0.276, front + 0.009], false, [0, 0, x < 0 ? -0.57 : 0.57]);
    });
    // janelas altas na frente e atrás
    const pane = (x: number, z: number, wide: number) => {
      box(STONE, [wide + 0.024, 0.114, 0.01], [x, 0.4, z]);
      box(FREIGHT_GLASS, [wide, 0.09, 0.012], [x, 0.4, z + (z > -0.4 ? 0.002 : -0.002)]);
      small(() => box(STONE, [0.008, 0.09, 0.014], [x, 0.4, z + (z > -0.4 ? 0.002 : -0.002)]));
    };
    for (const x of [-0.32, 0.32]) pane(x, WALL.front + 0.003, 0.12);
    for (const x of [-0.25, 0.25]) pane(x, WALL.back - 0.003, 0.2);
    // claraboia, entre duas juntas do telhado
    const pitch = (x: number, z0: number, z1: number, wide: number, mat: THREE.Material, lift: number) => beam(mat, [x, under(z0) + THICK * 1.2 + lift, z0], [x, under(z1) + THICK * 1.2 + lift, z1], wide, 0.014);
    const sky = step % 2 ? 1 / 6 : -1 / 6;
    pitch(sky, -0.355, -0.205, 0.284, STONE, 0.002);
    for (const s of [-1, 1]) pitch(sky + s * 0.068, -0.345, -0.215, 0.12, FREIGHT_GLASS, 0.007);

    ends.forEach((end, k) => {
      if (!end) return;
      const s = k ? 1 : -1;
      shape(ROOF_LIP, ROOF, s * 0.515);
      // janela redonda no oitão
      const ring = (r: number, mat: THREE.Material, out: number) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.01, 14), mat);
        m.rotation.z = Math.PI / 2;
        m.position.set(s * (0.5 + out), 0.56, RIDGE.z + 0.005);
        g.add(m);
      };
      ring(0.05, STONE, 0.001);
      ring(0.037, FREIGHT_GLASS, 0.004);
    });
  }

  /** O pedaço do guindaste que passa sobre este quadro. */
  function crane({ shed: wall, more }: FreightTile) {
    const top = 0.86;
    const z0 = wall ? -0.27 : -0.5;
    const z1 = more ? 0.5 : 0.46;
    for (const x of [-0.065, 0.065]) {
      box(paint, [0.03, 0.022, z1 - z0], [x, top, (z0 + z1) / 2], true);
      box(paint, [0.022, 0.016, z1 - z0], [x, top - 0.09, (z0 + z1) / 2], true);
      const n = Math.round((z1 - z0) / 0.125);
      for (let k = 0; k < n; k++) {
        const [a, b] = [z0 + ((z1 - z0) * k) / n, z0 + ((z1 - z0) * (k + 1)) / n];
        beam(paint, [x, k % 2 ? top - 0.09 : top, a], [x, k % 2 ? top : top - 0.09, b], 0.012);
      }
    }
    if (wall) {
      // do lado do armazém ele se apoia no telhado, sobre uma sapata
      const foot = under(-0.27) + THICK;
      box(STEEL, [0.21, 0.03, 0.05], [0, foot + 0.012, -0.27]);
      for (const x of [-0.065, 0.065]) box(paint, [0.034, top - foot, 0.036], [x, (top + foot) / 2, -0.27], true);
    }
    if (!more) {
      // pórtico: duas pernas abertas sobre rodas
      for (const s of [-1, 1]) {
        beam(paint, [s * 0.065, top, 0.44], [s * 0.15, 0.175, 0.44], 0.034, 0.034, true);
        box(DARK, [0.05, 0.036, 0.026], [s * 0.15, 0.158, 0.44]);
      }
      box(paint, [0.34, 0.026, 0.034], [0, 0.182, 0.44], true);
      box(paint, [0.24, 0.018, 0.022], [0, 0.46, 0.44]);
      // carro com a cabine, o cabo e o gancho
      box(STEEL, [0.17, 0.034, 0.12], [0, top + 0.028, 0.02], true);
      box(STONE, [0.07, 0.07, 0.075], [0.125, top - 0.05, 0.02], true);
      box(FREIGHT_GLASS, [0.072, 0.036, 0.077], [0.126, top - 0.045, 0.02]);
      box(DARK, [0.008, 0.2, 0.008], [0, top - 0.09, 0.02]);
      box(EDGE, [0.05, 0.04, 0.03], [0, top - 0.2, 0.02], true);
    }
  }
}
