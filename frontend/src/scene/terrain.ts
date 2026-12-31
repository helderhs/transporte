import * as THREE from 'three';
import { fbm, makeNoise2D } from '@engine/core/noise';
import { INDUSTRY, INDUSTRY_KINDS, type IndustryKind } from '@engine/world/industry';
import { Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { CHUNK_SIZE, disposeObject3D, markShared, type TileBounds } from './dispose';
import { paintsMound, paintsRelief, ReliefMaps } from './relief';
import type { ProceduralTextures } from './textures';
import { tunnelMounds } from './tunnels';
import { Water } from './water';
import { patchShader } from './wind';

/** Escala vertical: 1 nível de altura do World -> unidades 3D. */
export const ELEV = 0.28;

export function tileTo3D(fx: number, fy: number, hLevels: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(fx, hLevels * ELEV, fy);
}

/** Passadas de suavização: cada uma espalha uma mudança por mais um canto. */
const SMOOTH_PASSES = 3;

/**
 * Altura visual por canto: suavizada em áreas naturais, exata onde há obras. Escreve em `out` só os cantos de `b` (inclusive);
 * a conta usa uma margem em volta, então refazer um pedaço dá o mesmo resultado que refazer o mapa todo.
 */
function smoothHeights(w: World, out: Float32Array, b: TileBounds) {
  const N = w.size;
  const x0 = Math.max(0, b.x0 - SMOOTH_PASSES);
  const y0 = Math.max(0, b.y0 - SMOOTH_PASSES);
  const x1 = Math.min(N, b.x1 + SMOOTH_PASSES);
  const y1 = Math.min(N, b.y1 + SMOOTH_PASSES);
  const cols = x1 - x0 + 1;
  const rows = y1 - y0 + 1;

  const fixed = (tx: number, ty: number) => {
    if (!w.inside(tx, ty)) return false;
    const i = w.idx(tx, ty);
    if (w.track[i] || w.road[i] || w.foundation[i] || w.bridgeAt[i] >= 0 || w.tunnelAt[i] >= 0) return true;
    return (w.obj[i] !== Obj.None && w.obj[i] !== Obj.Trees) || w.terrain[i] === Terrain.Water;
  };

  let cur = new Float32Array(cols * rows);
  const pinned = new Uint8Array(cols * rows);
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      const k = (cy - y0) * cols + cx - x0;
      cur[k] = w.corner(cx, cy);
      if (cx === 0 || cy === 0 || cx === N || cy === N || fixed(cx - 1, cy - 1) || fixed(cx, cy - 1) || fixed(cx - 1, cy) || fixed(cx, cy)) pinned[k] = 1;
    }
  }

  for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
    const next = cur.slice();
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const k = y * cols + x;
        if (pinned[k]) continue;
        const avg = (cur[k - 1] + cur[k + 1] + cur[k - cols] + cur[k + cols]) * 0.25;
        const diag = (cur[k - cols - 1] + cur[k - cols + 1] + cur[k + cols - 1] + cur[k + cols + 1]) * 0.25;
        next[k] = cur[k] * 0.36 + avg * 0.44 + diag * 0.2;
      }
    }
    cur = next;
  }

  const stride = N + 1;
  for (let cy = Math.max(0, b.y0); cy <= Math.min(N, b.y1); cy++) {
    for (let cx = Math.max(0, b.x0); cx <= Math.min(N, b.x1); cx++) out[cy * stride + cx] = cur[(cy - y0) * cols + cx - x0];
  }
}

