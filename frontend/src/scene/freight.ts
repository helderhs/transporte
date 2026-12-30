import * as THREE from 'three';
import { CATCHMENT_RADIUS } from '@engine/economy/Economy';
import { TRACK_X } from '@engine/rail/track';
import { Obj, type Station } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { CONTACT_STRIP, contactStrip, joinStrips } from './contact';
import { markShared } from './dispose';

/**
 * Estação de carga: um armazém só, no fundo, e dali para a frente plataformas abertas, para os trens e a carga ficarem à vista. Os
 * guindastes, que se mexem, estão em `cranes.ts`; aqui ficam só os trilhos deles. Tudo em medidas a partir do meio do tile, com os trilhos ao longo de x e o fundo em -z.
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
  /** tem o caminho dos guindastes (a plataforma tem mais de um quadro) */
  crane: boolean;
  /** posição ao longo da plataforma, para as peças que não se repetem em todo quadro */
  step: number;
}

/** Quadros com o mesmo valor formam uma estação de carga só, lado a lado ou em fila ('' = não é de carga). */
function kind(w: World, x: number, y: number) {
  if (!w.inside(x, y)) return '';
  const i = w.idx(x, y);
  if (w.obj[i] !== Obj.Station || !isFreightStation(w, x, y)) return '';
  return `${stationTurned(w, x, y, w.objData[i])} ${w.railOwner[i]} ${w.surfaceZ(x + 0.5, y + 0.5)}`;
}

export function freightTile(w: World, x: number, y: number): FreightTile {
  const me = kind(w, x, y);
  const turned = stationTurned(w, x, y, w.objData[w.idx(x, y)]);
  const [bx, by] = freightBack(turned);
  // o +x do desenho
  const [ax, ay] = turned ? [0, -1] : [1, 0];
  const [before, after] = [-1, 1].map((k) => kind(w, x + ax * k, y + ay * k) === me);
  return { shed: kind(w, x + bx, y + by) !== me, ends: [!before, !after], more: kind(w, x - bx, y - by) === me, crane: before || after, step: turned ? -y : x };
}

/** Trecho de plataforma que um guindaste percorre inteiro: do armazém à última via, com o mesmo número de vias de ponta a ponta. */
export interface CraneRun {
  turned: boolean;
  owner: number;
  /** altura do chão, em níveis */
  base: number;
  /** a via do armazém (o y do tile, ou o x na estação virada) e quantas vias há dali para a frente */
  row: number;
  rows: number;
  /** quadros da ponta à ponta, contados por `FreightTile.step` */
  from: number;
  to: number;
}

