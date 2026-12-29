import * as THREE from 'three';

/** Ponto do eixo de uma via: posição no mapa, lado direito (n), quanto já se andou (s) e altura (y; sem ela, a seção acompanha o terreno). */
export interface PathPoint {
  x: number;
  z: number;
  nx: number;
  nz: number;
  s: number;
  y?: number;
}

/** Ponto da seção transversal: afastamento do eixo (+ = direita), altura e coluna da textura. */
export type ProfilePoint = [offset: number, height: number, u: number];

export interface Band {
  /** da esquerda para a direita; a face fica virada para fora */
  from: ProfilePoint;
  to: ProfilePoint;
  tintFrom?: THREE.Color;
  tintTo?: THREE.Color;
}

/** Monta uma malha única a partir de faixas contínuas (sem emendas nem peças sobrepostas). */
export class StripBuilder {
  private pos: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];

  constructor(
    /** altura do chão no ponto (x, z) */
    private ground: (x: number, z: number) => number,
    private tinted = false,
  ) {}

  /** Ponto solto; h é a altura acima do chão (ou de `base`). */
  vertex(x: number, h: number, z: number, u: number, v: number, tint?: THREE.Color, base = this.ground(x, z)) {
    this.pos.push(x, base + h, z);
    this.uv.push(u, v);
    if (this.tinted) this.col.push(tint?.r ?? 1, tint?.g ?? 1, tint?.b ?? 1);
    return this.pos.length / 3 - 1;
  }

  /** Triângulo visto de cima em sentido anti-horário. */
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  /** Estende uma faixa ao longo do caminho. `uvOf` troca a textura por coluna pela do mapa (texturas sem direção). */
  band(path: PathPoint[], b: Band, uvOf?: (x: number, z: number) => [number, number], wobble = 0) {
    let prev = -1;
    const outer = Math.abs(b.to[0]) > Math.abs(b.from[0]);
    const far = outer ? b.to[0] : b.from[0];
    for (const p of path) {
      // a borda externa ondula um pouco; depende só da posição, então casa com a do tile vizinho
      const w = wobble ? Math.sign(far) * wobble * (hash(p.x + p.nx * far, p.z + p.nz * far) - 0.5) : 0;
      const at = ([o, h, u]: ProfilePoint, tint: THREE.Color | undefined, extra: number) => {
        const x = p.x + p.nx * (o + extra);
        const z = p.z + p.nz * (o + extra);
        const [tu, tv] = uvOf ? uvOf(x, z) : [u, p.s];
        return this.vertex(x, h, z, tu, tv, tint, p.y);
      };
      const i = at(b.from, b.tintFrom, outer ? 0 : w);
      const j = at(b.to, b.tintTo, outer ? w : 0);
      if (prev >= 0) {
        this.tri(prev, prev + 1, i);
        this.tri(prev + 1, j, i);
      }
      prev = i;
    }
  }

  get empty() {
    return !this.idx.length;
  }

  build(mat: THREE.Material, castShadow = false): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.tinted) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    return m;
  }
}

/** Ruído 0..1 fixo por posição (arredondada, para dois tiles vizinhos darem o mesmo valor na borda comum). */
export function hash(x: number, z: number) {
  const n = Math.sin(Math.round(x * 200) * 12.9898 + Math.round(z * 200) * 78.233) * 43758.5453;
  return n - Math.floor(n);
}
