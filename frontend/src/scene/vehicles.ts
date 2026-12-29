import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const HEADLIGHT_MAT = new THREE.MeshStandardMaterial({
  color: 0xfff8dc,
  emissive: new THREE.Color(0xffe194),
  emissiveIntensity: 2.2,
  roughness: 0.15,
});

const TAILLIGHT_MAT = new THREE.MeshStandardMaterial({
  color: 0xff5a4f,
  emissive: new THREE.Color(0xff3b30),
  emissiveIntensity: 1.8,
  roughness: 0.2,
});

const GLASS_MAT = new THREE.MeshStandardMaterial({
  color: 0x3b5c7d,
  roughness: 0.1,
  metalness: 0.78,
});

const CHASSIS_MAT = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.72, metalness: 0.25 });
const WHEEL_MAT = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.55, metalness: 0.6 });
const RED_WHEEL_MAT = new THREE.MeshStandardMaterial({ color: 0x9c3228, roughness: 0.45, metalness: 0.45 });
const WHEEL_GEO = new THREE.CylinderGeometry(0.042, 0.042, 0.028, 10);
WHEEL_GEO.rotateX(Math.PI / 2);

export const HEADLIGHT_BEAM_MAT = new THREE.MeshBasicMaterial({
  color: 0xffeeb8,
  transparent: true,
  opacity: 0.13,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
});
const BEAM_GEO = new THREE.ConeGeometry(0.28, 0.95, 10, 1, true);
BEAM_GEO.rotateZ(Math.PI / 2);
BEAM_GEO.translate(0.47, 0, 0);

function addBox(
  parent: THREE.Group,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number | THREE.Material,
  metalness = 0.18,
  roughness = 0.48,
) {
  const mat = typeof color === 'number' ? new THREE.MeshStandardMaterial({ color, roughness, metalness }) : color;
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addWheelPairs(parent: THREE.Group, xs: number[], halfZ: number, y: number, scale = 1, mat = WHEEL_MAT) {
  for (const x of xs) {
    for (const s of [-1, 1]) {
      const w = new THREE.Mesh(WHEEL_GEO, mat);
      w.position.set(x, y, s * halfZ);
      w.scale.set(scale, scale, 1);
      parent.add(w);
    }
  }
}

function addHeadlightBeam(parent: THREE.Group, x: number, y: number) {
  const beam = new THREE.Mesh(BEAM_GEO, HEADLIGHT_BEAM_MAT);
  beam.position.set(x, y, 0);
  beam.rotation.z = -0.14;
  parent.add(beam);
}

const templates = new Map<string, THREE.Group>();

/** Modelo 3D de um veículo. Cópias do mesmo tipo dividem geometria e material (não descarte ao remover). */
export function buildVehicleMesh(kind: string): THREE.Group {
  let t = templates.get(kind);
  if (!t) templates.set(kind, (t = mergeParts(makeVehicle(kind))));
  return t.clone();
}

/** Tinta e metal usam a cor por vértice, então todas as peças pintadas viram um objeto só. */
const PAINT_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.22 });
const METAL_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.7 });
const SPECIAL_MATS = new Set<THREE.Material>([HEADLIGHT_MAT, TAILLIGHT_MAT, GLASS_MAT, HEADLIGHT_BEAM_MAT]);

/** Funde as ~14 peças de um modelo em uma por material (cada peça custaria uma chamada de desenho por veículo). */
function mergeParts(src: THREE.Group): THREE.Group {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.updateMatrixWorld(true);
  src.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mat = o.material as THREE.MeshStandardMaterial;
    const geo = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()) as THREE.BufferGeometry;
    geo.applyMatrix4(o.matrixWorld);
    geo.deleteAttribute('uv');
    let out: THREE.Material = mat;
    if (!SPECIAL_MATS.has(mat)) {
      out = mat.metalness > 0.5 ? METAL_MAT : PAINT_MAT;
      const n = geo.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) mat.color.toArray(col, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
    const list = byMat.get(out);
    if (list) list.push(geo);
    else byMat.set(out, [geo]);
  });
  const g = new THREE.Group();
  for (const [mat, geos] of byMat) {
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.castShadow = mat === PAINT_MAT;
    mesh.receiveShadow = !SPECIAL_MATS.has(mat);
    g.add(mesh);
  }
  return g;
}

