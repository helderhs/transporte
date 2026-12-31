import * as THREE from 'three';
import { mulberry32 } from '@engine/core/rng';
import { CLOUD_GLSL, CLOUD_UNIFORMS } from './clouds';
import { SKY_GLSL, SKY_UNIFORMS } from './sky';

const WAVE_RES = 256;
export const LEVEL = -0.04;

/**
 * Ondas que se repetem sem emenda: inclinação da superfície (R, G) e altura (B). Vir de textura, com mipmaps, é o que deixa a
 * água lisa de longe; calculada no shader ela pisca em pontinhos.
 */
function waveTexture() {
  const n = WAVE_RES;
  const rnd = mulberry32(7717);
  const cos = Float32Array.from({ length: n }, (_, i) => Math.cos((i / n) * Math.PI * 2));
  const h = new Float32Array(n * n);
  const sx = new Float32Array(n * n);
  const sy = new Float32Array(n * n);
  for (let k = 0; k < 64; k++) {
    const len = 3 + rnd() ** 1.5 * 25;
    // a maioria corre com o vento, algumas atravessadas
    const ang = 0.38 + (rnd() - 0.5) * (rnd() < 0.7 ? 1.5 : Math.PI * 2);
    const kx = Math.round(Math.cos(ang) * len);
    const ky = Math.round(Math.sin(ang) * len);
    const amp = 1 / len ** 1.15;
    const phase = Math.floor(rnd() * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const p = kx * x + ky * y + phase;
        const s = cos[(p + n / 4) & (n - 1)] * amp;
        const i = y * n + x;
        h[i] += cos[p & (n - 1)] * amp;
        sx[i] += s * kx;
        sy[i] += s * ky;
      }
    }
  }
  const norm = (a: Float32Array) => 1 / (3 * Math.sqrt(a.reduce((q, v) => q + v * v, 0) / a.length));
  const kh = norm(h);
  const ks = Math.min(norm(sx), norm(sy));
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v * 0.5 + 0.5)) * 255);
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) data.set([byte(sx[i] * ks), byte(sy[i] * ks), byte(h[i] * kh), 255], i * 4);
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export interface WaterLook {
  shallow: number;
  deep: number;
  foam: number;
  /** cor e força do brilho do sol (ou da lua) nas ondas */
  sun: number;
  glint: number;
  fog: number;
}

/** Rios, lagos e o mar em volta do mapa: uma malha e um material só, então não existe emenda entre eles. */
export class Water {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;
  private waves = waveTexture();

