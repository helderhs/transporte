import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '@engine/core/rng';
import { HOUSES } from '@engine/world/houses';
import { EDGE_DX, EDGE_DY, INDUSTRY_TILE_KEYS, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { disposeObject3D, markShared, type TileBounds } from './dispose';
import { instanceSphere } from './instances';
import { ELEV } from './terrain';
import type { Spinner } from './spinners';
import type { ProceduralTextures } from './textures';
import { swayInWind } from './wind';

export interface SceneryResult {
  group: THREE.Group;
  chimneys: { x: number; y: number; z: number; size: number; color: number }[];
  /** cata-ventos e polias (desenhados e girados por fora) */
  spinners: Spinner[];
  /** 0 = completo (perto), 1 = simplificado, 2 = silhueta (longe) */
  setDetail: (level: DetailLevel) => void;
  /** câmera quase em cima do bloco: só aí as copas usam a malha mais fina */
  setClose: (on: boolean) => void;
  /** o que se vê no nível 2 (o `FarScenery` junta isso de vários blocos) */
  farParts: { mesh: THREE.InstancedMesh; geo: THREE.BufferGeometry; count: number }[];
  /** troca a vegetação por versões leves só enquanto o mapa de sombras é desenhado */
  shadowGeos: (on: boolean) => void;
  dispose: () => void;
}

export type DetailLevel = 0 | 1 | 2;
/** Geometria por nível de detalhe; `null` = não desenha naquele nível. */
type LodGeos = readonly [THREE.BufferGeometry | null, THREE.BufferGeometry | null, THREE.BufferGeometry | null];

/** Uma cópia: posição/tamanho e, se variar, a cor. */
interface Item {
  matrix: THREE.Matrix4;
  color?: THREE.Color;
}

function makeInstanced(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: Item[],
  castShadow = true,
  receiveShadow = true,
) {
  if (!items.length) return undefined;
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  for (let i = 0; i < items.length; i++) {
    mesh.setMatrixAt(i, items[i].matrix);
    if (items[i].color) mesh.setColorAt(i, items[i].color!);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.boundingSphere = instanceSphere([mesh]);
  parent.add(mesh);
  return mesh;
}

/** Copa de árvore esculpida organicamente com AO por vértice (base escura -> topo luminoso). */
function makeSculptedFoliageGeo(radius: number, detail = 2, light = 1): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const n = 1 + 0.14 * Math.sin(x * 16 + z * 9) * Math.cos(y * 14) + 0.08 * Math.sin(z * 21 - y * 13);
    x *= n;
    y *= n * 0.92;
    z *= n;
    pos.setXYZ(i, x, y, z);
    const h = Math.max(0, Math.min(1, (y / radius + 1) * 0.5));
    const shade = (0.62 + h * 0.52) * light;
    colors[i * 3] = shade * (0.94 + h * 0.1);
    colors[i * 3 + 1] = shade * (0.97 + h * 0.06);
    colors[i * 3 + 2] = shade * (1.06 - h * 0.12);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Camada orgânica de pinheiro com borda ondulada e AO vertical. */
function makeSoftPineGeo(radial = 10, rows = 3, open = false): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.26, 0.44, radial, rows, open);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const t = (y + 0.22) / 0.44;
    if (t < 0.25) {
      const ang = Math.atan2(z, x);
      const flare = 1 + Math.sin(ang * 5) * 0.13;
      x *= flare;
      z *= flare;
    }
    pos.setXYZ(i, x, y, z);
    const shade = 0.6 + t * 0.52;
    colors[i * 3] = shade * (0.94 + t * 0.08);
    colors[i * 3 + 1] = shade * 1.02;
    colors[i * 3 + 2] = shade * (1.08 - t * 0.12);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function makeGableGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0, 1);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geo.translate(0, 0, -0.5);
  geo.rotateY(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function makeCoolingTowerGeo(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 14;
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const r = 0.44 + (0.28 - 0.44) * t - Math.sin(Math.PI * t * 0.88) * 0.085;
    pts.push(new THREE.Vector2(r, t));
  }
  pts.push(new THREE.Vector2(0.24, 1));
  pts.push(new THREE.Vector2(0.24, 0.92));
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

function makeSawtoothGeo(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  const teeth = 3;
  for (let k = 0; k < teeth; k++) {
    const x0 = -0.5 + k / teeth;
    const x1 = -0.5 + (k + 1) / teeth;
    shape.lineTo(x0, 1);
    shape.lineTo(x1, 0);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Fileira de plantação: uma leira de 1 tile (x), 1 de altura e 1 de largura. `lumpy` = pés separados em vez de massa contínua;
 * `round` = topo arredondado e sombreamento macio (o perfil em V de perto parecia papel dobrado).
 */
function makeCropRowGeo(segs: number, lumpy: boolean, round = false): THREE.BufferGeometry {
  // perfil da leira, do pé ao topo: [fração da largura, fração da altura]
  const profile = round ? [[1, 0], [0.86, 0.6], [0.5, 0.92], [0, 1]] : [[1, 0], [0, 1]];
  const pos: number[] = [];
  const col: number[] = [];
  const at = (k: number) => {
    const end = k === 0 || k === segs;
    const gap = lumpy && k % 2 === 0;
    const wob = hash2(k, segs, lumpy ? 7 : 3);
    return {
      x: -0.5 + k / segs,
      y: gap ? 0.35 : end ? 0.88 : 0.8 + wob * 0.24,
      w: gap ? 0.26 : end ? 0.46 : 0.42 + wob * 0.1,
      z: end ? 0 : (wob - 0.5) * 0.16,
    };
  };
  const push = (x: number, y: number, z: number) => {
    pos.push(x, y, z);
    // pé escuro, ponta clara
    const s = 0.5 + y * 0.6;
    col.push(s, s, s * 0.95);
  };
  for (let k = 0; k < segs; k++) {
    const a = at(k);
    const b = at(k + 1);
    for (const s of [1, -1]) {
      for (let q = 0; q + 1 < profile.length; q++) {
        const [w0, h0] = profile[q];
        const [w1, h1] = profile[q + 1];
        const A = [a.x, a.y * h0, a.z + s * a.w * w0];
        const B = [b.x, b.y * h0, b.z + s * b.w * w0];
        const T = [a.x, a.y * h1, a.z + s * a.w * w1];
        const U = [b.x, b.y * h1, b.z + s * b.w * w1];
        for (const [x, y, z] of s > 0 ? [A, B, U, A, U, T] : [B, A, T, B, T, U]) push(x, y, z);
      }
    }
  }
  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  // com os vértices juntos a luz passa macia de uma face para a outra
  if (round) geo = mergeVertices(geo);
  geo.computeVertexNormals();
  return geo;
}

/** Monte de carvão: baixo, largo e irregular, com a base no chão (raio 0,65, altura 1). */
export function makeHeapGeo(): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 3);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  const geo = mergeVertices(ico);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = Math.max(0, pos.getY(i));
    const z = pos.getZ(i);
    const n = 0.9 + 0.09 * Math.sin(x * 5 + z * 3) * Math.cos(z * 6 - x * 2);
    // lados retos como os de um monte despejado, não de uma bola
    pos.setXYZ(i, x * 0.65 * n, y ** 1.35 * n, z * 0.65 * n);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Um lado de cerca de ripas (0,92 de comprimento, ao longo de x). */
function makeFenceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, 0));
  for (const y of [0.032, 0.066]) box(0.92, 0.011, 0.01, 0, y);
  for (let k = 0; k < 9; k++) box(0.022, 0.092, 0.014, -0.44 + k * 0.11, 0.046);
  return mergeGeometries(parts);
}

