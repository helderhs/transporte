import * as THREE from 'three';

/** Tamanho de cada chunk espacial (tiles por lado). */
export const CHUNK_SIZE = 32;

export interface TileBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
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

/**
 * Fixa o lugar de tudo o que está em `root`. Sem isto o Three.js refaz a cada quadro a posição de milhares de malhas que nunca saem
 * do lugar (era um quinto do trabalho do processador). O que se mexe, como o braço da cancela, leva `userData.moves`.
 */
export function settle(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const still = (o: THREE.Object3D) => {
    if (o.userData.moves) return;
    o.matrixAutoUpdate = false;
    for (const c of o.children) still(c);
  };
  still(root);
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
