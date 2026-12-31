import * as THREE from 'three';
import type { CarSpecId } from '@engine/sim/catalog';
import type { Spot } from './motion';

const MAX = 2000;
/** as chaminés das indústrias param aqui: o resto é dos trens */
const FOR_CHIMNEYS = 1200;

/** Por onde sai a fumaça de cada locomotiva a diesel (medidas do modelo, em `vehicles.ts`) e o quanto ela fumega. */
const EXHAUST: Partial<Record<CarSpecId, { x: number; y: number; z: number[]; force: number }>> = {
  u20: { x: -0.04, y: 0.39, z: [0], force: 1 },
  expresso: { x: 0, y: 0.43, z: [-0.03, 0.03], force: 0.94 },
  automotriz: { x: -0.1, y: 0.43, z: [0.03], force: 0.74 },
};
const LIGHT_SMOKE = new THREE.Color(0xaeb0b3);
const DARK_SMOKE = new THREE.Color(0x332f2d);

interface Puff {
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  s0: number;
  s1: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  cell: number;
  roll: number;
  /** 1 = fogo, brilha sozinho; -1 = fumaça escura, que se desfaz perto da câmera para não tapar a tela de quem viaja no trem */
  glow: number;
  /** o jato com que sai do escapamento, que o ar logo segura */
  jx: number;
  jy: number;
  jz: number;
  alpha: number;
  /** quão depressa aparece */
  fade: number;
}

