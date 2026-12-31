import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '@engine/core/rng';
import type { CargoId } from '@engine/economy/cargo';
import { OWN } from './livery';
import { patchShader } from './wind';

/** Tinta e metal usam a cor por vértice: todas as peças pintadas de um modelo viram um desenho só. */
const PAINT_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.18 });
/** A mesma tinta para quem tem dono: o vértice `OWN` leva a cor daquela cópia, então a frota de todas as companhias é um desenho só. */
const OWN_PAINT_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.18 });
patchShader(OWN_PAINT_MAT, 'own-paint', (shader) => {
  shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', 'vColor = color.r < 0.0 ? instanceColor : color;');
});
const METAL_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.7 });
/** Faróis e lanternas: brilham sozinhos (a cor passa de 1 para o bloom pegar). */
const LIGHT_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
/** Janelas de quem leva gente: vidro escuro de dia, luz quente à noite (`emissiveIntensity` segue a luz do jogo). */
export const CABIN_MAT = new THREE.MeshStandardMaterial({ color: 0x31485f, roughness: 0.12, metalness: 0.7, emissive: 0xffb95e, emissiveIntensity: 0 });

/** Luz dos faróis: soma na imagem, e a cor de cada vértice diz quanto. `opacity` é a força geral. */
export const HEADLIGHT_BEAM_MAT = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  fog: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
});
// some colado na câmera: de dentro da cabine o facho do próprio trem viraria uma cortina na frente da tela
HEADLIGHT_BEAM_MAT.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vNear;').replace('#include <project_vertex>', '#include <project_vertex>\nvNear = -mvPosition.z;');
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vNear;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= smoothstep(0.3, 1.3, vNear);');
};

const MATS = { paint: PAINT_MAT, metal: METAL_MAT, light: LIGHT_MAT, cabin: CABIN_MAT, beam: HEADLIGHT_BEAM_MAT };
type Slot = keyof typeof MATS;

const HEAD = new THREE.Color(2.7, 2.1, 1.1);
const TAIL = new THREE.Color(2.2, 0.17, 0.12);
const GLASS = 0x35536f;
const IRON = 0x23272f;
const STEEL = 0x8f98a3;
const GOLD = 0xe2bc52;

/** Um par de rodas no eixo x do veículo. `r` = raio; `half` = distância do centro até cada roda. */
interface Axle {
  x: number;
  r: number;
  half: number;
  /** motriz: roda raiada vermelha de locomotiva a vapor */
  driver?: boolean;
  /** altura do ponto em que a roda toca o chão ou o trilho */
  ground: number;
}

export interface VehicleModel {
  parts: { geo: THREE.BufferGeometry; mat: THREE.Material; castShadow: boolean; tint?: boolean }[];
  axles: Axle[];
  /** biela: liga as motrizes e gira com elas */
  rod?: { x: number; len: number; y: number; crank: number; r: number };
}