  /** `shore`: fração de água em cada ponto do mapa (canal R, com N×2+1 amostras por lado). */
  constructor(size: number, shore: THREE.Texture) {
    const reach = Math.max(420, size * 2);
    const pos: number[] = [];
    const quad = (x0: number, z0: number, x1: number, z1: number) => pos.push(x0, 0, z0, x0, 0, z1, x1, 0, z1, x0, 0, z0, x1, 0, z1, x1, 0, z0);
    quad(0, 0, size, size);
    quad(-reach, -reach, size + reach, 0);
    quad(-reach, size, size + reach, size + reach);
    quad(-reach, 0, 0, size);
    quad(size, 0, size + reach, size);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));

    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uWaves: { value: this.waves },
        uShore: { value: shore },
        uShallow: { value: new THREE.Color() },
        uDeep: { value: new THREE.Color() },
        uFoam: { value: new THREE.Color() },
        uGlint: { value: new THREE.Color() },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0.0028 },
        ...SKY_UNIFORMS,
        ...CLOUD_UNIFORMS,
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform sampler2D uWaves;
        uniform sampler2D uShore;
        uniform vec3 uShallow;
        uniform vec3 uDeep;
        uniform vec3 uFoam;
        uniform vec3 uGlint;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec3 vWorldPos;
        ${CLOUD_GLSL}
        ${SKY_GLSL}

        void main() {
          vec2 p = vWorldPos.xz;
          // distância até a borda do mapa (negativa lá fora, onde é tudo mar fundo)
          vec2 rim2 = min(p, vec2(${size.toFixed(1)}) - p);
          float rim = min(rim2.x, rim2.y);
          float wf = rim < 0.0 ? 1.0 : texture2D(uShore, (p * 2.0 + 0.5) / ${(size * 2 + 1).toFixed(1)}).r;
          if (wf < 0.05) discard;

          // três camadas de ondas em tamanhos e rumos diferentes: a repetição da textura não aparece
          vec3 a = texture2D(uWaves, p / 11.0 + uTime * vec2(-0.016, -0.007)).xyz - 0.5;
          vec3 b = texture2D(uWaves, vec2(p.y, -p.x) / 6.3 + uTime * vec2(0.011, 0.019)).xyz - 0.5;
          vec3 c = texture2D(uWaves, p / 53.0 + uTime * vec2(-0.0045, -0.003)).xyz - 0.5;
          vec2 slope = a.xy + vec2(-b.y, b.x) * 0.7 + c.xy * 0.9;
          float swell = a.z + b.z * 0.6 + c.z;

          float depth = smoothstep(0.14, 0.8, wf);
          vec3 toCam = cameraPosition - vWorldPos;
          float dist = length(toCam);
          // a onda perde força na beirada rasa e de longe, onde só viraria listra
          float calm = (0.35 + 0.65 * depth) * mix(0.8, 0.22, smoothstep(12.0, 130.0, dist));
          slope *= calm;
          swell *= mix(1.0, 0.35, smoothstep(30.0, 200.0, dist));
          vec3 v = toCam / dist;
          vec3 n = normalize(vec3(-slope.x * 0.3, 1.0, -slope.y * 0.3));

          vec3 col = mix(uShallow, uDeep, depth);
          // face da onda virada para o sol mais clara
          col *= 1.0 - dot(slope, uSkySun.xz) * 0.5 + swell * 0.12;

          vec3 r = reflect(-v, n);
          r.y = abs(r.y);
          float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(v, n), 0.0), 5.0);
          col = mix(col, skyColor(r), fresnel * 0.8);

          float shade = cloudShade(p);
          // brilho do sol: um véu largo e fraco, com faíscas miúdas nas cristas
          vec3 h = normalize(uSkySun + v);
          vec2 fine = (texture2D(uWaves, p / 4.3 + uTime * vec2(-0.03, 0.014)).xy - 0.5) * calm;
          vec3 crest = normalize(vec3(-(slope.x * 0.5 + fine.x) * 0.3, 1.0, -(slope.y * 0.5 + fine.y) * 0.3));
          float veil = pow(max(dot(n, h), 0.0), 40.0) * 0.1;
          float spark = pow(max(dot(crest, h), 0.0), 700.0) * 0.9;
          col += uGlint * (veil + spark) * (1.0 - shade) * mix(1.0, 0.3, smoothstep(90.0, 300.0, dist));
          col *= 1.0 - shade * 0.55;

          // espuma: um fio na beira e linhas que chegam devagar
          float edge = smoothstep(0.23, 0.07, wf + swell * 0.09);
          float roll = sin(wf * 30.0 + uTime * 1.1 + swell * 5.0) * 0.5 + 0.5;
          float line = smoothstep(0.86, 0.98, roll) * smoothstep(0.62, 0.3, wf) * smoothstep(0.1, 0.45, swell + 0.32);
          float foam = rim < 0.0 ? 0.0 : max(edge, line * 0.5);
          col = mix(col, uFoam, foam * 0.8);

          // perto do horizonte o mar vira céu
          float f = max(1.0 - exp(-uFogDensity * uFogDensity * dist * dist), smoothstep(420.0, 980.0, dist));
          col = mix(col, mix(uFogColor, uSkyHorizon, smoothstep(250.0, 700.0, dist)), f);

          float alpha = max(mix(0.6, 0.95, depth), foam * 0.85) * smoothstep(0.04, 0.13, wf);
          gl_FragColor = vec4(col, mix(1.0, alpha, smoothstep(0.0, 7.0, rim)));
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.y = LEVEL;
    this.mesh.renderOrder = 2;
    this.mesh.frustumCulled = false;
  }

  setLook(l: WaterLook) {
    const u = this.mat.uniforms;
    u.uShallow.value.setHex(l.shallow);
    u.uDeep.value.setHex(l.deep);
    u.uFoam.value.setHex(l.foam);
    u.uGlint.value.setHex(l.sun).multiplyScalar(l.glint);
    u.uFogColor.value.setHex(l.fog);
  }

  update(time: number, fogDensity: number) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uFogDensity.value = fogDensity;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
    this.waves.dispose();
  }
}
