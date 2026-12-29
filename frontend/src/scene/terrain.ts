import * as THREE from 'three';
import { fbm, makeNoise2D } from '@engine/core/noise';
import { Obj, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { CHUNK_SIZE, disposeObject3D, markShared, type TileBounds } from './dispose';
import { CLOUD_GLSL, CLOUD_UNIFORMS } from './clouds';
import type { ProceduralTextures } from './textures';

/** Escala vertical: 1 nível de altura do World -> unidades 3D. */
export const ELEV = 0.28;

export function tileTo3D(fx: number, fy: number, hLevels: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(fx, hLevels * ELEV, fy);
}

/** Constrói a altura visual suavizada em áreas naturais, mantendo exatidão onde há obras. */
function buildSmoothHeights(w: World): Float32Array {
  const N = w.size;
  const stride = N + 1;
  const raw = new Float32Array(stride * stride);
  const pinned = new Uint8Array(stride * stride);

  for (let cy = 0; cy <= N; cy++) {
    for (let cx = 0; cx <= N; cx++) {
      raw[cy * stride + cx] = w.corner(cx, cy);
      let pin = false;
      for (let dy = -1; dy <= 0 && !pin; dy++) {
        for (let dx = -1; dx <= 0 && !pin; dx++) {
          const tx = cx + dx;
          const ty = cy + dy;
          if (!w.inside(tx, ty)) continue;
          const i = w.idx(tx, ty);
          if (w.track[i] || w.road[i] || w.foundation[i] || w.bridgeAt[i] >= 0 || w.tunnelAt[i] >= 0) pin = true;
          else if (w.obj[i] !== Obj.None && w.obj[i] !== Obj.Trees) pin = true;
          else if (w.terrain[i] === Terrain.Water) pin = true;
        }
      }
      if (pin) pinned[cy * stride + cx] = 1;
    }
  }

  let cur = raw;
  for (let pass = 0; pass < 3; pass++) {
    const next = cur.slice();
    for (let cy = 1; cy < N; cy++) {
      for (let cx = 1; cx < N; cx++) {
        const k = cy * stride + cx;
        if (pinned[k]) continue;
        const avg = (cur[k - 1] + cur[k + 1] + cur[k - stride] + cur[k + stride]) * 0.25;
        const diag = (cur[k - stride - 1] + cur[k - stride + 1] + cur[k + stride - 1] + cur[k + stride + 1]) * 0.25;
        next[k] = cur[k] * 0.36 + avg * 0.44 + diag * 0.2;
      }
    }
    cur = next;
  }
  return cur;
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
const C_CROPS = [
  new THREE.Color(0x8f6b40),
  new THREE.Color(0xdfbe5c),
  new THREE.Color(0x6aa34e),
  new THREE.Color(0xa6bd5e),
];

export interface TerrainResult {
  group: THREE.Group;
  waterMaterial: THREE.ShaderMaterial;
  outerWaterMaterial: THREE.MeshBasicMaterial;
  sampleVisualY: (fx: number, fy: number) => number;
  /** Raymarch O(1) contra a superfície do terreno — instantâneo mesmo em mapas gigantes. */
  pickRay: (ray: THREE.Ray, out: THREE.Vector3) => boolean;
  /** Reconstrói somente os chunks de terreno afetados pela área alterada. */
  updateArea: (bounds: TileBounds) => void;
  dispose: () => void;
}

/**
 * Terreno contínuo PBR em chunks (32x32 tiles) com frustum culling, micro-textura, bump map,
 * água animada GLSL com cáusticas/espuma e diorama geológico nas bordas.
 */
export function buildTerrain(w: World, tex: ProceduralTextures): TerrainResult {
  const N = w.size;
  const stride = N + 1;
  const sub = 2;
  const V = N * sub;
  const vStride = V + 1;
  const chunksPerSide = Math.ceil(N / CHUNK_SIZE);

  let smoothH = buildSmoothHeights(w);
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
    const bx = Math.floor(fx);
    const by = Math.floor(fy);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = bx + dx;
        const ty = by + dy;
        const k = Math.max(0, 1 - Math.hypot(fx - (tx + 0.5), fy - (ty + 0.5)) / 1.48);
        if (k <= 0) continue;
        const kw = k * k;
        const isW = w.inside(tx, ty) ? (w.isWater(tx, ty) ? 1 : 0) : 0;
        sum += isW * kw;
        wgt += kw;
      }
    }
    return wgt > 0 ? sum / wgt : 0;
  };

  const refreshWaterData = (vx0 = 0, vz0 = 0, vx1 = V, vz1 = V) => {
    for (let vz = vz0; vz <= vz1; vz++) {
      const fy = vz / sub;
      for (let vx = vx0; vx <= vx1; vx++) {
        const fx = vx / sub;
        const vi = vz * vStride + vx;
        const wf = sampleWaterBlend(fx, fy);
        waterFrac[vi] = wf;
        shoreTexData[vi] = Math.round(Math.min(1, Math.max(0, wf)) * 255);
      }
    }
    shoreTex.needsUpdate = true;
  };

  refreshWaterData();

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
        let fRough = 0;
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
            if (t === Terrain.Field) {
              fField += k;
              if (k > cWgt) {
                cWgt = k;
                cropIdx = w.crop[i] & 3;
              }
            } else if (t === Terrain.Dirt) fDirt += k;
            else if (t === Terrain.Paved || w.obj[i] === Obj.Station) fPaved += k;
            else if (t === Terrain.Rough) fRough += k;
            cWgt += k * 0.0001;
          }
        }
        if (fRough > 0) mixColor(baseCol, baseCol, C_ROUGH, Math.min(0.76, fRough * 0.62));
        if (fField > 0) {
          // sulcos suaves de arado diretamente nos vértices do terreno (ZERO z-fighting!)
          const orient = w.inside(bx, by) ? (w.crop[w.idx(bx, by)] >> 3) & 1 : 0;
          const stripe = Math.sin((orient ? fx : fy) * Math.PI * 4) * 0.055;
          mixColor(baseCol, baseCol, C_CROPS[cropIdx], Math.min(0.94, fField * 0.92));
          baseCol.offsetHSL(0, 0, stripe * Math.min(1, fField));
        }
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
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    chunkMeshes.set(key, mesh);
    chunksGroup.add(mesh);
  };

  for (let cy = 0; cy < chunksPerSide; cy++) {
    for (let cx = 0; cx < chunksPerSide; cx++) {
      rebuildChunk(cx, cy);
    }
  }

  const waterSegs = Math.min(128, Math.max(48, Math.round(N * 0.5)));
  const waterGeo = new THREE.PlaneGeometry(N, N, waterSegs, waterSegs);
  waterGeo.rotateX(-Math.PI / 2);
  waterGeo.translate(N / 2, -0.04, N / 2);

  const waterMaterial = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(-0.6, 0.72, -0.4).normalize() },
      uSunColor: { value: new THREE.Color(0xfff1cf) },
      uShallow: { value: new THREE.Color(0x4bc0c9) },
      uDeep: { value: new THREE.Color(0x165e85) },
      uSky: { value: new THREE.Color(0xd6eaf7) },
      uFoam: { value: new THREE.Color(0xf4fcff) },
      uFogColor: { value: new THREE.Color(0xbfd8eb) },
      uFogDensity: { value: 0.0028 },
      uNight: { value: 0.0 },
      uShoreTex: { value: shoreTex },
      ...CLOUD_UNIFORMS,
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec3 p = position;
        float w1 = sin(dot(p.xz, vec2(0.71, 0.43)) + uTime * 1.2) * 0.012;
        float w2 = sin(dot(p.xz, vec2(-0.52, 0.89)) - uTime * 0.95) * 0.01;
        p.y += w1 + w2;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      uniform vec3 uSky;
      uniform vec3 uFoam;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uNight;
      uniform sampler2D uShoreTex;
      varying vec2 vUv;
      varying vec3 vWorldPos;

      ${CLOUD_GLSL}

      // ruído de valor contínuo (ZERO padrão xadrez/grade!)
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbmWater(vec2 p, float t) {
        float v = 0.0;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        v += 0.50 * vnoise(p + vec2(t * 0.18, t * 0.11));
        p = rot * p * 2.05;
        v += 0.30 * vnoise(p - vec2(t * 0.14, -t * 0.17));
        p = rot * p * 2.13;
        v += 0.20 * vnoise(p + vec2(-t * 0.22, t * 0.13));
        return v;
      }

      void main() {
        float wf = texture2D(uShoreTex, vec2(vUv.x, 1.0 - vUv.y)).r;
        if (wf < 0.05) discard;

        float depth = smoothstep(0.14, 0.78, wf);
        // ondinhas bem finas e calmas (sem manchas marmorizadas largas!)
        float n1 = fbmWater(vWorldPos.xz * 1.15, uTime * 0.45);
        float n2 = fbmWater(vWorldPos.xz * 2.1 + vec2(7.3, -4.1), -uTime * 0.35);
        float nx = fbmWater(vWorldPos.xz * 1.6 + vec2(0.14, 0.0), uTime * 0.45) - n1;
        float nz = fbmWater(vWorldPos.xz * 1.6 + vec2(0.0, 0.14), uTime * 0.45) - n1;

        vec3 col = mix(uShallow, uDeep, depth);
        col += vec3(0.01, 0.022, 0.028) * (n1 - 0.5) * (1.0 - uNight * 0.65);

        // linha fina de espuma branca colada na costa
        float foamEdge = smoothstep(0.24, 0.1, wf) * smoothstep(0.04, 0.1, wf);
        float foamWave = 0.5 + 0.5 * sin(wf * 26.0 - uTime * 1.8 + n2 * 1.8);
        float foam = foamEdge * smoothstep(0.36, 0.88, foamWave);
        col = mix(col, uFoam, foam * mix(0.62, 0.15, uNight));

        // reflexão sutil sempre puxando para o tom azul/turquesa da própria água
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 n = normalize(vec3(-nx * 0.24, 1.0, -nz * 0.24));
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 4.5);
        vec3 reflCol = mix(uShallow, uSky, 0.32);
        col = mix(col, reflCol, fresnel * mix(0.22, 0.16, uNight));

        // sol na água: de perto, faíscas curtas nas cristas; de longe elas virariam manchas
        // chapadas, então dão lugar a um clarão largo e bem fraco
        float dist = length(cameraPosition - vWorldPos);
        float near = smoothstep(75.0, 18.0, dist);
        vec3 h = normalize(uSunDir + viewDir);
        float crest = vnoise(vWorldPos.xz * 19.0 + vec2(uTime * 1.4, -uTime * 1.1)) * vnoise(vWorldPos.xz * 11.3 - vec2(uTime * 0.9, uTime * 0.6));
        float sparkle = pow(max(dot(n, h), 0.0), 60.0) * smoothstep(0.52, 0.8, crest) * near;
        float glow = pow(max(h.y, 0.0), 48.0);
        col += uSunColor * (sparkle * 0.4 + glow * 0.045) * mix(1.0, 0.3, uNight);

        // sombra das nuvens; some junto à borda do mapa, onde começa o mar externo (sem iluminação)
        vec2 rim = min(vWorldPos.xz, vec2(${N.toFixed(1)}) - vWorldPos.xz);
        col *= 1.0 - cloudShade(vWorldPos.xz) * 0.6 * smoothstep(0.0, 14.0, min(rim.x, rim.y));

        float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fogF, 0.0, 1.0));

        float alpha = mix(0.62, 0.94, depth);
        alpha = max(alpha, foam * mix(0.84, 0.4, uNight));
        alpha *= smoothstep(0.04, 0.13, wf);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });

  const waterMesh = new THREE.Mesh(waterGeo, waterMaterial);
  waterMesh.renderOrder = 2;

  // oceano externo infinito fora do mapa (elimina a quina reta da água contra o vazio bege!)
  let skirtGroup = buildDioramaSkirt(w, smoothH, stride, N, tex);
  let foundGroup = buildFoundations(w, tex);

  const seaFrame = new THREE.Group();
  // sem iluminação, como o shader da água do mapa: assim as duas têm exatamente a mesma cor na emenda
  const outerWaterMaterial = markShared(new THREE.MeshBasicMaterial({ color: 0x164a6c }));
  const E = Math.max(420, N * 2);
  const addSeaStrip = (cx: number, cz: number, sx: number, sz: number) => {
    const g = new THREE.PlaneGeometry(sx, sz);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, outerWaterMaterial);
    m.position.set(cx, -0.05, cz);
    seaFrame.add(m);
  };
  addSeaStrip(N / 2, -E / 2, N + E * 2, E);
  addSeaStrip(N / 2, N + E / 2, N + E * 2, E);
  addSeaStrip(-E / 2, N / 2, E, N);
  addSeaStrip(N + E / 2, N / 2, E, N);

  const group = new THREE.Group();
  group.add(chunksGroup, skirtGroup, foundGroup, waterMesh, seaFrame);

  // Picking O(1) via raymarch na superfície (com bissecção para exatidão nos morros e rampas)
  const hitBox = new THREE.Box3(new THREE.Vector3(0, -1, 0), new THREE.Vector3(N, Math.max(8, (w.maxHeight + 2) * ELEV), N));
  const hitPt = new THREE.Vector3();
  const sampleH = (fx: number, fy: number) => {
    const x = Math.max(0, Math.min(N - 0.001, fx));
    const y = Math.max(0, Math.min(N - 0.001, fy));
    return w.surfaceZ(x, y) * ELEV;
  };

  const pickRay = (ray: THREE.Ray, out: THREE.Vector3): boolean => {
    hitBox.max.y = Math.max(8, (w.maxHeight + 2) * ELEV);
    if (!ray.intersectBox(hitBox, hitPt)) return false;
    const tStart = Math.max(0, hitPt.clone().sub(ray.origin).dot(ray.direction));
    const tEnd = tStart + N * 2.2;
    const step = 0.75;
    let prevT = tStart;
    for (let t = tStart; t <= tEnd; t += step) {
      const px = ray.origin.x + ray.direction.x * t;
      const py = ray.origin.y + ray.direction.y * t;
      const pz = ray.origin.z + ray.direction.z * t;
      if (px < -1 || px > N + 1 || pz < -1 || pz > N + 1) {
        if (t > tStart + 2) break;
        prevT = t;
        continue;
      }
      if (py <= sampleH(px, pz)) {
        let lo = prevT;
        let hi = t;
        for (let k = 0; k < 7; k++) {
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
    smoothH = buildSmoothHeights(w);
    const x0 = Math.max(0, b.x0 - 2);
    const y0 = Math.max(0, b.y0 - 2);
    const x1 = Math.min(N - 1, b.x1 + 2);
    const y1 = Math.min(N - 1, b.y1 + 2);
    refreshWaterData(x0 * sub, y0 * sub, Math.min(V, (x1 + 1) * sub), Math.min(V, (y1 + 1) * sub));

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
    foundGroup = buildFoundations(w, tex);
    group.add(foundGroup);
  };

  return {
    group,
    waterMaterial,
    outerWaterMaterial,
    sampleVisualY: (fx, fy) => sampleGrid(smoothH, stride, N, fx, fy) * ELEV,
    pickRay,
    updateArea,
    dispose: () => {
      disposeObject3D(chunksGroup);
      disposeObject3D(skirtGroup);
      disposeObject3D(foundGroup);
      disposeObject3D(seaFrame);
      mat.dispose();
      waterGeo.dispose();
      waterMaterial.dispose();
      shoreTex.dispose();
      outerWaterMaterial.dispose();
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

function buildFoundations(w: World, tex: ProceduralTextures): THREE.Group {
  const N = w.size;
  const tiles: { x: number; y: number; top: number; low: number }[] = [];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = w.idx(x, y);
      if (!w.foundation[i]) continue;
      const c = w.terrainCorners(x, y);
      const top = Math.max(c[0], c[1], c[2], c[3]);
      const low = Math.min(c[0], c[1], c[2], c[3]);
      tiles.push({ x, y, top, low });
    }
  }
  const group = new THREE.Group();
  if (!tiles.length) return group;

  const geo = new THREE.BoxGeometry(0.995, 1, 0.995);
  const mat = new THREE.MeshStandardMaterial({
    map: tex.stoneMap,
    bumpMap: tex.stoneBump,
    bumpScale: 0.05,
    roughness: 0.9,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, tiles.length);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  tiles.forEach((t, k) => {
    const h = Math.max(ELEV, (t.top - t.low + 0.25) * ELEV);
    dummy.position.set(t.x + 0.5, t.top * ELEV - h * 0.5, t.y + 0.5);
    dummy.scale.set(1, h, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(k, dummy.matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return group;
}