/** Grade nx × ny colorida ponto a ponto por `at(u, v)` → [x, y, z, brilho]. */
function lightGrid(nx: number, ny: number, at: (u: number, v: number) => [number, number, number, number]) {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const [x, y, z, k] = at(i / nx, j / ny);
      pos.push(x, y, z);
      col.push(k, k * 0.8, k * 0.46);
      const n = j * (nx + 1) + i;
      if (i < nx && j < ny) idx.push(n, n + 1, n + nx + 2, n, n + nx + 2, n + nx + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Mancha de luz no chão, à frente do veículo: abre e some com a distância. */
const POOL_GEO = lightGrid(9, 8, (u, v) => {
  const side = v * 2 - 1;
  const fade = Math.min(1, u * 5) * (1 - u) ** 1.4;
  return [u, 0, side * (0.09 + u * 0.4), fade * (1 - side * side) ** 2];
});

/** Facho no ar: cones um dentro do outro, cada vez mais fracos, para não ter borda. */
const BEAM_GEO = mergeGeometries(
  [0.04, 0.08, 0.125, 0.175].map((r) =>
    lightGrid(4, 10, (u, v) => {
      const a = v * Math.PI * 2;
      const w = 0.014 + r * u;
      return [u * 0.85, Math.cos(a) * w - u * 0.1, Math.sin(a) * w, 0.16 * (1 - u) ** 2];
    }),
  ),
);

type Color = number | THREE.Color;
type V3 = [number, number, number];
/** Contorno de uma seção transversal: pontos (z, y) em volta do corpo. */
type Profile = [number, number][];

/** Corpo com cantos do teto chanfrados: meia largura, base, topo e o tamanho do chanfro. */
const shell = (hw: number, y0: number, y1: number, bevel: number): Profile => [
  [-hw, y0],
  [-hw, y1 - bevel],
  [-hw + bevel * 0.32, y1 - bevel * 0.36],
  [-hw + bevel, y1],
  [hw - bevel, y1],
  [hw - bevel * 0.32, y1 - bevel * 0.36],
  [hw, y1 - bevel],
  [hw, y0],
];

/** Teto em arco, da largura `hw`, entre as alturas y0 e y1. */
const arch = (hw: number, y0: number, y1: number): Profile =>
  Array.from({ length: 7 }, (_, k): [number, number] => {
    const a = Math.PI * (1 - k / 6);
    return [Math.cos(a) * hw, y0 + Math.sin(a) ** 0.8 * (y1 - y0)];
  });

/** Junta as peças de um modelo por material. Frente do veículo = +x. */
class Kit {
  private geos: Record<Slot, THREE.BufferGeometry[]> = { paint: [], metal: [], light: [], cabin: [], beam: [] };
  readonly axles: Axle[] = [];
  rod?: VehicleModel['rod'];
  /** tem peça pintada na cor da companhia */
  private owned = false;

  add(slot: Slot, geo: THREE.BufferGeometry, color: Color) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute('uv');
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    if (c === OWN) this.owned = true;
    const col = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.geos[slot].push(g);
  }

  box(slot: Slot, color: Color, [w, h, d]: V3, [x, y, z]: V3, tilt = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (tilt) g.rotateZ(tilt);
    this.add(slot, g.translate(x, y, z), color);
  }

  /** A mesma caixa dos dois lados do veículo. */
  sides(slot: Slot, color: Color, size: V3, [x, y, z]: V3, tilt = 0) {
    for (const s of [-1, 1]) this.box(slot, color, size, [x, y, z * s], tilt);
  }

  /** Cilindro (ou cone) ao longo de um eixo; `r1` é o raio do lado positivo. */
  cyl(slot: Slot, color: Color, r0: number, r1: number, len: number, [x, y, z]: V3, axis: 'x' | 'y' | 'z' = 'y', seg = 12) {
    const g = new THREE.CylinderGeometry(r1, r0, len, seg);
    if (axis === 'x') g.rotateZ(-Math.PI / 2);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    this.add(slot, g.translate(x, y, z), color);
  }

  ball(slot: Slot, color: Color, [rx, ry, rz]: V3, [x, y, z]: V3) {
    this.add(slot, new THREE.SphereGeometry(1, 10, 8).scale(rx, ry, rz).translate(x, y, z), color);
  }

  /** Corpo que passa por várias seções ao longo do comprimento: carrocerias, narizes, tetos. */
  loft(slot: Slot, color: Color, secs: { x: number; p: Profile }[]) {
    const pos: number[] = [];
    const mid = (p: Profile) => p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
    const tri = (a: V3, b: V3, c: V3, out: V3) => {
      // a face olha para longe de `out` (um ponto de dentro), qualquer que seja a ordem do contorno
      const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
      const flip = n.x * (a[0] - out[0]) + n.y * (a[1] - out[1]) + n.z * (a[2] - out[2]) < 0;
      pos.push(...a, ...(flip ? c : b), ...(flip ? b : c));
    };
    for (let k = 0; k + 1 < secs.length; k++) {
      const [A, B] = [secs[k], secs[k + 1]];
      const [ma, mb] = [mid(A.p), mid(B.p)];
      const inside: V3 = [(A.x + B.x) / 2, (ma[1] + mb[1]) / 2, (ma[0] + mb[0]) / 2];
      for (let i = 0; i < A.p.length; i++) {
        const j = (i + 1) % A.p.length;
        const a: V3 = [A.x, A.p[i][1], A.p[i][0]];
        const b: V3 = [A.x, A.p[j][1], A.p[j][0]];
        const c: V3 = [B.x, B.p[j][1], B.p[j][0]];
        const d: V3 = [B.x, B.p[i][1], B.p[i][0]];
        tri(a, b, c, inside);
        tri(a, c, d, inside);
      }
    }
    for (const [end, other] of [[secs[0], secs[1]], [secs[secs.length - 1], secs[secs.length - 2]]]) {
      const m = mid(end.p);
      const v = (q: [number, number]): V3 => [end.x, q[1], q[0]];
      for (let i = 1; i + 1 < end.p.length; i++) tri(v(end.p[0]), v(end.p[i]), v(end.p[i + 1]), [other.x, m[1], m[0]]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    this.add(slot, g, color);
  }

  /** Corpo reto de x0 a x1. */
  bar(slot: Slot, color: Color, x0: number, x1: number, p: Profile) {
    this.loft(slot, color, [{ x: x0, p }, { x: x1, p }]);
  }

  /** Farol aceso: a mancha no chão (altura `ground`, alcance `reach`) e, nos trens, o facho saindo da altura `y`. */
  headlight(x: number, ground: number, reach: number, y?: number) {
    this.geos.beam.push(POOL_GEO.clone().scale(reach, 1, reach).translate(x, ground, 0));
    if (y !== undefined) this.geos.beam.push(BEAM_GEO.clone().translate(x, y, 0));
  }

  build(): VehicleModel {
    const parts: VehicleModel['parts'] = [];
    for (const slot of Object.keys(MATS) as Slot[]) {
      const tint = slot === 'paint' && this.owned;
      if (this.geos[slot].length) parts.push({ geo: mergeGeometries(this.geos[slot]), mat: tint ? OWN_PAINT_MAT : MATS[slot], castShadow: slot === 'paint', tint });
    }
    return { parts, axles: this.axles, rod: this.rod };
  }
}

/** onde a roda encosta no boleto e no asfalto, na altura do modelo */
const RAIL_Y = 0.047;
const ROAD_Y = 0.025;
const GAUGE = 0.094;

const railAxles = (k: Kit, xs: number[], r = 0.036, driver = false) => {
  for (const x of xs) k.axles.push({ x, r, half: GAUGE, driver, ground: RAIL_Y });
};

/** Dois truques com molas, estrado e engates: a parte de baixo de todo vagão. */
function underframe(k: Kit, half = 0.262) {
  k.box('paint', IRON, [half * 2, 0.03, 0.17], [0, 0.128, 0]);
  for (const x of [-0.13, 0.13]) {
    k.sides('metal', 0x343a44, [0.14, 0.024, 0.016], [x * 1.3, 0.092, 0.108]);
    k.sides('metal', 0x50565f, [0.03, 0.03, 0.014], [x * 1.3, 0.09, 0.116]);
    railAxles(k, [x * 1.3 - 0.045, x * 1.3 + 0.045]);
  }
  for (const s of [-1, 1]) k.box('metal', 0x3d434c, [0.03, 0.024, 0.024], [s * (half + 0.012), 0.118, 0]);
}

/** Vidros iguais em fila, dos dois lados. */
function windowRow(k: Kit, slot: Slot, xs: number[], y: number, w: number, h: number, z: number) {
  for (const x of xs) k.sides(slot, GLASS, [w, h, 0.004], [x, y, z]);
}

const row = (n: number, from: number, to: number) => Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));

function steam(k: Kit, big: boolean) {
  const paint = big ? 0x262d37 : 0x2b6f4a;
  const r = big ? 0.092 : 0.082;
  const yc = big ? 0.262 : 0.248;
  // estrado com o friso vermelho e a frente
  k.box('paint', IRON, [0.53, 0.016, 0.224], [0, 0.148, 0]);
  k.sides('paint', 0xb93a2e, [0.53, 0.018, 0.006], [0, 0.138, 0.112]);
  k.box('paint', 0xb93a2e, [0.022, 0.05, 0.228], [0.272, 0.124, 0]);
  for (const z of [-0.07, 0.07]) k.cyl('metal', STEEL, 0.015, 0.018, 0.022, [0.29, 0.124, z], 'x', 8);
  k.loft('paint', 0x9c3228, [
    { x: 0.276, p: [[-0.09, 0.055], [-0.09, 0.1], [0.09, 0.1], [0.09, 0.055]] },
    { x: 0.318, p: [[-0.03, 0.055], [-0.03, 0.064], [0.03, 0.064], [0.03, 0.055]] },
  ]);
  // caldeira com cintas, caixa de fumaça e a porta da frente
  k.cyl('paint', paint, r, r, 0.27, [0.03, yc, 0], 'x', 16);
  for (const x of [-0.07, 0.01, 0.09]) k.cyl('metal', big ? STEEL : GOLD, r + 0.0025, r + 0.0025, 0.007, [x, yc, 0], 'x', 16);
  k.cyl('paint', 0x17191d, r + 0.004, r + 0.004, 0.1, [0.205, yc, 0], 'x', 16);
  k.cyl('paint', 0x2b2f36, r * 0.86, r * 0.74, 0.014, [0.262, yc, 0], 'x', 16);
  k.cyl('metal', GOLD, 0.012, 0.012, 0.01, [0.272, yc, 0], 'x', 8);
  // chaminé com coroa, domo e areeiro
  k.cyl('paint', 0x17191d, 0.03, 0.026, 0.085, [0.205, yc + r + 0.03, 0], 'y', 12);
  k.cyl('paint', 0x17191d, 0.028, 0.038, 0.022, [0.205, yc + r + 0.08, 0], 'y', 12);
  k.cyl('metal', GOLD, 0.034, 0.034, 0.03, [0.085, yc + r - 0.002, 0], 'y', 12);
  k.ball('metal', GOLD, [0.034, 0.026, 0.034], [0.085, yc + r + 0.013, 0]);
  k.cyl('paint', paint, 0.028, 0.024, 0.035, [0.0, yc + r + 0.008, 0], 'y', 10);
  // farol no alto da caixa de fumaça
  k.cyl('metal', 0x3a3f47, 0.026, 0.026, 0.03, [0.248, yc + r + 0.02, 0], 'x', 10);
  k.cyl('light', HEAD, 0.021, 0.021, 0.004, [0.265, yc + r + 0.02, 0], 'x', 10);
  // cabine, com a janela do maquinista e o teto em arco
  k.box('paint', paint, [0.115, big ? 0.21 : 0.2, 0.216], [-0.137, 0.156 + (big ? 0.105 : 0.1), 0]);
  windowRow(k, 'cabin', [-0.16, -0.112], 0.308, 0.036, 0.052, 0.109);
  k.sides('cabin', GLASS, [0.004, 0.04, 0.05], [-0.0785, 0.33, 0.076]);
  k.bar('paint', 0x1b1f25, -0.212, -0.062, arch(0.124, big ? 0.364 : 0.354, big ? 0.41 : 0.398));
  k.sides('metal', GOLD, [0.09, 0.006, 0.004], [-0.137, 0.262, 0.109]);
  // carvoeira
  k.box('paint', paint, [0.07, 0.105, 0.206], [-0.233, 0.208, 0]);
  heap(k, 0x1d1c1c, [-0.262, -0.204], 0.094, 0.255, 0.05, 3);
  k.box('light', TAIL, [0.004, 0.018, 0.018], [-0.27, 0.2, 0.07]);
  // cilindros, hastes e as rodas
  k.sides('metal', big ? 0x3b424c : 0x2f353d, [0.075, 0.05, 0.036], [0.2, 0.112, 0.112]);
  k.sides('metal', 0xb8c0c8, [0.1, 0.008, 0.008], [0.12, 0.112, 0.122]);
  const drive = big ? 0.057 : 0.05;
  const xs = big ? [-0.12, 0, 0.12] : [-0.11, 0.005, 0.12];
  railAxles(k, xs, drive, true);
  railAxles(k, big ? [0.19, 0.25, -0.22] : [0.225, -0.215], 0.029);
  k.rod = { x: xs[1], len: xs[2] - xs[0] + 0.03, y: RAIL_Y + drive, crank: drive * 0.45, r: drive };
  if (big) {
    // defletores de fumaça
    k.sides('paint', 0x1b2028, [0.1, 0.12, 0.006], [0.2, 0.26, 0.114]);
  }
  k.headlight(0.29, 0.056, 1.5, yc + r + 0.02);
}

/** Diesel de capô: frente curta, cabine alta, capô comprido com venezianas e corrimão. */
function hoodDiesel(k: Kit) {
  const red = 0xc73830;
  const cream = 0xf4eee2;
  underframe(k, 0.268);
  k.box('paint', IRON, [0.17, 0.05, 0.15], [0, 0.088, 0]);
  k.box('paint', red, [0.54, 0.03, 0.228], [0, 0.155, 0]);
  k.sides('paint', cream, [0.54, 0.01, 0.004], [0, 0.155, 0.115]);
  const hood = shell(0.078, 0.168, 0.34, 0.03);
  k.bar('paint', red, -0.262, 0.05, hood);
  k.sides('paint', cream, [0.312, 0.018, 0.003], [-0.106, 0.232, 0.0785]);
  for (const x of row(5, -0.235, -0.115)) k.sides('paint', 0x5d1f1b, [0.018, 0.05, 0.003], [x, 0.282, 0.0785]);
  k.sides('paint', 0x5d1f1b, [0.05, 0.034, 0.003], [-0.02, 0.29, 0.0785]);
  for (const x of [-0.215, -0.15]) k.cyl('metal', 0x59616b, 0.03, 0.03, 0.012, [x, 0.344, 0], 'y', 12);
  // escapamento: a fumaça sai daqui (`EXHAUST`, em smoke.ts)
  k.box('paint', 0x2a2e35, [0.056, 0.022, 0.046], [-0.04, 0.348, 0]);
  k.cyl('metal', 0x23262b, 0.017, 0.014, 0.036, [-0.04, 0.372, 0], 'y', 10);
  // cabine
  k.bar('paint', red, 0.05, 0.168, shell(0.112, 0.168, 0.382, 0.022));
  k.bar('paint', 0x8d959f, 0.04, 0.178, shell(0.118, 0.378, 0.398, 0.018));
  windowRow(k, 'cabin', [0.082, 0.136], 0.326, 0.04, 0.052, 0.113);
  for (const x of [0.17, 0.048]) for (const z of [-0.052, 0.052]) k.box('metal', GLASS, [0.004, 0.052, 0.078], [x, 0.33, z]);
  k.sides('paint', cream, [0.118, 0.018, 0.003], [0.109, 0.232, 0.113]);
  // nariz baixo
  k.bar('paint', red, 0.168, 0.264, shell(0.078, 0.168, 0.278, 0.024));
  k.box('paint', cream, [0.003, 0.03, 0.156], [0.2655, 0.232, 0]);
  for (const z of [-0.026, 0.026]) {
    k.cyl('metal', 0x3a3f47, 0.018, 0.018, 0.012, [0.268, 0.262, z], 'x', 10);
    k.cyl('light', HEAD, 0.014, 0.014, 0.004, [0.2755, 0.262, z], 'x', 10);
  }
  // corrimão dos passadiços
  for (const [x0, x1] of [[-0.255, 0.04], [0.18, 0.255]]) {
    k.sides('metal', 0xd9dde2, [x1 - x0, 0.005, 0.005], [(x0 + x1) / 2, 0.226, 0.108]);
    for (const x of row(x1 - x0 > 0.2 ? 4 : 2, x0, x1)) k.sides('metal', 0xd9dde2, [0.005, 0.06, 0.005], [x, 0.196, 0.108]);
  }
  k.sides('light', TAIL, [0.004, 0.018, 0.022], [-0.264, 0.2, 0.055]);
  k.headlight(0.29, 0.056, 1.7, 0.26);
}

/** Expresso aerodinâmica: corpo liso com nariz inclinado, faixa amarela e para-brisa em duas folhas. */
function express(k: Kit) {
  const blue = 0x22589c;
  const gold = 0xf5c04e;
  underframe(k, 0.266);
  const nose = (grow: number, y0: number, y1?: number) =>
    [
      [-0.27, 0.113, 0.384],
      [0.13, 0.113, 0.384],
      [0.175, 0.111, 0.366],
      [0.236, 0.102, 0.288],
      [0.27, 0.088, 0.248],
      [0.288, 0.066, 0.216],
    ].map(([x, hw, top]) => ({ x: x + (x > 0.2 ? grow : 0), p: y1 ? ([[-hw - grow, y0], [-hw - grow, y1], [hw + grow, y1], [hw + grow, y0]] as Profile) : shell(hw + grow, y0, top, Math.min(0.04, (top - y0) * 0.4)) }));
  k.loft('paint', blue, nose(0, 0.126));
  k.loft('paint', gold, nose(0.0022, 0.176, 0.204));
  k.loft('paint', 0xf4f4ee, nose(0.0018, 0.166, 0.172));
  k.bar('paint', 0x9aa3ae, -0.262, 0.125, arch(0.075, 0.378, 0.396));
  for (const x of [-0.19, -0.1]) k.cyl('metal', 0x59616b, 0.032, 0.032, 0.01, [x, 0.398, 0], 'y', 12);
  k.box('paint', 0x2a2e35, [0.05, 0.02, 0.1], [0.0, 0.4, 0]);
  for (const z of [-0.03, 0.03]) k.cyl('metal', 0x23262b, 0.015, 0.013, 0.03, [0, 0.415, z], 'y', 10);
  // para-brisa deitado sobre a rampa do nariz
  for (const z of [-0.042, 0.042]) k.box('metal', GLASS, [0.082, 0.006, 0.074], [0.2045, 0.3315, z], -0.905);
  windowRow(k, 'cabin', [0.128], 0.326, 0.05, 0.044, 0.114);
  for (const x of row(4, -0.21, -0.03)) k.sides('metal', 0x16365f, [0.036, 0.04, 0.003], [x, 0.31, 0.1135]);
  for (const z of [-0.052, 0.052]) k.box('light', HEAD, [0.006, 0.018, 0.028], [0.2855, 0.186, z * 0.95]);
  k.sides('light', TAIL, [0.004, 0.02, 0.026], [-0.272, 0.21, 0.08]);
  k.headlight(0.3, 0.056, 1.9, 0.19);
}

/** Carro de passageiros: laterais, teto em arco com respiros, sanfona nas pontas. `ends` = cabine nas duas pontas (automotriz). */
function coach(k: Kit, body: number, trim: number, ends = false) {
  underframe(k);
  const x1 = 0.256;
  k.bar('paint', body, -x1, x1, [[-0.113, 0.14], [-0.113, 0.342], [0.113, 0.342], [0.113, 0.14]]);
  k.bar('paint', 0x6d747d, -x1 - 0.004, x1 + 0.004, arch(0.119, 0.338, 0.392));
  k.sides('paint', trim, [x1 * 2, 0.007, 0.003], [0, 0.236, 0.114]);
  k.sides('paint', trim, [x1 * 2, 0.005, 0.003], [0, 0.332, 0.114]);
  for (const x of row(4, -0.18, 0.18)) k.box('paint', 0x565c64, [0.032, 0.014, 0.036], [x, 0.394, 0]);
  windowRow(k, 'cabin', row(6, -0.155, 0.155), 0.288, 0.042, 0.056, 0.1135);
  // portas das plataformas
  const door = new THREE.Color(body).multiplyScalar(0.62);
  for (const x of [-0.222, 0.222]) {
    k.sides('paint', door, [0.04, 0.17, 0.003], [x, 0.234, 0.114]);
    k.sides('cabin', GLASS, [0.022, 0.05, 0.003], [x, 0.288, 0.1155]);
  }
  k.sides('paint', IRON, [0.1, 0.034, 0.03], [0, 0.1, 0.085]);
  if (!ends) {
    for (const s of [-1, 1]) k.box('paint', 0x26292e, [0.02, 0.19, 0.08], [s * (x1 + 0.007), 0.24, 0]);
    return;
  }
  for (const s of [-1, 1]) {
    for (const z of [-0.054, 0.054]) k.box('metal', GLASS, [0.004, 0.064, 0.086], [s * (x1 + 0.002), 0.296, z]);
    k.box('paint', trim, [0.004, 0.026, 0.226], [s * (x1 + 0.0015), 0.196, 0]);
  }
  for (const z of [-0.07, 0.07]) {
    k.cyl('light', HEAD, 0.015, 0.015, 0.006, [x1 + 0.004, 0.196, z], 'x', 10);
    k.box('light', TAIL, [0.004, 0.018, 0.024], [-x1 - 0.004, 0.196, z]);
  }
  k.box('paint', 0x3c424a, [0.06, 0.02, 0.05], [-0.1, 0.4, 0.03]);
  k.cyl('metal', 0x23262b, 0.013, 0.012, 0.032, [-0.1, 0.415, 0.03], 'y', 10);
  k.headlight(0.27, 0.056, 1.6, 0.196);
}

function mailCar(k: Kit) {
  underframe(k);
  const red = 0xc24334;
  const cream = 0xf4eee0;
  k.bar('paint', red, -0.256, 0.256, [[-0.113, 0.14], [-0.113, 0.342], [0.113, 0.342], [0.113, 0.14]]);
  k.bar('paint', 0x6d747d, -0.26, 0.26, arch(0.119, 0.338, 0.392));
  k.sides('paint', cream, [0.512, 0.05, 0.003], [0, 0.284, 0.114]);
  for (const x of [-0.13, 0.13]) k.box('paint', 0x565c64, [0.032, 0.014, 0.036], [x, 0.394, 0]);
  // porta de correr no meio e duas janelinhas gradeadas
  k.sides('paint', 0x8e2c22, [0.13, 0.182, 0.005], [0, 0.234, 0.1155]);
  k.sides('metal', STEEL, [0.27, 0.007, 0.007], [0.03, 0.329, 0.118]);
  k.sides('metal', STEEL, [0.007, 0.03, 0.007], [-0.048, 0.226, 0.119]);
  windowRow(k, 'cabin', [-0.17, 0.17], 0.284, 0.044, 0.034, 0.1165);
  for (const s of [-1, 1]) k.box('paint', 0x26292e, [0.02, 0.19, 0.08], [s * 0.263, 0.24, 0]);
}

/** Carga a granel amontoada entre x0 e x1, com a crista irregular. */
function heap(k: Kit, color: number, [x0, x1]: [number, number], hw: number, y: number, h: number, seed: number) {
  const nx = Math.max(3, Math.round((x1 - x0) / 0.045));
  const nz = 5;
  const at = (i: number, j: number): V3 => {
    const u = i / nx;
    const v = (j / nz) * 2 - 1;
    const rim = Math.min(1, Math.min(u, 1 - u) * (nx * 0.55)) * (1 - v * v);
    return [x0 + (x1 - x0) * u, y + h * rim * (0.72 + hash2(i, j, seed) * 0.45), v * hw];
  };
  const pos: number[] = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) pos.push(...at(i, j), ...at(i, j + 1), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i + 1, j));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  k.add('paint', g, color);
}

