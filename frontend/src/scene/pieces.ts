import * as THREE from 'three';
import { CONTACT_STRIP } from './contact';
import { markShared } from './dispose';

/** Peças e cores das construções das companhias (estações, depósitos, terminais). O `bakeMeshes` junta tudo depois. */
export const solid = (color: number, metal = false) => markShared(new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.45 : 0.85, metalness: metal ? 0.6 : 0 }));

export const DECK = solid(0xb4aa99);
export const DECK_JOINT = solid(0x948a7a);
export const DECK_LIP = solid(0xd2cabb);
export const DECK_SIDE = solid(0x8f8778);
export const EDGE = solid(0xf0c24e);
export const BRICK = solid(0xad5f47);
export const BRICK_DARK = solid(0x8f4a38);
export const STONE = solid(0xd9d0bf);
export const PLASTER = solid(0xe6dbc4);
export const ROOF = solid(0x7d8a91);
export const ROOF_SEAM = solid(0x9ba7ac);
export const ROOF_DARK = solid(0x59646c);
export const WOOD = solid(0x7a5236);
export const WOOD_LIGHT = solid(0xe4d6b8);
export const STEEL = solid(0x3a4653, true);
export const DARK = solid(0x2b323a);
/** o fundo escuro de um portão aberto */
export const HOLLOW = solid(0x0d1013);

/** Vidraças: acendem à noite com as das casas (`applyLook`). */
export const PANE_GLASS = markShared(new THREE.MeshStandardMaterial({ color: 0x8fb4c4, emissive: 0xffd28a, emissiveIntensity: 0.02, roughness: 0.3, metalness: 0.1 }));

export const CUBE = markShared(new THREE.BoxGeometry(1, 1, 1));

export type P3 = [number, number, number];

/** Contorno (z, y) puxado ao longo de x, centrado na origem. `hole` = um vão aberto nele. */
export function extrude(points: [number, number][], length: number, hole?: [number, number][]) {
  const trace = <T extends THREE.Path>(path: T, list: [number, number][]) => {
    list.forEach(([z, y], k) => (k ? path.lineTo(-z, y) : path.moveTo(-z, y)));
    path.closePath();
    return path;
  };
  const s = trace(new THREE.Shape(), points);
  if (hole) s.holes.push(trace(new THREE.Path(), hole));
  return markShared(new THREE.ExtrudeGeometry(s, { depth: length, bevelEnabled: false }).translate(0, 0, -length / 2).rotateY(Math.PI / 2));
}

/** Pontos (z, y) de um arco de `from` a `to` (radianos), com `n` lados. */
export const arc = (z: number, y: number, rz: number, ry: number, from: number, to: number, n: number) =>
  Array.from({ length: n + 1 }, (_, k): [number, number] => {
    const a = from + ((to - from) * k) / n;
    return [z + Math.cos(a) * rz, y + Math.sin(a) * ry];
  });

/** Monta peças dentro de `g`; o que é desenhado em `small` vai para `fine`, que só aparece de perto (sem ele, vai junto). */
export function pieceKit(g: THREE.Group, fine?: THREE.Group) {
  let into = g;
  const small = (draw: () => void) => {
    into = fine ?? g;
    draw();
    into = g;
  };
  const box = (mat: THREE.Material, size: P3, at: P3, shadow = false, turn?: P3) => {
    const m = new THREE.Mesh(CUBE, mat);
    m.scale.set(...size);
    m.position.set(...at);
    if (turn) m.rotation.set(...turn);
    m.castShadow = shadow;
    into.add(m);
    return m;
  };
  /** barra entre dois pontos, com a espessura dada */
  const beam = (mat: THREE.Material, a: P3, b: P3, w: number, h = w, shadow = false) => {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const m = box(mat, [w, h, p.distanceTo(q)], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], shadow);
    m.lookAt(q);
    return m;
  };
  const shape = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = mat !== CONTACT_STRIP;
    into.add(m);
    return m;
  };
  /** cilindro de pé; `turn` deita */
  const drum = (mat: THREE.Material, r: number, h: number, at: P3, sides = 10, turn?: P3, top = r) => {
    const m = shape(new THREE.CylinderGeometry(top, r, h, sides), mat, ...at);
    if (turn) m.rotation.set(...turn);
    m.castShadow = h > 0.05;
    return m;
  };
  return { small, box, beam, shape, drum };
}

