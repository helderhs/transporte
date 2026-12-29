import * as THREE from 'three';
import { hash2 } from '@engine/core/rng';
import { patchShader } from './wind';

/** Bandos por volta da câmera e aves em cada um. */
const FLOCKS = [9, 6, 12];
const TOTAL = FLOCKS.reduce((a, b) => a + b, 0);
/** com a câmera mais longe que isso as aves teriam menos de 3 px */
const VIEW_DIST = 85;
/** até onde um bando se afasta do ponto que a câmera olha */
const RANGE = 34;

/** Ave de asas abertas voltada para +x; as pontas das asas batem no shader. */
function birdGeometry() {
  const tris = [
    // corpo e cauda
    [0.05, 0, 0, -0.02, 0.006, -0.012, -0.02, 0.006, 0.012],
    [0.05, 0, 0, -0.02, 0.006, 0.012, -0.012, -0.012, 0],
    [0.05, 0, 0, -0.012, -0.012, 0, -0.02, 0.006, -0.012],
    [-0.018, 0.004, 0, -0.055, 0.004, -0.016, -0.055, 0.004, 0.016],
  ];
  for (const s of [1, -1]) {
    tris.push([0.022, 0.004, 0, -0.016, 0.004, 0, -0.004, 0.004, s * 0.055], [0.022, 0.004, 0, -0.004, 0.004, s * 0.055, 0.016, 0.004, s * 0.05], [0.016, 0.004, s * 0.05, -0.004, 0.004, s * 0.055, -0.014, 0.004, s * 0.115]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(tris.flatMap(() => [0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  return geo;
}

/** Bandos que cruzam o céu perto da câmera, em V, de dia. Um desenho só. */
export class Birds {
  readonly mesh: THREE.InstancedMesh;
  private time = { value: 0 };
  private flocks = FLOCKS.map(() => ({ x: 0, y: 6, z: 0, yaw: 0, goal: new THREE.Vector2(), lost: true }));
  private m = new THREE.Matrix4();
  private e = new THREE.Euler();
  private turn = 1;

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, side: THREE.DoubleSide });
    patchShader(mat, 'birds', (shader) => {
      shader.uniforms.uFlap = this.time;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform float uFlap;').replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        float bird = float(gl_InstanceID);
        // bate as asas por um tempo e depois plana
        float beat = smoothstep(-0.25, 0.35, sin(uFlap * 0.7 + bird * 0.9));
        float wing = abs(position.z);
        transformed.y += wing * mix(0.22, sin(uFlap * 11.0 + bird * 1.7) * 0.85, beat);`,
      );
    });
    this.mesh = new THREE.InstancedMesh(birdGeometry(), mat, TOTAL);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    const tint = new THREE.Color();
    let k = 0;
    // gaivotas claras, e um bando de pássaros escuros
    FLOCKS.forEach((n, f) => {
      for (let q = 0; q < n; q++) this.mesh.setColorAt(k++, tint.setHex(f === 1 ? 0x3c4048 : 0xf3f4f2));
    });
  }

  /** `ground(x, z)` = altura do terreno; à noite (`night`) as aves somem. */
  update(dt: number, camera: THREE.Camera, target: THREE.Vector3, night: number, ground: (x: number, z: number) => number) {
    const dist = camera.position.distanceTo(target);
    this.mesh.visible = night < 0.4 && dist < VIEW_DIST;
    if (!this.mesh.visible) return;
    this.time.value += dt;
    let k = 0;
    this.flocks.forEach((f, i) => {
      if (f.lost || Math.hypot(f.x - target.x, f.z - target.z) > RANGE * 2.2) {
        // a câmera foi para outro lugar: o bando entra de novo, vindo de longe
        const a = this.turn++ * 2.4;
        f.lost = false;
        f.x = target.x + Math.cos(a) * RANGE * 1.8;
        f.z = target.z + Math.sin(a) * RANGE * 1.8;
        f.y = ground(f.x, f.z) + 5;
        f.goal.set(target.x, target.z);
        f.yaw = a + Math.PI;
      }
      if (Math.hypot(f.goal.x - f.x, f.goal.y - f.z) < 6) {
        const a = this.turn++ * 2.4;
        const r = RANGE * (0.4 + hash2(this.turn, i, 701) * 0.6);
        f.goal.set(target.x + Math.cos(a) * r, target.z + Math.sin(a) * r);
      }
      const want = Math.atan2(f.goal.y - f.z, f.goal.x - f.x);
      const off = Math.atan2(Math.sin(want - f.yaw), Math.cos(want - f.yaw));
      const bend = THREE.MathUtils.clamp(off, -0.5, 0.5);
      f.yaw += bend * dt * 1.1;
      const speed = 2.5 + i * 0.35;
      f.x += Math.cos(f.yaw) * speed * dt;
      f.z += Math.sin(f.yaw) * speed * dt;
      const high = Math.max(0, ground(f.x, f.z)) + 3.4 + i * 1.1 + Math.sin(this.time.value * 0.13 + i * 2) * 0.8;
      f.y += (high - f.y) * Math.min(1, dt * 0.6);

      const cos = Math.cos(f.yaw);
      const sin = Math.sin(f.yaw);
      for (let q = 0; q < FLOCKS[i]; q++) {
        // V com folga: cada uma balança um pouco no seu lugar
        const row = (q + 1) >> 1;
        const side = q % 2 ? 1 : -1;
        const back = -row * (0.27 + hash2(q, i, 709) * 0.08) + Math.sin(this.time.value * 0.6 + q * 1.9) * 0.05;
        const wide = side * row * (0.24 + hash2(q, i, 719) * 0.06) + Math.sin(this.time.value * 0.8 + q * 2.7) * 0.05;
        this.m.makeRotationFromEuler(this.e.set(bend * 0.9, -f.yaw, 0, 'YXZ'));
        this.m.setPosition(f.x + cos * back - sin * wide, f.y + Math.sin(this.time.value * 0.9 + q * 1.3) * 0.07, f.z + sin * back + cos * wide);
        this.mesh.setMatrixAt(k++, this.m);
      }
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Mapa novo: os bandos voltam a entrar em cena. */
  reset() {
    for (const f of this.flocks) f.lost = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
