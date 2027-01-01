import * as THREE from 'three';
import { CHUNK_SIZE } from './dispose';
import type { NetworkResult } from './network';
import type { DetailLevel, SceneryResult } from './scenery';

const ball = new THREE.Sphere();
const around = new THREE.Box3();

/** A caixa que contém tudo o que há em `group` (já parado no lugar), com folga para a haste de uma cancela que abre. */
function boxOf(group: THREE.Object3D) {
  const box = new THREE.Box3();
  group.traverse((o) => {
    const mesh = o as THREE.InstancedMesh;
    if (!mesh.isMesh) return;
    const own = mesh.isInstancedMesh ? mesh : mesh.geometry;
    if (!own.boundingSphere) own.computeBoundingSphere();
    box.union(ball.copy(own.boundingSphere!).applyMatrix4(mesh.matrixWorld).getBoundingBox(around));
  });
  return box.expandByScalar(0.5);
}

/** Um pedaço de 32 × 32 tiles do mapa: as vias, o cenário e o quanto de detalhe ele mostra agora. */
export class Block {
  readonly root = new THREE.Group();
  network: NetworkResult | null = null;
  scenery: SceneryResult | null = null;
  level: DetailLevel | undefined;
  /** aparece na tela (e não só na sombra) */
  seen = true;
  private boxes = { network: new THREE.Box3(), scenery: new THREE.Box3() };
  private box = new THREE.Box3();

  constructor(readonly cx: number, readonly cy: number) {}

  get key() {
    return `${this.cx}_${this.cy}`;
  }

  /** Troca as vias ou o cenário. O que entra já tem de estar parado no lugar (`settle`). */
  put<K extends 'network' | 'scenery'>(part: K, made: Block[K]) {
    const old = this[part];
    if (old) {
      this.root.remove(old.group);
      old.dispose();
    }
    (this as Record<'network' | 'scenery', Block['network' | 'scenery']>)[part] = made;
    if (!made) return;
    this.root.add(made.group);
    this.boxes[part] = boxOf(made.group);
    this.box.copy(this.boxes.network).union(this.boxes.scenery);
  }

  within(frustum: THREE.Frustum) {
    return frustum.intersectsBox(this.box);
  }
}

/**
 * Os blocos do mapa. Antes de cada quadro, o que está fora da vista sai inteiro do caminho: sem isso o Three.js perguntava, peça por
 * peça, a milhares de malhas do mapa todo se elas apareciam, uma vez para a tela e outra para a sombra.
 */
export class MapBlocks {
  readonly group = new THREE.Group();
  readonly list: Block[] = [];
  readonly side: number;
  private frustum = new THREE.Frustum();
  private m = new THREE.Matrix4();

  constructor(size: number) {
    this.side = Math.ceil(size / CHUNK_SIZE);
    for (let cy = 0; cy < this.side; cy++) {
      for (let cx = 0; cx < this.side; cx++) {
        const b = new Block(cx, cy);
        this.list.push(b);
        this.group.add(b.root);
      }
    }
  }

  at(cx: number, cy: number) {
    return this.list[cy * this.side + cx];
  }

  /** Deixa no desenho só os blocos que esta câmera vê. */
  look(camera: THREE.Camera) {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const b of this.list) b.root.visible = b.seen = b.within(this.frustum);
  }

  /** Desenha as sombras só com os blocos que a luz alcança, e com a vegetação na versão leve. */
  shade(light: THREE.Frustum, draw: () => void) {
    for (const b of this.list) {
      b.root.visible = b.within(light);
      if (b.root.visible && b.level !== 2) b.scenery?.shadowGeos(true);
    }
    draw();
    for (const b of this.list) {
      if (b.root.visible && b.level !== 2) b.scenery?.shadowGeos(false);
      b.root.visible = b.seen;
    }
  }

  clear() {
    for (const b of this.list) {
      b.put('network', null);
      b.put('scenery', null);
    }
  }
}