const TREE_GREENS = [0x4c9154, 0x3b784c, 0x72ad58, 0x589856, 0x629e52];
const TREE_CONIFERS = [0x2b6254, 0x244f4d, 0x397360];
const TREE_AUTUMN = [0xd47d42, 0xe0b54e, 0xb85240, 0x709e52];
/** Terra arada, trigo, hortaliças e milho: fileiras por tile, altura e largura de cada uma e dois tons. */
const CROPS = [
  { rows: 5, h: 0.04, w: 0.19, lumpy: false, tones: [0x7b5b39, 0x89653f] },
  { rows: 7, h: 0.11, w: 0.135, lumpy: false, tones: [0xe6c25c, 0xd6ae49] },
  { rows: 5, h: 0.075, w: 0.15, lumpy: true, tones: [0x5d9c48, 0x74b055] },
  { rows: 5, h: 0.16, w: 0.15, lumpy: true, tones: [0x7ea340, 0xa7a648] },
];

// geometrias compartilhadas entre todos os chunks de cenário (evita duplicação em GPU)
const SHARED_BOX_GEO = markShared(new THREE.BoxGeometry(1, 1, 1));
// a vegetação é quase toda a geometria do mapa (~170 mil copas): longe da câmera usa versões leves
const FOLIAGE_LOW_GEO = markShared(makeSculptedFoliageGeo(0.24, 0));
const FOLIAGE_MID_GEO = markShared(makeSculptedFoliageGeo(0.24, 1));
/** de longe a árvore é uma copa só, do tamanho das três juntas */
const FOLIAGE_FAR_GEO = markShared(makeSculptedFoliageGeo(0.295, 0, 1.06));
const FOLIAGE_LOD: LodGeos = [FOLIAGE_MID_GEO, FOLIAGE_MID_GEO, FOLIAGE_FAR_GEO];
/** a copa fina tem 4× mais triângulos: a diferença só se vê a uns 20 tiles da câmera */
const FOLIAGE_CLOSE_GEO = markShared(makeSculptedFoliageGeo(0.24, 2));
const HEDGE_LOD: LodGeos = [FOLIAGE_MID_GEO, FOLIAGE_LOW_GEO, FOLIAGE_LOW_GEO];
const PINE_LOD: LodGeos = [markShared(makeSoftPineGeo()), markShared(makeSoftPineGeo(7, 1, true)), markShared(makeSoftPineGeo(5, 1, true))];
const TRUNK_LOD: LodGeos = [
  markShared(new THREE.CylinderGeometry(0.03, 0.048, 0.29, 6)),
  markShared(new THREE.CylinderGeometry(0.03, 0.048, 0.29, 4, 1, true)),
  null,
];
const ROCK_GEO = markShared(new THREE.DodecahedronGeometry(0.35, 0));
const ROCK_LOD: LodGeos = [ROCK_GEO, ROCK_GEO, null];
const RIDGE_LOD: LodGeos = [markShared(makeCropRowGeo(8, false, true)), markShared(makeCropRowGeo(2, false)), null];
const LUMPS_LOD: LodGeos = [markShared(makeCropRowGeo(8, true)), markShared(makeCropRowGeo(4, true)), null];
const FENCE_GEO = markShared(makeFenceGeo());
const FENCE_LOD: LodGeos = [FENCE_GEO, FENCE_GEO, null];
const SHARED_GABLE_GEO = markShared(makeGableGeometry());
const SHARED_SAW_GEO = markShared(makeSawtoothGeo());
const SHARED_CYL_GEO = markShared(new THREE.CylinderGeometry(0.46, 0.52, 1, 12));
const SHARED_DOME_GEO = markShared(new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2));
const SHARED_COOLING_GEO = markShared(makeCoolingTowerGeo());
const SHARED_HEAP_GEO = markShared(makeHeapGeo());

type SceneryMaterials = ReturnType<typeof makeMaterials>;
const materialCache = new WeakMap<ProceduralTextures, SceneryMaterials>();

/** Materiais do cenário, um conjunto só para todos os blocos (menos trocas de estado na GPU). */
function sceneryMaterials(tex: ProceduralTextures): SceneryMaterials {
  let m = materialCache.get(tex);
  if (!m) {
    m = makeMaterials(tex);
    Object.values(m).forEach(markShared);
    materialCache.set(tex, m);
  }
  return m;
}

/** Fachadas com janelas que acendem. */
export function windowMaterials(tex: ProceduralTextures) {
  const m = sceneryMaterials(tex);
  return [m.houseA, m.houseB, m.aptA, m.aptB, m.office, m.factory];
}

