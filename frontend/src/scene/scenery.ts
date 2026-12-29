import * as THREE from 'three';
import { hash2 } from '@engine/core/rng';
import { HOUSES } from '@engine/world/houses';
import { EDGE_DX, EDGE_DY, INDUSTRY_TILE_KEYS, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { disposeObject3D, markShared, type TileBounds } from './dispose';
import { ELEV } from './terrain';
import type { ProceduralTextures } from './textures';

export interface SceneryResult {
  group: THREE.Group;
  emissiveMaterials: THREE.MeshStandardMaterial[];
  chimneys: { x: number; y: number; z: number; size: number; color: number }[];
  /** 0 = completo (perto), 1 = simplificado, 2 = silhueta (longe) */
  setDetail: (level: DetailLevel) => void;
  dispose: () => void;
}

export type DetailLevel = 0 | 1 | 2;
/** Geometria por nível de detalhe; `null` = não desenha naquele nível. */
type LodGeos = readonly [THREE.BufferGeometry, THREE.BufferGeometry | null, THREE.BufferGeometry | null];

function makeInstanced(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  items: { matrix: THREE.Matrix4; color?: THREE.Color }[],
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
  parent.add(mesh);
  return mesh;
}

/** Copa de árvore esculpida organicamente com AO por vértice (base escura -> topo luminoso). */
function makeSculptedFoliageGeo(radius: number, detail = 2): THREE.BufferGeometry {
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
    const shade = 0.62 + h * 0.52;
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

const TREE_GREENS = [0x4c9154, 0x3b784c, 0x72ad58, 0x589856, 0x629e52];
const TREE_CONIFERS = [0x2b6254, 0x244f4d, 0x397360];
const TREE_AUTUMN = [0xd47d42, 0xe0b54e, 0xb85240, 0x709e52];
const CROP_TINTS = [0x8b6a42, 0xd8b85c, 0x6ba64e, 0xa8be5e];
const FLOWER_COLORS = [0xf7f2e4, 0xf5dc78, 0xdcccf5, 0xf2b8a8];

// geometrias compartilhadas entre todos os chunks de cenário (evita duplicação em GPU)
const SHARED_BOX_GEO = markShared(new THREE.BoxGeometry(1, 1, 1));
// a vegetação é quase toda a geometria do mapa (~170 mil copas): longe da câmera usa versões leves
const FOLIAGE_LOW_GEO = markShared(makeSculptedFoliageGeo(0.24, 0));
const FOLIAGE_MID_GEO = markShared(makeSculptedFoliageGeo(0.24, 1));
const FOLIAGE_LOD: LodGeos = [markShared(makeSculptedFoliageGeo(0.24, 2)), FOLIAGE_MID_GEO, FOLIAGE_LOW_GEO];
const HEDGE_LOD: LodGeos = [FOLIAGE_MID_GEO, FOLIAGE_LOW_GEO, FOLIAGE_LOW_GEO];
const PINE_LOD: LodGeos = [markShared(makeSoftPineGeo()), markShared(makeSoftPineGeo(7, 1, true)), markShared(makeSoftPineGeo(5, 1, true))];
const TRUNK_LOD: LodGeos = [
  markShared(new THREE.CylinderGeometry(0.03, 0.048, 0.29, 6)),
  markShared(new THREE.CylinderGeometry(0.03, 0.048, 0.29, 4, 1, true)),
  null,
];
const SHARED_ROCK_GEO = markShared(new THREE.DodecahedronGeometry(0.35, 0));
const SHARED_GABLE_GEO = markShared(makeGableGeometry());
const SHARED_SAW_GEO = markShared(makeSawtoothGeo());
const SHARED_CYL_GEO = markShared(new THREE.CylinderGeometry(0.46, 0.52, 1, 12));
const SHARED_DOME_GEO = markShared(new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2));
const SHARED_COOLING_GEO = markShared(makeCoolingTowerGeo());
const SHARED_HEAP_GEO = markShared(new THREE.ConeGeometry(0.65, 1, 7));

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
    heap: new THREE.MeshStandardMaterial({ roughness: 0.98, flatShading: true }),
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

  const trunks: { matrix: THREE.Matrix4 }[] = [];
  const roundCrowns: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const coneCrowns: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const bushes: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const hedges: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const flowers: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const rocks: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const fields: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];

  const housesBodyA: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const housesBodyB: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const aptsBodyA: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const aptsBodyB: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const officesBody: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const factoryBody: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const plainWalls: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const roofsFlat: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const roofsGable: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const roofsSaw: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const cyls: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const domes: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const coolingTowers: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
  const coalHeaps: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];

  const dummy = new THREE.Object3D();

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
        roundCrowns.push({ matrix: dummy.matrix.clone(), color: col.clone().multiplyScalar(0.94 + k * 0.06) });
      }
    }
  };

  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const i = w.idx(x, y);
      const o = w.obj[i];
      const d = w.objData[i];

      // plantações: mantém o relevo contínuo (ZERO z-fighting!) e adiciona cerca viva CHEIA e contínua nas bordas
      if (w.terrain[i] === Terrain.Field && !w.road[i] && !w.track[i]) {
        const cx = x + 0.5;
        const cz = y + 0.5;
        const fid = w.fieldId[i];
        for (let e = 0; e < 4; e++) {
          const nx = x + EDGE_DX[e];
          const ny = y + EDGE_DY[e];
          if (w.inside(nx, ny) && w.fieldId[w.idx(nx, ny)] === fid) continue;
          const isHoriz = EDGE_DY[e] !== 0;
          // 5 arbustos sobrepostos formando sebe contínua e orgânica (sem efeito "bolinhas soltas")
          for (let k = -2; k <= 2; k++) {
            const t = k * 0.21;
            const hx = cx + EDGE_DX[e] * 0.48 + (isHoriz ? t : 0);
            const hz = cz + EDGE_DY[e] * 0.48 + (!isHoriz ? t : 0);
            dummy.position.set(hx, sampleVisualY(hx, hz) + 0.055, hz);
            dummy.rotation.set(0, hash2(x + k, y, 277) * 6, 0);
            const sc = 0.42 + hash2(x, y + k, 281) * 0.1;
            dummy.scale.set(isHoriz ? sc * 1.15 : sc * 0.62, sc * 0.68, isHoriz ? sc * 0.62 : sc * 1.15);
            dummy.updateMatrix();
            hedges.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(k % 2 === 0 ? 0x417440 : 0x52884b) });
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
            dummy.position.set(bx, by + 0.08, bz);
            dummy.rotation.set(0, hash2(x, y, 421) * 6, 0);
            dummy.scale.set(0.32, 0.26, 0.32);
            dummy.updateMatrix();
            bushes.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x528a4e) });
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
          dummy.position.set(cx, by + 0.03 - plH * 0.5, cz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.96, plH, 0.96);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x6da85a) });

          dummy.position.set(cx, by + 0.07, cz);
          dummy.scale.set(0.4, 0.1, 0.4);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xc9c3b6) });
          dummy.position.set(cx, by + 0.11, cz);
          dummy.scale.set(0.3, 0.06, 0.3);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x5bbad6) });
          dummy.position.set(cx, by + 0.19, cz);
          dummy.scale.set(0.08, 0.22, 0.08);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xe0dacb) });

          for (const [ox, oz] of [[-0.29, -0.29], [0.29, -0.29], [-0.29, 0.29], [0.29, 0.29]]) {
            addTree(cx + ox, cz + oz, 0, x * 19 + y * 23 + ox * 10 + oz * 30);
          }
          continue;
        }

        if (def.kind === 'church') {
          const plH = ELEV * 1.45;
          dummy.position.set(cx, by + 0.03 - plH * 0.5, cz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.94, plH, 0.94);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xc9c3b6) });

          dummy.position.set(cx + 0.06, by + 0.28, cz);
          dummy.scale.set(0.68, 0.56, 0.5);
          dummy.updateMatrix();
          housesBodyA.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(def.wall) });

          dummy.position.set(cx + 0.06, by + 0.56, cz);
          dummy.scale.set(0.74, 0.28, 0.58);
          dummy.updateMatrix();
          roofsGable.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(def.roof) });

          dummy.position.set(cx - 0.25, by + 0.62, cz + 0.14);
          dummy.scale.set(0.24, 1.24, 0.24);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(def.wall) });

          dummy.position.set(cx - 0.25, by + 1.56, cz + 0.14);
          dummy.scale.set(0.22, 0.72, 0.22);
          dummy.updateMatrix();
          coneCrowns.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x46586a) });

          // cruz dourada
          dummy.position.set(cx - 0.25, by + 1.98, cz + 0.14);
          dummy.scale.set(0.03, 0.16, 0.03);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xe5c058) });
          continue;
        }

        // lote urbano / fundação sólida descendo dentro do morro (NUNCA flutua na encosta!)
        const drop = (Math.max(...tc) - Math.min(...tc)) * ELEV;
        const padH = Math.max(0.05, drop + ELEV * 0.45);
        dummy.position.set(cx, by + 0.02 - padH * 0.5, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.95, padH, 0.95);
        dummy.updateMatrix();
        plainWalls.push({
          matrix: dummy.matrix.clone(),
          color: new THREE.Color(def.kind === 'house' ? 0x6ba057 : 0xc6c0b4),
        });
        // muro de pedra abaixo do gramado do quintal se houver desnível
        if (drop > 0.01 && !w.foundation[i]) {
          const fH = drop + ELEV * 0.65;
          dummy.position.set(cx, by - 0.02 - fH * 0.5, cz);
          dummy.scale.set(0.96, fH, 0.96);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xb4aa9a) });
        }

        const rotY = Math.floor(hash2(x, y, 173) * 4) * (Math.PI / 2);
        const size = 1 - def.inset * 2;
        const fh = def.kind === 'office' ? 0.23 : def.kind === 'apartment' ? 0.22 : 0.23;
        // coerência histórica 1950: limita altura de prédios comerciais em cidades pequenas
        const town = w.towns[w.townAt[i]];
        const capFloors = def.kind === 'office' && (!town || town.population < 1800) ? Math.min(def.floors, 5) : def.floors;
        const h = Math.max(0.25, capFloors * fh + 0.09);
        // suaviza tom de prédios comerciais escuros para harmonizar com a cidade de 1950
        const officeWarm = [0xd6cfc2, 0xc4ccd4, 0xd8c8b4, 0xbec9d2];
        const wallColor = def.kind === 'office' ? new THREE.Color(officeWarm[d % officeWarm.length]) : new THREE.Color(def.wall);
        const roofColor = new THREE.Color(def.roof);
        const useB = hash2(x, y, 181) > 0.5;

        dummy.position.set(cx, by + h * 0.5, cz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(size, h, size);
        dummy.updateMatrix();

        if (def.kind === 'office') officesBody.push({ matrix: dummy.matrix.clone(), color: wallColor });
        else if (def.kind === 'apartment') (useB ? aptsBodyB : aptsBodyA).push({ matrix: dummy.matrix.clone(), color: wallColor });
        else (useB ? housesBodyB : housesBodyA).push({ matrix: dummy.matrix.clone(), color: wallColor });

        // arbusto fofo no quintal das casas
        if (def.kind === 'house' && hash2(x, y, 193) < 0.7) {
          const sx = cx + (hash2(x, y, 197) < 0.5 ? -0.34 : 0.34);
          const sz = cz + (hash2(x, y, 199) < 0.5 ? -0.34 : 0.34);
          dummy.position.set(sx, by + 0.08, sz);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(0.26, 0.22, 0.26);
          dummy.updateMatrix();
          bushes.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x4a874f) });
        }

        if (def.roofType === 'flat') {
          dummy.position.set(cx, by + h + 0.03, cz);
          dummy.rotation.set(0, rotY, 0);
          dummy.scale.set(size + 0.05, 0.06, size + 0.05);
          dummy.updateMatrix();
          roofsFlat.push({ matrix: dummy.matrix.clone(), color: roofColor });
          if (def.kind === 'office' && h > 1.0) {
            dummy.position.set(cx + 0.1, by + h + 0.12, cz - 0.08);
            dummy.scale.set(0.22, 0.16, 0.22);
            dummy.updateMatrix();
            roofsFlat.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x9ca4ad) });
            dummy.position.set(cx - 0.16, by + h + 0.22, cz + 0.14);
            dummy.scale.set(0.024, 0.38, 0.024);
            dummy.updateMatrix();
            cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x525c68) });
          } else if (def.kind === 'apartment') {
            dummy.position.set(cx - 0.12, by + h + 0.1, cz - 0.1);
            dummy.scale.set(0.18, 0.11, 0.15);
            dummy.updateMatrix();
            roofsFlat.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x8e959c) });
          }
        } else {
          const rh = def.kind === 'house' ? 0.24 : 0.27;
          dummy.position.set(cx, by + h, cz);
          dummy.rotation.set(0, rotY + (def.roofType === 'gable-v' ? Math.PI / 2 : 0), 0);
          dummy.scale.set(size + 0.1, rh, size + 0.1);
          dummy.updateMatrix();
          roofsGable.push({ matrix: dummy.matrix.clone(), color: roofColor });

          if (def.kind === 'house' && hash2(x, y, 229) < 0.72) {
            dummy.position.set(cx - size * 0.2, by + h + rh * 0.72, cz - size * 0.15);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(0.07, 0.18, 0.07);
            dummy.updateMatrix();
            plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x8c5244) });
          }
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
        dummy.rotation.set(0, 0, 0);

        // pátio de terra batida / cascalho industrial sob cada tile de indústria
        const padColor = key.startsWith('coal') ? 0x5e564e : key.startsWith('farm') ? 0x9c8b68 : 0x8a847b;
        const indPadH = Math.max(0.06, (Math.max(...tc) - Math.min(...tc)) * ELEV + ELEV * 0.4);
        dummy.position.set(cx, by + 0.015 - indPadH * 0.5, cz);
        dummy.scale.set(0.98, indPadH, 0.98);
        dummy.updateMatrix();
        plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(padColor) });

        if (key === 'coal_heap') {
          for (const [ox, oz, s] of [[-0.18, -0.1, 0.4], [0.2, 0.16, 0.3], [0.16, -0.2, 0.22]]) {
            dummy.position.set(cx + ox, by + s * 0.42, cz + oz);
            dummy.scale.set(s, s * 0.78, s);
            dummy.updateMatrix();
            coalHeaps.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x282625) });
          }
        } else if (key === 'coal_building') {
          // prédio de tijolo com telhado duas águas real (sem caixa marrom chapada!)
          dummy.position.set(cx, by + 0.24, cz);
          dummy.scale.set(0.78, 0.48, 0.68);
          dummy.updateMatrix();
          factoryBody.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xa65c44) });
          dummy.position.set(cx, by + 0.48, cz);
          dummy.scale.set(0.84, 0.26, 0.74);
          dummy.updateMatrix();
          roofsGable.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x4d545d) });
        } else if (key === 'coal_shed') {
          // galpão metálico com moega/silo e pilha pequena
          dummy.position.set(cx - 0.06, by + 0.2, cz);
          dummy.scale.set(0.7, 0.4, 0.62);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x7c7972) });
          dummy.position.set(cx - 0.06, by + 0.4, cz);
          dummy.scale.set(0.76, 0.18, 0.68);
          dummy.updateMatrix();
          roofsSaw.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x525a64) });
          dummy.position.set(cx + 0.3, by + 0.14, cz + 0.18);
          dummy.scale.set(0.24, 0.28, 0.24);
          dummy.updateMatrix();
          coalHeaps.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x242220) });
        } else if (key === 'coal_yard') {
          // pátio aberto com contêiner/equipamento e montinho de carvão (evita fileira de caixas iguais!)
          dummy.position.set(cx - 0.16, by + 0.1, cz - 0.14);
          dummy.scale.set(0.32, 0.2, 0.2);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x8c5c3e) });
          dummy.position.set(cx + 0.18, by + 0.12, cz + 0.16);
          dummy.scale.set(0.28, 0.24, 0.28);
          dummy.updateMatrix();
          coalHeaps.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x2a2826) });
          dummy.position.set(cx + 0.2, by + 0.11, cz - 0.18);
          dummy.scale.set(0.2, 0.22, 0.2);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xb8a378) });
        } else if (key === 'power_cooling') {
          dummy.position.set(cx, by, cz);
          dummy.scale.set(0.95, 1.38, 0.95);
          dummy.updateMatrix();
          coolingTowers.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xd9d2c6) });
          chimneys.push({ x: cx, y: by + 1.44, z: cz, size: 0.48, color: 0xf8fbff });
        } else if (key === 'power_chimney' || key === 'factory_chimney') {
          const isPower = key === 'power_chimney';
          const h = isPower ? 1.85 : 1.55;
          dummy.position.set(cx, by + h * 0.5, cz);
          dummy.scale.set(0.18, h, 0.18);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(isPower ? 0xe5e0d6 : 0xa65442) });
          if (isPower) {
            dummy.position.set(cx, by + h - 0.16, cz);
            dummy.scale.set(0.195, 0.14, 0.195);
            dummy.updateMatrix();
            cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xc84336) });
          }
          chimneys.push({ x: cx, y: by + h + 0.08, z: cz, size: 0.28, color: isPower ? 0xc8ccd2 : 0x9fa3aa });
        } else if (key === 'farm_silo') {
          for (const [ox, oz] of [[-0.16, -0.12], [0.16, 0.12]]) {
            dummy.position.set(cx + ox, by + 0.44, cz + oz);
            dummy.scale.set(0.24, 0.88, 0.24);
            dummy.updateMatrix();
            cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xc2c6cc) });
            dummy.position.set(cx + ox, by + 0.88, cz + oz);
            dummy.scale.set(0.115, 0.115, 0.115);
            dummy.updateMatrix();
            domes.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xdce0e6) });
          }
        } else if (key === 'coal_tower') {
          // torre de içamento com base sólida + polia circular no topo
          dummy.position.set(cx, by + 0.24, cz + 0.1);
          dummy.scale.set(0.58, 0.48, 0.46);
          dummy.updateMatrix();
          factoryBody.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x9a5642) });
          dummy.position.set(cx, by + 0.48, cz + 0.1);
          dummy.scale.set(0.64, 0.16, 0.52);
          dummy.updateMatrix();
          roofsGable.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x495059) });
          dummy.position.set(cx, by + 0.64, cz - 0.16);
          dummy.scale.set(0.24, 1.02, 0.2);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x4c4038) });
          dummy.position.set(cx, by + 1.18, cz - 0.16);
          dummy.rotation.set(Math.PI / 2, 0, 0);
          dummy.scale.set(0.22, 0.06, 0.22);
          dummy.updateMatrix();
          cyls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x2b3038) });
          dummy.rotation.set(0, 0, 0);
        } else if (key === 'factory_hall') {
          dummy.position.set(cx, by + 0.28, cz);
          dummy.scale.set(0.86, 0.56, 0.78);
          dummy.updateMatrix();
          factoryBody.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xb86d52) });
          dummy.position.set(cx, by + 0.56, cz);
          dummy.scale.set(0.88, 0.22, 0.8);
          dummy.updateMatrix();
          roofsSaw.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x707882) });
        } else if (key === 'farm_barn') {
          dummy.position.set(cx, by + 0.24, cz);
          dummy.scale.set(0.82, 0.48, 0.66);
          dummy.updateMatrix();
          plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0xb23e30) });
          dummy.position.set(cx, by + 0.48, cz);
          dummy.scale.set(0.88, 0.28, 0.74);
          dummy.updateMatrix();
          roofsGable.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(0x524640) });
        } else if (key === 'factory_yard') {
          for (const [ox, oz, c] of [[-0.2, -0.16, 0x3b6ea8], [0.16, -0.12, 0xb86a3a], [-0.08, 0.18, 0x4c8a56]]) {
            dummy.position.set(cx + ox, by + 0.14, cz + oz);
            dummy.scale.set(0.32, 0.26, 0.16);
            dummy.updateMatrix();
            plainWalls.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(c) });
          }
        } else {
          const isHall = key === 'power_hall';
          const col = isHall ? 0xc8baa2 : 0xcfc6b5;
          const h = isHall ? 0.66 : 0.4;
          dummy.position.set(cx, by + h * 0.5, cz);
          dummy.scale.set(0.82, h, 0.74);
          dummy.updateMatrix();
          factoryBody.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(col) });
          dummy.position.set(cx, by + h + 0.04, cz);
          dummy.scale.set(0.86, 0.08, 0.78);
          dummy.updateMatrix();
          roofsFlat.push({ matrix: dummy.matrix.clone(), color: new THREE.Color(isHall ? 0x677078 : 0x5c4842) });
        }
      }
    }
  }

  const boxGeo = SHARED_BOX_GEO;

  const rockGeo = SHARED_ROCK_GEO;
  const gableGeo = SHARED_GABLE_GEO;
  const sawGeo = SHARED_SAW_GEO;
  const cylGeo = SHARED_CYL_GEO;
  const domeGeo = SHARED_DOME_GEO;
  const coolingGeo = SHARED_COOLING_GEO;
  const heapGeo = SHARED_HEAP_GEO;

  const mats = sceneryMaterials(tex);
  const lods: { mesh: THREE.InstancedMesh; geos: LodGeos }[] = [];
  const addLod = (geos: LodGeos, mat: THREE.Material, items: { matrix: THREE.Matrix4; color?: THREE.Color }[]) => {
    const mesh = makeInstanced(group, geos[0], mat, items);
    if (mesh) lods.push({ mesh, geos });
  };
  addLod(TRUNK_LOD, mats.trunk, trunks);
  addLod(FOLIAGE_LOD, mats.foliage, roundCrowns);
  addLod(PINE_LOD, mats.foliage, coneCrowns);
  addLod(HEDGE_LOD, mats.foliage, [...bushes, ...hedges]);
  makeInstanced(group, rockGeo, mats.rock, rocks);

  // evita avisos de variáveis não usadas
  void CROP_TINTS;
  void FLOWER_COLORS;
  void flowers;
  void fields;

  makeInstanced(group, boxGeo, mats.houseA, housesBodyA);
  makeInstanced(group, boxGeo, mats.houseB, housesBodyB);
  makeInstanced(group, boxGeo, mats.aptA, aptsBodyA);
  makeInstanced(group, boxGeo, mats.aptB, aptsBodyB);
  makeInstanced(group, boxGeo, mats.office, officesBody);
  makeInstanced(group, boxGeo, mats.factory, factoryBody);
  makeInstanced(group, boxGeo, mats.wall, plainWalls);
  makeInstanced(group, boxGeo, mats.roofFlat, roofsFlat);
  makeInstanced(group, gableGeo, mats.roofTile, roofsGable);
  makeInstanced(group, sawGeo, mats.roofSaw, roofsSaw);
  makeInstanced(group, cylGeo, mats.cylinder, cyls);
  makeInstanced(group, domeGeo, mats.dome, domes);
  makeInstanced(group, coolingGeo, mats.cooling, coolingTowers);
  makeInstanced(group, heapGeo, mats.heap, coalHeaps);

  return {
    group,
    emissiveMaterials: [mats.houseA, mats.houseB, mats.aptA, mats.aptB, mats.office, mats.factory],
    chimneys,
    setDetail: (level) => {
      for (const { mesh, geos } of lods) {
        const geo = geos[level];
        mesh.visible = !!geo;
        if (geo) mesh.geometry = geo;
      }
    },
    dispose: () => disposeObject3D(group),
  };
}
