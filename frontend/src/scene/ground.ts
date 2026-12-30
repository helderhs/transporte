import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm, makeNoise2D, type Noise2D } from '@engine/core/noise';
import { hash2 } from '@engine/core/rng';
import { EDGE_DX, EDGE_DY, Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import type { TileBounds } from './dispose';
import type { TerrainResult } from './terrain';
import { HUG_GLSL, HUG_UNIFORMS } from './relief';
import { patchShader, WIND_GLSL, WIND_TIME } from './wind';

/** Canteiro: quadrado de tiles montado de uma vez e guardado. */
const PATCH = 8;
/** o capim nasce daqui para perto da câmera, encolhendo até sumir na borda */
const REACH = 30;
/** canteiros montados por quadro: andar com a câmera não pesa */
const BUDGET = 2;
const KEEP = 220;
const PETALS = [0xf6f3ea, 0xf5d352, 0xe2574c, 0xb58be0, 0xf0f0ff, 0xf2a4c0].map((c) => new THREE.Color(c));
const REED = new THREE.Color(0x93a052);
const STRAW = new THREE.Color(0xb4ab62);

interface Copies {
  pose: number[];
  tint: number[];
}
interface Patch {
  tufts: Copies;
  flowers: Copies;
  center: THREE.Vector3;
  used: number;
}

/** Triângulos com as duas faces, normais para cima (o capim recebe a mesma luz do chão) e cor do pé à ponta. */
function leafy(tris: { at: number[]; shade: [number, number, number][] }[]) {
  const pos: number[] = [];
  const col: number[] = [];
  for (const { at, shade } of tris) {
    for (const order of [[0, 1, 2], [0, 2, 1]]) {
      for (const k of order) {
        pos.push(...at.slice(k * 3, k * 3 + 3));
        col.push(...shade[k]);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Touceira: 6 folhas finas abertas em leque, altura 1. */
function tuftGeometry() {
  const foot: [number, number, number] = [0.62, 0.68, 0.58];
  const tip: [number, number, number] = [1.3, 1.36, 0.94];
  return leafy(
    Array.from({ length: 6 }, (_, k) => {
      const a = k * 2.4 + 0.3;
      const out = 0.12 + hash2(k, 1, 727) * 0.42;
      const h = 0.62 + hash2(k, 2, 733) * 0.38;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const w = 0.115;
      const r = 0.1;
      return { at: [c * r - s * w, 0, s * r + c * w, c * r + s * w, 0, s * r - c * w, c * out, h, s * out], shade: [foot, foot, tip] };
    }),
  );
}

/** Flor: talo e cinco pétalas em volta de um miolo claro, altura 1. */
function flowerGeometry() {
  const stem = leafy([{ at: [-0.05, 0, 0, 0.05, 0, 0, 0, 0.95, 0], shade: [[0.18, 0.34, 0.12], [0.18, 0.34, 0.12], [0.24, 0.42, 0.16]] }]);
  const petals = leafy(
    Array.from({ length: 5 }, (_, k) => {
      const a = (k / 5) * Math.PI * 2;
      const b = ((k + 0.92) / 5) * Math.PI * 2;
      const r = 0.36;
      return { at: [0, 0.94, 0, Math.cos(a) * r, 1, Math.sin(a) * r, Math.cos(b) * r, 1, Math.sin(b) * r], shade: [[1, 0.78, 0.3], [1, 1, 1], [1, 1, 1]] };
    }),
  );
  return mergeGeometries([stem, petals]);
}

/** Um desenho com todas as cópias dos canteiros visíveis. */
class CoverMesh {
  mesh: THREE.InstancedMesh;

  constructor(private geo: THREE.BufferGeometry, private mat: THREE.Material) {
    this.mesh = this.make(2048);
  }

  private make(size: number) {
    const m = new THREE.InstancedMesh(this.geo, this.mat, size);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(size * 3), 3);
    m.frustumCulled = false;
    m.receiveShadow = true;
    m.count = 0;
    return m;
  }

  fill(list: Copies[]) {
    let n = 0;
    for (const c of list) n += c.pose.length / 16;
    if (n > this.mesh.instanceMatrix.count) {
      const parent = this.mesh.parent;
      this.mesh.removeFromParent();
      this.mesh.dispose();
      this.mesh = this.make(Math.ceil(n * 1.5));
      parent?.add(this.mesh);
    }
    let k = 0;
    const tint = this.mesh.instanceColor!;
    for (const c of list) {
      this.mesh.instanceMatrix.array.set(c.pose, k * 16);
      tint.array.set(c.tint, k * 3);
      k += c.pose.length / 16;
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    for (const [a, size] of [[this.mesh.instanceMatrix, 16], [tint, 3]] as const) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * size);
      a.needsUpdate = true;
    }
  }

  dispose() {
    this.mesh.dispose();
    this.geo.dispose();
  }
}

/** Capim, flores e juncos em volta da câmera: só existem de perto, então o mapa inteiro não paga por eles. */
export class GroundCover {
  readonly group = new THREE.Group();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  private tufts = new CoverMesh(tuftGeometry(), this.mat);
  private flowers = new CoverMesh(flowerGeometry(), this.mat);
  private patches = new Map<string, Patch>();
  private shown = '';
  private frame = 0;
  private meadow: Noise2D = makeNoise2D(1);
  private frustum = new THREE.Frustum();
  private tmp = new THREE.Matrix4();
  private ball = new THREE.Sphere(new THREE.Vector3(), PATCH * 0.8);

  constructor() {
    patchShader(this.mat, 'ground', (shader) => {
      Object.assign(shader.uniforms, { uWindTime: WIND_TIME }, HUG_UNIFORMS);
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${WIND_GLSL}\n${HUG_GLSL}`).replace(
        '#include <project_vertex>',
        /* glsl */ `
        vec3 root = instanceMatrix[3].xyz;
        // cada pé some numa distância um pouco diferente: não se vê a borda
        float edge = ${REACH.toFixed(1)} * (0.55 + 0.45 * fract(sin(dot(root.xz, vec2(12.99, 78.23))) * 43758.55));
        float grow = 1.0 - smoothstep(edge * 0.72, edge, distance(cameraPosition, root));
        grow *= 1.0 - hugAt(root.xz);
        vec4 mvPosition = instanceMatrix * vec4(transformed * grow, 1.0);
        vec2 wind = windAt(root.xz);
        mvPosition.xz += vec2(0.93, 0.37) * (wind.x * 0.75 + wind.y * 0.3) * transformed.y * grow * instanceMatrix[1].y * 0.55;
        mvPosition = modelViewMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    });
    this.group.add(this.tufts.mesh, this.flowers.mesh);
  }

  /** Mapa novo. */
  reset(w: World) {
    this.patches.clear();
    this.shown = '';
    this.meadow = makeNoise2D(w.seed + 977);
  }

  /** O terreno ou uma obra mudou nesta área. */
  invalidate(b: TileBounds) {
    for (let py = Math.floor((b.y0 - 1) / PATCH); py <= Math.floor((b.y1 + 1) / PATCH); py++) {
      for (let px = Math.floor((b.x0 - 1) / PATCH); px <= Math.floor((b.x1 + 1) / PATCH); px++) this.patches.delete(`${px}_${py}`);
    }
    this.shown = '';
  }

  update(w: World, terrain: TerrainResult, camera: THREE.PerspectiveCamera, on: boolean) {
    const eye = camera.position;
    const above = eye.y - w.surfaceZ(THREE.MathUtils.clamp(eye.x, 0, w.size - 0.01), THREE.MathUtils.clamp(eye.z, 0, w.size - 0.01)) * 0.28;
    this.group.visible = on && above < REACH;
    if (!this.group.visible) return;
    this.frame++;
    const reach = Math.sqrt(REACH * REACH - Math.max(0, above) ** 2) + PATCH * 0.7;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.tmp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const seen: [number, string, number, number][] = [];
    const last = Math.ceil(w.size / PATCH) - 1;
    for (let py = Math.max(0, Math.floor((eye.z - reach) / PATCH)); py <= Math.min(last, Math.floor((eye.z + reach) / PATCH)); py++) {
      for (let px = Math.max(0, Math.floor((eye.x - reach) / PATCH)); px <= Math.min(last, Math.floor((eye.x + reach) / PATCH)); px++) {
        const cx = (px + 0.5) * PATCH;
        const cz = (py + 0.5) * PATCH;
        const d = Math.hypot(cx - eye.x, cz - eye.z);
        if (d > reach) continue;
        const key = `${px}_${py}`;
        this.ball.center.set(cx, this.patches.get(key)?.center.y ?? eye.y - above, cz);
        if (this.frustum.intersectsSphere(this.ball)) seen.push([d, key, px, py]);
      }
    }
    seen.sort((a, b) => a[0] - b[0]);
    let budget = this.shown ? BUDGET : 12;
    const list: Patch[] = [];
    let sign = '';
    for (const [, key, px, py] of seen) {
      let p = this.patches.get(key);
      if (!p) {
        if (budget-- <= 0) continue;
        p = this.plant(w, terrain, px, py);
        this.patches.set(key, p);
      }
      p.used = this.frame;
      list.push(p);
      sign += `${key} `;
    }
    if (sign !== this.shown) {
      this.shown = sign || ' ';
      this.tufts.fill(list.map((p) => p.tufts));
      this.flowers.fill(list.map((p) => p.flowers));
    }
    if (this.patches.size > KEEP) for (const [key, p] of this.patches) if (p.used < this.frame - 600) this.patches.delete(key);
  }

  private plant(w: World, terrain: TerrainResult, px: number, py: number): Patch {
    const tufts: Copies = { pose: [], tint: [] };
    const flowers: Copies = { pose: [], tint: [] };
    const ground = new THREE.Color();
    const color = new THREE.Color();
    const cx = (px + 0.5) * PATCH;
    const cz = (py + 0.5) * PATCH;
    const put = (to: Copies, x: number, z: number, wide: number, tall: number, seed: number, tint: THREE.Color) => {
      const yaw = hash2(seed, 5, 739) * Math.PI * 2;
      const c = Math.cos(yaw) * wide;
      const s = Math.sin(yaw) * wide;
      to.pose.push(c, 0, -s, 0, 0, tall, 0, 0, s, 0, c, 0, x, terrain.sampleVisualY(x, z) - 0.004, z, 1);
      to.tint.push(tint.r, tint.g, tint.b);
    };
    for (let y = py * PATCH; y < Math.min(w.size, (py + 1) * PATCH); y++) {
      for (let x = px * PATCH; x < Math.min(w.size, (px + 1) * PATCH); x++) {
        const i = w.idx(x, y);
        const t = w.terrain[i];
        if ((t !== Terrain.Grass && t !== Terrain.Rough) || w.road[i] || w.track[i] || w.foundation[i] || w.fieldId[i]) continue;
        const woods = w.obj[i] === Obj.Trees || (w.obj[i] === Obj.Industry && w.industries[w.industryAt[i]]?.kind === 'forest');
        if (w.obj[i] !== Obj.None && !woods) continue;
        const seed = x * 7919 + y * 104729;
        const lush = THREE.MathUtils.clamp(fbm(this.meadow, x / 7, y / 7, 3) * 1.5 + 0.35, 0, 1);
        const dry = t === Terrain.Rough;
        // touceiras: o capim se junta em volta de poucos pontos do tile em vez de se espalhar por igual
        const n = Math.round((dry ? 2 : 2.5) + lush * (dry ? 5 : 15) + hash2(seed, 1, 743) * 2);
        const clumps = 1 + Math.round(lush * 2);
        for (let q = 0; q < n; q++) {
          const s = seed + q * 31;
          const near = seed + (q % clumps) * 613;
          const a = hash2(s, 2, 751) * Math.PI * 2;
          const r = Math.sqrt(hash2(s, 3, 757)) * (0.16 + lush * 0.34);
          const fx = x + THREE.MathUtils.clamp(0.1 + hash2(near, 11, 863) * 0.8 + Math.cos(a) * r, 0, 1);
          const fz = y + THREE.MathUtils.clamp(0.1 + hash2(near, 12, 877) * 0.8 + Math.sin(a) * r, 0, 1);
          terrain.colorAt(fx, fz, ground);
          // areia, pedra e pátio não têm capim
          if (ground.g < ground.r * 1.02 || ground.b > ground.g * 0.82) continue;
          color.copy(ground).multiplyScalar(0.9 + hash2(s, 4, 761) * 0.24);
          if (dry || hash2(s, 6, 769) < 0.08) color.lerp(STRAW, 0.35);
          const big = 0.75 + hash2(s, 7, 773) * 0.6;
          put(tufts, fx, fz, 0.088 * big, 0.068 * big * (0.75 + lush * 0.8), s, color);
        }
        // juncos na beira da água
        for (let e = 0; e < 4; e++) {
          const nx = x + EDGE_DX[e];
          const ny = y + EDGE_DY[e];
          if (!w.inside(nx, ny) || !w.isWater(nx, ny) || hash2(seed, e, 787) > 0.45) continue;
          for (let q = 0; q < 6; q++) {
            const s = seed + e * 97 + q * 13;
            const along = 0.15 + hash2(seed, e, 797) * 0.5 + (hash2(s, 2, 809) - 0.5) * 0.4;
            const deep = 0.3 + hash2(s, 3, 811) * 0.16;
            const fx = x + 0.5 + EDGE_DX[e] * deep + (EDGE_DX[e] ? 0 : along - 0.5);
            const fz = y + 0.5 + EDGE_DY[e] * deep + (EDGE_DY[e] ? 0 : along - 0.5);
            put(tufts, fx, fz, 0.07, 0.15 + hash2(s, 4, 821) * 0.09, s, color.copy(REED).multiplyScalar(0.8 + hash2(s, 5, 823) * 0.4));
          }
        }
        // flores em manchas, cada mancha com uma ou duas cores
        const bloom = fbm(this.meadow, x / 5.5 + 40, y / 5.5 - 17, 2);
        if (dry || bloom < 0.06) continue;
        const patch = Math.floor((fbm(this.meadow, x / 24 - 9, y / 24 + 31, 2) + 1) * 7);
        for (let q = 0; q < Math.min(9, (bloom - 0.06) * 34 + hash2(seed, 8, 827)); q++) {
          const s = seed + 503 + q * 37;
          const fx = x + hash2(s, 2, 829);
          const fz = y + hash2(s, 3, 839);
          terrain.colorAt(fx, fz, ground);
          if (ground.g < ground.r * 1.06 || ground.b > ground.g * 0.82) continue;
          const petal = PETALS[(patch + (hash2(s, 4, 853) < 0.25 ? 1 : 0)) % PETALS.length];
          const big = 0.8 + hash2(s, 5, 857) * 0.5;
          put(flowers, fx, fz, 0.066 * big, 0.082 * big, s, petal);
        }
      }
    }
    return { tufts, flowers, center: new THREE.Vector3(cx, terrain.sampleVisualY(cx, cz), cz), used: this.frame };
  }

  dispose() {
    this.tufts.dispose();
    this.flowers.dispose();
    this.mat.dispose();
    this.group.removeFromParent();
  }
}