/** Carga a granel: cor da caçamba no trem e no caminhão, e da carga. */
const BULK: Partial<Record<CargoId, { car: number; bed: number; load: number; seed: number }>> = {
  coal: { car: 0x7a614c, bed: 0x2f5a94, load: 0x232122, seed: 11 },
  iron: { car: 0x7d3f36, bed: 0x8c4636, load: 0xa8522e, seed: 13 },
  stone: { car: 0x66747f, bed: 0x66747f, load: 0xc2bcad, seed: 17 },
  grain: { car: 0xcfa845, bed: 0x3f7d4e, load: 0xf0d470, seed: 23 },
  cane: { car: 0x4c7a4a, bed: 0x4c7a4a, load: 0x93a94e, seed: 29 },
};

/** Canas atravessadas por cima do monte, com as pontas para fora. */
function caneStalks(k: Kit, x0: number, x1: number, hw: number, y: number, h: number) {
  const tones = [0xa9c055, 0x8fae48, 0xc2ca6e, 0x7f9f40];
  const n = Math.round((x1 - x0) / 0.0135);
  for (let i = 0; i < n; i++) {
    const v = hash2(i, 1, 41) * 2 - 1;
    const len = 0.1 + hash2(i, 2, 43) * 0.07;
    const g = new THREE.CylinderGeometry(0.0055, 0.0055, len, 5).rotateZ(Math.PI / 2 + (hash2(i, 3, 47) - 0.5) * 0.3).rotateY((hash2(i, 4, 53) - 0.5) * 0.7);
    k.add('paint', g.translate(x0 + 0.04 + ((x1 - x0 - 0.08) * i) / (n - 1), y + h * (1 - v * v) * 0.92 + 0.004, v * hw * 0.92), tones[i % 4]);
  }
}

