import * as THREE from 'three';
import type { Copies } from './copies';
import { markShared, settle } from './dispose';
import type { Block, MapBlocks } from './blocks';
import type { SceneryResult } from './scenery';

/**
 * Três materiais de sombra: das malhas soltas, das cópias e das cópias com cor própria. O Three.js usa um só para tudo, e a cada
 * passagem de um tipo para outro refazia esse material: dezenas de vezes por quadro.
 */
const SHADOW = [0, 1, 2].map(() => {
  const mat = markShared(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.BackSide }));
  // o Three.js passa para cá a textura de quem faz a sombra. Nada aqui é recortado por textura: sem ela o shader é um só, e mais leve
  Object.defineProperty(mat, 'map', { get: () => null, set() {} });
  return mat;
});

export function enableInstanceShadows() {
  Object.defineProperty(THREE.Mesh.prototype, 'customDepthMaterial', {
    configurable: true,
    get(this: THREE.Mesh) {
      const copies = (this as THREE.InstancedMesh).isInstancedMesh;
      return SHADOW[copies ? ((this as THREE.InstancedMesh).instanceColor ? 2 : 1) : 0];
    },
  });
}

/** Uma malha de cada tipo com o seu material de sombra, para compilar os três no carregamento. */
export function shadowSamples(geo: THREE.BufferGeometry) {
  return SHADOW.map((mat, k) => {
    if (!k) return new THREE.Mesh(geo, mat);
    const m = new THREE.InstancedMesh(geo, mat, 1);
    if (k === 2) m.setColorAt(0, new THREE.Color());
    return m;
  });
}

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

/** Esfera em volta de todos os pontos (x, y, z corridos). A do Three dá o mesmo, mas lê ponto por ponto, no primeiro quadro em que a malha aparece. */
export function pointSphere(pos: ArrayLike<number>) {
  let [x0, y0, z0, x1, y1, z1] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const y = pos[i + 1];
    const z = pos[i + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const [cx, cy, cz] = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
  let far = 0;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] - cx;
    const y = pos[i + 1] - cy;
    const z = pos[i + 2] - cz;
    const d = x * x + y * y + z * z;
    if (d > far) far = d;
  }
  return new THREE.Sphere(new THREE.Vector3(cx, cy, cz), Math.sqrt(far));
}

/** Uma peça repetida pelo mapa inteiro (poste, lâmpada) num desenho só. Cada bloco entrega e troca as suas cópias. */
export class InstancePool {
  readonly group = new THREE.Group();
  private parts = new Map<string, Copies>();
  private dirty = false;
  private mesh: THREE.InstancedMesh | null = null;

  constructor(private geo: THREE.BufferGeometry, private mat: THREE.Material, private castShadow = false) {}

  /** As cópias de um bloco (sem `list`, ele fica sem nenhuma). */
  set(chunk: string, list?: Copies) {
    if (list?.length) this.parts.set(chunk, list);
    else if (!this.parts.delete(chunk)) return;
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
    for (const p of this.parts.values()) {
      p.copyTo(this.mesh.instanceMatrix.array, k);
      k += p.length;
    }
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
  blocks: Block[];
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

  constructor(blocks: MapBlocks) {
    const side = Math.max(1, Math.round(blocks.side / 3.25));
    const of = (c: number) => Math.floor((c * side) / blocks.side);
    for (let k = 0; k < side * side; k++) this.cells.push({ blocks: [], group: new THREE.Group(), meshes: [], stale: true });
    for (const b of blocks.list) this.cells[of(b.cy) * side + of(b.cx)].blocks.push(b);
    for (const c of this.cells) {
      c.group.visible = false;
      this.group.add(c.group);
    }
  }

  /** O bloco mudou: o grupo dele volta a ser desenhado bloco a bloco até ser remontado. */
  invalidate(block: Block) {
    const c = this.cells.find((q) => q.blocks.includes(block));
    if (c) c.stale = true;
  }

  /** Decide, por grupo, entre os blocos soltos e a versão junta. Remonta no máximo `budget` por chamada. */
  update(budget = 1) {
    for (const c of this.cells) {
      const far = c.blocks.every((b) => b.level === 2);
      const build = far && c.stale && budget > 0;
      if (build) {
        budget--;
        this.rebuild(c);
      }
      const joined = far && !c.stale;
      if (joined === c.group.visible && !build) continue;
      c.group.visible = joined;
      for (const { scenery } of c.blocks) if (scenery) scenery.group.visible = !joined;
    }
  }

  private rebuild(c: Cell) {
    this.drop(c);
    const kinds = new Map<string, { geo: THREE.BufferGeometry; list: SceneryResult['farParts'] }>();
    for (const { scenery } of c.blocks) {
      for (const part of scenery?.farParts ?? []) {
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
