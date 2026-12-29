import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Faróis e lanternas: brilham sozinhos (a cor passa de 1 para o bloom pegar). */
const HEADLIGHT_MAT = new THREE.MeshStandardMaterial({ color: new THREE.Color(2.7, 2.1, 1.1) });
const TAILLIGHT_MAT = new THREE.MeshStandardMaterial({ color: new THREE.Color(2.2, 0.17, 0.12) });
const LIGHT_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });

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

/** Luz dos faróis: soma na imagem, e a cor de cada vértice diz quanto. `opacity` é a força geral. */
export const HEADLIGHT_BEAM_MAT = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  fog: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
});

/** Grade nx × ny colorida ponto a ponto por `at(u, v)` → [x, y, z, brilho]. */
function lightGrid(nx: number, ny: number, at: (u: number, v: number) => [number, number, number, number]) {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const [x, y, z, k] = at(i / nx, j / ny);
      pos.push(x, y, z);
      col.push(k, k * 0.8, k * 0.46);
      const n = j * (nx + 1) + i;
      if (i < nx && j < ny) idx.push(n, n + 1, n + nx + 2, n, n + nx + 2, n + nx + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Mancha de luz no chão, à frente do veículo: abre e some com a distância. */
const POOL_GEO = lightGrid(9, 8, (u, v) => {
  const side = v * 2 - 1;
  const fade = Math.min(1, u * 5) * (1 - u) ** 1.4;
  return [u, 0, side * (0.09 + u * 0.4), fade * (1 - side * side) ** 2];
});

/** Facho no ar: cones um dentro do outro, cada vez mais fracos, para não ter borda. */
const BEAM_GEO = mergeGeometries(
  [0.04, 0.08, 0.125, 0.175].map((r) =>
    lightGrid(4, 10, (u, v) => {
      const a = v * Math.PI * 2;
      const w = 0.014 + r * u;
      return [u * 0.85, Math.cos(a) * w - u * 0.1, Math.sin(a) * w, 0.16 * (1 - u) ** 2];
    }),
  ),
);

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

/** Farol aceso: a mancha no chão (altura `ground`, alcance `reach`) e, nos trens, o facho saindo da altura `y`. */
function addHeadlight(parent: THREE.Group, x: number, ground: number, reach: number, y?: number) {
  const pool = new THREE.Mesh(POOL_GEO, HEADLIGHT_BEAM_MAT);
  pool.position.set(x, ground, 0);
  pool.scale.set(reach, 1, reach);
  parent.add(pool);
  if (y === undefined) return;
  const beam = new THREE.Mesh(BEAM_GEO, HEADLIGHT_BEAM_MAT);
  beam.position.set(x, y, 0);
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
    if (out !== HEADLIGHT_BEAM_MAT) {
      out = mat === HEADLIGHT_MAT || mat === TAILLIGHT_MAT ? LIGHT_MAT : mat.metalness > 0.5 ? METAL_MAT : PAINT_MAT;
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
    mesh.receiveShadow = mat === PAINT_MAT || mat === METAL_MAT;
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
    addHeadlight(g, 0.29, 0.056, 1.5, 0.27);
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
    addHeadlight(g, 0.29, 0.056, 1.7, 0.19);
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
    addHeadlight(g, 0.19, 0.03, 0.8);
    return g;
  }

  if (kind === 'truck' || kind === 'truck_co') {
    addWheelPairs(g, [-0.11, 0.11], 0.08, 0.055, 0.72);
    addBox(g, 0.24, 0.15, 0.15, -0.05, 0.13, 0, kind === 'truck_co' ? 0x244675 : 0xdcd6c8);
    addBox(g, 0.12, 0.12, 0.13, 0.12, 0.11, 0, kind === 'truck_co' ? 0xf5c04e : 0x3b6ea8, 0.24, 0.42);
    addBox(g, 0.02, 0.045, 0.11, 0.18, 0.13, 0, GLASS_MAT);
    addBox(g, 0.02, 0.026, 0.1, 0.18, 0.075, 0, HEADLIGHT_MAT);
    addHeadlight(g, 0.19, 0.03, 0.8);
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
  addHeadlight(g, 0.115, 0.028, 0.6);
  return g;
}