/** Gôndola aberta: vazia, dá para ver o assoalho; cheia, a carga passa da borda. */
function gondola(k: Kit, cargo: CargoId, full: boolean) {
  const { car: body, load, seed } = BULK[cargo]!;
  underframe(k);
  const dark = new THREE.Color(body).multiplyScalar(0.55);
  k.box('paint', dark, [0.5, 0.012, 0.2], [0, 0.15, 0]);
  k.sides('paint', body, [0.504, 0.14, 0.01], [0, 0.214, 0.105]);
  for (const s of [-1, 1]) k.box('paint', body, [0.01, 0.14, 0.21], [s * 0.247, 0.214, 0]);
  for (const x of row(6, -0.24, 0.24)) k.sides('paint', dark, [0.012, 0.14, 0.008], [x, 0.212, 0.113]);
  k.sides('paint', new THREE.Color(body).multiplyScalar(1.15), [0.512, 0.01, 0.02], [0, 0.287, 0.107]);
  for (const s of [-1, 1]) k.box('paint', new THREE.Color(body).multiplyScalar(1.15), [0.016, 0.01, 0.21], [s * 0.248, 0.287, 0]);
  if (!full) return;
  heap(k, load, [-0.242, 0.242], 0.1, 0.266, 0.075, seed);
  if (cargo === 'cane') caneStalks(k, -0.24, 0.24, 0.1, 0.272, 0.07);
}

