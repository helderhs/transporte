import * as THREE from 'three';
import { fbm, makeNoise2D } from '@engine/core/noise';
import { mulberry32 } from '@engine/core/rng';
import { MAP_SIZE_3D } from '@engine/core/constants';

/**
 * Nuvens: flocos macios voltados para a câmera, todos num desenho só. A camada inteira anda com o vento e se repete a cada
 * PERIOD tiles, sempre em volta de onde a câmera olha (num mapa de tamanho normal ela o cobre inteiro e nem se nota); a sombra é uma textura com a mesma disposição, consultada por todo material iluminado (ver enableCloudShadows).
 */
const MARGIN = 52;
const PERIOD = MAP_SIZE_3D + MARGIN * 2;
const HALF = (PERIOD / 2).toFixed(1);
/** células por lado onde pode nascer uma nuvem */
const GRID = 8;
const ALTITUDE = 18;
const WIND = new THREE.Vector2(0.95, 0.38);
/** a sombra cai do lado oposto ao sol, mas nunca longe a ponto de se perder da nuvem */
const SHADOW_REACH = 13;
const CELL = 192;
const SHADOW_RES = 512;

export interface CloudLook {
  /** lado iluminado e lado de baixo */
  light: number;
  shade: number;
  opacity: number;
  /** quanto do sol a sombra tira (0..1) */
  shadow: number;
}

const shared = {
  uCloudMap: { value: null as THREE.Texture | null },
  /** ponto do mapa → posição na camada */
  uCloudShift: { value: new THREE.Vector2() },
  uCloudDark: { value: 0 },
};

/** Para shaders próprios (água): uniforms e a função cloudShade(xz), 0 = sol pleno, 1 = sombra cheia. */
export const CLOUD_UNIFORMS = shared;
export const CLOUD_GLSL = /* glsl */ `
  uniform sampler2D uCloudMap;
  uniform vec2 uCloudShift;
  uniform float uCloudDark;
  float cloudShade(vec2 xz) {
    return texture2D(uCloudMap, (xz + uCloudShift) / ${PERIOD.toFixed(1)}).r * uCloudDark;
  }
`;