function sampleGrid(grid: Float32Array, stride: number, N: number, fx: number, fy: number): number {
  const x = Math.max(0, Math.min(N, fx));
  const y = Math.max(0, Math.min(N, fy));
  const x0 = Math.min(N - 1, Math.floor(x));
  const y0 = Math.min(N - 1, Math.floor(y));
  const tx = x - x0;
  const ty = y - y0;
  const a = grid[y0 * stride + x0];
  const b = grid[y0 * stride + x0 + 1];
  const c = grid[(y0 + 1) * stride + x0];
  const d = grid[(y0 + 1) * stride + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

function mixColor(out: THREE.Color, a: THREE.Color, b: THREE.Color, t: number) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  out.setRGB(a.r + (b.r - a.r) * k, a.g + (b.g - a.g) * k, a.b + (b.b - a.b) * k);
}

const C_GRASS_A = new THREE.Color(0x559449);
const C_GRASS_B = new THREE.Color(0x7eb55e);
const C_GRASS_MEADOW = new THREE.Color(0x90ba60);
const C_GRASS_DRY = new THREE.Color(0x9ca45b);
const C_HIGH_GRASS = new THREE.Color(0x49774b);
const C_ROCK = new THREE.Color(0x8c877c);
const C_ROCK_DARK = new THREE.Color(0x6b6a65);
const C_SAND = new THREE.Color(0xe6d6a8);
const C_WET_SAND = new THREE.Color(0xc2a97e);
const C_SEABED = new THREE.Color(0x28677e);
const C_DIRT = new THREE.Color(0x9e8666);
const C_PAVED = new THREE.Color(0xc9c3b6);
const C_ROUGH = new THREE.Color(0x848b58);
/** chão da mata: mais escuro embaixo das copas, e a árvore não parece solta no gramado */
const C_WOODS = new THREE.Color(0x3f6638);
const C_CROPS = [
  new THREE.Color(0x8a6843),
  new THREE.Color(0xd2b157),
  new THREE.Color(0x7d8f4c),
  new THREE.Color(0xa09a4e),
];
/** Pátio em volta das indústrias: mina, fazenda e as demais. */
const C_YARD = Object.fromEntries(INDUSTRY_KINDS.map((k) => [k, new THREE.Color(INDUSTRY[k].yard)])) as Record<IndustryKind, THREE.Color>;

export interface TerrainResult {
  group: THREE.Group;
  water: Water;
  sampleVisualY: (fx: number, fy: number) => number;
  /** Cor do chão naquele ponto (a do vértice mais próximo, sem a textura). */
  colorAt: (fx: number, fy: number, out: THREE.Color) => void;
  /** Raymarch O(1) contra a superfície do terreno — instantâneo mesmo em mapas gigantes. */
  pickRay: (ray: THREE.Ray, out: THREE.Vector3) => boolean;
  /** Reconstrói somente os chunks de terreno afetados pela área alterada. */
  updateArea: (bounds: TileBounds) => void;
  dispose: () => void;
}

/**
 * Terreno contínuo PBR em chunks (32x32 tiles) com frustum culling, micro-textura, bump map,
 * água (water.ts) e diorama geológico nas bordas.
 */
export function buildTerrain(w: World, tex: ProceduralTextures): TerrainResult {
  const N = w.size;
  const stride = N + 1;
  const sub = 2;
  const V = N * sub;
  const vStride = V + 1;
  const chunksPerSide = Math.ceil(N / CHUNK_SIZE);

  const smoothH = new Float32Array(stride * stride);
  smoothHeights(w, smoothH, { x0: 0, y0: 0, x1: N, y1: N });
  const noise1 = makeNoise2D(w.seed + 131);
  const noise2 = makeNoise2D(w.seed + 409);

  const waterFrac = new Float32Array(vStride * vStride);
  const shoreTexData = new Uint8Array(vStride * vStride);
  const shoreTex = new THREE.DataTexture(shoreTexData, vStride, vStride, THREE.RedFormat);
  shoreTex.magFilter = THREE.LinearFilter;
  shoreTex.minFilter = THREE.LinearFilter;

  const tmp = new THREE.Color();
  const baseCol = new THREE.Color();
  const extraCol = new THREE.Color();

  const sampleWaterBlend = (fx: number, fy: number): number => {
    let sum = 0;
    let wgt = 0;
    let dry = true;
    const bx = Math.floor(fx);
    const by = Math.floor(fy);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = bx + dx;
        const ty = by + dy;
        const k = Math.max(0, 1 - Math.hypot(fx - (tx + 0.5), fy - (ty + 0.5)) / 1.48);
        if (k <= 0) continue;
        const kw = k * k;
        const isW = w.isWater(tx, ty) ? 1 : 0;
        if (isW && Math.abs(fx - tx - 0.5) <= 0.5 && Math.abs(fy - ty - 0.5) <= 0.5) dry = false;
        sum += isW * kw;
        wgt += kw;
      }
    }
    // longe da beira do tile a terra não afunda: um aterro de 1 tile entre duas águas continua sendo terra
    return dry ? Math.min(sum / wgt, 0.08) : sum / wgt;
  };

  /** Quanto de água há em volta de cada vértice desta área (0 = terra firme, 1 = água aberta). */
  const measureShore = ({ x0, y0, x1, y1 }: TileBounds) => {
    // só faz a conta perto de água
    const cols = x1 - x0 + 1;
    const near = new Uint8Array(cols * (y1 - y0 + 1));
    for (let y = y0 - 2; y <= y1 + 2; y++) {
      for (let x = x0 - 2; x <= x1 + 2; x++) {
        if (!w.isWater(x, y)) continue;
        for (let ny = Math.max(y0, y - 2); ny <= Math.min(y1, y + 2); ny++) for (let nx = Math.max(x0, x - 2); nx <= Math.min(x1, x + 2); nx++) near[(ny - y0) * cols + nx - x0] = 1;
      }
    }
    let changed = false;
    for (let vz = y0 * sub; vz <= (y1 + 1) * sub; vz++) {
      for (let vx = x0 * sub; vx <= (x1 + 1) * sub; vx++) {
        const wf = near[(Math.min(y1, vz >> 1) - y0) * cols + Math.min(x1, vx >> 1) - x0] ? sampleWaterBlend(vx / sub, vz / sub) : 0;
        const vi = vz * vStride + vx;
        if (Math.abs(waterFrac[vi] - wf) < 1e-6) continue;
        waterFrac[vi] = wf;
        shoreTexData[vi] = Math.round(wf * 255);
        changed = true;
      }
    }
    if (changed) shoreTex.needsUpdate = true;
  };
  measureShore({ x0: 0, y0: 0, x1: N - 1, y1: N - 1 });

  const mat = markShared(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: tex.terrainDetail,
      bumpMap: tex.terrainBump,
      bumpScale: 0.16,
      roughness: 0.92,
      metalness: 0.02,
    }),
  );
  patchShader(mat, 'terrain', paintsRelief);
  const soil = markShared(mat.clone());
  patchShader(soil, 'mound', paintsMound);
  const relief = new ReliefMaps(w, smoothH, ELEV);

  const chunksGroup = new THREE.Group();
  const chunkMeshes = new Map<string, THREE.Mesh>();

  const hasWay = (x: number, y: number) => {
    if (!w.inside(x, y)) return false;
    const i = w.idx(x, y);
    return w.road[i] !== 0 || w.track[i] !== 0;
  };

  const buildChunkGeo = (cx: number, cy: number): THREE.BufferGeometry => {
    const tx0 = cx * CHUNK_SIZE;
    const ty0 = cy * CHUNK_SIZE;
    const tx1 = Math.min(N, tx0 + CHUNK_SIZE);
    const ty1 = Math.min(N, ty0 + CHUNK_SIZE);
    const vx0 = tx0 * sub;
    const vz0 = ty0 * sub;
    const vx1 = tx1 * sub;
    const vz1 = ty1 * sub;
    const lw = vx1 - vx0 + 1;
    const lh = vz1 - vz0 + 1;

    // 1 anel extra de vértices para normais contínuas entre chunks vizinhos (zero costura!)
    const positions = new Float32Array(lw * lh * 3);
    const uvs = new Float32Array(lw * lh * 2);
    const colors = new Float32Array(lw * lh * 3);

    for (let lz = 0; lz < lh; lz++) {
      const vz = vz0 + lz;
      const fy = vz / sub;
      for (let lx = 0; lx < lw; lx++) {
        const vx = vx0 + lx;
        const fx = vx / sub;
        const li = lz * lw + lx;
        const wf = waterFrac[vz * vStride + vx];

        let hRaw = sampleGrid(smoothH, stride, N, fx, fy);
        // sob uma via, o meio do tile segue as duas faces planas da simulação (World.surfaceZ): a média dos cantos furaria a pista
        if (vx & 1 && vz & 1 && hasWay(vx >> 1, vz >> 1)) {
          const [hN, hE, hS, hW] = w.terrainCorners(vx >> 1, vz >> 1);
          hRaw = hN === hS ? hN : (hE + hW) / 2;
        }
        const seaDip = wf > 0.08 ? Math.min(1, (wf - 0.08) / 0.72) * 1.55 : 0;
        const y = (hRaw - seaDip) * ELEV;

        positions[li * 3] = fx;
        positions[li * 3 + 1] = y;
        positions[li * 3 + 2] = fy;
        uvs[li * 2] = fx / N;
        uvs[li * 2 + 1] = fy / N;

        const nA = fbm(noise1, fx / 11, fy / 11, 3);
        const nB = fbm(noise2, fx / 4.2, fy / 4.2, 2);
        mixColor(baseCol, C_GRASS_A, C_GRASS_B, Math.max(0, Math.min(1, nA * 1.15 - 0.05)));
        if (nA > 0.52) mixColor(baseCol, baseCol, C_GRASS_MEADOW, Math.min(0.75, (nA - 0.52) * 1.25));
        if (nB > 0.53) mixColor(baseCol, baseCol, C_GRASS_DRY, Math.min(0.58, (nB - 0.53) * 1.05));
        if (hRaw > 2.0) mixColor(baseCol, baseCol, C_HIGH_GRASS, Math.min(0.72, (hRaw - 2.0) / 3.5));

        let fField = 0;
        let fDirt = 0;
        let fPaved = 0;
        let fYard = 0;
        let yard = C_YARD.coal;
        let fRough = 0;
        let fWoods = 0;
        let cropIdx = 0;
        let cWgt = 0;
        const bx = Math.floor(fx);
        const by = Math.floor(fy);
        for (let dy = -1; dy <= 0; dy++) {
          for (let dx = -1; dx <= 0; dx++) {
            const tx = bx + dx;
            const ty = by + dy;
            if (!w.inside(tx, ty)) continue;
            const k = Math.max(0, 1 - Math.hypot(fx - (tx + 0.5), fy - (ty + 0.5)) / 0.94);
            if (k <= 0) continue;
            const i = w.idx(tx, ty);
            const t = w.terrain[i];
            if (w.obj[i] === Obj.Industry) {
              const kind = w.industries[w.industryAt[i]]?.kind;
              if (kind) yard = C_YARD[kind];
              fYard += k;
            } else if (t === Terrain.Field) {
              fField += k;
              if (k > cWgt) {
                cWgt = k;
                cropIdx = w.crop[i] & 3;
              }
            } else if (t === Terrain.Dirt) fDirt += k;
            else if (t === Terrain.Paved || w.obj[i] === Obj.Station) fPaved += k;
            else if (t === Terrain.Rough) fRough += k;
            if (w.obj[i] === Obj.Trees) fWoods += k * Math.min(4, w.objData[i] & 7);
            cWgt += k * 0.0001;
          }
        }
        if (fRough > 0) mixColor(baseCol, baseCol, C_ROUGH, Math.min(0.76, fRough * 0.62));
        if (fWoods > 0) mixColor(baseCol, baseCol, C_WOODS, Math.min(0.62, fWoods * 0.17));
        if (fField > 0) {
          mixColor(baseCol, baseCol, C_CROPS[cropIdx], Math.min(0.94, fField * 0.92));
        }
        if (fYard > 0) mixColor(baseCol, baseCol, yard, Math.min(0.85, fYard * 0.8));
        if (fDirt > 0) mixColor(baseCol, baseCol, C_DIRT, Math.min(0.9, fDirt * 0.86));
        if (fPaved > 0) mixColor(baseCol, baseCol, C_PAVED, Math.min(0.92, fPaved * 0.92));

        const hL = sampleGrid(smoothH, stride, N, fx - 0.5, fy);
        const hR = sampleGrid(smoothH, stride, N, fx + 0.5, fy);
        const hU = sampleGrid(smoothH, stride, N, fx, fy - 0.5);
        const hD = sampleGrid(smoothH, stride, N, fx, fy + 0.5);
        const slope = Math.hypot(hR - hL, hD - hU);
        if (slope > 0.68 && wf < 0.16) {
          mixColor(extraCol, C_ROCK, C_ROCK_DARK, nB * 0.65);
          mixColor(baseCol, baseCol, extraCol, Math.min(0.78, (slope - 0.68) * 0.95));
        }

        // praia seca mais nítida -> areia molhada -> leito marinho
        if (wf > 0.02) mixColor(baseCol, baseCol, C_SAND, Math.min(1, (wf - 0.02) / 0.2));
        if (wf > 0.22) mixColor(baseCol, baseCol, C_WET_SAND, Math.min(1, (wf - 0.22) / 0.24));
        if (wf > 0.44) mixColor(baseCol, baseCol, C_SEABED, Math.min(1, (wf - 0.44) / 0.46));

        tmp.copy(baseCol);
        colors[li * 3] = tmp.r;
        colors[li * 3 + 1] = tmp.g;
        colors[li * 3 + 2] = tmp.b;
      }
    }

    const indices: number[] = [];
    for (let lz = 0; lz < lh - 1; lz++) {
      const vz = vz0 + lz;
      const ty = vz >> 1;
      for (let lx = 0; lx < lw - 1; lx++) {
        const vx = vx0 + lx;
        const tx = vx >> 1;
        // escava a boca do túnel (piso e portal de pedra fecham o vão sem a grama engolir o trilho!)
        if (w.inside(tx, ty) && w.obj[w.idx(tx, ty)] === Obj.Tunnel) continue;
        // sobre a fundação de uma via, quem desenha o chão é `buildFoundations`
        if (w.inside(tx, ty) && lawnOn(w, w.idx(tx, ty))) continue;
        const a = lz * lw + lx;
        const b = a + 1;
        const c = a + lw;
        const d = c + 1;
        // com via, a dobra passa pelos cantos do tile, igual à simulação
        if (((vx ^ vz) & 1) === 0 && hasWay(tx, ty)) indices.push(a, c, d, a, d, b);
        else indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  };

  const rebuildChunk = (cx: number, cy: number) => {
    const key = `${cx}_${cy}`;
    const geo = buildChunkGeo(cx, cy);
    const existing = chunkMeshes.get(key);
    if (existing) {
      existing.geometry.dispose();
      existing.geometry = geo;
      return;
    }
    const mesh = new THREE.Mesh(geo, mat);
    // não projeta sombra: as encostas são mais suaves que o sol mais baixo, então ela nunca apareceria
    mesh.receiveShadow = true;
    chunkMeshes.set(key, mesh);
    chunksGroup.add(mesh);
  };

  for (let cy = 0; cy < chunksPerSide; cy++) {
    for (let cx = 0; cx < chunksPerSide; cx++) {
      rebuildChunk(cx, cy);
    }
  }

  const water = new Water(N, shoreTex);

  let skirtGroup = buildDioramaSkirt(w, smoothH, stride, N, tex);
  // a mesma pedra a partida toda: criada na hora em que a primeira casa pede fundação, travava o jogo compilando o shader
  const foundGeo = markShared(new THREE.BoxGeometry(0.995, 1, 0.995));
  const foundMat = markShared(new THREE.MeshStandardMaterial({ map: tex.stoneMap, bumpMap: tex.stoneBump, bumpScale: 0.05, roughness: 0.9 }));
  const colorAt = (fx: number, fy: number, out: THREE.Color) => {
    const cx = Math.min(chunksPerSide - 1, Math.floor(fx / CHUNK_SIZE));
    const cy = Math.min(chunksPerSide - 1, Math.floor(fy / CHUNK_SIZE));
    const color = chunkMeshes.get(`${cx}_${cy}`)?.geometry.attributes.color;
    if (!color) return;
    const cols = (Math.min(N, (cx + 1) * CHUNK_SIZE) - cx * CHUNK_SIZE) * sub + 1;
    out.fromBufferAttribute(color as THREE.BufferAttribute, Math.round((fy - cy * CHUNK_SIZE) * sub) * cols + Math.round((fx - cx * CHUNK_SIZE) * sub));
  };
  const sampleVisualY = (fx: number, fy: number) => sampleGrid(smoothH, stride, N, fx, fy) * ELEV;
  /** o que fica por cima do terreno: fundações e o aterro das bocas de túnel (que existe mesmo vazio, como a pedra das fundações) */
  const buildAbove = () => {
    const g = buildFoundations(w, foundGeo, foundMat, mat, colorAt);
    const mounds = new THREE.Mesh(tunnelMounds(w, sampleVisualY, colorAt, ELEV), soil);
    mounds.receiveShadow = true;
    g.add(mounds);
    return g;
  };
  let foundGroup = buildAbove();

  const group = new THREE.Group();
  group.add(chunksGroup, skirtGroup, foundGroup, water.mesh);

  // Picking O(1) via raymarch na superfície (com bissecção para exatidão nos morros e rampas)
  const hitBox = new THREE.Box3(new THREE.Vector3(0, -1, 0), new THREE.Vector3(N, 1, N));
  const hitPt = new THREE.Vector3();
  const sampleH = (fx: number, fy: number) => {
    const x = Math.max(0, Math.min(N - 0.001, fx));
    const y = Math.max(0, Math.min(N - 0.001, fy));
    return w.surfaceZ(x, y) * ELEV;
  };

  const pickRay = (ray: THREE.Ray, out: THREE.Vector3): boolean => {
    hitBox.max.y = (w.maxHeight + 2) * ELEV;
    // com a câmera baixa ela já está dentro da caixa, e o ponto que `intersectBox` devolve é o da saída: começa nela mesma
    let tStart = 0;
    if (!hitBox.containsPoint(ray.origin)) {
      if (!ray.intersectBox(hitBox, hitPt)) return false;
      tStart = hitPt.distanceTo(ray.origin);
    }
    const tEnd = tStart + N * 2.2;
    // quanto o raio pode chegar mais perto do chão a cada passo: a descida dele mais a subida da encosta mais forte
    const closing = Math.abs(ray.direction.y) + Math.hypot(ray.direction.x, ray.direction.z) * ELEV * 1.5;
    let step = 0;
    let prevT = tStart;
    for (let t = tStart; t <= tEnd; t += step) {
      step = 0.25;
      const px = ray.origin.x + ray.direction.x * t;
      const py = ray.origin.y + ray.direction.y * t;
      const pz = ray.origin.z + ray.direction.z * t;
      if (px < -1 || px > N + 1 || pz < -1 || pz > N + 1) {
        if (t > tStart + 2) break;
        prevT = t;
        continue;
      }
      const gap = py - sampleH(px, pz);
      // longe do chão anda mais; rente a ele, devagar, para não pular a crista de um morro
      step = THREE.MathUtils.clamp((gap - 2 * ELEV) / closing, THREE.MathUtils.clamp(gap / closing, 0.04, 0.25), 8);
      if (gap <= 0) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) * 0.5;
          const mx = ray.origin.x + ray.direction.x * mid;
          const my = ray.origin.y + ray.direction.y * mid;
          const mz = ray.origin.z + ray.direction.z * mid;
          if (my <= sampleH(mx, mz)) hi = mid;
          else lo = mid;
        }
        const f = (lo + hi) * 0.5;
        out.set(
          ray.origin.x + ray.direction.x * f,
          ray.origin.y + ray.direction.y * f,
          ray.origin.z + ray.direction.z * f,
        );
        return out.x >= 0 && out.x < N && out.z >= 0 && out.z < N;
      }
      prevT = t;
    }
    return false;
  };

  const updateArea = (b: TileBounds) => {
    smoothHeights(w, smoothH, { x0: b.x0 - SMOOTH_PASSES, y0: b.y0 - SMOOTH_PASSES, x1: b.x1 + 1 + SMOOTH_PASSES, y1: b.y1 + 1 + SMOOTH_PASSES });
    relief.update({ x0: b.x0 - SMOOTH_PASSES * 2, y0: b.y0 - SMOOTH_PASSES * 2, x1: b.x1 + SMOOTH_PASSES * 2, y1: b.y1 + SMOOTH_PASSES * 2 });
    const x0 = Math.max(0, b.x0 - 2);
    const y0 = Math.max(0, b.y0 - 2);
    const x1 = Math.min(N - 1, b.x1 + 2);
    const y1 = Math.min(N - 1, b.y1 + 2);
    measureShore({ x0, y0, x1, y1 });

    const cx0 = Math.floor(x0 / CHUNK_SIZE);
    const cy0 = Math.floor(y0 / CHUNK_SIZE);
    const cx1 = Math.min(chunksPerSide - 1, Math.floor(x1 / CHUNK_SIZE));
    const cy1 = Math.min(chunksPerSide - 1, Math.floor(y1 / CHUNK_SIZE));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) rebuildChunk(cx, cy);
    }

    if (x0 === 0 || y0 === 0 || x1 === N - 1 || y1 === N - 1) {
      group.remove(skirtGroup);
      disposeObject3D(skirtGroup);
      skirtGroup = buildDioramaSkirt(w, smoothH, stride, N, tex);
      group.add(skirtGroup);
    }

    group.remove(foundGroup);
    disposeObject3D(foundGroup);
    foundGroup = buildAbove();
    group.add(foundGroup);
  };

  return {
    group,
    water,
    sampleVisualY,
    colorAt,
    pickRay,
    updateArea,
    dispose: () => {
      disposeObject3D(chunksGroup);
      disposeObject3D(skirtGroup);
      disposeObject3D(foundGroup);
      foundGeo.dispose();
      foundMat.dispose();
      mat.dispose();
      soil.dispose();
      water.dispose();
      relief.dispose();
      shoreTex.dispose();
    },
  };
}

