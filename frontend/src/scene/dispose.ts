import * as THREE from 'three';

/** Tamanho de cada chunk espacial (tiles por lado). */
export const CHUNK_SIZE = 32;

export interface TileBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** O retângulo que contém os dois (o primeiro é esticado, se houver). */
export function stretch(a: TileBounds | null, b: TileBounds): TileBounds {
  if (!a) return { ...b };
  a.x0 = Math.min(a.x0, b.x0);
  a.y0 = Math.min(a.y0, b.y0);
  a.x1 = Math.max(a.x1, b.x1);
  a.y1 = Math.max(a.y1, b.y1);
  return a;
}

/** Marca uma geometria ou material compartilhado entre chunks para nunca ser descartado por dispose de chunk. */
export function markShared<T extends THREE.BufferGeometry | THREE.Material>(item: T): T {
  item.userData.shared = true;
  return item;
}

/** Percorre um Object3D e libera apenas geometrias e materiais NÃO compartilhados. */
export function disposeObject3D(root: THREE.Object3D) {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    // as listas de cópias (matriz e cor) também ocupam a placa de vídeo
    if ((obj as THREE.InstancedMesh).isInstancedMesh) (obj as THREE.InstancedMesh).dispose();
    if (mesh.geometry && !mesh.geometry.userData?.shared) {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m && !m.userData?.shared) m.dispose();
      }
    } else if (mat && !mat.userData?.shared) {
      mat.dispose();
    }
  });
}

const still = () => {};

/**
 * Fixa o lugar de tudo o que está em `root`. Sem isto o Three.js refaz a cada quadro a posição de milhares de malhas que nunca saem
 * do lugar (era um quinto do trabalho do processador); parado, ele nem passa por elas. Peça que se mexe, como a haste da cancela,
 * refaz a própria posição na hora em que anda (`swing`, em `network.ts`). Mudou o que há aqui dentro? Chame de novo.
 */
export function settle(root: THREE.Object3D) {
  THREE.Object3D.prototype.updateMatrixWorld.call(root, true);
  root.traverse((o) => (o.matrixAutoUpdate = false));
  root.updateMatrixWorld = still;
}

export function chunkBounds(cx: number, cy: number, worldSize: number): TileBounds {
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  return {
    x0,
    y0,
    x1: Math.min(worldSize - 1, x0 + CHUNK_SIZE - 1),
    y1: Math.min(worldSize - 1, y0 + CHUNK_SIZE - 1),
  };
}
