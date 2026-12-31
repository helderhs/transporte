import * as THREE from 'three';
import { settle } from './dispose';
import type { SceneryResult } from './scenery';

/** Esfera em volta de todas as cópias. A conta do Three passa pela geometria de cada uma: com 300 mil cópias, trava o carregamento. */
export function instanceSphere(meshes: readonly { instanceMatrix: THREE.InstancedBufferAttribute; count: number }[]) {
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

/**
 * Cópias refeitas a cada quadro (veículos, pessoas): `add` uma por uma e `commit` no fim. Um modelo com vários materiais tem uma
 * malha para cada, todas lendo a mesma lista de posições.
 */
export class LiveBatch {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private poses = new THREE.InstancedBufferAttribute(new Float32Array(16 * 8), 16);
  private tints: THREE.InstancedBufferAttribute | null = null;
  private n = 0;

  constructor(private parts: readonly { geo: THREE.BufferGeometry; mat: THREE.Material; castShadow: boolean; tint?: boolean }[]) {
    if (parts.some((p) => p.tint)) this.tints = new THREE.InstancedBufferAttribute(new Float32Array(3 * 8).fill(1), 3);
    this.build();
  }

  private build() {
    this.poses.setUsage(THREE.DynamicDrawUsage);
    this.meshes = this.parts.map(({ geo, mat, castShadow, tint }) => {
      const m = new THREE.InstancedMesh(geo, mat, 0);
      m.instanceMatrix = this.poses;
      m.instanceColor = tint ? this.tints : null;
      m.castShadow = castShadow;
      m.receiveShadow = mat instanceof THREE.MeshStandardMaterial;
      m.frustumCulled = false;
      return m;
    });
    this.group.clear();
    this.group.add(...this.meshes);
  }

  private grow() {
    const twice = (a: THREE.InstancedBufferAttribute) => {
      const b = new THREE.InstancedBufferAttribute(new Float32Array(a.array.length * 2), a.itemSize);
      b.array.set(a.array);
      return b;
    };
    this.dropMeshes();
    this.poses = twice(this.poses);
    if (this.tints) this.tints = twice(this.tints);
    this.build();
  }

  add(m: THREE.Matrix4, tint?: THREE.Color) {
    if (this.n * 16 >= this.poses.array.length) this.grow();
    if (tint && this.tints) tint.toArray(this.tints.array, this.n * 3);
    m.toArray(this.poses.array, this.n++ * 16);
  }

  /** Fecha o quadro: o que entrou por `add` é o que aparece. */
  commit() {
    this.group.visible = this.n > 0;
    for (const m of this.meshes) m.count = this.n;
    for (const a of this.n ? [this.poses, this.tints] : []) {
      if (!a) continue;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * a.itemSize);
      a.needsUpdate = true;
    }
    this.n = 0;
  }

  private dropMeshes() {
    for (const m of this.meshes) m.dispose();
  }

  dispose() {
    this.dropMeshes();
    this.group.removeFromParent();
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
    const kinds = new Map<string, { geo: THREE.BufferGeometry; list: SceneryResult['farParts'] }>();
    for (const k of c.keys) {
      for (const part of chunks.get(k)?.farParts ?? []) {
        const id = `${part.geo.uuid}|${(part.mesh.material as THREE.Material).uuid}`;
        const kind = kinds.get(id);
        if (kind) kind.list.push(part);
        else kinds.set(id, { geo: part.geo, list: [part] });
      }
    }
    for (const { geo, list } of kinds.values()) {
      const n = list.reduce((s, m) => s + m.count, 0);
      const out = new THREE.InstancedMesh(geo, list[0].mesh.material, n);
      const tint = new Float32Array(n * 3).fill(1);
      let k = 0;
      for (const { mesh, count } of list) {
        out.instanceMatrix.array.set(mesh.instanceMatrix.array.subarray(0, count * 16), k * 16);
        if (mesh.instanceColor) tint.set(mesh.instanceColor.array.subarray(0, count * 3), k * 3);
        k += count;
      }
      out.instanceColor = new THREE.InstancedBufferAttribute(tint, 3);
      out.boundingSphere = instanceSphere(list.map(({ mesh, count }) => ({ instanceMatrix: mesh.instanceMatrix, count })));
      out.castShadow = list[0].mesh.castShadow;
      out.receiveShadow = list[0].mesh.receiveShadow;
      c.meshes.push(out);
      c.group.add(out);
    }
    settle(c.group);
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