/** Vagão fechado: corpo, teto e faixa de cada carga. O de alimentos é frigorífico, com a máquina no teto. */
const BOXCARS: Partial<Record<CargoId, { body: number; roof: number; band?: number }>> = {
  goods: { body: 0x945234, roof: 0x5e534a },
  food: { body: 0xeef0ee, roof: 0xb9c3c9, band: 0x3b86b0 },
  coffee: { body: 0x3f6b4a, roof: 0x4a5248, band: 0xe6d3ac },
  roast: { body: 0x5f3a28, roof: 0x3f3732, band: 0xe2bc52 },
};

function boxcar(k: Kit, cargo: CargoId) {
  const { body, roof, band } = BOXCARS[cargo] ?? BOXCARS.goods!;
  underframe(k);
  const shade = (n: number) => new THREE.Color(body).multiplyScalar(n);
  k.bar('paint', body, -0.254, 0.254, [[-0.111, 0.14], [-0.111, 0.344], [0.111, 0.344], [0.111, 0.14]]);
  k.bar('paint', roof, -0.26, 0.26, [[-0.12, 0.342], [-0.118, 0.352], [0, 0.382], [0.118, 0.352], [0.12, 0.342]]);
  for (const x of [-0.245, -0.185, -0.125, 0.125, 0.185, 0.245]) k.sides('paint', shade(0.76), [0.01, 0.2, 0.007], [x, 0.242, 0.114]);
  if (band) k.sides('paint', band, [0.504, 0.024, 0.003], [0, 0.2, 0.1185]);
  k.sides('paint', shade(band ? 0.92 : 1.15), [0.15, 0.184, 0.008], [0, 0.236, 0.115]);
  k.sides('paint', shade(0.7), [0.007, 0.184, 0.004], [0, 0.236, 0.1205]);
  k.sides('metal', STEEL, [0.3, 0.008, 0.008], [0.04, 0.332, 0.119]);
  if (cargo === 'food') {
    k.box('paint', 0xd9dee1, [0.1, 0.03, 0.13], [-0.16, 0.386, 0]);
    for (const z of [-0.032, 0.032]) k.cyl('metal', 0x59616b, 0.024, 0.024, 0.006, [-0.16, 0.403, z], 'y', 12);
  } else k.box('paint', 0x8a7b68, [0.5, 0.008, 0.03], [0, 0.387, 0]);
  // escada na ponta
  for (const y of [0.18, 0.22, 0.26, 0.3]) k.sides('metal', STEEL, [0.034, 0.005, 0.005], [0.215, y, 0.121]);
}

/** Boi em pé, de lado para o rumo da viagem (`face` = para que lado olha). */
function cow(k: Kit, x: number, y: number, z: number, face: number, n: number) {
  const [coat, spot] = [[0xf4f0e8, 0x2b2826], [0x96603c, 0x7a4a2c], [0xeadfcf, 0xa3683f]][n % 3];
  k.box('paint', coat, [0.042, 0.042, 0.092], [x, y + 0.062, z]);
  k.box('paint', spot, [0.0435, 0.043, 0.032], [x, y + 0.062, z - face * 0.012]);
  for (const dz of [-0.034, 0.034]) k.box('paint', coat, [0.034, 0.044, 0.011], [x, y + 0.022, z + dz]);
  k.box('paint', spot, [0.026, 0.028, 0.03], [x, y + 0.092, z + face * 0.052]);
}

/** Vagão de gado: ripas com vãos, por onde se veem os bois. */
function stockcar(k: Kit, full: boolean) {
  underframe(k);
  const slat = 0xa8703f;
  const post = 0x7a4a2c;
  k.box('paint', 0x6d5238, [0.505, 0.012, 0.212], [0, 0.15, 0]);
  for (const y of [0.178, 0.216, 0.254, 0.292, 0.33]) {
    k.sides('paint', slat, [0.506, 0.02, 0.008], [0, y, 0.108]);
    for (const s of [-1, 1]) k.box('paint', slat, [0.008, 0.02, 0.216], [s * 0.25, y, 0]);
  }
  for (const x of row(7, -0.246, 0.246)) k.sides('paint', post, [0.014, 0.2, 0.008], [x, 0.244, 0.115]);
  k.bar('paint', 0x5d6a5a, -0.262, 0.262, [[-0.122, 0.342], [-0.118, 0.352], [0, 0.38], [0.118, 0.352], [0.122, 0.342]]);
  k.sides('metal', STEEL, [0.24, 0.007, 0.007], [0.03, 0.333, 0.12]);
  if (full) for (let i = 0; i < 6; i++) cow(k, -0.2 + i * 0.08, 0.156, i % 2 ? 0.026 : -0.026, i % 2 ? 1 : -1, i);
}

