import * as THREE from 'three';
import type { SceneryResult } from './scenery';

/** Esfera em volta de todas as cópias. A conta do Three passa pela geometria de cada uma: com 300 mil cópias, trava o carregamento. */
export function instanceSphere(meshes: readonly THREE.InstancedMesh[]) {
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (const m of meshes) {
    const a = m.instanceMatrix.array;
    for (let i = 12; i < m.count * 16; i += 16) box.expandByPoint(p.set(a[i], a[i + 1], a[i + 2]));
  }
  // folga para o tamanho da maior peça (prédio)
  return box.expandByScalar(1.4).getBoundingSphere(new THREE.Sphere());
}

/** Uma peça repetida pelo mapa inteiro (poste, lâmpada) num desenho só. Cada bloco entrega e troca as suas cópias. */
export class InstancePool {
  readonly group = new THREE.Group();
  private parts = new Map<string, THREE.Matrix4[]>();
  private dirty = false;
  private mesh: THREE.InstancedMesh | null = null;

  constructor(private geo: THREE.BufferGeometry, private mat: THREE.Material, private castShadow = false) {}

  set(chunk: string, list: THREE.Matrix4[]) {
    if (!list.length && !this.parts.has(chunk)) return;
    if (list.length) this.parts.set(chunk, list);
    else this.parts.delete(chunk);
    this.dirty = true;
  }

  clear() {
    this.parts.clear();
    this.dirty = true;
  }

  /** Remonta o desenho se algum bloco mudou. */
  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    let n = 0;
    for (const p of this.parts.values()) n += p.length;
    if (!this.mesh || this.mesh.instanceMatrix.count < n) {
      this.drop();
      this.mesh = new THREE.InstancedMesh(this.geo, this.mat, Math.ceil(n * 1.25) + 16);
      this.mesh.castShadow = this.castShadow;
      this.mesh.frustumCulled = false;
      this.group.add(this.mesh);
    }
    let k = 0;
    for (const p of this.parts.values()) for (const m of p) this.mesh.setMatrixAt(k++, m);
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private drop() {
    if (!this.mesh) return;
    this.group.remove(this.mesh);
    this.mesh.dispose();
    this.mesh = null;
  }

  dispose() {
    this.drop();
    this.geo.dispose();
    this.mat.dispose();
  }
}

interface Cell {
  keys: string[];
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
  stale: boolean;
}

/**
 * Cenário distante: quando vários blocos vizinhos estão todos no nível 2, desenha as árvores e casas deles juntas. É o que
 * segura a visão geral do mapa — sem isso são mais de mil desenhos por quadro.
 */
export class FarScenery {
  readonly group = new THREE.Group();
  private cells: Cell[] = [];

  /** `chunksPerSide`: blocos por lado do mapa. */
  constructor(chunksPerSide: number) {
    const side = Math.max(1, Math.round(chunksPerSide / 3.25));
    const of = (c: number) => Math.floor((c * side) / chunksPerSide);
    for (let k = 0; k < side * side; k++) this.cells.push({ keys: [], group: new THREE.Group(), meshes: [], stale: true });
    for (let cy = 0; cy < chunksPerSide; cy++) for (let cx = 0; cx < chunksPerSide; cx++) this.cells[of(cy) * side + of(cx)].keys.push(`${cx}_${cy}`);
    for (const c of this.cells) {
      c.group.visible = false;
      this.group.add(c.group);
    }
  }

  /** O bloco mudou: o grupo dele volta a ser desenhado bloco a bloco até ser remontado. */
  invalidate(chunk: string) {
    const c = this.cells.find((q) => q.keys.includes(chunk));
    if (c) c.stale = true;
  }

  /** Decide, por grupo, entre os blocos soltos e a versão junta. Remonta no máximo `budget` por chamada. */
  update(chunks: ReadonlyMap<string, SceneryResult>, isFar: (chunk: string) => boolean, budget = 1) {
    for (const c of this.cells) {
      const far = c.keys.every(isFar);
      const build = far && c.stale && budget > 0;
      if (build) {
        budget--;
        this.rebuild(c, chunks);
      }
      const joined = far && !c.stale;
      if (joined === c.group.visible && !build) continue;
      c.group.visible = joined;
      for (const k of c.keys) {
        const s = chunks.get(k);
        if (s) s.group.visible = !joined;
      }
    }
  }

  private rebuild(c: Cell, chunks: ReadonlyMap<string, SceneryResult>) {
    this.drop(c);
    const kinds = new Map<string, { geo: THREE.BufferGeometry; list: THREE.InstancedMesh[] }>();
    for (const k of c.keys) {
      for (const { mesh, geo } of chunks.get(k)?.farParts ?? []) {
        const id = `${geo.uuid}|${(mesh.material as THREE.Material).uuid}`;
        const kind = kinds.get(id);
        if (kind) kind.list.push(mesh);
        else kinds.set(id, { geo, list: [mesh] });
      }
    }
    for (const { geo, list } of kinds.values()) {
      const n = list.reduce((s, m) => s + m.count, 0);
      const out = new THREE.InstancedMesh(geo, list[0].material, n);
      const tint = new Float32Array(n * 3).fill(1);
      let k = 0;
      for (const m of list) {
        (out.instanceMatrix.array as Float32Array).set(m.instanceMatrix.array as Float32Array, k * 16);
        if (m.instanceColor) tint.set(m.instanceColor.array as Float32Array, k * 3);
        k += m.count;
      }
      out.instanceColor = new THREE.InstancedBufferAttribute(tint, 3);
      out.boundingSphere = instanceSphere(list);
      out.castShadow = list[0].castShadow;
      out.receiveShadow = list[0].receiveShadow;
      c.meshes.push(out);
      c.group.add(out);
    }
    c.stale = false;
  }

  private drop(c: Cell) {
    // geometria e material são dos blocos: solta só a lista de cópias
    for (const m of c.meshes) m.dispose();
    c.meshes = [];
    c.group.clear();
  }

  dispose() {
    for (const c of this.cells) this.drop(c);
    this.group.removeFromParent();
  }
}