/** Faz todo MeshStandardMaterial (e derivados) receber a sombra das nuvens, sem precisar marcar um por um. */
export function enableCloudShadows() {
  THREE.MeshStandardMaterial.prototype.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${CLOUD_GLSL}`).replace(
      '#include <lights_fragment_end>',
      /* glsl */ `#include <lights_fragment_end>
      float cloud = cloudShade((cameraPosition - vViewPosition * mat3(viewMatrix)).xz);
      reflectedLight.directDiffuse *= 1.0 - cloud;
      reflectedLight.directSpecular *= 1.0 - cloud;
      // a luz do céu também cai um pouco; janelas e faróis (emissivos) não mudam
      reflectedLight.indirectDiffuse *= 1.0 - cloud * 0.4;`,
    );
  };
}

/** Quatro flocos (2×2) com a borda esfiapada; só a densidade. */
function puffAtlas() {
  const size = CELL * 2;
  const data = new Uint8Array(size * size);
  const smooth = (a: number, b: number, v: number) => {
    const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  for (let c = 0; c < 4; c++) {
    const n = makeNoise2D(911 + c * 37);
    const ox = (c & 1) * CELL;
    const oy = (c >> 1) * CELL;
    for (let y = 0; y < CELL; y++) {
      for (let x = 0; x < CELL; x++) {
        const u = (x + 0.5) / CELL - 0.5;
        const v = (y + 0.5) / CELL - 0.5;
        const r = Math.hypot(u, v) * 2;
        if (r >= 1) continue;
        const wisp = fbm(n, u * 3.2 + 9, v * 3.2 + 4, 4, 2, 0.42);
        const body = smooth(-0.1, 1.35, (1 - r) * 1.15 + wisp * 0.9);
        data[(oy + y) * size + ox + x] = Math.round(255 * body * smooth(0, 0.75, 1 - r));
      }
    }
  }
  return { data, size };
}

const alphaTexture = (data: Uint8Array, size: number, wrap: THREE.Wrapping) => {
  const t = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  t.wrapS = t.wrapT = wrap;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
};

interface Puff {
  /** centro da nuvem na camada */
  cx: number;
  cz: number;
  dx: number;
  dy: number;
  dz: number;
  size: number;
  cell: number;
  roll: number;
  alpha: number;
}

function layoutPuffs(): Puff[] {
  const rnd = mulberry32(20431);
  const out: Puff[] = [];
  const step = PERIOD / GRID;
  for (let gy = 0; gy < GRID; gy++) {
    for (let gx = 0; gx < GRID; gx++) {
      if (rnd() < 0.2) continue;
      const cx = (gx + 0.15 + rnd() * 0.7) * step;
      const cz = (gy + 0.15 + rnd() * 0.7) * step;
      // muitas pequenas, poucas grandes
      const len = 14 + rnd() ** 1.6 * 34;
      const axis = Math.atan2(WIND.y, WIND.x) + (rnd() - 0.5) * 0.9;
      const n = Math.round(3 + len / 6);
      const thick = 0.45 + rnd() * 0.55;
      for (let k = 0; k < n; k++) {
        const along = ((k + rnd()) / n - 0.5) * len;
        const taper = 1 - Math.abs(along / len) * 1.1;
        const across = (rnd() - 0.5) * len * 0.34 * taper;
        out.push({
          cx,
          cz,
          dx: Math.cos(axis) * along - Math.sin(axis) * across,
          dz: Math.sin(axis) * along + Math.cos(axis) * across,
          dy: rnd() * 2.4 * taper,
          size: (9 + len * 0.4) * (0.5 + taper * 0.6) * (0.8 + rnd() * 0.4),
          cell: Math.floor(rnd() * 4),
          roll: rnd() * Math.PI * 2,
          alpha: thick * (0.6 + taper * 0.4),
        });
      }
    }
  }
  return out;
}

/** Vista de cima da camada: a mesma disposição dos flocos, já borrada pela resolução baixa. */
function shadowMap(puffs: Puff[], atlas: { data: Uint8Array; size: number }) {
  const light = new Float32Array(SHADOW_RES * SHADOW_RES).fill(1);
  const k = SHADOW_RES / PERIOD;
  for (const p of puffs) {
    const px = (p.cx + p.dx) * k;
    const pz = (p.cz + p.dz) * k;
    const r = (p.size * k) / 2;
    const cos = Math.cos(p.roll);
    const sin = Math.sin(p.roll);
    for (let y = Math.floor(pz - r); y <= pz + r; y++) {
      for (let x = Math.floor(px - r); x <= px + r; x++) {
        const u = (x + 0.5 - px) / (2 * r);
        const v = (y + 0.5 - pz) / (2 * r);
        if (u * u + v * v >= 0.25) continue;
        const tx = Math.floor((u * cos + v * sin + 0.5 + (p.cell & 1)) * CELL);
        const ty = Math.floor((v * cos - u * sin + 0.5 + (p.cell >> 1)) * CELL);
        const i = ((y + SHADOW_RES) % SHADOW_RES) * SHADOW_RES + ((x + SHADOW_RES) % SHADOW_RES);
        // a borda rala pesa mais que na nuvem: a sombra parece do mesmo tamanho que ela
        light[i] *= 1 - (atlas.data[ty * atlas.size + tx] / 255) ** 0.65 * p.alpha * 0.8;
      }
    }
  }
  const data = new Uint8Array(light.length);
  for (let i = 0; i < data.length; i++) data[i] = Math.round((1 - light[i]) * 255);
  return data;
}

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  /** atlas dos flocos, também usado pela fumaça */
  readonly puffs: THREE.Texture;
  private shadowTex: THREE.Texture;
  private drift = new THREE.Vector2();
  private focus = new THREE.Vector2();
  private look: CloudLook = { light: 0xffffff, shade: 0xffffff, opacity: 0, shadow: 0 };
  private veil = 1;
  private shadowOffset = new THREE.Vector2();

  constructor() {
    const atlas = puffAtlas();
    const puffs = layoutPuffs();
    this.puffs = alphaTexture(atlas.data, atlas.size, THREE.ClampToEdgeWrapping);
    this.shadowTex = alphaTexture(shadowMap(puffs, atlas), SHADOW_RES, THREE.RepeatWrapping);
    shared.uCloudMap.value = this.shadowTex;

    const plane = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = plane.index;
    geo.setAttribute('position', plane.getAttribute('position'));
    const attr = (name: string, size: number, of: (p: Puff) => number[]) =>
      geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(puffs.flatMap(of)), size));
    attr('aCloud', 2, (p) => [p.cx, p.cz]);
    attr('aPuff', 4, (p) => [p.dx, p.dy, p.dz, p.size]);
    attr('aLook', 3, (p) => [p.cell, p.roll, p.alpha]);
    geo.instanceCount = puffs.length;

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPuff: { value: this.puffs },
        uDrift: { value: this.drift },
        uFocus: { value: this.focus },
        uSize: { value: MAP_SIZE_3D },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uLight: { value: new THREE.Color() },
        uShade: { value: new THREE.Color() },
        uOpacity: { value: 0 },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec2 aCloud;
        attribute vec4 aPuff;
        attribute vec3 aLook;
        uniform vec2 uDrift;
        uniform vec2 uFocus;
        uniform float uSize;
        uniform vec3 uSun;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec2 vLocal;
        varying vec2 vToSun;
        varying float vAlpha;
        varying float vTop;
        varying float vDist;
        void main() {
          // a repetição desta nuvem mais perto do foco
          vec2 c = mod(aCloud + uDrift - ${MARGIN.toFixed(1)} - uFocus + ${HALF}, ${PERIOD.toFixed(1)}) - ${HALF} + uFocus;
          // some e reaparece nas pontas da camada, e não passa das bordas do mapa
          vec2 rim = min(${HALF} - abs(c - uFocus), min(c, uSize - c) + ${MARGIN.toFixed(1)});
          vec3 wp = vec3(c.x, ${ALTITUDE.toFixed(1)}, c.y) + aPuff.xyz;
          vec4 mv = viewMatrix * vec4(wp, 1.0);
          vDist = length(mv.xyz);
          // perto da câmera desmancha: de perto se vê o chão (e a sombra), não a nuvem
          vAlpha = aLook.z * uOpacity * smoothstep(4.0, 26.0, min(rim.x, rim.y)) * smoothstep(24.0, 78.0, vDist);
          vTop = aPuff.y / 2.4;

          float cs = cos(aLook.y);
          float sn = sin(aLook.y);
          vec2 q = vAlpha < 0.004 ? vec2(0.0) : position.xy;
          vec2 cell = vec2(mod(aLook.x, 2.0), floor(aLook.x * 0.5));
          vLocal = position.xy * 2.0;
          vUv = (mat2(cs, -sn, sn, cs) * position.xy + 0.5 + cell) * 0.5;
          vToSun = mat2(cs, -sn, sn, cs) * (viewMatrix * vec4(uSun, 0.0)).xy * 0.035;
          // vista de lado a nuvem é mais baixa que larga
          float above = abs(viewMatrix[1][2]);
          mv.xy += q * aPuff.w * vec2(1.0, mix(0.42, 1.0, above));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPuff;
        uniform vec3 uLight;
        uniform vec3 uShade;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec2 vLocal;
        varying vec2 vToSun;
        varying float vAlpha;
        varying float vTop;
        varying float vDist;
        void main() {
          // o floco é redondo: nos cantos do quadro já é o vizinho do atlas
          if (dot(vLocal, vLocal) > 1.0) discard;
          float d = texture2D(uPuff, vUv).r;
          float a = d * vAlpha;
          if (a < 0.003) discard;
          // menos névoa na direção do sol = borda acesa
          float lit = clamp(0.5 + (d - texture2D(uPuff, vUv + vToSun).r) * 1.6 + vTop * 0.3, 0.0, 1.0);
          vec3 col = mix(uShade, uLight, lit);
          float f = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
          gl_FragColor = vec4(mix(col, uFogColor, f), a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    // depois da água e das marcações de construção
    this.mesh.renderOrder = 12;
  }

  setLook(look: CloudLook, sunDir: readonly [number, number, number], fog: number) {
    this.look = look;
    const u = this.mat.uniforms;
    u.uLight.value.setHex(look.light);
    u.uShade.value.setHex(look.shade);
    u.uFogColor.value.setHex(fog);
    u.uSun.value.set(...sunDir).normalize();
    this.shadowOffset.set(-sunDir[0], -sunDir[2]).multiplyScalar(ALTITUDE / sunDir[1]).clampLength(0, SHADOW_REACH);
    shared.uCloudDark.value = look.shadow;
  }

  /** `show`: 1 = céu normal, 0,3 = afinadas (ferramenta na mão), 0 = fora do caminho. `at` = para onde a câmera olha; `size` = lado do mapa. */
  update(dt: number, fogDensity: number, show: number, at: THREE.Vector3, size: number) {
    const room = PERIOD / 2 - MARGIN;
    const along = (v: number) => (size <= room * 2 ? size / 2 : Math.max(room, Math.min(size - room, v)));
    this.focus.set(along(at.x), along(at.z));
    this.mat.uniforms.uSize.value = size;
    this.drift.addScaledVector(WIND, dt);
    this.drift.set(this.drift.x % PERIOD, this.drift.y % PERIOD);
    this.veil += (show - this.veil) * Math.min(1, dt * 4);
    this.mesh.visible = this.veil > 0.01;
    this.mat.uniforms.uOpacity.value = this.look.opacity * this.veil;
    this.mat.uniforms.uFogDensity.value = fogDensity;
    shared.uCloudShift.value.set(MARGIN, MARGIN).sub(this.shadowOffset).sub(this.drift);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.puffs.dispose();
    this.shadowTex.dispose();
  }
}
