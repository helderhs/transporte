import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LiveBatch } from './instances';

/**
 * Peça do cenário que se mexe: o cata-vento da fazenda, as polias da torre da mina, a serra da madeireira, a viga do cavalo
 * de pau (petróleo) e o fogo da tocha da refinaria.
 */
export interface Spinner {
  kind: 'fan' | 'sheave' | 'saw' | 'pump' | 'flame';
  x: number;
  y: number;
  z: number;
  seed: number;
}

const tinted = (g: THREE.BufferGeometry, hex: number | THREE.Color) => {
  const f = g.index ? g.toNonIndexed() : g;
  f.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = f.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.toArray(col, i * 3);
  f.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return f;
};

/** Cata-vento americano: 12 pás torcidas em volta de um cubo, eixo em z. */
function fanGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 12; k++) {
    const blade = new THREE.CylinderGeometry(0.034, 0.014, 0.125, 4, 1).scale(1, 1, 0.12);
    parts.push(tinted(blade.rotateY(0.5).translate(0, 0.112, 0).rotateZ((k / 12) * Math.PI * 2), k % 2 ? 0xe9ebec : 0xd3d8dc));
  }
  parts.push(tinted(new THREE.TorusGeometry(0.118, 0.0035, 4, 24), 0xa9b0b6));
  parts.push(tinted(new THREE.CylinderGeometry(0.022, 0.022, 0.05, 8).rotateX(Math.PI / 2), 0xc24a3a));
  return mergeGeometries(parts);
}

/** Polia raiada, eixo em x. */
function sheaveGeometry() {
  const parts = [tinted(new THREE.TorusGeometry(0.108, 0.0125, 6, 22), 0xb7402f), tinted(new THREE.CylinderGeometry(0.026, 0.026, 0.05, 8).rotateX(Math.PI / 2), 0x2b3038)];
  for (let k = 0; k < 3; k++) parts.push(tinted(new THREE.BoxGeometry(0.2, 0.012, 0.012).rotateZ((k * Math.PI) / 3), 0x9c3728));
  return mergeGeometries(parts).rotateY(Math.PI / 2);
}

/** Serra circular, eixo em z: os rasgos do disco deixam ver que está girando. */
function sawGeometry() {
  const parts = [tinted(new THREE.CylinderGeometry(0.115, 0.115, 0.007, 28).rotateX(Math.PI / 2), 0xc9d1d8), tinted(new THREE.CylinderGeometry(0.03, 0.03, 0.02, 10).rotateX(Math.PI / 2), 0xb7402f)];
  for (let k = 0; k < 14; k++) parts.push(tinted(new THREE.BoxGeometry(0.02, 0.02, 0.007).rotateZ(0.6).translate(0.115, 0, 0).rotateZ((k / 14) * Math.PI * 2), 0xe3e8ec));
  for (let k = 0; k < 4; k++) parts.push(tinted(new THREE.BoxGeometry(0.045, 0.009, 0.0095).translate(0.075, 0, 0).rotateZ((k / 4) * Math.PI * 2), 0x59626c));
  return mergeGeometries(parts);
}

/** Viga do cavalo de pau, com a cabeça na ponta do poço (+x) e o contrapeso na outra. O apoio fica na origem. */
function pumpGeometry() {
  const box = (w: number, h: number, d: number, x: number, y: number, color: number) => tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, 0), color);
  const head = tinted(new THREE.CylinderGeometry(0.1, 0.1, 0.042, 10, 1, false, -0.75, 1.5).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0.172, 0, 0), 0xe0a62f);
  return mergeGeometries([box(0.47, 0.036, 0.034, -0.01, 0.01, 0x2f8a78), head, box(0.07, 0.1, 0.05, -0.235, -0.015, 0xc84336), box(0.05, 0.03, 0.06, 0, -0.015, 0x343c46)]);
}

/** Labareda: um cone claro dentro de outro alaranjado, com a base na origem. */
function flameGeometry() {
  const tongue = (r: number, h: number, c: THREE.Color) => tinted(new THREE.ConeGeometry(r, h, 7, 2, true).translate(0, h / 2, 0), c);
  return mergeGeometries([tongue(0.05, 0.24, new THREE.Color(2, 0.45, 0.06)), tongue(0.03, 0.15, new THREE.Color(2.4, 1.3, 0.25))]);
}

export class SpinnerRenderer {
  readonly group = new THREE.Group();
  private batches: Record<Spinner['kind'], LiveBatch>;
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 });
    this.batches = {
      fan: new LiveBatch([{ geo: fanGeometry(), mat, castShadow: true }]),
      sheave: new LiveBatch([{ geo: sheaveGeometry(), mat, castShadow: true }]),
      saw: new LiveBatch([{ geo: sawGeometry(), mat, castShadow: true }]),
      pump: new LiveBatch([{ geo: pumpGeometry(), mat, castShadow: true }]),
      flame: new LiveBatch([{ geo: flameGeometry(), mat: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }), castShadow: false }]),
    };
    this.group.add(...Object.values(this.batches).map((b) => b.group));
  }

  add(s: Spinner, time: number) {
    if (s.kind === 'fan') this.m.makeRotationZ(-time * 1.7 - s.seed - Math.sin(time * 0.4 + s.seed) * 1.2);
    else if (s.kind === 'saw') this.m.makeRotationZ(-time * 7.3 - s.seed);
    else if (s.kind === 'pump') this.m.makeRotationZ(Math.sin(time * 1.5 + s.seed) * 0.23);
    else if (s.kind === 'flame') {
      const lick = Math.sin(time * 11 + s.seed) * 0.5 + Math.sin(time * 17.3 + s.seed * 2) * 0.5;
      this.m.makeRotationZ(-0.24 - lick * 0.12).scale(this.v.set(1 - lick * 0.12, 1 + lick * 0.22, 1 - lick * 0.12));
    } else {
      // o elevador da mina: sobe, espera, desce, espera (as duas polias giram ao contrário)
      const trip = ((time + (s.seed % 7)) / 7) % 2;
      const run = THREE.MathUtils.smootherstep(trip, 0, 0.8) - THREE.MathUtils.smootherstep(trip, 1, 1.8);
      this.m.makeRotationX(run * 26 * (s.seed & 1 ? 1 : -1));
    }
    this.batches[s.kind].add(this.m.setPosition(s.x, s.y, s.z));
  }

  commit() {
    for (const b of Object.values(this.batches)) b.commit();
  }

  dispose() {
    for (const b of Object.values(this.batches)) b.dispose();
    this.group.removeFromParent();
  }
}