/** Constrói um modelo detalhado (frente apontando para +X). */
function makeVehicle(kind: string): THREE.Group {
  const g = new THREE.Group();

  if (kind === 'steam' || kind === 'steam_big') {
    const isBig = kind === 'steam_big';
    const bodyCol = isBig ? 0x222830 : 0x2d6847;
    addBox(g, 0.56, 0.08, 0.21, 0, 0.125, 0, CHASSIS_MAT);
    addWheelPairs(g, isBig ? [-0.18, -0.04, 0.09, 0.2] : [-0.14, 0.0, 0.14], 0.094, 0.095, isBig ? 1.25 : 1.1, RED_WHEEL_MAT);
    // cabine
    addBox(g, 0.18, 0.24, 0.24, -0.18, 0.27, 0, bodyCol, 0.22, 0.46);
    addBox(g, 0.14, 0.08, 0.252, -0.18, 0.31, 0, GLASS_MAT);
    addBox(g, 0.22, 0.04, 0.28, -0.18, 0.4, 0, 0x1a1e24);
    // caldeira
    const boiler = new THREE.Mesh(
      new THREE.CylinderGeometry(0.098, 0.098, 0.34, 14),
      new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.42, metalness: 0.32 }),
    );
    boiler.rotation.z = Math.PI / 2;
    boiler.position.set(0.08, 0.25, 0);
    boiler.castShadow = true;
    g.add(boiler);
    // smokebox frontal preta
    const front = new THREE.Mesh(
      new THREE.CylinderGeometry(0.102, 0.102, 0.1, 14),
      new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.55, metalness: 0.45 }),
    );
    front.rotation.z = Math.PI / 2;
    front.position.set(0.22, 0.25, 0);
    g.add(front);
    // chaminé
    const stack = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.028, 0.15, 8),
      new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.65 }),
    );
    stack.position.set(0.21, 0.38, 0);
    stack.castShadow = true;
    g.add(stack);
    // domo dourado
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 10, 10),
      new THREE.MeshStandardMaterial({ color: 0xe2bc52, roughness: 0.22, metalness: 0.85 }),
    );
    dome.position.set(0.04, 0.35, 0);
    g.add(dome);
    // para-choque, farol e feixe
    addBox(g, 0.045, 0.08, 0.25, 0.29, 0.145, 0, 0xc2382e);
    addBox(g, 0.035, 0.06, 0.06, 0.275, 0.27, 0, HEADLIGHT_MAT);
    addHeadlightBeam(g, 0.29, 0.24);
    return g;
  }

  if (kind === 'diesel' || kind === 'diesel_fast' || kind === 'railcar') {
    const col = kind === 'diesel_fast' ? 0x22589c : kind === 'railcar' ? 0x2f8260 : 0xc73830;
    const stripe = kind === 'diesel_fast' ? 0xf5c04e : 0xf4eee2;
    addBox(g, 0.54, 0.075, 0.22, 0, 0.115, 0, CHASSIS_MAT);
    addWheelPairs(g, [-0.18, -0.09, 0.09, 0.18], 0.094, 0.085, 0.95);
    addBox(g, kind === 'diesel_fast' ? 0.44 : 0.53, 0.24, 0.23, kind === 'diesel_fast' ? -0.04 : 0, 0.26, 0, col, 0.28, 0.42);
    if (kind === 'diesel_fast') {
      // nariz aerodinâmico inclinado!
      const nose = addBox(g, 0.16, 0.18, 0.218, 0.21, 0.22, 0, col, 0.28, 0.42);
      nose.rotation.z = -0.22;
      addBox(g, 0.08, 0.08, 0.19, 0.19, 0.31, 0, GLASS_MAT);
    }
    addBox(g, 0.54, 0.045, 0.238, 0, 0.22, 0, stripe, 0.12, 0.5);
    addBox(g, 0.44, 0.038, 0.2, -0.02, 0.395, 0, 0xa2aab5, 0.35, 0.4);
    addBox(g, 0.025, 0.09, 0.18, kind === 'diesel_fast' ? 0.275 : 0.265, 0.28, 0, GLASS_MAT);
    // faróis e lanterna traseira
    addBox(g, 0.025, 0.045, 0.09, 0.28, 0.19, 0, HEADLIGHT_MAT);
    addBox(g, 0.02, 0.035, 0.06, -0.27, 0.19, 0, TAILLIGHT_MAT);
    addHeadlightBeam(g, 0.29, 0.19);
    return g;
  }

  if (kind.startsWith('wagon')) {
    addBox(g, 0.51, 0.07, 0.21, 0, 0.11, 0, CHASSIS_MAT);
    addWheelPairs(g, [-0.17, -0.09, 0.09, 0.17], 0.094, 0.082, 0.9);
    if (kind === 'wagon_pass' || kind === 'wagon_mail') {
      const col = kind === 'wagon_mail' ? 0xc24334 : 0x8f3a32;
      addBox(g, 0.51, 0.22, 0.22, 0, 0.25, 0, col, 0.2, 0.48);
      addBox(g, 0.47, 0.065, 0.228, 0, 0.29, 0, kind === 'wagon_mail' ? 0xf4eee0 : GLASS_MAT);
      addBox(g, 0.49, 0.038, 0.2, 0, 0.375, 0, 0x52575e, 0.25, 0.5);
    } else if (kind === 'wagon_coal' || kind === 'wagon_coal_e') {
      addBox(g, 0.49, 0.15, 0.21, 0, 0.215, 0, 0x614f3f);
      if (kind === 'wagon_coal') {
        const heap = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.14, 0),
          new THREE.MeshStandardMaterial({ color: 0x201f1e, roughness: 0.96, flatShading: true }),
        );
        heap.scale.set(1.55, 0.55, 0.72);
        heap.position.set(0, 0.31, 0);
        g.add(heap);
      }
    } else if (kind === 'wagon_grain' || kind === 'wagon_grain_e') {
      addBox(g, 0.49, 0.17, 0.21, 0, 0.225, 0, 0xd8b44c);
      if (kind === 'wagon_grain') {
        const heap = new THREE.Mesh(
          new THREE.SphereGeometry(0.12, 10, 6),
          new THREE.MeshStandardMaterial({ color: 0xf2da7a, roughness: 0.85 }),
        );
        heap.scale.set(1.65, 0.45, 0.7);
        heap.position.set(0, 0.315, 0);
        g.add(heap);
      }
    } else {
      addBox(g, 0.5, 0.22, 0.22, 0, 0.25, 0, 0x945234);
      addBox(g, 0.48, 0.035, 0.2, 0, 0.375, 0, 0x5e534a);
    }
    return g;
  }

  if (kind === 'bus' || kind === 'bus_co') {
    const col = kind === 'bus_co' ? 0xf5c04e : 0xe39e2b;
    addWheelPairs(g, [-0.11, 0.11], 0.08, 0.055, 0.72);
    addBox(g, 0.35, 0.16, 0.15, 0, 0.13, 0, col, 0.22, 0.42);
    addBox(g, 0.31, 0.06, 0.158, 0, 0.155, 0, GLASS_MAT);
    addBox(g, 0.33, 0.028, 0.14, 0, 0.22, 0, 0xf4f4ee);
    addBox(g, 0.02, 0.03, 0.08, 0.176, 0.09, 0, HEADLIGHT_MAT);
    return g;
  }

  if (kind === 'truck' || kind === 'truck_co') {
    addWheelPairs(g, [-0.11, 0.11], 0.08, 0.055, 0.72);
    addBox(g, 0.24, 0.15, 0.15, -0.05, 0.13, 0, kind === 'truck_co' ? 0x244675 : 0xdcd6c8);
    addBox(g, 0.12, 0.12, 0.13, 0.12, 0.11, 0, kind === 'truck_co' ? 0xf5c04e : 0x3b6ea8, 0.24, 0.42);
    addBox(g, 0.02, 0.045, 0.11, 0.18, 0.13, 0, GLASS_MAT);
    return g;
  }

  const carPalette = [0xc94238, 0x3574c4, 0xf0c240, 0xededeb, 0x389c58, 0x8650b0];
  const idx = Number(kind.split('_')[1]) || 0;
  const col = carPalette[idx % carPalette.length];
  addWheelPairs(g, [-0.068, 0.068], 0.062, 0.048, 0.58);
  addBox(g, 0.21, 0.072, 0.12, 0, 0.075, 0, col, 0.34, 0.36);
  addBox(g, 0.11, 0.058, 0.105, -0.01, 0.135, 0, col, 0.34, 0.36);
  addBox(g, 0.116, 0.036, 0.109, -0.01, 0.136, 0, GLASS_MAT);
  addBox(g, 0.014, 0.022, 0.08, 0.106, 0.078, 0, HEADLIGHT_MAT);
  return g;
}