function makeMaterials(tex: ProceduralTextures) {
  const facade = (f: { map: THREE.CanvasTexture; emissive: THREE.CanvasTexture }, rough = 0.82, metal = 0.05) =>
    new THREE.MeshStandardMaterial({
      map: f.map,
      emissive: new THREE.Color(0xffd28a),
      emissiveMap: f.emissive,
      emissiveIntensity: 0.06,
      roughness: rough,
      metalness: metal,
    });
  return {
    // folhagem suave com AO por vértice (visual estilo Dorfromantik / Tiny Glade!)
    foliage: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }),
    crown: swayInWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), { shift: 0.034, lean: 0.09, sheen: 0 }),
    crop: swayInWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), { shift: 0, lean: 0.4, sheen: 0.22 }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x634836, roughness: 0.96 }),
    rock: new THREE.MeshStandardMaterial({ roughness: 0.94, flatShading: true }),
    houseA: facade(tex.facadeHouse),
    houseB: facade(tex.facadeHouseB),
    aptA: facade(tex.facadeApt, 0.8),
    aptB: facade(tex.facadeAptB, 0.8),
    office: facade(tex.facadeOffice, 0.4, 0.38),
    factory: facade(tex.facadeFactory, 0.86),
    wall: new THREE.MeshStandardMaterial({ roughness: 0.86 }),
    roofFlat: new THREE.MeshStandardMaterial({ roughness: 0.78 }),
    roofTile: new THREE.MeshStandardMaterial({ bumpMap: tex.roofTileBump, bumpScale: 0.06, roughness: 0.78 }),
    roofSaw: new THREE.MeshStandardMaterial({ roughness: 0.72, metalness: 0.18 }),
    cylinder: new THREE.MeshStandardMaterial({ roughness: 0.8 }),
    dome: new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.68 }),
    cooling: new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }),
    heap: new THREE.MeshStandardMaterial({ roughness: 0.98 }),
  };
}