export function craneRuns(w: World, st: Station): CraneRun[] {
  const lanes = new Map<string, { run: CraneRun; steps: number[] }>();
  for (const { x, y } of platformsOf(w, st)) {
    if (!isFreightStation(w, x, y) || !freightTile(w, x, y).shed) continue;
    const i = w.idx(x, y);
    const turned = stationTurned(w, x, y, w.objData[i]);
    const [bx, by] = freightBack(turned);
    const me = kind(w, x, y);
    let rows = 1;
    while (kind(w, x - bx * rows, y - by * rows) === me) rows++;
    const row = turned ? x : y;
    const key = `${me} ${row} ${rows}`;
    let lane = lanes.get(key);
    if (!lane) lanes.set(key, (lane = { run: { turned, owner: w.railOwner[i], base: w.surfaceZ(x + 0.5, y + 0.5), row, rows, from: 0, to: 0 }, steps: [] }));
    lane.steps.push(turned ? -y : x);
  }
  const out: CraneRun[] = [];
  for (const { run, steps } of lanes.values()) {
    steps.sort((a, b) => a - b);
    let from = 0;
    for (let k = 1; k <= steps.length; k++) {
      if (steps[k] === steps[k - 1] + 1) continue;
      if (k - from > 1) out.push({ ...run, from: steps[from], to: steps[k - 1] });
      from = k;
    }
  }
  return out;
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

/** Caminho dos guindastes: o trilho na borda da última plataforma (z) e a viga em cima do beiral (z e topo); e a altura das vigas dele. */
export const RAIL_Z = 0.45;
export const RUNWAY = { z: -0.175, y: under(-0.175) + THICK + 0.024 };
export const CRANE_TOP = 0.86;

const roofGeo = (length: number) =>
  extrude([[EAVE.back.z, EAVE.back.y], [RIDGE.z, RIDGE.y], [EAVE.front.z, EAVE.front.y], [EAVE.front.z, EAVE.front.y + THICK], [RIDGE.z, RIDGE.y + THICK * 1.3], [EAVE.back.z, EAVE.back.y + THICK]], length);
const ROOF_GEO = roofGeo(1);
/** no fim do armazém o telhado passa um pouco da parede */
const ROOF_LIP = roofGeo(0.03);

/** As sombras de contato de um quadro (ver `contact.ts`), guardadas por combinação de peças. */
const shades = new Map<string, THREE.BufferGeometry>();
function shadeOf({ shed, ends }: FreightTile) {
  const key = [shed, ...ends].join();
  let g = shades.get(key);
  if (g) return g;
  const list: THREE.BufferGeometry[] = [];
  const along = (y: number, z: number, out: [number, number, number], from = 0, half = 0.5, x = 0) => list.push(contactStrip([x - half, y, z], [x + half, y, z], out, from));
  // embaixo da beirada das plataformas, na mureta e no chão da via
  for (const s of [-1, 1]) {
    along(0.121, s * 0.1885, [0, -0.09, 0]);
    along(0.007, s * 0.1885, [0, 0, -s * 0.1]);
  }
  if (shed) {
    // pé do armazém e o fundo do beiral
    along(0.1434, -0.279, [0, 0, 0.15]);
    along(0.638, -0.2884, [0, -0.2, 0]);
    // dos dois lados de cada pilar e em volta do portão
    const wall = -0.2884;
    const upright = (x: number, out: number, y0: number, y1: number, from: number) => list.push(contactStrip([x, y0, wall], [x, y1, wall], [out, 0, 0], from));
    upright(ends[0] ? -0.44 : -0.47, 0.06, 0.188, 0.56, 0.2);
    upright(ends[1] ? 0.44 : 0.47, -0.06, 0.188, 0.56, 0.2);
    for (const s of [-1, 1]) upright(s * 0.18, s * 0.04, 0.188, 0.41, 0.2);
    along(0.189, wall, [0, 0.05, 0], 0.3);
    along(0.41, wall, [0, 0.03, 0], 0.2, 0.18);
    // em volta do lanternim, nas duas águas
    for (const [z, slope, s] of [[RIDGE.z + 0.031, EAVE.front, 1], [RIDGE.z - 0.031, EAVE.back, -1]] as const) {
      const drop = (RIDGE.y + THICK * 1.3 - slope.y - THICK) / Math.abs(slope.z - RIDGE.z);
      along(RIDGE.y + THICK * 1.3 - drop * 0.031 + 0.004, z, [0, -drop * 0.06, s * 0.06], 0.1, 0.29);
    }
  }
  shades.set(key, (g = joinStrips(list)));
  return g;
}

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
    m.castShadow = mat !== CONTACT_STRIP;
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
  if (t.crane) {
    if (!t.more) box(STEEL, [1, 0.008, 0.014], [0, 0.144, RAIL_Z]);
    if (t.shed) {
      box(STEEL, [1, 0.022, 0.026], [0, RUNWAY.y - 0.011, RUNWAY.z]);
      small(() => {
        for (const x of [-0.42, 0, 0.42]) box(STEEL, [0.03, 0.03, 0.05], [x, RUNWAY.y - 0.032, RUNWAY.z]);
      });
    }
  }
  small(() => shape(shadeOf(t), CONTACT_STRIP));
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
}