/** Fiadas de pedra por tile: o que multiplica a textura dos muros, para o bloco ter o mesmo tamanho em toda construção. */
const STONE_SCALE = 1.9;

/**
 * Casca que passa por vários contornos com o mesmo número de pontos (um pilar que afina, uma viga que engrossa). `top` fecha o último
 * contorno. As faces ficam sempre para fora, na ordem que vierem os pontos, e a textura sai na medida do mapa.
 */
export function skin(rings: P3[][], { top = false, inside = false, open = false } = {}) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const mid = (list: P3[]) => list.reduce((a, p) => a.add(new THREE.Vector3(...p)), new THREE.Vector3()).divideScalar(list.length);
  const [ab, ac, n, c] = [0, 0, 0, 0].map(() => new THREE.Vector3());
  /** face plana, virada para longe de `from` */
  const face = (pts: P3[], from: THREE.Vector3, at: [number, number][]) => {
    n.set(0, 0, 0);
    for (let k = 1; k < pts.length - 1; k++) {
      ab.set(...pts[k]).sub(c.set(...pts[0]));
      ac.set(...pts[k + 1]).sub(c);
      n.add(ab.cross(ac));
    }
    if (n.lengthSq() < 1e-14) return;
    n.normalize();
    const flip = n.dot(mid(pts).sub(from)) < 0 !== inside;
    if (flip) n.negate();
    for (let k = 1; k < pts.length - 1; k++) {
      for (const i of flip ? [0, k + 1, k] : [0, k, k + 1]) {
        pos.push(...pts[i]);
        nor.push(n.x, n.y, n.z);
        uv.push(at[i][0] * STONE_SCALE, at[i][1] * STONE_SCALE);
      }
    }
  };
  for (let r = 0; r < rings.length - 1; r++) {
    const [a, b] = [rings[r], rings[r + 1]];
    const heart = mid([...a, ...b]);
    let walked = 0;
    for (let k = 0; k < a.length - (open ? 1 : 0); k++) {
      const j = (k + 1) % a.length;
      const step = Math.max(Math.hypot(a[j][0] - a[k][0], a[j][2] - a[k][2]), Math.hypot(b[j][0] - b[k][0], b[j][2] - b[k][2]));
      face([a[k], a[j], b[j], b[k]], heart, [[walked, a[k][1]], [walked + step, a[j][1]], [walked + step, b[j][1]], [walked, b[k][1]]]);
      walked += step;
    }
  }
  if (top) face(rings.at(-1)!, mid(rings.at(-2)!), rings.at(-1)!.map(([x, , z]) => [x, z]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

/** Uma construção montada na origem, com o que não é malha dela: dormentes e peças que o mapa inteiro desenha de uma vez. */
export interface Built {
  group: THREE.Group;
  /** miudezas, que só se desenham de perto */
  fine: THREE.Group;
  ties: THREE.Matrix4[];
  props: Record<'post' | 'lamp' | 'glow', THREE.Matrix4[]>;
}

/** Uma construção que é só malha: `draw` devolve o grupo dela e põe as miudezas no que recebe. */
export function built(draw: (fine: THREE.Group) => THREE.Group): Built {
  const b = newBuilt();
  b.group = draw(b.fine);
  return b;
}

export const newBuilt = (): Built => ({ group: new THREE.Group(), fine: new THREE.Group(), ties: [], props: { post: [], lamp: [], glow: [] } });
