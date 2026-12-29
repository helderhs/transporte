import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LiveBatch } from './instances';

/** Peça do cenário que gira: o cata-vento da fazenda e as polias da torre da mina. */
export interface Spinner {
  kind: 'fan' | 'sheave';
  x: number;
  y: number;
  z: number;
  seed: number;
}

const tinted = (g: THREE.BufferGeometry, hex: number) => {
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

export class SpinnerRenderer {
  readonly group = new THREE.Group();
  private batches: Record<Spinner['kind'], LiveBatch>;
  private m = new THREE.Matrix4();

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 });
    this.batches = {
      fan: new LiveBatch([{ geo: fanGeometry(), mat, castShadow: true }]),
      sheave: new LiveBatch([{ geo: sheaveGeometry(), mat, castShadow: true }]),
    };
    this.group.add(this.batches.fan.group, this.batches.sheave.group);
  }

  add(s: Spinner, time: number) {
    if (s.kind === 'fan') this.m.makeRotationZ(-time * 1.7 - s.seed - Math.sin(time * 0.4 + s.seed) * 1.2);
    else {
      // o elevador da mina: sobe, espera, desce, espera (as duas polias giram ao contrário)
      const trip = ((time + (s.seed % 7)) / 7) % 2;
      const run = THREE.MathUtils.smootherstep(trip, 0, 0.8) - THREE.MathUtils.smootherstep(trip, 1, 1.8);
      this.m.makeRotationX(run * 26 * (s.seed & 1 ? 1 : -1));
    }
    this.batches[s.kind].add(this.m.setPosition(s.x, s.y, s.z));
  }

  commit() {
    this.batches.fan.commit();
    this.batches.sheave.commit();
  }

  dispose() {
    this.batches.fan.dispose();
    this.batches.sheave.dispose();
    this.group.removeFromParent();
  }
}
