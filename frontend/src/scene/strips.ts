import * as THREE from 'three';
import { pointSphere } from './instances';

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

interface Lists {
  pos: Float32Array;
  uv: Float32Array;
  col: Float32Array;
  idx: Uint32Array;
}

const NONE = new Float32Array(0);
/** listas de quem já acabou, para o próximo bloco não pedir memória de novo */
const spare: Lists[] = [];

const longer = <T extends Float32Array | Uint32Array>(a: T, n: number): T => {
  const b = new (a.constructor as new (n: number) => T)(n);
  b.set(a);
  return b;
};

/** Monta uma malha única a partir de faixas contínuas (sem emendas nem peças sobrepostas). Serve para uma malha só: `build` encerra. */
export class StripBuilder {
  // listas que dobram de tamanho quando enchem: um bloco tem dezenas de milhares de pontos
  private pos = NONE;
  private uv = NONE;
  private col = NONE;
  private idx = new Uint32Array(0);
  private points = 0;
  private corners = 0;

  constructor(
    /** altura do chão no ponto (x, z) */
    private ground: (x: number, z: number) => number,
    private tinted = false,
  ) {}

  private grow() {
    const used = !this.points && spare.pop();
    if (used) Object.assign(this, used);
    const n = Math.max(1024, this.points * 2);
    if (this.pos.length < n * 3) {
      this.pos = longer(this.pos, n * 3);
      this.uv = longer(this.uv, n * 2);
    }
    if (this.tinted && this.col.length < this.pos.length) this.col = longer(this.col, this.pos.length);
  }

  /** Ponto solto; h é a altura acima do chão (ou de `base`). */
  vertex(x: number, h: number, z: number, u: number, v: number, tint?: THREE.Color, base = this.ground(x, z)) {
    if (this.points * 3 === this.pos.length) this.grow();
    const k = this.points++;
    this.pos[k * 3] = x;
    this.pos[k * 3 + 1] = base + h;
    this.pos[k * 3 + 2] = z;
    this.uv[k * 2] = u;
    this.uv[k * 2 + 1] = v;
    if (this.tinted) {
      this.col[k * 3] = tint ? tint.r : 1;
      this.col[k * 3 + 1] = tint ? tint.g : 1;
      this.col[k * 3 + 2] = tint ? tint.b : 1;
    }
    return k;
  }

  /** Triângulo visto de cima em sentido anti-horário. */
  tri(a: number, b: number, c: number) {
    if (this.corners === this.idx.length) this.idx = longer(this.idx, Math.max(3 * 1024, this.corners * 2));
    this.idx[this.corners++] = a;
    this.idx[this.corners++] = b;
    this.idx[this.corners++] = c;
  }

  /** Estende uma faixa ao longo do caminho. `mapped` troca a textura por coluna pela do mapa, esticada assim ao longo de z (texturas sem direção). */
  band(path: readonly PathPoint[], b: Band, mapped = 0, wobble = 0) {
    const [o0, h0, u0] = b.from;
    const [o1, h1, u1] = b.to;
    const outer = Math.abs(o1) > Math.abs(o0);
    const far = outer ? o1 : o0;
    let prev = -1;
    for (const p of path) {
      // a borda externa ondula um pouco; depende só da posição, então casa com a do tile vizinho
      const w = wobble ? Math.sign(far) * wobble * (hash(p.x + p.nx * far, p.z + p.nz * far) - 0.5) : 0;
      const a = outer ? o0 : o0 + w;
      const c = outer ? o1 + w : o1;
      const ax = p.x + p.nx * a;
      const az = p.z + p.nz * a;
      const cx = p.x + p.nx * c;
      const cz = p.z + p.nz * c;
      const i = this.vertex(ax, h0, az, mapped ? ax : u0, mapped ? az * mapped : p.s, b.tintFrom, p.y);
      const j = this.vertex(cx, h1, cz, mapped ? cx : u1, mapped ? cz * mapped : p.s, b.tintTo, p.y);
      if (prev >= 0) {
        this.tri(prev, prev + 1, i);
        this.tri(prev + 1, j, i);
      }
      prev = i;
    }
  }

  get empty() {
    return !this.corners;
  }

  build(mat: THREE.Material, castShadow = false): THREE.Mesh {
    const pos = this.pos.slice(0, this.points * 3);
    const idx = this.points > 65535 ? this.idx.slice(0, this.corners) : new Uint16Array(this.idx.subarray(0, this.corners));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(smoothNormals(pos, idx), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, this.points * 2), 2));
    if (this.tinted) g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, this.points * 3), 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = pointSphere(pos);
    if (spare.length < 8) spare.push({ pos: this.pos, uv: this.uv, col: this.col, idx: this.idx });
    this.pos = NONE;
    this.points = this.corners = 0;
    const m = new THREE.Mesh(g, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    return m;
  }
}

/** A direção de cada ponto: a média das faces em volta, pelo tamanho delas. A mesma conta de `computeVertexNormals`, sem um objeto por ponto. */
export function smoothNormals(pos: Float32Array, idx: Uint16Array | Uint32Array) {
  const n = new Float32Array(pos.length);
  for (let k = 0; k < idx.length; k += 3) {
    const a = idx[k] * 3;
    const b = idx[k + 1] * 3;
    const c = idx[k + 2] * 3;
    const ux = pos[c] - pos[b];
    const uy = pos[c + 1] - pos[b + 1];
    const uz = pos[c + 2] - pos[b + 2];
    const vx = pos[a] - pos[b];
    const vy = pos[a + 1] - pos[b + 1];
    const vz = pos[a + 2] - pos[b + 2];
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    n[a] += x;
    n[a + 1] += y;
    n[a + 2] += z;
    n[b] += x;
    n[b + 1] += y;
    n[b + 2] += z;
    n[c] += x;
    n[c + 1] += y;
    n[c + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) {
    const s = 1 / (Math.sqrt(n[i] * n[i] + n[i + 1] * n[i + 1] + n[i + 2] * n[i + 2]) || 1);
    n[i] *= s;
    n[i + 1] *= s;
    n[i + 2] *= s;
  }
  return n;
}

/** Ruído 0..1 fixo por posição (arredondada, para dois tiles vizinhos darem o mesmo valor na borda comum). */
export function hash(x: number, z: number) {
  const n = Math.sin(Math.round(x * 200) * 12.9898 + Math.round(z * 200) * 78.233) * 43758.5453;
  return n - Math.floor(n);
}
