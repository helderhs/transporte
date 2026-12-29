import * as THREE from 'three';

const MAX = 480;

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
  glow: number;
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
          vGlow = aSpin.z;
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
    if (this.puffs.length >= MAX) return;
    const c = this.color.setHex(color);
    this.puffs.push({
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
    });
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
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy *= 1 - 0.28 * dt;
      p.roll += dt * 0.25;
      this.place.setXYZW(n, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(t));
      this.tint.setXYZW(n, p.r, p.g, p.b, 0.8 * Math.min(1, t * 9) * (1 - t) ** 1.25);
      this.spin.setXYZ(n, p.cell, p.roll, p.glow);
      this.puffs[n++] = p;
    }
    this.puffs.length = n;
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) for (const a of [this.place, this.tint, this.spin]) a.needsUpdate = true;
  }

  clear() {
    this.puffs.length = 0;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