/** Tanque deitado entre x0 e x1, com as cintas, o domo e o passadiço. */
function tank(k: Kit, color: number, band: number, x0: number, x1: number, y: number, r: number) {
  const len = x1 - x0;
  const cx = (x0 + x1) / 2;
  k.cyl('paint', color, r, r, len, [cx, y, 0], 'x', 18);
  for (const [x, s] of [[x0, -1], [x1, 1]]) k.add('paint', new THREE.SphereGeometry(1, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ((-s * Math.PI) / 2).scale(r * 0.28, r, r).translate(x, y, 0), color);
  k.cyl('paint', band, r * 1.012, r * 1.012, len * 0.16, [cx, y, 0], 'x', 18);
  for (const s of [-1, 1]) k.cyl('metal', STEEL, r * 1.015, r * 1.015, 0.008, [cx + s * len * 0.34, y, 0], 'x', 18);
  k.cyl('paint', color, r * 0.36, r * 0.36, r * 0.4, [cx, y + r, 0], 'y', 12);
  k.cyl('metal', 0x59616b, r * 0.4, r * 0.36, 0.01, [cx, y + r * 1.22, 0], 'y', 12);
  k.sides('metal', 0x59616b, [len * 0.86, 0.004, 0.022], [cx, y + r * 0.93, r * 0.52]);
}

/** Petróleo cru vai em tanque preto; combustível, em prateado com faixa vermelha. */
const TANKS: Partial<Record<CargoId, [number, number]>> = { oil: [0x2b2a2e, 0xd9a63a], fuel: [0xd3d9dd, 0xc84336] };

function tanker(k: Kit, cargo: CargoId) {
  const [color, band] = TANKS[cargo] ?? TANKS.oil!;
  underframe(k);
  for (const x of [-0.16, 0.16]) k.box('paint', IRON, [0.05, 0.04, 0.16], [x, 0.158, 0]);
  tank(k, color, band, -0.225, 0.225, 0.258, 0.096);
  for (const y of [0.17, 0.205, 0.24]) k.sides('metal', STEEL, [0.034, 0.004, 0.004], [0, y, 0.108]);
  k.sides('metal', STEEL, [0.5, 0.005, 0.005], [0, 0.168, 0.112]);
}

/** Silo de cimento: costados inclinados nas pontas, tremonhas embaixo e escotilhas no teto. */
function siloCar(k: Kit) {
  const body = 0xb9bdb9;
  const dark = 0x8d9391;
  underframe(k);
  const p = (hw: number, y0: number, y1: number): Profile => shell(hw, y0, y1, 0.03);
  k.loft('paint', body, [{ x: -0.252, p: p(0.108, 0.24, 0.366) }, { x: -0.17, p: p(0.11, 0.142, 0.37) }, { x: 0.17, p: p(0.11, 0.142, 0.37) }, { x: 0.252, p: p(0.108, 0.24, 0.366) }]);
  for (const x of row(5, -0.16, 0.16)) k.sides('paint', dark, [0.01, 0.17, 0.006], [x, 0.248, 0.112]);
  k.sides('paint', 0x3f7f86, [0.32, 0.03, 0.003], [0, 0.3, 0.1115]);
  for (const x of [-0.085, 0.085]) k.loft('paint', dark, [{ x: x - 0.05, p: [[-0.03, 0.075], [-0.08, 0.146], [0.08, 0.146], [0.03, 0.075]] }, { x: x + 0.05, p: [[-0.03, 0.075], [-0.08, 0.146], [0.08, 0.146], [0.03, 0.075]] }]);
  for (const x of row(4, -0.16, 0.16)) k.cyl('metal', 0x59616b, 0.026, 0.026, 0.012, [x, 0.374, 0], 'y', 12);
  for (const s of [-1, 1]) k.box('metal', STEEL, [0.006, 0.1, 0.05], [s * 0.256, 0.19, 0.07]);
}

/** Toras empilhadas ao longo do veículo: fileiras de 5, 4 e 3, com as pontas claras. */
function logLoad(k: Kit, x: number, y: number, len: number, r: number, rows: number[]) {
  const bark = [0x7a5233, 0x8a5f3c, 0x6d4a30, 0x94683f];
  rows.forEach((n, row) => {
    for (let i = 0; i < n; i++) {
      const at: V3 = [x + (hash2(row, i, 31) - 0.5) * 0.02, y + r + row * r * 1.74, (i - (n - 1) / 2) * r * 2.02];
      const cut = len * (0.94 + hash2(i, row, 37) * 0.06);
      k.cyl('paint', bark[(row * 3 + i) % bark.length], r, r * 0.92, cut, at, 'x', 8);
      k.cyl('paint', 0xdcb581, r * 0.8, r * 0.74, cut + 0.004, at, 'x', 8);
    }
  });
}

/** Bobinas de aço em fila, deitadas de través. */
function coils(k: Kit, xs: number[], y: number, r: number, wide: number) {
  for (const x of xs) {
    k.cyl('metal', 0xaab4be, r, r, wide, [x, y + r, 0], 'z', 18);
    k.cyl('paint', 0x23272f, r * 0.4, r * 0.4, wide + 0.003, [x, y + r, 0], 'z', 10);
    k.cyl('metal', 0x59626c, r * 1.02, r * 1.02, 0.007, [x, y + r, 0], 'z', 18);
    for (const s of [-1, 1]) k.box('paint', 0x6d4a30, [0.016, r * 0.42, wide], [x + s * r * 0.82, y + r * 0.2, 0]);
  }
}

/** Plataforma: estrado baixo e fueiros de aço segurando a pilha de toras; as bobinas vão em berços. */
function flatcar(k: Kit, cargo: CargoId, loaded: boolean) {
  underframe(k);
  k.box('paint', 0x3f5a47, [0.516, 0.024, 0.224], [0, 0.152, 0]);
  k.box('paint', 0x8c6d4a, [0.5, 0.008, 0.2], [0, 0.167, 0]);
  for (const x of row(4, -0.21, 0.21)) {
    k.box('paint', 0x5b4a38, [0.022, 0.012, 0.2], [x, 0.176, 0]);
    k.sides('metal', 0x59626c, cargo === 'steel' ? [0.014, 0.05, 0.012] : [0.014, 0.17, 0.012], [x, cargo === 'steel' ? 0.18 : 0.24, 0.108]);
  }
  for (const s of [-1, 1]) k.box('paint', 0x3f5a47, [0.012, 0.05, 0.2], [s * 0.25, 0.186, 0]);
  if (!loaded) return;
  if (cargo === 'steel') coils(k, [-0.165, -0.055, 0.055, 0.165], 0.174, 0.052, 0.16);
  else logLoad(k, 0, 0.18, 0.47, 0.0205, [5, 4, 5, 4]);
}

const roadAxles = (k: Kit, xs: number[], r: number, half: number) => {
  for (const x of xs) k.axles.push({ x, r, half, ground: ROAD_Y });
};

function bus(k: Kit, body: Color) {
  roadAxles(k, [-0.11, 0.115], 0.034, 0.066);
  const p = (hw: number, top: number) => shell(hw, 0.048, top, 0.02);
  k.loft('paint', body, [
    { x: -0.178, p: p(0.07, 0.2) },
    { x: -0.166, p: p(0.076, 0.212) },
    { x: 0.166, p: p(0.076, 0.212) },
    { x: 0.18, p: p(0.069, 0.196) },
  ]);
  k.bar('paint', 0xf6f3ea, -0.16, 0.16, arch(0.066, 0.208, 0.228));
  k.sides('paint', 0xf6f3ea, [0.33, 0.012, 0.003], [0, 0.112, 0.0765]);
  windowRow(k, 'cabin', row(6, -0.138, 0.112), 0.158, 0.04, 0.046, 0.0765);
  k.box('metal', GLASS, [0.005, 0.06, 0.124], [0.1775, 0.152, 0], 0.12);
  k.box('cabin', GLASS, [0.004, 0.034, 0.1], [-0.1775, 0.158, 0]);
  k.box('paint', 0x4d5259, [0.012, 0.016, 0.142], [0.182, 0.062, 0]);
  k.box('paint', 0x4d5259, [0.012, 0.016, 0.142], [-0.18, 0.062, 0]);
  k.sides('light', HEAD, [0.006, 0.018, 0.022], [0.182, 0.088, 0.05]);
  k.sides('light', TAIL, [0.004, 0.016, 0.018], [-0.18, 0.09, 0.056]);
  k.headlight(0.19, 0.03, 0.8);
}

/** Chassi, cabine com capô e luzes; a carroceria vem de `truckBody`. */
function truck(k: Kit, cab: Color) {
  roadAxles(k, [-0.125, -0.06, 0.115], 0.034, 0.064);
  k.box('paint', IRON, [0.34, 0.02, 0.09], [0, 0.066, 0]);
  // cabine com capô
  k.loft('paint', cab, [
    { x: 0.052, p: shell(0.066, 0.052, 0.188, 0.018) },
    { x: 0.108, p: shell(0.066, 0.052, 0.186, 0.018) },
    { x: 0.13, p: shell(0.063, 0.052, 0.124, 0.014) },
    { x: 0.18, p: shell(0.055, 0.052, 0.112, 0.014) },
  ]);
  k.box('metal', GLASS, [0.06, 0.005, 0.1], [0.1225, 0.156, 0], -1.22);
  windowRow(k, 'metal', [0.08], 0.15, 0.038, 0.038, 0.0665);
  k.box('metal', STEEL, [0.006, 0.034, 0.06], [0.182, 0.082, 0]);
  k.sides('light', HEAD, [0.008, 0.018, 0.018], [0.18, 0.084, 0.044]);
  k.sides('light', TAIL, [0.004, 0.014, 0.018], [-0.18, 0.084, 0.05]);
  k.headlight(0.19, 0.03, 0.8);
}

/** Baú fechado, com a faixa na cor `trim`. */
function truckBox(k: Kit, body: number, trim: number) {
  k.bar('paint', body, -0.178, 0.04, shell(0.074, 0.078, 0.222, 0.01));
  k.sides('paint', trim, [0.2, 0.014, 0.003], [-0.07, 0.15, 0.0745]);
}

/** Carroceria do caminhão da companhia conforme a carga; `full` só importa quando ela viaja à vista. */
function truckBody(k: Kit, cargo: CargoId, full: boolean) {
  const dim = (c: number, n: number) => new THREE.Color(c).multiplyScalar(n);
  /** guarda da frente e estrado de quem é aberto */
  const deck = (color: number) => {
    k.box('paint', color, [0.21, 0.014, 0.13], [-0.068, 0.084, 0]);
    k.box('paint', color, [0.012, 0.11, 0.13], [0.038, 0.135, 0]);
  };
  const bulk = BULK[cargo];
  if (bulk) {
    const tall = cargo === 'cane' ? 0.1 : 0.07;
    k.box('paint', dim(bulk.bed, 0.6), [0.21, 0.012, 0.142], [-0.068, 0.084, 0]);
    k.sides('paint', bulk.bed, [0.214, tall, 0.008], [-0.068, 0.085 + tall / 2, 0.071]);
    for (const x of [-0.174, 0.036]) k.box('paint', bulk.bed, [0.008, tall, 0.15], [x, 0.085 + tall / 2, 0]);
    for (const x of row(4, -0.165, 0.028)) k.sides('paint', dim(bulk.bed, 0.7), [0.009, tall, 0.005], [x, 0.085 + tall / 2, 0.0765]);
    if (!full) return;
    heap(k, bulk.load, [-0.17, 0.032], 0.066, 0.07 + tall, 0.05, bulk.seed);
    if (cargo === 'cane') caneStalks(k, -0.172, 0.036, 0.066, 0.076 + tall, 0.05);
  } else if (cargo === 'wood') {
    deck(0x3f5a47);
    for (const x of [-0.15, -0.07, 0.01]) k.sides('metal', 0x59626c, [0.01, 0.1, 0.008], [x, 0.138, 0.068]);
    if (full) logLoad(k, -0.075, 0.091, 0.21, 0.0155, [4, 3, 4]);
  } else if (cargo === 'steel') {
    deck(0x4b5662);
    if (full) coils(k, [-0.125, -0.025], 0.091, 0.044, 0.112);
  } else if (cargo === 'cattle') {
    k.box('paint', 0x6d5238, [0.214, 0.012, 0.142], [-0.068, 0.084, 0]);
    for (const y of [0.108, 0.138, 0.168, 0.198]) {
      k.sides('paint', 0xa8703f, [0.216, 0.014, 0.006], [-0.068, y, 0.071]);
      for (const x of [-0.175, 0.038]) k.box('paint', 0xa8703f, [0.006, 0.014, 0.142], [x, y, 0]);
    }
    for (const x of row(4, -0.172, 0.036)) k.sides('paint', 0x7a4a2c, [0.01, 0.126, 0.007], [x, 0.148, 0.073]);
    if (full) for (let i = 0; i < 3; i++) cow(k, -0.138 + i * 0.07, 0.09, i % 2 ? 0.012 : -0.012, i % 2 ? 1 : -1, i);
  } else if (TANKS[cargo]) {
    for (const x of [-0.14, 0.0]) k.box('paint', IRON, [0.03, 0.03, 0.11], [x, 0.088, 0]);
    tank(k, ...TANKS[cargo]!, -0.158, 0.02, 0.154, 0.066);
  } else if (cargo === 'cement') {
    k.loft('paint', 0xb9bdb9, [{ x: -0.178, p: shell(0.07, 0.13, 0.214, 0.022) }, { x: -0.13, p: shell(0.072, 0.082, 0.218, 0.022) }, { x: -0.01, p: shell(0.072, 0.082, 0.218, 0.022) }, { x: 0.036, p: shell(0.07, 0.13, 0.214, 0.022) }]);
    k.sides('paint', 0x3f7f86, [0.12, 0.02, 0.003], [-0.07, 0.17, 0.0725]);
    for (const x of [-0.13, -0.07, -0.01]) k.cyl('metal', 0x59616b, 0.018, 0.018, 0.01, [x, 0.221, 0], 'y', 10);
  } else if (cargo === 'food') {
    truckBox(k, 0xf1f2ef, 0x3b86b0);
    k.box('paint', 0xc3cad0, [0.03, 0.04, 0.1], [0.052, 0.205, 0]);
  } else if (cargo === 'roast') truckBox(k, 0x5f3a28, 0xe2bc52);
  else {
    // caçamba com lona cobrindo a carga: mercadorias e café
    const bed = cargo === 'coffee' ? 0x3f6b4a : 0x2f5a94;
    k.box('paint', dim(bed, 0.6), [0.21, 0.012, 0.142], [-0.068, 0.084, 0]);
    k.sides('paint', bed, [0.214, 0.07, 0.008], [-0.068, 0.12, 0.071]);
    for (const x of [-0.174, 0.036]) k.box('paint', bed, [0.008, 0.07, 0.15], [x, 0.12, 0]);
    for (const x of row(4, -0.165, 0.028)) k.sides('paint', dim(bed, 0.7), [0.009, 0.07, 0.005], [x, 0.12, 0.0765]);
    k.bar('paint', cargo === 'coffee' ? 0xc2a878 : 0xd9cfb8, -0.17, 0.032, arch(0.068, 0.15, 0.19));
  }
}

const CAR_PAINT = [0xc94238, 0x3574c4, 0xf0c240, 0xededeb, 0x389c58, 0x8f5bb5];

/** Fusca, sedã, picape e Kombi: o trânsito das cidades. */
function townCar(k: Kit, n: number) {
  const body = CAR_PAINT[n % CAR_PAINT.length];
  const kind = (['fusca', 'seda', 'picape', 'kombi', 'fusca', 'seda'] as const)[n % 6];
  const s = (x: number, hw: number, y0: number, top: number, bevel = 0.012) => ({ x, p: shell(hw, y0, top, bevel) });
  if (kind === 'kombi') {
    roadAxles(k, [-0.066, 0.07], 0.024, 0.05);
    k.loft('paint', 0x3f8fa8, [s(-0.11, 0.05, 0.036, 0.098, 0.01), s(-0.1, 0.057, 0.036, 0.1, 0.01), s(0.096, 0.057, 0.036, 0.1, 0.01), s(0.112, 0.048, 0.036, 0.094, 0.01)]);
    k.loft('paint', body, [s(-0.108, 0.05, 0.096, 0.158, 0.018), s(-0.098, 0.056, 0.096, 0.168, 0.02), s(0.082, 0.056, 0.096, 0.168, 0.02), s(0.108, 0.046, 0.094, 0.15, 0.016)]);
    windowRow(k, 'metal', [-0.07, -0.022, 0.026, 0.07], 0.128, 0.036, 0.028, 0.0565);
    k.box('metal', GLASS, [0.004, 0.034, 0.08], [0.1025, 0.13, 0], 0.55);
    k.sides('light', HEAD, [0.006, 0.014, 0.014], [0.113, 0.07, 0.034]);
    k.sides('light', TAIL, [0.004, 0.012, 0.012], [-0.112, 0.07, 0.04]);
  } else if (kind === 'picape') {
    roadAxles(k, [-0.068, 0.07], 0.024, 0.05);
    k.loft('paint', body, [s(-0.112, 0.052, 0.036, 0.084), s(0.03, 0.055, 0.036, 0.086), s(0.1, 0.05, 0.036, 0.082), s(0.112, 0.042, 0.036, 0.074)]);
    k.loft('metal', GLASS, [s(-0.018, 0.046, 0.084, 0.122), s(0.048, 0.049, 0.084, 0.088, 0.002)]);
    k.bar('paint', body, -0.02, 0.024, shell(0.046, 0.12, 0.13, 0.006));
    k.box('paint', 0x57482f, [0.082, 0.004, 0.088], [-0.066, 0.0865, 0]);
    k.sides('light', HEAD, [0.006, 0.012, 0.016], [0.113, 0.062, 0.03]);
    k.sides('light', TAIL, [0.004, 0.012, 0.012], [-0.114, 0.066, 0.042]);
  } else if (kind === 'fusca') {
    roadAxles(k, [-0.056, 0.06], 0.025, 0.05);
    k.loft('paint', body, [s(-0.1, 0.032, 0.038, 0.058), s(-0.082, 0.046, 0.038, 0.084, 0.02), s(-0.05, 0.05, 0.038, 0.096, 0.02), s(0.052, 0.05, 0.038, 0.092, 0.022), s(0.086, 0.044, 0.038, 0.076, 0.022), s(0.102, 0.03, 0.038, 0.056)]);
    k.loft('metal', GLASS, [s(-0.062, 0.036, 0.086, 0.1), s(-0.036, 0.042, 0.088, 0.128, 0.016), s(0.018, 0.042, 0.088, 0.13, 0.016), s(0.046, 0.038, 0.086, 0.096)]);
    k.loft('paint', body, [s(-0.066, 0.02, 0.092, 0.102), s(-0.036, 0.034, 0.122, 0.135, 0.01), s(0.012, 0.034, 0.124, 0.137, 0.01), s(0.022, 0.03, 0.124, 0.13, 0.004)]);
    // para-lamas saltados por cima das rodas
    for (const x of [0.06, -0.056]) {
      k.sides('paint', body, [0.036, 0.012, 0.022], [x, 0.0805, 0.053]);
      k.sides('paint', body, [0.02, 0.012, 0.022], [x + 0.026, 0.0735, 0.053], -0.7);
      k.sides('paint', body, [0.02, 0.012, 0.022], [x - 0.026, 0.0735, 0.053], 0.7);
    }
    k.sides('light', HEAD, [0.008, 0.014, 0.014], [0.092, 0.068, 0.036]);
    k.sides('light', TAIL, [0.004, 0.012, 0.01], [-0.096, 0.056, 0.03]);
  } else {
    roadAxles(k, [-0.066, 0.07], 0.024, 0.05);
    k.loft('paint', body, [s(-0.116, 0.046, 0.038, 0.078), s(-0.1, 0.053, 0.036, 0.086), s(0.1, 0.053, 0.036, 0.084), s(0.116, 0.044, 0.038, 0.074)]);
    k.loft('metal', GLASS, [s(-0.072, 0.044, 0.084, 0.09, 0.003), s(-0.046, 0.044, 0.084, 0.124, 0.008), s(0.018, 0.044, 0.084, 0.124, 0.008), s(0.054, 0.045, 0.082, 0.087, 0.003)]);
    k.bar('paint', n === 5 ? 0xf2ede2 : body, -0.05, 0.022, shell(0.045, 0.122, 0.132, 0.008));
    k.sides('metal', STEEL, [0.2, 0.004, 0.003], [0, 0.066, 0.0535]);
    k.sides('light', HEAD, [0.006, 0.012, 0.018], [0.116, 0.064, 0.03]);
    k.sides('light', TAIL, [0.004, 0.012, 0.018], [-0.117, 0.066, 0.032]);
  }
  k.headlight(0.115, 0.028, 0.6);
}

function wagon(k: Kit, cargo: CargoId, full: boolean) {
  if (cargo === 'pax') coach(k, 0x8f3a32, 0xe9d6a8);
  else if (cargo === 'mail') mailCar(k);
  else if (BULK[cargo]) gondola(k, cargo, full);
  else if (cargo === 'wood' || cargo === 'steel') flatcar(k, cargo, full);
  else if (cargo === 'cattle') stockcar(k, full);
  else if (TANKS[cargo]) tanker(k, cargo);
  else if (cargo === 'cement') siloCar(k);
  else boxcar(k, cargo);
}

function make(kind: string): VehicleModel {
  const k = new Kit();
  // `wagon_<carga>` e `truck_<carga>`, com `_e` no fim quando a carga à vista ainda não subiu
  const [type, cargo, empty] = kind.split('_') as [string, CargoId, string?];
  if (cargo && (type === 'wagon' || type === 'truck')) {
    if (type === 'wagon') wagon(k, cargo, !empty);
    else {
      truck(k, OWN);
      truckBody(k, cargo, !empty);
    }
    return k.build();
  }
  switch (kind) {
    case 'steam':
      steam(k, false);
      break;
    case 'steam_big':
      steam(k, true);
      break;
    case 'diesel':
      hoodDiesel(k);
      break;
    case 'diesel_fast':
      express(k);
      break;
    case 'railcar':
      coach(k, 0x2f8260, 0xf4eee2, true);
      break;
    // ônibus e caminhão do trânsito, sem dono: cinza, para não passar pela cor de uma companhia
    case 'bus':
      bus(k, 0x8b8f8c);
      break;
    case 'bus_co':
      bus(k, OWN);
      break;
    case 'truck':
      truck(k, 0x747a80);
      truckBox(k, 0xe4ded0, 0x747a80);
      break;
    default:
      townCar(k, Number(kind.split('_')[1]) || 0);
  }
  return k.build();
}

const models = new Map<string, VehicleModel>();

/** Modelo 3D de um tipo de veículo, montado na primeira vez e dividido por todos os iguais. */
export function vehicleModel(kind: string): VehicleModel {
  let m = models.get(kind);
  if (!m) models.set(kind, (m = make(kind)));
  return m;
}

/** Par de rodas de raio 1, para a escala de cada eixo: ferroviária, motriz raiada e de borracha. */
export function wheelGeometry(type: 'rail' | 'driver' | 'road'): THREE.BufferGeometry {
  const k = new Kit();
  for (const s of [-1, 1]) {
    if (type === 'driver') {
      const ring = new THREE.TorusGeometry(0.9, 0.13, 6, 18).scale(1, 1, 0.08).translate(0, 0, s * GAUGE);
      k.add('paint', ring, 0xb8c0c8);
      for (let a = 0; a < 5; a++) {
        const spoke = new THREE.BoxGeometry(1.75, 0.15, 0.01).rotateZ((a / 5) * Math.PI).translate(0, 0, s * GAUGE);
        k.add('paint', spoke, 0xa8352a);
      }
      k.cyl('paint', 0xa8352a, 0.28, 0.28, 0.02, [0, 0, s * GAUGE], 'z', 10);
      k.box('paint', 0xa8352a, [0.42, 1, 0.012], [-0.55, 0, s * GAUGE]);
    } else if (type === 'rail') {
      k.cyl('paint', 0x4c525b, 1, 1, 0.018, [0, 0, s * GAUGE], 'z', 14);
      k.cyl('paint', 0x9aa2ab, 0.62, 0.62, 0.021, [0, 0, s * GAUGE], 'z', 10);
      // furo fora do centro: é o que deixa ver a roda girando
      k.cyl('paint', 0x3a4048, 0.16, 0.16, 0.024, [0.38, 0, s * GAUGE], 'z', 6);
    } else {
      k.cyl('paint', 0x1d1f23, 1, 1, 0.024, [0, 0, s * 0.06], 'z', 12);
      k.cyl('paint', 0xb9bec5, 0.52, 0.52, 0.027, [0, 0, s * 0.06], 'z', 8);
      k.box('paint', 0x6d737b, [0.7, 0.14, 0.029], [0, 0, s * 0.06]);
    }
  }
  return k.build().parts[0].geo;
}

/** Biela de comprimento 1 (a escala dá o tamanho), nos dois lados da locomotiva. */
export function rodGeometry(): THREE.BufferGeometry {
  const k = new Kit();
  k.sides('metal', 0xc9d0d8, [1, 0.012, 0.007], [0, 0, 0.108]);
  return k.build().parts[0].geo;
}

export const WHEEL_MAT = PAINT_MAT;
export const ROD_MAT = METAL_MAT;