function buildDioramaSkirt(w: World, smoothH: Float32Array, stride: number, N: number, tex: ProceduralTextures): THREE.Group {
  const g = new THREE.Group();
  const baseY = -1.75;
  const earthPos: number[] = [];
  const earthUvs: number[] = [];
  const waterPos: number[] = [];

  const pushEarth = (x0: number, z0: number, y0: number, x1: number, z1: number, y1: number, u0: number, u1: number) => {
    earthPos.push(x0, y0, z0, x0, baseY, z0, x1, y1, z1, x1, y1, z1, x0, baseY, z0, x1, baseY, z1);
    earthUvs.push(u0, 1, u0, 0, u1, 1, u1, 1, u0, 0, u1, 0);
  };
  const pushWater = (x0: number, z0: number, x1: number, z1: number) => {
    const top = -0.04;
    waterPos.push(x0, top, z0, x0, baseY, z0, x1, top, z1, x1, top, z1, x0, baseY, z0, x1, baseY, z1);
  };

  for (let i = 0; i < N; i++) {
    const u0 = i / N;
    const u1 = (i + 1) / N;
    if (w.isWater(i, 0)) pushWater(i + 1, 0, i, 0);
    else pushEarth(i + 1, 0, smoothH[i + 1] * ELEV, i, 0, smoothH[i] * ELEV, u1, u0);
    if (w.isWater(i, N - 1)) pushWater(i, N, i + 1, N);
    else pushEarth(i, N, smoothH[N * stride + i] * ELEV, i + 1, N, smoothH[N * stride + i + 1] * ELEV, u0, u1);
    if (w.isWater(0, i)) pushWater(0, i, 0, i + 1);
    else pushEarth(0, i, smoothH[i * stride] * ELEV, 0, i + 1, smoothH[(i + 1) * stride] * ELEV, u0, u1);
    if (w.isWater(N - 1, i)) pushWater(N, i + 1, N, i);
    else pushEarth(N, i + 1, smoothH[(i + 1) * stride + N] * ELEV, N, i, smoothH[i * stride + N] * ELEV, u1, u0);
  }

  if (earthPos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(earthPos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(earthUvs, 2));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: tex.skirtMap, roughness: 0.94, side: THREE.FrontSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    g.add(mesh);
  }

  if (waterPos.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(waterPos, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x1e668a,
      roughness: 0.2,
      metalness: 0.1,
      transparent: true,
      opacity: 0.86,
      side: THREE.FrontSide,
    });
    g.add(new THREE.Mesh(geo, mat));
  }

  // moldura/base em pedra grafite suave (sem preto absoluto)
  const botGeo = new THREE.BoxGeometry(N + 0.16, 0.36, N + 0.16);
  const botMat = new THREE.MeshStandardMaterial({ color: 0x32302e, roughness: 0.9 });
  const bot = new THREE.Mesh(botGeo, botMat);
  bot.position.set(N / 2, baseY - 0.18, N / 2);
  g.add(bot);
  return g;
}