export function buildScenery(
  w: World,
  tex: ProceduralTextures,
  sampleVisualY: (fx: number, fy: number) => number,
  bounds?: TileBounds,
): SceneryResult {
  const N = w.size;
  const bx0 = bounds ? Math.max(0, bounds.x0) : 0;
  const by0 = bounds ? Math.max(0, bounds.y0) : 0;
  const bx1 = bounds ? Math.min(N - 1, bounds.x1) : N - 1;
  const by1 = bounds ? Math.min(N - 1, bounds.y1) : N - 1;
  const group = new THREE.Group();
  const chimneys: SceneryResult['chimneys'] = [];
  const spinners: Spinner[] = [];

  const trunks: Item[] = [];
  const roundCrowns: Item[] = [];
  /** as copas menores de cada árvore (as primeiras a sumir de longe) */
  const sideCrowns: Item[] = [];
  const coneCrowns: Item[] = [];
  const spires: Item[] = [];
  const hedges: Item[] = [];
  const rocks: Item[] = [];
  const ridges: Item[] = [];
  const lumps: Item[] = [];
  const fences: Item[] = [];

  const housesBodyA: Item[] = [];
  const housesBodyB: Item[] = [];
  const aptsBodyA: Item[] = [];
  const aptsBodyB: Item[] = [];
  const officesBody: Item[] = [];
  const factoryBody: Item[] = [];
  const plainWalls: Item[] = [];
  const roofsFlat: Item[] = [];
  const roofsGable: Item[] = [];
  const roofsSaw: Item[] = [];
  const cyls: Item[] = [];
  const domes: Item[] = [];
  const coolingTowers: Item[] = [];
  const coalHeaps: Item[] = [];

  const dummy = new THREE.Object3D();
  /** Uma peça: centro, tamanho, cor e giro (x, y, z). */
  const put = (list: Item[], x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number | THREE.Color, rx = 0, ry = 0, rz = 0) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    list.push({ matrix: dummy.matrix.clone(), color: typeof color === 'number' ? new THREE.Color(color) : color });
  };
  /** Viga fina de um ponto a outro (perna de torre, esteira, escora). */
  const beam = (list: Item[], a: readonly [number, number, number], b: readonly [number, number, number], w: number, h: number, color: number) => {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d.normalize());
    const m = new THREE.Matrix4().compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), q, new THREE.Vector3(len, h, w));
    list.push({ matrix: m, color: new THREE.Color(color) });
  };

  // evita árvores atravessando estações, depósitos, garagens e trilhos
  const isBlockedForTree = (fx: number, fy: number) => {
    const bx = Math.floor(fx);
    const by = Math.floor(fy);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = bx + dx;
        const ty = by + dy;
        if (!w.inside(tx, ty)) continue;
        const i = w.idx(tx, ty);
        const o = w.obj[i];
        const d = Math.hypot(fx - (tx + 0.5), fy - (ty + 0.5));
        if ((o === Obj.Station || o === Obj.RoadStop || o === Obj.RailDepot || o === Obj.Depot || o === Obj.Waypoint || o === Obj.BridgeHead || o === Obj.Tunnel) && d < 0.88) return true;
        if (w.bridgeAt[i] >= 0 && d < 0.8) return true;
        if (w.track[i] && d < 0.62) return true;
        if (w.road[i] && d < 0.5) return true;
      }
    }
    return false;
  };

  const addTree = (fx: number, fy: number, groupIdx: number, seed: number) => {
    if (isBlockedForTree(fx, fy)) return;
    const gy = sampleVisualY(fx, fy);
    const scale = 0.72 + hash2(seed, 3, 97) * 0.62;
    const isConifer = groupIdx === 1 || (groupIdx === 0 && hash2(seed, 7, 101) < 0.28);

    dummy.position.set(fx, gy + 0.14 * scale, fy);
    dummy.rotation.set((hash2(seed, 2, 19) - 0.5) * 0.08, hash2(seed, 11, 103) * Math.PI * 2, (hash2(seed, 5, 29) - 0.5) * 0.08);
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix();
    trunks.push({ matrix: dummy.matrix.clone() });

    const pal = isConifer ? TREE_CONIFERS : groupIdx === 2 ? TREE_AUTUMN : TREE_GREENS;
    const col = new THREE.Color(pal[Math.floor(hash2(seed, 13, 107) * pal.length)]);

    if (isConifer) {
      for (let k = 0; k < 3; k++) {
        dummy.position.set(fx, gy + (0.34 + k * 0.21) * scale, fy);
        dummy.rotation.set(0, k * 0.8 + hash2(seed, k, 41) * 2, 0);
        const s = scale * (1.06 - k * 0.24);
        dummy.scale.set(s, s * 0.98, s);
        dummy.updateMatrix();
        coneCrowns.push({ matrix: dummy.matrix.clone(), color: col.clone().multiplyScalar(0.92 + k * 0.09) });
      }
    } else {
      const puffs = 3;
      for (let k = 0; k < puffs; k++) {
        const ang = (k / puffs) * Math.PI * 2 + hash2(seed, 19, 53) * 6;
        const rad = k === 0 ? 0 : 0.11 * scale;
        dummy.position.set(fx + Math.cos(ang) * rad, gy + (0.4 + (k === 0 ? 0.09 : (k - 1) * 0.05)) * scale, fy + Math.sin(ang) * rad);
        dummy.rotation.set(k * 0.4, ang, 0);
        const rs = scale * (k === 0 ? 1.06 : 0.72 + hash2(seed, k + 9, 61) * 0.18);
        dummy.scale.set(rs, rs * 0.88, rs);
        dummy.updateMatrix();
        (k ? sideCrowns : roundCrowns).push({ matrix: dummy.matrix.clone(), color: col.clone().multiplyScalar(0.94 + k * 0.06) });
      }
    }
  };

  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const i = w.idx(x, y);
      const o = w.obj[i];
      const d = w.objData[i];

      // plantações: fileiras de cultivo acompanhando o relevo, com cerca viva nas bordas
      if (w.terrain[i] === Terrain.Field && !w.road[i] && !w.track[i]) {
        const cx = x + 0.5;
        const cz = y + 0.5;
        const fid = w.fieldId[i];
        const crop = CROPS[w.crop[i] & 3];
        const alongX = !((w.crop[i] >> 3) & 1);
        for (let k = 0; k < crop.rows; k++) {
          const off = (k + 0.5) / crop.rows;
          const row = (alongX ? y : x) * crop.rows + k;
          const ax = alongX ? x : x + off;
          const az = alongX ? y + off : y;
          const y0 = sampleVisualY(ax, az);
          const y1 = sampleVisualY(alongX ? ax + 1 : ax, alongX ? az : az + 1);
          const side = (sampleVisualY(alongX ? ax + 0.5 : ax + 0.1, alongX ? az + 0.1 : az + 0.5) - sampleVisualY(alongX ? ax + 0.5 : ax - 0.1, alongX ? az - 0.1 : az + 0.5)) * 5;
          const hgt = crop.h * (0.88 + hash2(row, 0, 521 + fid) * 0.24);
          const m = new THREE.Matrix4();
          // eixo da fileira inclinado com o terreno; a altura continua na vertical
          if (alongX) m.set(1, 0, 0, cx, y1 - y0, hgt, side * crop.w, (y0 + y1) / 2, 0, 0, crop.w, az, 0, 0, 0, 1);
          else m.set(0, 0, -crop.w, ax, y1 - y0, hgt, -side * crop.w, (y0 + y1) / 2, 1, 0, 0, cz, 0, 0, 0, 1);
          const tone = hash2(row, fid, 523);
          (crop.lumpy ? lumps : ridges).push({ matrix: m, color: new THREE.Color(crop.tones[0]).lerp(new THREE.Color(crop.tones[1]), tone) });
        }
        for (let e = 0; e < 4; e++) {
          const nx = x + EDGE_DX[e];
          const ny = y + EDGE_DY[e];
          if (w.inside(nx, ny) && w.fieldId[w.idx(nx, ny)] === fid) continue;
          const isHoriz = EDGE_DY[e] !== 0;
          // arbustos bem sobrepostos: de perto se vê uma sebe contínua, não uma fila de pedras
          for (let k = -2; k <= 2; k++) {
            const t = k * 0.2;
            const hx = cx + EDGE_DX[e] * 0.48 + (isHoriz ? t : 0);
            const hz = cz + EDGE_DY[e] * 0.48 + (!isHoriz ? t : 0);
            const big = 0.9 + hash2(x * 3 + k, y * 7 + e, 281) * 0.3;
            const long = 0.78 * big;
            const thin = 0.4 * big;
            put(hedges, hx, sampleVisualY(hx, hz) + 0.05, hz, isHoriz ? long : thin, 0.5 * big, isHoriz ? thin : long, new THREE.Color(0x477c43).lerp(new THREE.Color(0x5a9150), hash2(x + k, y * 3 + e, 277)));
          }
        }
        continue;
      }

      // detalhes naturais: pedras em encostas e arbustos próximos à água (sem pontinhos brancos soltos!)
      if (o === Obj.None && !w.road[i] && !w.track[i] && !w.isWater(x, y)) {
        if (w.terrain[i] === Terrain.Rough && hash2(x, y, 311) < 0.38) {
          const rx = x + 0.2 + hash2(x, y, 313) * 0.6;
          const rz = y + 0.2 + hash2(x, y, 317) * 0.6;
          const ry = sampleVisualY(rx, rz);
          const rs = 0.2 + hash2(x, y, 331) * 0.28;
          dummy.position.set(rx, ry + rs * 0.22, rz);
          dummy.rotation.set(hash2(x, y, 337), hash2(x, y, 347) * 3, 0);
          dummy.scale.set(rs * 1.25, rs * 0.62, rs);
          dummy.updateMatrix();
          rocks.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x9b978d) });
        } else if (w.terrain[i] === Terrain.Grass && hash2(x, y, 401) < 0.16) {
          const nearWater = [0, 1, 2, 3].some((e) => w.inside(x + EDGE_DX[e], y + EDGE_DY[e]) && w.isWater(x + EDGE_DX[e], y + EDGE_DY[e]));
          if (nearWater) {
            const bx = x + 0.22 + hash2(x, y, 409) * 0.56;
            const bz = y + 0.22 + hash2(x, y, 419) * 0.56;
            const by = sampleVisualY(bx, bz);
            put(hedges, bx, by + 0.06, bz, 0.52, 0.42, 0.52, 0x528a4e, 0, hash2(x, y, 421) * 6);
          }
        }
      }

      if (o === Obj.Trees) {
        const count = Math.min(4, d & 7);
        const grp = (d >> 3) & 3;
        for (let k = 0; k < count; k++) {
          const u = 0.18 + hash2(x * 7 + k, y * 13 + k, 71) * 0.64;
          const v = 0.18 + hash2(x * 11 + k, y * 5 + k, 73) * 0.64;
          addTree(x + u, y + v, grp, x * 97 + y * 31 + k);
        }
        continue;
      }

      if (o === Obj.House) {
        const def = HOUSES[d];
        if (!def) continue;
        const tc = w.terrainCorners(x, y);
        const isSlope = Math.max(...tc) > Math.min(...tc);
        const by = (isSlope ? Math.max(...tc) : w.tileBase(x, y)) * ELEV;
        const cx = x + 0.5;
        const cz = y + 0.5;

        if (def.kind === 'park') {
          const plH = ELEV * 1.45;
          put(plainWalls, cx, by + 0.03 - plH * 0.5, cz, 0.96, plH, 0.96, 0x6da85a);
          put(cyls, cx, by + 0.07, cz, 0.4, 0.1, 0.4, 0xc9c3b6);
          put(cyls, cx, by + 0.11, cz, 0.3, 0.06, 0.3, 0x5bbad6);
          put(cyls, cx, by + 0.19, cz, 0.08, 0.22, 0.08, 0xe0dacb);
          // alamedas em cruz até a fonte
          put(plainWalls, cx, by + 0.034, cz, 0.96, 0.012, 0.12, 0xd6cbb2);
          put(plainWalls, cx, by + 0.034, cz, 0.12, 0.013, 0.96, 0xd6cbb2);
          for (const [ox, oz] of [[-0.29, -0.29], [0.29, -0.29], [-0.29, 0.29], [0.29, 0.29]]) {
            addTree(cx + ox, cz + oz, 0, x * 19 + y * 23 + ox * 10 + oz * 30);
          }
          continue;
        }

        if (def.kind === 'church') {
          const plH = ELEV * 1.45;
          put(plainWalls, cx, by + 0.03 - plH * 0.5, cz, 0.94, plH, 0.94, 0xc9c3b6);
          put(housesBodyA, cx + 0.06, by + 0.28, cz, 0.68, 0.56, 0.5, def.wall);
          put(roofsGable, cx + 0.06, by + 0.56, cz, 0.74, 0.28, 0.58, def.roof);
          put(plainWalls, cx - 0.25, by + 0.62, cz + 0.14, 0.24, 1.24, 0.24, def.wall);
          put(spires, cx - 0.25, by + 1.56, cz + 0.14, 0.22, 0.72, 0.22, 0x46586a);
          // cruz dourada
          put(plainWalls, cx - 0.25, by + 1.98, cz + 0.14, 0.03, 0.16, 0.03, 0xe5c058);
          put(plainWalls, cx - 0.25, by + 2.0, cz + 0.14, 0.1, 0.03, 0.03, 0xe5c058);
          continue;
        }

        const drop = (Math.max(...tc) - Math.min(...tc)) * ELEV;
        const isHome = def.kind === 'house';
        // casa em terreno plano fica direto no gramado do mapa; nos demais, um lote sólido que desce para dentro do morro
        if (!isHome || drop > 0.01 || w.foundation[i]) {
          const padH = Math.max(0.05, drop + ELEV * 0.45);
          put(plainWalls, cx, by + 0.02 - padH * 0.5, cz, 0.95, padH, 0.95, isHome ? 0x74a65b : 0xc6c0b4);
          // muro de pedra abaixo do gramado do quintal se houver desnível
          if (drop > 0.01 && !w.foundation[i]) {
            const fH = drop + ELEV * 0.65;
            put(plainWalls, cx, by - 0.02 - fH * 0.5, cz, 0.96, fH, 0.96, 0xb4aa9a);
          }
        }

        const rotY = Math.floor(hash2(x, y, 173) * 4) * (Math.PI / 2);
        const size = 1 - def.inset * 2;
        const fh = def.kind === 'apartment' ? 0.22 : 0.23;
        // coerência histórica 1950: limita altura de prédios comerciais em cidades pequenas
        const town = w.towns[w.townAt[i]];
        const capFloors = def.kind === 'office' && (!town || town.population < 1800) ? Math.min(def.floors, 5) : def.floors;
        const h = Math.max(0.25, capFloors * fh + 0.09);
        // suaviza tom de prédios comerciais escuros para harmonizar com a cidade de 1950
        const officeWarm = [0xd6cfc2, 0xc4ccd4, 0xd8c8b4, 0xbec9d2];
        const useB = hash2(x, y, 181) > 0.5;
        const body = def.kind === 'office' ? officesBody : def.kind === 'apartment' ? (useB ? aptsBodyB : aptsBodyA) : useB ? housesBodyB : housesBodyA;
        put(body, cx, by + h * 0.5, cz, size, h, size, def.kind === 'office' ? officeWarm[d % officeWarm.length] : def.wall, 0, rotY);

        if (isHome) {
          // quintal: caminho até a rua, cerca ou sebe nos outros lados, arbusto e às vezes uma árvore
          const streets = [0, 1, 2, 3].filter((e) => w.inside(x + EDGE_DX[e], y + EDGE_DY[e]) && w.road[w.idx(x + EDGE_DX[e], y + EDGE_DY[e])]);
          const street = streets.length ? streets[Math.floor(hash2(x, y, 211) * streets.length)] : -1;
          if (street >= 0) {
            const mid = (size / 2 + 0.5) / 2;
            const len = 0.5 - size / 2;
            const px = EDGE_DX[street];
            const pz = EDGE_DY[street];
            put(plainWalls, cx + px * mid, by + 0.016, cz + pz * mid, px ? len : 0.13, 0.03, px ? 0.13 : len, 0xcfc6b3);
          }
          const style = hash2(x, y, 223);
          for (let e = 0; e < 4 && style < 0.72; e++) {
            if (streets.includes(e)) continue;
            const fx = cx + EDGE_DX[e] * 0.455;
            const fz = cz + EDGE_DY[e] * 0.455;
            const alongX = EDGE_DY[e] !== 0;
            if (style < 0.42) put(fences, fx, by + 0.015, fz, 1, 1, 1, 0xf3efe5, 0, alongX ? 0 : Math.PI / 2);
            else for (let k = -2; k <= 2; k++) put(hedges, fx + (alongX ? k * 0.19 : 0), by + 0.05, fz + (alongX ? 0 : k * 0.19), alongX ? 0.66 : 0.32, 0.42, alongX ? 0.32 : 0.66, 0x4c8547);
          }
          // canto do fundo, longe da rua
          const bx = street >= 0 && EDGE_DX[street] ? -EDGE_DX[street] : hash2(x, y, 197) < 0.5 ? -1 : 1;
          const bz = street >= 0 && EDGE_DY[street] ? -EDGE_DY[street] : hash2(x, y, 199) < 0.5 ? -1 : 1;
          const garden = hash2(x, y, 193);
          if (garden < 0.24) addTree(cx + bx * 0.34, cz + bz * 0.34, garden < 0.05 ? 2 : 0, x * 41 + y * 43);
          else if (garden < 0.7) put(hedges, cx + bx * 0.33, by + 0.06, cz + bz * 0.33, 0.44, 0.36, 0.44, 0x4a874f);
        }

        const roofColor = new THREE.Color(def.roof);
        if (def.roofType === 'flat') {
          put(roofsFlat, cx, by + h + 0.03, cz, size + 0.05, 0.06, size + 0.05, roofColor, 0, rotY);
          if (def.kind === 'office' && h > 1.0) {
            put(roofsFlat, cx + 0.1, by + h + 0.12, cz - 0.08, 0.22, 0.16, 0.22, 0x9ca4ad);
            put(cyls, cx - 0.16, by + h + 0.22, cz + 0.14, 0.024, 0.38, 0.024, 0x525c68);
          } else if (def.kind === 'apartment') {
            put(roofsFlat, cx - 0.12, by + h + 0.1, cz - 0.1, 0.18, 0.11, 0.15, 0x8e959c);
          }
        } else {
          const rh = isHome ? 0.24 : 0.27;
          put(roofsGable, cx, by + h, cz, size + 0.1, rh, size + 0.1, roofColor, 0, rotY + (def.roofType === 'gable-v' ? Math.PI / 2 : 0));
          if (isHome && hash2(x, y, 229) < 0.72) put(plainWalls, cx - size * 0.2, by + h + rh * 0.72, cz - size * 0.15, 0.07, 0.18, 0.07, 0x8c5244);
        }
        continue;
      }

      if (o === Obj.Industry) {
        const key = INDUSTRY_TILE_KEYS[d] ?? '';
        const tc = w.terrainCorners(x, y);
        const isSlope = Math.max(...tc) > Math.min(...tc);
        const by = (isSlope ? Math.max(...tc) : w.tileBase(x, y)) * ELEV;
        const cx = x + 0.5;
        const cz = y + 0.5;
        const heap = (ox: number, oz: number, s: number, tall = 0.52) => put(coalHeaps, cx + ox, by + 0.01, cz + oz, s, s * tall, s, 0x2b2928, 0, ox * 9 + oz * 5);

        // pátio contínuo sob a indústria toda (os tiles se encostam, sem fresta entre as placas)
        const padColor = key.startsWith('coal') ? 0x5e564e : key.startsWith('farm') ? 0x9c8b68 : 0x8a847b;
        const indPadH = Math.max(0.06, (Math.max(...tc) - Math.min(...tc)) * ELEV + ELEV * 0.4);
        put(plainWalls, cx, by + 0.015 - indPadH * 0.5, cz, 1, indPadH, 1, padColor);

        if (key === 'coal_heap') {
          heap(-0.16, -0.1, 0.56);
          heap(0.2, 0.18, 0.42);
          heap(0.2, -0.24, 0.3);
        } else if (key === 'coal_building') {
          put(factoryBody, cx, by + 0.24, cz, 0.78, 0.48, 0.68, 0xa65c44);
          put(roofsGable, cx, by + 0.48, cz, 0.84, 0.26, 0.74, 0x4d545d);
        } else if (key === 'coal_shed') {
          // galpão de triagem com a esteira que traz o carvão do pátio
          put(plainWalls, cx - 0.14, by + 0.22, cz - 0.06, 0.58, 0.44, 0.6, 0x7c7972);
          put(roofsSaw, cx - 0.14, by + 0.44, cz - 0.06, 0.64, 0.18, 0.66, 0x525a64);
          beam(plainWalls, [cx + 0.47, by + 0.07, cz + 0.1], [cx + 0.02, by + 0.5, cz + 0.1], 0.11, 0.05, 0x565049);
          put(plainWalls, cx + 0.24, by + 0.13, cz + 0.1, 0.03, 0.26, 0.09, 0x3d4148);
          heap(0.36, 0.14, 0.26);
        } else if (key === 'coal_yard') {
          // vagonetes numa linha estreita, um montinho e toras de escora
          for (const s of [-0.035, 0.035]) put(plainWalls, cx, by + 0.022, cz - 0.2 + s, 0.98, 0.012, 0.012, 0x4a4a4c);
          for (const ox of [-0.26, -0.06, 0.24]) {
            put(plainWalls, cx + ox, by + 0.075, cz - 0.2, 0.15, 0.09, 0.11, 0x5b6068);
            put(coalHeaps, cx + ox, by + 0.11, cz - 0.2, 0.1, 0.05, 0.075, 0x242220);
          }
          heap(-0.2, 0.2, 0.4);
          for (const [oy, oz] of [[0.045, 0.16], [0.045, 0.23], [0.045, 0.3], [0.1, 0.195], [0.1, 0.265]]) put(cyls, cx + 0.22, by + oy, cz + oz, 0.066, 0.36, 0.066, 0x9a7650, 0, 0, Math.PI / 2);
        } else if (key === 'power_cooling') {
          put(coolingTowers, cx, by, cz, 0.95, 1.38, 0.95, 0xd9d2c6);
          chimneys.push({ x: cx, y: by + 1.44, z: cz, size: 0.62, color: 0xf8fbff });
        } else if (key === 'power_chimney' || key === 'factory_chimney') {
          const isPower = key === 'power_chimney';
          const h = isPower ? 1.85 : 1.55;
          put(cyls, cx, by + h * 0.5, cz, 0.18, h, 0.18, isPower ? 0xe5e0d6 : 0xa65442);
          put(plainWalls, cx, by + 0.08, cz, 0.34, 0.16, 0.34, isPower ? 0xb7b1a5 : 0x8c4a3b);
          for (const top of isPower ? [0.16, 0.44] : [0.05]) put(cyls, cx, by + h - top, cz, 0.196, isPower ? 0.14 : 0.07, 0.196, isPower ? 0xc84336 : 0x7d4034);
          chimneys.push({ x: cx, y: by + h + 0.08, z: cz, size: 0.36, color: isPower ? 0xc8ccd2 : 0x9fa3aa });
        } else if (key === 'power_transformer') {
          // subestação: três transformadores e a torre da linha de transmissão
          for (const ox of [-0.3, 0, 0.3]) {
            put(plainWalls, cx + ox, by + 0.12, cz + 0.2, 0.19, 0.2, 0.24, 0x7d8a92);
            for (const oz of [0.13, 0.27]) put(cyls, cx + ox, by + 0.27, cz + oz, 0.035, 0.11, 0.035, 0xb9704e);
          }
          for (const [ox, oz] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) beam(plainWalls, [cx + ox, by, cz - 0.22 + oz], [cx + ox * 0.18, by + 1.12, cz - 0.22 + oz * 0.18], 0.02, 0.02, 0x8b959e);
          for (const [oy, len] of [[0.74, 0.5], [0.94, 0.36]]) {
            put(plainWalls, cx, by + oy, cz - 0.22, len, 0.022, 0.03, 0x8b959e);
            for (const s of [-1, 1]) put(cyls, cx + (s * len) / 2, by + oy - 0.05, cz - 0.22, 0.024, 0.08, 0.024, 0xb9704e);
          }
        } else if (key === 'power_yard') {
          // depósito de carvão da usina, com a esteira que sobe para a caldeira (no tile à esquerda)
          heap(0.06, 0.12, 0.66);
          heap(0.3, -0.26, 0.34);
          beam(plainWalls, [cx + 0.02, by + 0.16, cz - 0.16], [cx - 0.62, by + 0.6, cz - 0.16], 0.12, 0.06, 0x6a7178);
          put(plainWalls, cx - 0.26, by + 0.17, cz - 0.16, 0.035, 0.34, 0.1, 0x4b525a);
        } else if (key === 'farm_silo') {
          for (const [ox, oz] of [[-0.16, -0.12], [0.16, 0.12]]) {
            put(cyls, cx + ox, by + 0.44, cz + oz, 0.24, 0.88, 0.24, 0xc2c6cc);
            put(domes, cx + ox, by + 0.88, cz + oz, 0.115, 0.115, 0.115, 0xdce0e6);
          }
        } else if (key === 'farm_house') {
          // casa da fazenda, com varanda e chaminé
          put(housesBodyA, cx, by + 0.2, cz - 0.04, 0.58, 0.4, 0.5, 0xf3ece0);
          put(roofsGable, cx, by + 0.4, cz - 0.04, 0.68, 0.26, 0.62, 0x8a4a3b);
          put(plainWalls, cx - 0.18, by + 0.6, cz + 0.06, 0.08, 0.22, 0.08, 0x8c5244);
          put(plainWalls, cx, by + 0.215, cz + 0.32, 0.56, 0.022, 0.24, 0x8a4a3b, 0.16);
          for (const ox of [-0.25, 0, 0.25]) put(plainWalls, cx + ox, by + 0.1, cz + 0.4, 0.022, 0.2, 0.022, 0xf3ece0);
          addTree(cx - 0.4, cz - 0.4, 0, x * 7 + y * 3);
        } else if (key === 'farm_yard') {
          // fardos de feno e o cata-vento do poço
          for (const [ox, oy, oz] of [[0.12, 0.09, 0.26], [0.3, 0.09, 0.26], [0.21, 0.235, 0.26], [0.32, 0.09, 0.02]]) put(cyls, cx + ox, by + oy, cz + oz, 0.17, 0.18, 0.17, 0xdcb95a, Math.PI / 2);
          for (const [ox, oz] of [[-0.09, -0.09], [0.09, -0.09], [-0.09, 0.09], [0.09, 0.09]]) beam(plainWalls, [cx - 0.24 + ox, by, cz - 0.2 + oz], [cx - 0.24 + ox * 0.2, by + 0.78, cz - 0.2 + oz * 0.2], 0.016, 0.016, 0x8d8f90);
          spinners.push({ kind: 'fan', x: cx - 0.24, y: by + 0.82, z: cz - 0.13, seed: x * 3 + y });
          put(plainWalls, cx - 0.24, by + 0.82, cz - 0.23, 0.014, 0.014, 0.18, 0x8d8f90);
          put(plainWalls, cx - 0.24, by + 0.82, cz - 0.33, 0.012, 0.1, 0.15, 0xc24a3a);
        } else if (key === 'coal_tower') {
          // torre do poço: cavalete de aço com as duas polias no alto e as escoras até a casa do guincho
          const top = by + 1.16;
          const tz = cz - 0.2;
          put(factoryBody, cx, by + 0.19, cz + 0.3, 0.56, 0.38, 0.36, 0x9a5642);
          put(roofsGable, cx, by + 0.38, cz + 0.3, 0.62, 0.15, 0.42, 0x495059);
          for (const [ox, oz] of [[-0.19, -0.17], [0.19, -0.17], [-0.19, 0.15], [0.19, 0.15]]) beam(plainWalls, [cx + ox, by, tz + oz], [cx + ox * 0.42, top, tz + oz * 0.42], 0.035, 0.035, 0x39424d);
          for (const s of [-1, 1]) beam(plainWalls, [cx + s * 0.24, by + 0.42, cz + 0.22], [cx + s * 0.08, top, tz + 0.05], 0.035, 0.035, 0x39424d);
          for (const oy of [0.36, 0.72]) {
            const k = 1 - (oy / 1.16) * 0.58;
            for (const oz of [-0.17, 0.15]) put(plainWalls, cx, by + oy, tz + oz * k, 0.38 * k, 0.022, 0.022, 0x4b5662);
            for (const ox of [-0.19, 0.19]) put(plainWalls, cx + ox * k, by + oy, tz, 0.022, 0.022, 0.32 * k, 0x4b5662);
          }
          put(plainWalls, cx, top + 0.01, tz, 0.26, 0.03, 0.24, 0x39424d);
          [-1, 1].forEach((s, k) => {
            spinners.push({ kind: 'sheave', x: cx + s * 0.055, y: top + 0.13, z: tz, seed: (x * 5 + y) * 2 + k });
            for (const oz of [-0.03, 0.03]) put(plainWalls, cx + s * 0.09, top + 0.07, tz + oz, 0.012, 0.14, 0.02, 0x39424d, oz * 5);
          });
        } else if (key === 'factory_hall') {
          put(factoryBody, cx, by + 0.28, cz, 0.86, 0.56, 0.78, 0xb86d52);
          put(roofsSaw, cx, by + 0.56, cz, 0.88, 0.22, 0.8, 0x707882);
        } else if (key === 'factory_store') {
          // armazém com docas
          put(plainWalls, cx, by + 0.2, cz, 0.84, 0.4, 0.72, 0xc9bfae);
          put(plainWalls, cx, by + 0.06, cz, 0.86, 0.1, 0.74, 0x8f867a);
          put(roofsGable, cx, by + 0.4, cz, 0.9, 0.16, 0.8, 0x59656f);
          for (const ox of [-0.26, 0, 0.26]) for (const s of [-1, 1]) put(plainWalls, cx + ox, by + 0.15, cz + s * 0.365, 0.17, 0.24, 0.012, 0x3f6d8f);
        } else if (key === 'farm_barn') {
          put(plainWalls, cx, by + 0.24, cz, 0.82, 0.48, 0.66, 0xb23e30);
          put(roofsGable, cx, by + 0.48, cz, 0.88, 0.28, 0.74, 0x524640);
          // porteiras com moldura branca nos dois lados
          for (const s of [-1, 1]) {
            put(plainWalls, cx, by + 0.17, cz + s * 0.332, 0.3, 0.31, 0.012, 0xf1ece0);
            put(plainWalls, cx, by + 0.16, cz + s * 0.336, 0.25, 0.27, 0.012, 0x7d2a21);
            put(plainWalls, cx, by + 0.16, cz + s * 0.341, 0.35, 0.02, 0.01, 0xf1ece0, 0, 0, 0.82);
          }
        } else if (key === 'factory_yard') {
          for (const [ox, oz, c] of [[-0.2, -0.16, 0x3b6ea8], [0.16, -0.12, 0xb86a3a], [-0.08, 0.18, 0x4c8a56]]) put(plainWalls, cx + ox, by + 0.14, cz + oz, 0.32, 0.26, 0.16, c);
        } else {
          const isHall = key === 'power_hall';
          const h = isHall ? 0.66 : 0.4;
          put(factoryBody, cx, by + h * 0.5, cz, 0.82, h, 0.74, isHall ? 0xc8baa2 : 0xcfc6b5);
          put(roofsFlat, cx, by + h + 0.04, cz, 0.86, 0.08, 0.78, isHall ? 0x677078 : 0x5c4842);
        }
      }
    }
  }

  const mats = sceneryMaterials(tex);
  interface Lod {
    mesh: THREE.InstancedMesh;
    geos: LodGeos;
    close?: THREE.BufferGeometry;
    /** sombra: sempre, só no nível 0 (peça miúda) ou nunca */
    shadow: 'all' | 'near' | 'none';
    /** cópias ao todo e no nível 2 (as primeiras da lista) */
    total: number;
    few: number;
    /** malha da sombra no nível 0, se não for a do nível 2 */
    shade?: THREE.BufferGeometry;
  }
  const lods: Lod[] = [];
  const addLod = (geos: LodGeos, mat: THREE.Material, items: Item[], shadow: Lod['shadow'] = 'all', extra: Partial<Lod> = {}) => {
    const mesh = makeInstanced(group, geos[0]!, mat, items, shadow !== 'none');
    if (mesh) lods.push({ mesh, geos, shadow, total: items.length, few: items.length, ...extra });
  };
  addLod(TRUNK_LOD, mats.trunk, trunks, 'near');
  addLod(FOLIAGE_LOD, mats.crown, [...roundCrowns, ...sideCrowns], 'all', { close: FOLIAGE_CLOSE_GEO, shade: FOLIAGE_LOW_GEO, few: roundCrowns.length });
  addLod(PINE_LOD, mats.crown, coneCrowns);
  addLod(PINE_LOD, mats.foliage, spires);
  addLod(HEDGE_LOD, mats.foliage, hedges, 'near');
  addLod(ROCK_LOD, mats.rock, rocks, 'near');
  addLod(RIDGE_LOD, mats.crop, ridges, 'none');
  addLod(LUMPS_LOD, mats.crop, lumps, 'none');
  addLod(FENCE_LOD, mats.wall, fences, 'near');

  let level: DetailLevel = 0;
  let near = false;
  const show = (l: Lod, geo: THREE.BufferGeometry | null, lv: DetailLevel) => {
    l.mesh.count = lv === 2 ? l.few : l.total;
    l.mesh.visible = !!geo && l.mesh.count > 0;
    if (geo) l.mesh.geometry = geo;
  };
  const drawn = (l: Lod) => (near && level === 0 && l.close) || l.geos[level];
  const refresh = () => {
    for (const l of lods) {
      show(l, drawn(l), level);
      l.mesh.castShadow = l.shadow === 'all' || (l.shadow === 'near' && level === 0);
    }
  };
  const solids: THREE.InstancedMesh[] = [];
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Item[]) => {
    const mesh = makeInstanced(group, geo, mat, items);
    if (mesh) solids.push(mesh);
  };
  add(SHARED_BOX_GEO, mats.houseA, housesBodyA);
  add(SHARED_BOX_GEO, mats.houseB, housesBodyB);
  add(SHARED_BOX_GEO, mats.aptA, aptsBodyA);
  add(SHARED_BOX_GEO, mats.aptB, aptsBodyB);
  add(SHARED_BOX_GEO, mats.office, officesBody);
  add(SHARED_BOX_GEO, mats.factory, factoryBody);
  add(SHARED_BOX_GEO, mats.wall, plainWalls);
  add(SHARED_BOX_GEO, mats.roofFlat, roofsFlat);
  add(SHARED_GABLE_GEO, mats.roofTile, roofsGable);
  add(SHARED_SAW_GEO, mats.roofSaw, roofsSaw);
  add(SHARED_CYL_GEO, mats.cylinder, cyls);
  add(SHARED_DOME_GEO, mats.dome, domes);
  add(SHARED_COOLING_GEO, mats.cooling, coolingTowers);
  add(SHARED_HEAP_GEO, mats.heap, coalHeaps);

  return {
    group,
    chimneys,
    spinners,
    setDetail: (l) => {
      level = l;
      refresh();
    },
    setClose: (on) => {
      if (on === near) return;
      near = on;
      refresh();
    },
    farParts: [...lods.flatMap(({ mesh, geos, few }) => (geos[2] && few ? [{ mesh, geo: geos[2], count: few }] : [])), ...solids.map((mesh) => ({ mesh, geo: mesh.geometry, count: mesh.count }))],
    shadowGeos: (on) => {
      for (const l of lods) {
        if (!l.mesh.castShadow || !l.mesh.visible) continue;
        if (!on) show(l, drawn(l), level);
        else if (level) show(l, l.geos[2] ?? drawn(l), 2);
        else show(l, (near ? l.geos[1] : (l.shade ?? l.geos[2])) ?? drawn(l), 0);
      }
    },
    dispose: () => disposeObject3D(group),
  };
}