/** Fumaça e vapor: os mesmos flocos macios das nuvens, todos num desenho só. */
export class SmokeSystem {
  readonly mesh: THREE.Mesh;
  private puffs: Puff[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private mat: THREE.ShaderMaterial;
  private place = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private tint = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private spin = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private color = new THREE.Color();
  private beat = 0;

  /** `atlas`: quatro flocos em 2×2 (`CloudLayer.puffs`). */
  constructor(atlas: THREE.Texture) {
    const plane = new THREE.PlaneGeometry(1, 1);
    this.geo.index = plane.index;
    this.geo.setAttribute('position', plane.getAttribute('position'));
    this.geo.setAttribute('aPlace', this.place);
    this.geo.setAttribute('aTint', this.tint);
    this.geo.setAttribute('aSpin', this.spin);
    this.geo.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPuff: { value: atlas },
        uSun: { value: new THREE.Vector3(0, 1, 0) },
        uLight: { value: new THREE.Color(1, 1, 1) },
        uFogColor: { value: new THREE.Color() },
        uFogDensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aPlace;
        attribute vec4 aTint;
        attribute vec3 aSpin;
        uniform vec3 uSun;
        varying vec2 vUv;
        varying vec2 vLocal;
        varying vec2 vToSun;
        varying vec4 vTint;
        varying float vGlow;
        varying float vDist;
        void main() {
          vec4 mv = viewMatrix * vec4(aPlace.xyz, 1.0);
          vDist = length(mv.xyz);
          float cs = cos(aSpin.y);
          float sn = sin(aSpin.y);
          mat2 rot = mat2(cs, -sn, sn, cs);
          vLocal = position.xy * 2.0;
          vUv = (rot * position.xy + 0.5 + vec2(mod(aSpin.x, 2.0), floor(aSpin.x * 0.5))) * 0.5;
          vToSun = rot * (viewMatrix * vec4(uSun, 0.0)).xy * 0.05;
          vTint = aTint;
          vGlow = max(0.0, aSpin.z);
          if (aSpin.z < 0.0) vTint.a *= smoothstep(0.5, 2.2, vDist);
          mv.xy += position.xy * aPlace.w;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uPuff;
        uniform vec3 uLight;
        uniform vec3 uFogColor;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec2 vLocal;
        varying vec2 vToSun;
        varying vec4 vTint;
        varying float vGlow;
        varying float vDist;
        void main() {
          if (dot(vLocal, vLocal) > 1.0) discard;
          float d = texture2D(uPuff, vUv).r;
          float a = min(1.0, d * 1.25) * vTint.a;
          if (a < 0.004) discard;
          float lit = clamp(0.62 + (d - texture2D(uPuff, vUv + vToSun).r) * 1.5, 0.0, 1.0);
          vec3 col = vTint.rgb * mix(uLight * mix(0.45, 1.05, lit), vec3(1.7), vGlow);
          float f = 1.0 - exp(-uFogDensity * uFogDensity * vDist * vDist);
          gl_FragColor = vec4(mix(col, uFogColor, f), a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }

  /** `glow`: fogo — brilha por conta própria, mesmo à noite. */
  emit(x: number, y: number, z: number, size: number, color: number, life = 2.6, rise = 0.7, glow = false) {
    this.puff(x, y, z, size, this.color.setHex(color), life, rise, glow);
  }

  private puff(x: number, y: number, z: number, size: number, c: THREE.Color, life: number, rise: number, glow = false) {
    if (this.puffs.length >= MAX) return null;
    const p: Puff = {
      x,
      y,
      z,
      age: 0,
      life: life * (0.85 + Math.random() * 0.3),
      s0: size * 0.42,
      s1: size * 1.5,
      vx: 0.25 + Math.random() * 0.22,
      vy: rise + Math.random() * 0.24,
      vz: 0.08 + (Math.random() - 0.5) * 0.15,
      r: c.r,
      g: c.g,
      b: c.b,
      cell: Math.floor(Math.random() * 4),
      roll: Math.random() * Math.PI * 2,
      glow: glow ? 1 : 0,
      jx: 0,
      jy: 0,
      jz: 0,
      alpha: 0.8,
      fade: 9,
    };
    this.puffs.push(p);
    return p;
  }

  /** Chaminé de indústria: dá a vez aos trens quando há fumaça demais. */
  chimney(x: number, y: number, z: number, size: number, color: number) {
    if (this.puffs.length < FOR_CHIMNEYS) this.emit(x, y, z, size, color, 3.8, 0.62);
  }

  /**
   * Escapamento de uma locomotiva a diesel. `effort` (0 a 1) é a força que o motor faz: em marcha lenta, um fio claro; na arrancada
   * e na subida, uma coluna escura que sai com pressão. `speed` empurra a fumaça para a frente até o ar segurá-la;
   * `behind` é quanto ela já andou desde que esta nuvem saiu.
   */
  diesel(engine: CarSpecId, at: Spot, effort: number, speed: number, grow = 1, behind = 0) {
    const e = EXHAUST[engine];
    if (!e) return;
    const k = effort * e.force;
    const cos = Math.cos(at.yaw);
    const sin = Math.sin(at.yaw);
    const side = e.z[this.beat++ % e.z.length];
    const along = e.x - behind;
    const size = (0.24 + 0.42 * k) * (0.85 + Math.random() * 0.3) * grow;
    const c = this.color.copy(LIGHT_SMOKE).lerp(DARK_SMOKE, Math.min(1, k ** 0.4 * (0.92 + Math.random() * 0.16)));
    const p = this.puff(at.x + along * cos - side * sin, at.y + e.y, at.z + along * sin + side * cos, size, c, 2 + 1.4 * k, 0.36 + 0.2 * k);
    if (!p) return;
    p.s0 = 0.07 + 0.11 * k;
    p.s1 = size * 1.85;
    p.alpha = 0.62 + 0.4 * Math.sqrt(k);
    p.fade = 34;
    p.glow = -1;
    p.jx = cos * speed * 0.5;
    p.jz = sin * speed * 0.5;
    p.jy = 0.2 + 1.05 * k;
  }

  setLook(light: THREE.Color, sunDir: readonly [number, number, number], fog: number) {
    this.mat.uniforms.uLight.value.copy(light);
    this.mat.uniforms.uSun.value.set(...sunDir).normalize();
    this.mat.uniforms.uFogColor.value.setHex(fog);
  }

  update(dt: number, fogDensity: number) {
    this.mat.uniforms.uFogDensity.value = fogDensity;
    let n = 0;
    for (const p of this.puffs) {
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) continue;
      p.x += (p.vx + p.jx) * dt;
      p.y += (p.vy + p.jy) * dt;
      p.z += (p.vz + p.jz) * dt;
      if (p.jy) {
        const hold = Math.max(0, 1 - 3.2 * dt);
        p.jx *= hold;
        p.jy *= hold;
        p.jz *= hold;
      }
      p.vy *= 1 - 0.28 * dt;
      p.roll += dt * 0.25;
      this.place.setXYZW(n, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t));
      this.tint.setXYZW(n, p.r, p.g, p.b, p.alpha * Math.min(1, t * p.fade) * (1 - t) ** 1.25);
      this.spin.setXYZ(n, p.cell, p.roll, p.glow);
      this.puffs[n++] = p;
    }
    this.puffs.length = n;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    for (const a of [this.place, this.tint, this.spin]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * a.itemSize);
      a.needsUpdate = true;
    }
  }

  clear() {
    this.puffs.length = 0;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