/** Fundação de trilho ou rua: em cima dela há chão, como em volta. Nas de casa, estação e depósito, a pedra é coberta pela construção. */
const lawnOn = (w: World, i: number) => w.foundation[i] !== 0 && (w.track[i] !== 0 || w.road[i] !== 0) && (w.obj[i] === Obj.None || w.obj[i] === Obj.Waypoint);

/** Os muros das fundações: um bloco de pedra por tile, inclinado onde a via sobe, com o chão por cima se ali passa uma via. */
function buildFoundations(w: World, geo: THREE.BufferGeometry, mat: THREE.Material, ground: THREE.Material, colorAt: TerrainResult['colorAt']): THREE.Group {
  const N = w.size;
  const tiles: THREE.Matrix4[] = [];
  const pos: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const color = new THREE.Color();
  for (let i = 0; i < w.foundation.length; i++) {
    if (!w.foundation[i]) continue;
    const x = i % N;
    const y = (i / N) | 0;
    const [hN, hE, hS, hW] = w.tileCorners(x, y);
    const mid = (hN + hE + hS + hW) / 4;
    const alongX = (hE + hS - hN - hW) / 2;
    const alongY = (hS + hW - hN - hE) / 2;
    const h = Math.max(ELEV, (mid - Math.min(...w.terrainCorners(x, y)) + 0.25) * ELEV);
    // com chão por cima, a pedra fica um nada mais baixa e fecha a emenda com o tile do lado
    const lawn = lawnOn(w, i);
    const wide = lawn ? 1.006 : 1;
    tiles.push(new THREE.Matrix4().set(wide, 0, 0, x + 0.5, alongX * ELEV, h, alongY * ELEV, mid * ELEV - h * 0.5 - (lawn ? 0.006 : 0), 0, 0, wide, y + 0.5, 0, 0, 0, 1));
    if (!lawn) continue;
    const at = pos.length / 3;
    for (const [u, v, z] of [[0.5, 0.5, mid], [0, 0, hN], [0, 1, hW], [1, 1, hS], [1, 0, hE]]) {
      pos.push(x + u, z * ELEV, y + v);
      uv.push((x + u) / N, (y + v) / N);
      colorAt(x + u, y + v, color);
      col.push(color.r, color.g, color.b);
    }
    for (let k = 0; k < 4; k++) index.push(at, at + 1 + k, at + 1 + ((k + 1) & 3));
  }
  const group = new THREE.Group();
  if (index.length) {
    const top = new THREE.BufferGeometry();
    top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    top.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    top.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    top.setIndex(index);
    top.computeVertexNormals();
    const lawn = new THREE.Mesh(top, ground);
    lawn.receiveShadow = true;
    group.add(lawn);
  }
  // existe mesmo vazia, para o material já entrar na tela de carregamento (`warmUp`)
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, tiles.length));
  mesh.count = tiles.length;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  tiles.forEach((m, k) => mesh.setMatrixAt(k, m));
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return group;
}
