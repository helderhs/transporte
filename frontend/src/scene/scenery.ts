import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '@engine/core/rng';
import { HOUSES, type HouseDef } from '@engine/world/houses';
import { INDUSTRY, INDUSTRY_TILE_KEYS } from '@engine/world/industry';
import { EDGE_DX, EDGE_DY, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { disposeObject3D, markShared, type TileBounds } from './dispose';
import { Copies } from './copies';
import { industryDrawer, TREE_CONIFERS, type Chimney } from './industries';
import { instanceSphere } from './instances';
import { cityBuilding, homeWall, isBrick, rise, roofTone, type CityKit } from './buildings';
import { doorOffset, FACADES, facadeMaterial, skinColor, type FacadeKind } from './facades';
import { signColor, signMaterial } from './signs';
import { FOOT_SHADE, footprint } from './contact';
import { flatRoof, gableEnds, gableRoof, gableWall, sawRoof, tiledRoof, traySlab, yardPad } from './roofs';
import { ELEV } from './terrain';
import type { Spinner } from './spinners';
import type { ProceduralTextures } from './textures';
import { hugsGround } from './relief';
import { patchShader, swayInWind } from './wind';

export interface SceneryResult {
  group: THREE.Group;
  chimneys: Chimney[];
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

function makeInstanced(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: Copies,
  castShadow = true,
  receiveShadow = true,
) {
  if (!items.length) return undefined;
  const mesh = items.mesh(geo, mat);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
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
  // a face em pé (a vidraça) dá para +x, que é de onde a câmera costuma olhar
  for (let k = 0; k < teeth; k++) {
    const x0 = -0.5 + k / teeth;
    const x1 = -0.5 + (k + 1) / teeth;
    shape.lineTo(x1, 1);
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
/** redonda, fraca e larga (ver `FOOT_SHADE`) */
const TREE_FOOT = new THREE.Color(1, 0.5, 0.15);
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
const SIGN_LOD: LodGeos = [SHARED_BOX_GEO, SHARED_BOX_GEO, null];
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
const SHARED_GABLE_GEO = markShared(gableRoof());
const SHARED_ENDS_GEO = markShared(gableEnds());
const SHARED_TRAY_GEO = markShared(traySlab());
/** a sombra no pé das peças só se desenha de perto */
const FOOT_GEO = markShared(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
const FOOT_LOD: LodGeos = [FOOT_GEO, null, null];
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

/** Fachadas e telhados com janelas que acendem. */
export function windowMaterials(tex: ProceduralTextures) {
  const m = sceneryMaterials(tex);
  return [m.facade, m.roofSaw, m.sign];
}

/** Um letreiro solto, para compilar o material: um mapa pode começar sem nenhum hotel. */
export function sampleSign(tex: ProceduralTextures) {
  const mesh = new THREE.InstancedMesh(SHARED_BOX_GEO, sceneryMaterials(tex).sign, 1);
  mesh.setColorAt(0, signColor('hotel'));
  return mesh;
}

function makeMaterials(tex: ProceduralTextures) {
  const low = (m: THREE.MeshStandardMaterial) => {
    patchShader(m, 'hug', hugsGround);
    return m;
  };
  return {
    // folhagem suave com AO por vértice (visual estilo Dorfromantik / Tiny Glade!)
    foliage: low(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 })),
    crown: swayInWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), { shift: 0.034, lean: 0.09, sheen: 0 }),
    crop: swayInWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }), { shift: 0, lean: 0.4, sheen: 0.22, sinks: true }),
    trunk: low(new THREE.MeshStandardMaterial({ color: 0x634836, roughness: 0.96 })),
    rock: low(new THREE.MeshStandardMaterial({ roughness: 0.94, flatShading: true })),
    facade: facadeMaterial(tex.facades),
    sign: signMaterial(tex.signs),
    wall: new THREE.MeshStandardMaterial({ roughness: 0.86 }),
    roofFlat: flatRoof(tex.finish),
    roofTile: tiledRoof(tex.finish),
    roofSaw: sawRoof(tex.finish),
    gableWall: gableWall(tex.finish),
    pad: yardPad(tex.finish),
    cylinder: new THREE.MeshStandardMaterial({ roughness: 0.8 }),
    dome: new THREE.MeshStandardMaterial({ roughness: 0.32, metalness: 0.68 }),
    cooling: new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide }),
    heap: new THREE.MeshStandardMaterial({ roughness: 0.98 }),
    /** metal em brasa */
    glow: new THREE.MeshBasicMaterial(),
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

  const trunks = new Copies();
  const roundCrowns = new Copies();
  /** as copas menores de cada árvore (as primeiras a sumir de longe) */
  const sideCrowns = new Copies();
  const coneCrowns = new Copies();
  const spires = new Copies();
  const hedges = new Copies();
  const rocks = new Copies();
  const ridges = new Copies();
  const lumps = new Copies();
  const fences = new Copies();

  /** as paredes com janela, separadas pela fachada que usam (no fim vira um desenho só) */
  const skins = Object.fromEntries(FACADES.map((k) => [k, new Copies()])) as unknown as Record<FacadeKind, Copies>;
  const bodies = new Map(FACADES.map((k) => [skins[k], k]));
  const signs = new Copies();
  const plainWalls = new Copies();
  const roofsFlat = new Copies();
  const roofsGable = new Copies();
  const ends = new Copies();
  const pads = new Copies();
  const feet = new Copies();
  const roofsSaw = new Copies();
  const cyls = new Copies();
  const domes = new Copies();
  const coolingTowers = new Copies();
  const heaps = new Copies();
  const glow = new Copies();

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  /** altura do piso do lote em construção: o que se põe em cima dele ganha a sombra no pé */
  let floor: number | null = null;
  const stand = (list: Copies, x: number, y: number, z: number, sx: number, sy: number, sz: number, turn: number) => {
    const heap = list === heaps;
    const round = heap || list === cyls;
    if (!round && list !== plainWalls && !bodies.has(list)) return;
    const [low, high] = heap ? [y, y + sy] : [y - sy / 2, y + sy / 2];
    const wide = heap ? 1.26 : round ? 1.04 : 1;
    if (low > floor! + 0.035 || high < floor! + 0.055 || Math.min(sx, sz) < 0.03) return;
    const tall = Math.min(1, (high - floor!) / 0.4);
    footprint(feet, x, floor! + 0.004, z, sx * wide, sz * wide, turn, round, 0.34 + tall * 0.3, 0.035 + tall * 0.085);
  };
  /** Uma peça: centro, tamanho, cor e giro (x, y, z). */
  const put = (list: Copies, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number | THREE.Color, rx = 0, ry = 0, rz = 0) => {
    if (floor !== null && !rx && !rz) stand(list, x, y, z, sx, sy, sz, ry);
    dummy.position.set(x, y, z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    const tone = typeof color === 'number' ? tint.set(color) : color;
    const skin = bodies.get(list);
    list.push(dummy.matrix, skin ? skinColor(skin, tone) : tone);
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
    trunks.push(dummy.matrix);
    // sombra no pé, deitada na encosta
    const [e, r] = [0.12, 0.42 * scale];
    const tilt = new THREE.Vector3(1, (sampleVisualY(fx + e, fy) - sampleVisualY(fx - e, fy)) / (2 * e), 0).normalize();
    const back = new THREE.Vector3(0, (sampleVisualY(fx, fy + e) - sampleVisualY(fx, fy - e)) / (2 * e), 1).normalize();
    const up = new THREE.Vector3().crossVectors(back, tilt).normalize();
    feet.push(new THREE.Matrix4().makeBasis(tilt.multiplyScalar(r), up, back.multiplyScalar(r)).setPosition(fx, gy + 0.012, fy), TREE_FOOT);

    const pal = isConifer ? TREE_CONIFERS : groupIdx === 2 ? TREE_AUTUMN : TREE_GREENS;
    const col = new THREE.Color(pal[Math.floor(hash2(seed, 13, 107) * pal.length)]);

    if (isConifer) {
      for (let k = 0; k < 3; k++) {
        dummy.position.set(fx, gy + (0.34 + k * 0.21) * scale, fy);
        dummy.rotation.set(0, k * 0.8 + hash2(seed, k, 41) * 2, 0);
        const s = scale * (1.06 - k * 0.24);
        dummy.scale.set(s, s * 0.98, s);
        dummy.updateMatrix();
        coneCrowns.push(dummy.matrix, tint.copy(col).multiplyScalar(0.92 + k * 0.09));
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
        (k ? sideCrowns : roundCrowns).push(dummy.matrix, tint.copy(col).multiplyScalar(0.94 + k * 0.06));
      }
    }
  };

  const drawIndustry = industryDrawer({
    lists: { wall: plainWalls, brick: skins.factory, home: skins.house, gable: roofsGable, ends, saw: roofsSaw, flat: roofsFlat, cyl: cyls, dome: domes, cooling: coolingTowers, heaps, cone: coneCrowns, glow, row: ridges, stalk: lumps, hedge: hedges, rock: rocks, fence: fences },
    put,
    addTree,
    chimneys,
    spinners,
    keyAt: (x, y) => (w.inside(x, y) && w.obj[w.idx(x, y)] === Obj.Industry ? (INDUSTRY_TILE_KEYS[w.objData[w.idx(x, y)]] ?? '') : ''),
  });

  const cityKit: CityKit = {
    put,
    stand: (at) => (floor = at),
    sign: (kind, x, y, z, sx, sy, ry) => put(signs, x, y, z, sx, sy, 0.014, signColor(kind), 0, ry),
    skins,
    wall: plainWalls,
    flat: roofsFlat,
    gable: roofsGable,
    ends,
    cyl: cyls,
    dome: domes,
    cone: spires,
    bush: hedges,
  };
  // coerência histórica 1950: em cidade pequena não há arranha-céu; na metrópole, os do miolo passam dos outros
  const floorsAt = (i: number, def: HouseDef) => {
    if (def.kind !== 'office') return def.floors;
    const town = w.towns[w.townAt[i]];
    if (!town || town.population < 1800) return Math.min(def.floors, 5);
    const away = Math.hypot((i % N) - town.x, Math.floor(i / N) - town.y) / town.radius;
    return def.floors + Math.round(5 * Math.min(1, town.population / 12_000) * Math.max(0, 1 - away / 0.32));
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
          (crop.lumpy ? lumps : ridges).push(m, new THREE.Color(crop.tones[0]).lerp(new THREE.Color(crop.tones[1]), tone));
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
          rocks.push(dummy.matrix, tint.set(0x9b978d));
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
          floor = by + 0.03;
          put(skins.house, cx + 0.06, by + 0.28, cz, 0.68, 0.56, 0.5, def.wall);
          put(roofsGable, cx + 0.06, by + 0.56, cz, 0.74, 0.28, 0.58, def.roof);
          put(ends, cx + 0.06, by + 0.56, cz, 0.68, 0.227, 0.5, def.wall);
          put(plainWalls, cx - 0.25, by + 0.62, cz + 0.14, 0.24, 1.24, 0.24, def.wall);
          floor = null;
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
        // a frente (porta e lojas) dá para a rua
        const streets = [0, 1, 2, 3].filter((e) => w.inside(x + EDGE_DX[e], y + EDGE_DY[e]) && w.road[w.idx(x + EDGE_DX[e], y + EDGE_DY[e])]);
        const street = streets.length ? streets[Math.floor(hash2(x, y, 211) * streets.length)] : -1;
        const front = street < 0 ? rotY : Math.atan2(EDGE_DX[street], EDGE_DY[street]);
        const size = 1 - def.inset * 2;
        if (def.kind === 'apartment' || def.kind === 'office') {
          // o alto do vizinho, para a propaganda só ir na parede que aparece
          const beside = (dx: number, dy: number) => {
            if (!w.inside(x + dx, y + dy)) return 0;
            const j = w.idx(x + dx, y + dy);
            const next = w.obj[j] === Obj.House ? HOUSES[w.objData[j]] : undefined;
            return next ? rise(floorsAt(j, next) + 1) + w.tileBase(x + dx, y + dy) * ELEV - by : 0;
          };
          cityBuilding(cityKit, { def, x, y, base: by, front, floors: floorsAt(i, def), beside });
          continue;
        }

        const h = Math.max(0.25, def.floors * 0.23 + 0.09);
        // cor de barro é tijolo aparente; as claras, reboco
        const wall = homeWall(def, x, y);
        floor = by + (isHome && drop <= 0.01 && !w.foundation[i] ? 0.004 : 0.022);
        // a cumeeira corre pelo lado mais comprido: a diferença é só para o shader saber qual é a empena
        const turn = rotY + (def.roofType === 'gable-v' ? Math.PI / 2 : 0);
        const ridge = def.roofType === 'flat' ? 0 : Math.abs(Math.cos(turn - front)) > 0.5 ? 1 : -1;
        put(skins[isBrick(wall) ? 'houseBrick' : 'house'], cx, by + h * 0.5, cz, size * (ridge > 0 ? 1.004 : 1), h, size * (ridge < 0 ? 1.004 : 1), wall, 0, front);
        floor = null;

        if (isHome) {
          // quintal: caminho até a rua, cerca ou sebe nos outros lados, arbusto e às vezes uma árvore
          if (street >= 0) {
            const mid = (size / 2 + 0.5) / 2;
            const len = 0.5 - size / 2;
            const px = EDGE_DX[street];
            const pz = EDGE_DY[street];
            const aside = doorOffset('house', size);
            put(plainWalls, cx + px * mid + pz * aside, by + 0.012, cz + pz * mid - px * aside, px ? len : 0.1, 0.022, px ? 0.1 : len, 0xcfc6b3);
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
          put(roofsFlat, cx, by + h + 0.02, cz, size + 0.05, 0.04, size + 0.05, roofTone(x, y), 0, rotY);
          // em cima da laje: caixa-d'água de madeira e chaminés de ventilação
          const top = by + h + 0.04;
          floor = top;
          if (hash2(x, y, 233) < 0.45) {
            const [ox, oz] = [cx + 0.15, cz + 0.12];
            for (const [px, pz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) put(plainWalls, ox + px * 0.042, top + 0.035, oz + pz * 0.042, 0.012, 0.07, 0.012, 0x4b4038);
            put(cyls, ox, top + 0.13, oz, 0.14, 0.13, 0.14, 0x8a6244);
            put(cyls, ox, top + 0.13, oz, 0.147, 0.01, 0.147, 0x4b4038);
            put(spires, ox, top + 0.215, oz, 0.31, 0.12, 0.31, 0x59483d);
          }
          for (const k of [0, 1]) if (hash2(x, y, 239 + k) < 0.6) put(cyls, cx + (k ? -0.2 : 0.02), top + 0.03, cz + (k ? 0.08 : -0.24), 0.036, 0.06, 0.036, 0x8d9298);
          floor = null;
        } else {
          const rh = isHome ? 0.24 : 0.27;
          put(roofsGable, cx, by + h, cz, size + 0.1, rh, size + 0.1, roofColor, 0, turn);
          put(ends, cx, by + h, cz, size, rh * (size / (size + 0.1) - 0.05), size, wall, 0, turn);
          if (isHome && hash2(x, y, 229) < 0.72) put(plainWalls, cx - size * 0.2, by + h + rh * 0.72, cz - size * 0.15, 0.07, 0.18, 0.07, 0x8c5244);
        }
        continue;
      }

      if (o === Obj.Industry) {
        const key = INDUSTRY_TILE_KEYS[d] ?? '';
        const tc = w.terrainCorners(x, y);
        const isSlope = Math.max(...tc) > Math.min(...tc);
        const by = (isSlope ? Math.max(...tc) : w.tileBase(x, y)) * ELEV;
        // pátio contínuo sob a indústria toda (os tiles se encostam, sem fresta entre as placas)
        const spec = INDUSTRY[w.industries[w.industryAt[i]]?.kind ?? 'factory'];
        const padH = Math.max(0.06, (Math.max(...tc) - Math.min(...tc)) * ELEV + ELEV * 0.4);
        if (spec.pad !== undefined) put(pads, x + 0.5, by + 0.015 - padH * 0.5, y + 0.5, 1, padH, 1, spec.pad);
        floor = by + 0.015;
        drawIndustry(key, x, y, by);
        floor = null;
      }
    }
  }

  const mats = sceneryMaterials(tex);

  const lods: Lod[] = [];
  const addLod = (geos: LodGeos, mat: THREE.Material, items: Copies, shadow: Lod['shadow'] = 'all', extra: Partial<Lod> = {}) => {
    const mesh = makeInstanced(group, geos[0]!, mat, items, shadow !== 'none');
    if (mesh) lods.push({ mesh, geos, shadow, total: items.length, few: items.length, ...extra });
  };
  addLod(TRUNK_LOD, mats.trunk, trunks, 'near');
  const few = roundCrowns.length;
  roundCrowns.append(sideCrowns);
  addLod(FOLIAGE_LOD, mats.crown, roundCrowns, 'all', { close: FOLIAGE_CLOSE_GEO, shade: FOLIAGE_LOW_GEO, few });
  addLod(PINE_LOD, mats.crown, coneCrowns);
  addLod(PINE_LOD, mats.foliage, spires);
  addLod(HEDGE_LOD, mats.foliage, hedges, 'near');
  addLod(ROCK_LOD, mats.rock, rocks, 'near');
  addLod(RIDGE_LOD, mats.crop, ridges, 'none');
  addLod(LUMPS_LOD, mats.crop, lumps, 'none');
  addLod(FENCE_LOD, mats.wall, fences, 'near');
  addLod(SIGN_LOD, mats.sign, signs, 'near');
  addLod(FOOT_LOD, FOOT_SHADE, feet, 'none');

  const solids: THREE.InstancedMesh[] = [];
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, items: Copies) => {
    const mesh = makeInstanced(group, geo, mat, items);
    if (mesh) solids.push(mesh);
  };
  const walls = new Copies();
  for (const k of FACADES) walls.append(skins[k]);
  add(SHARED_BOX_GEO, mats.facade, walls);
  add(SHARED_BOX_GEO, mats.wall, plainWalls);
  add(SHARED_BOX_GEO, mats.pad, pads);
  add(SHARED_TRAY_GEO, mats.roofFlat, roofsFlat);
  add(SHARED_GABLE_GEO, mats.roofTile, roofsGable);
  add(SHARED_ENDS_GEO, mats.gableWall, ends);
  add(SHARED_SAW_GEO, mats.roofSaw, roofsSaw);
  add(SHARED_CYL_GEO, mats.cylinder, cyls);
  add(SHARED_DOME_GEO, mats.dome, domes);
  add(SHARED_COOLING_GEO, mats.cooling, coolingTowers);
  add(SHARED_HEAP_GEO, mats.heap, heaps);
  add(SHARED_BOX_GEO, mats.glow, glow);

  return result(group, chimneys, spinners, lods, solids);
}

/** Uma vegetação do bloco e as malhas dela por distância. */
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

/** O que o bloco pronto sabe fazer. Fica fora de `buildScenery` de propósito: ali dentro estas funções segurariam na memória todas as listas da montagem. */
function result(group: THREE.Group, chimneys: Chimney[], spinners: Spinner[], lods: Lod[], solids: THREE.InstancedMesh[]): SceneryResult {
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