interface Puff {
  mesh: THREE.Mesh;
  age: number;
  life: number;
  s0: number;
  s1: number;
  vx: number;
  vy: number;
  vz: number;
}

export class SmokeSystem {
  readonly group = new THREE.Group();
  private geo = new THREE.IcosahedronGeometry(0.16, 1);
  private puffs: Puff[] = [];
  private pool: THREE.Mesh[] = [];

  emit(x: number, y: number, z: number, size: number, color: number, life = 2.6, rise = 0.7) {
    if (this.puffs.length > 280) return;
    let mesh = this.pool.pop();
    if (!mesh) {
      mesh = new THREE.Mesh(
        this.geo,
        new THREE.MeshStandardMaterial({ color, roughness: 1, transparent: true, opacity: 0.7, depthWrite: false }),
      );
      this.group.add(mesh);
    } else {
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.color.setHex(color);
      m.opacity = 0.7;
      mesh.visible = true;
    }
    mesh.position.set(x, y, z);
    this.puffs.push({
      mesh,
      age: 0,
      life,
      s0: size * 0.65,
      s1: size * 2.5,
      vx: 0.25 + Math.random() * 0.22,
      vy: rise + Math.random() * 0.24,
      vz: 0.08 + (Math.random() - 0.5) * 0.15,
    });
  }

  update(dt: number) {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.mesh.visible = false;
        this.pool.push(p.mesh);
        this.puffs.splice(i, 1);
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.vy *= 1 - 0.28 * dt;
      const sc = p.s0 + (p.s1 - p.s0) * t;
      p.mesh.scale.set(sc, sc * 0.88, sc);
      (p.mesh.material as THREE.MeshStandardMaterial).opacity = 0.66 * Math.min(1, t * 5) * (1 - t) ** 1.3;
    }
  }
}
