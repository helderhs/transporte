import * as THREE from 'three';

const NONE = new Float32Array(0);

/**
 * As cópias de uma peça num bloco do mapa: o lugar e, se variar, a cor de cada uma. São números corridos, prontos para a placa de vídeo:
 * com um objeto de matriz e um de cor por cópia, o mapa grande guardava quase um milhão deles.
 */
export class Copies {
  length = 0;
  private places = NONE;
  private tints: Float32Array | null = null;

  private room(n: number) {
    const has = this.places.length / 16;
    if (n <= has) return;
    const size = Math.max(n, has * 2, 16);
    const grown = (a: Float32Array, per: number) => {
      const b = new Float32Array(size * per);
      b.set(a);
      return b;
    };
    this.places = grown(this.places, 16);
    if (this.tints) this.tints = grown(this.tints, 3);
  }

  push(place: THREE.Matrix4, tint?: THREE.Color) {
    this.room(this.length + 1);
    place.toArray(this.places, this.length * 16);
    if (tint) tint.toArray((this.tints ??= new Float32Array((this.places.length / 16) * 3)), this.length * 3);
    this.length++;
  }

  /** Junta as de outra lista no fim desta. As duas com cor, ou as duas sem. */
  append(o: Copies) {
    this.room(this.length + o.length);
    this.places.set(o.places.subarray(0, o.length * 16), this.length * 16);
    if (o.tints) (this.tints ??= new Float32Array((this.places.length / 16) * 3)).set(o.tints.subarray(0, o.length * 3), this.length * 3);
    this.length += o.length;
  }

  /** Escreve os lugares numa lista maior, a partir da cópia `at`. */
  copyTo(list: { set(from: ArrayLike<number>, at: number): void }, at: number) {
    list.set(this.places.subarray(0, this.length * 16), at * 16);
  }

  /** O desenho de todas elas, com a memória no tamanho certo. */
  mesh(geo: THREE.BufferGeometry, mat: THREE.Material) {
    const mesh = new THREE.InstancedMesh(geo, mat, 0);
    mesh.instanceMatrix = new THREE.InstancedBufferAttribute(this.places.slice(0, this.length * 16), 16);
    if (this.tints) mesh.instanceColor = new THREE.InstancedBufferAttribute(this.tints.slice(0, this.length * 3), 3);
    mesh.count = this.length;
    return mesh;
  }
}
