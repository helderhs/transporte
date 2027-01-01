import * as THREE from 'three';
import { curveAt, leadsEdge, piecesAtEdge, trackCurve, trackLinked } from '@engine/rail/curve';
import { bit, PIECE_EDGES } from '@engine/rail/track';
import { Obj } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { Copies } from './copies';
import { hash, StripBuilder, type PathPoint } from './strips';

/** meia bitola */
export const GAUGE = 0.088;
/** meia largura do lastro: base e topo */
const BED_OUT = 0.3;
const BED_TOP = 0.185;
const TIE_LEN = 0.29;
const TIE_STEP = 0.095;
/** topo dos dormentes e do trilho */
const TIE_TOP = 0.043;
const RAIL_TOP = 0.066;

const TINT = {
  edge: new THREE.Color(0.74, 0.76, 0.56),
  slope: new THREE.Color(0.94, 0.92, 0.88),
  shoulder: new THREE.Color(1.1, 1.08, 1.04),
  // entre os trilhos a brita é mais escura, de óleo e ferrugem
  middle: new THREE.Color(0.76, 0.68, 0.6),
};

const TIE_TONES = [new THREE.Color(0x4c3c2f), new THREE.Color(0x5b4838), new THREE.Color(0x64513f)];

const [along, up, side] = [0, 0, 0].map(() => new THREE.Vector3());
const place = new THREE.Matrix4();

/** Tudo que forma a via de um bloco: lastro, trilhos e dormentes. */
export class RailBuilder {
  readonly bed: StripBuilder;
  readonly steel: StripBuilder;
  readonly web: StripBuilder;
  readonly ties = new Copies();

  constructor() {
    // a via tem altura própria (a do eixo): nivelada de um trilho ao outro
    const zero = () => 0;
    this.bed = new StripBuilder(zero, true);
    this.steel = new StripBuilder(zero);
    this.web = new StripBuilder(zero);
  }

  /** Um dormente; `tone` sorteia a cor da madeira. */
  tie(at: THREE.Matrix4, tone: number) {
    this.ties.push(at, TIE_TONES[tone % TIE_TONES.length]);
  }

  /** Desenha a peça p do tile, da altura ya à yb; na boca de túnel, só o trecho t0..t1. Devolve o eixo, para os acessórios. */
  piece(w: World, x: number, y: number, p: number, ya: number, yb: number, t0 = 0, t1 = 1): PathPoint[] {
    const i = w.idx(x, y);
    const track = w.track[i];
    const road = w.road[i] !== 0;
    const [e0, e1] = PIECE_EDGES[p];
    const c = trackCurve(w, x, y, e0, e1);
    const steps = c.curved ? 10 : 4;
    const path: PathPoint[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = t0 + (k / steps) * (t1 - t0);
      const q = curveAt(c, t);
      path.push({ x: q.x, z: q.y, nx: -q.dy, nz: q.dx, s: t, y: ya + (yb - ya) * t });
    }

    if (w.obj[i] !== Obj.Station) {
      // desvio: as brita das duas vias se cruzam; um fio de diferença evita a cintilação
      const h = 0.03 + p * 0.0008;
      // a brita não segue a via: a textura sai da posição no mapa, com o dobro de repetições em z
      const grain = 2;
      // fim de linha: o lastro desce num talude
      const cap = (q: PathPoint, sign: number, e: number) =>
        !trackLinked(w, x, y, e) && leadsEdge(track, p, e) && t1 - t0 === 1 ? { ...q, x: q.x + q.nz * 0.1 * sign, z: q.z - q.nx * 0.1 * sign } : null;
      const c0 = cap(path[0], -1, e0);
      const c1 = cap(path[steps], 1, e1);
      const T = TINT;
      const section: [number, number, THREE.Color][] = [
        [-BED_OUT, -0.012, T.edge],
        [-0.245, 0.012, T.slope],
        [-BED_TOP, h, T.shoulder],
        [-0.05, h, T.middle],
        [0.05, h, T.middle],
        [BED_TOP, h, T.shoulder],
        [0.245, 0.012, T.slope],
        [BED_OUT, -0.012, T.edge],
      ];
      for (let k = 0; k < section.length - 1; k++) {
        const [o0, h0, t0] = section[k];
        const [o1, h1, t1] = section[k + 1];
        const rim = k === 0 || k === section.length - 2;
        this.bed.band(path, { from: [o0, h0, 0], to: [o1, h1, 0], tintFrom: t0, tintTo: t1 }, grain, rim ? 0.05 : 0);
        for (const [q, end] of [[c0, path[0]], [c1, path[steps]]] as const) {
          if (!q) continue;
          const at = (r: PathPoint, o: number, hh: number, t: THREE.Color) => {
            const px = r.x + r.nx * o;
            const pz = r.z + r.nz * o;
            return this.bed.vertex(px, hh, pz, px, pz * grain, t, r.y);
          };
          const a = at(end, o0, h0, t0);
          const b = at(end, o1, h1, t1);
          const d = at(q, o1 * 0.9, -0.014, T.edge);
          const f = at(q, o0 * 0.9, -0.014, T.edge);
          if (q === c1) {
            this.bed.tri(a, b, d);
            this.bed.tri(a, d, f);
          } else {
            this.bed.tri(a, d, b);
            this.bed.tri(a, f, d);
          }
        }
      }
    }

    // trilhos: patim escuro largo + boleto de aço
    for (const s of [-GAUGE, GAUGE]) {
      const dark: [number, number][] = [[-0.02, TIE_TOP - 0.004], [-0.02, TIE_TOP + 0.003], [-0.006, TIE_TOP + 0.006], [-0.006, 0.056], [0.006, 0.056], [0.006, TIE_TOP + 0.006], [0.02, TIE_TOP + 0.003], [0.02, TIE_TOP - 0.004]];
      for (let k = 0; k < dark.length - 1; k++) {
        if (k === 3) continue; // coberto pelo boleto
        this.web.band(path, { from: [s + dark[k][0], dark[k][1], 0], to: [s + dark[k + 1][0], dark[k + 1][1], 1] });
      }
      const head: [number, number][] = [[-0.009, 0.054], [-0.009, RAIL_TOP], [0.009, RAIL_TOP], [0.009, 0.054]];
      for (let k = 0; k < 3; k++) this.steel.band(path, { from: [s + head[k][0], head[k][1], 0], to: [s + head[k + 1][0], head[k + 1][1], 1] });
    }

    this.sleepers(w, x, y, p, path, track, road);
    return path;
  }

  private sleepers(w: World, x: number, y: number, p: number, path: PathPoint[], track: number, road: boolean) {
    let arc = 0;
    const at = [0];
    for (let k = 1; k < path.length; k++) at.push((arc += Math.hypot(path[k].x - path[k - 1].x, path[k].z - path[k - 1].z)));
    const n = Math.max(4, Math.round(arc / TIE_STEP));
    // num desvio, a via principal (peça de menor número) fica com os dormentes onde as duas se sobrepõem
    const others: PathPoint[][] = [];
    for (let q = 0; q < p; q++) {
      if (!(track & bit(q)) || !PIECE_EDGES[q].some((e) => PIECE_EDGES[p].includes(e) && piecesAtEdge(track, e) > 1)) continue;
      const c = trackCurve(w, x, y, PIECE_EDGES[q][0], PIECE_EDGES[q][1]);
      others.push(Array.from({ length: 13 }, (_, k) => {
        const s = curveAt(c, k / 12);
        return { x: s.x, z: s.y, nx: 0, nz: 0, s: 0 };
      }));
    }
    let seg = 0;
    for (let k = 0; k < n; k++) {
      const d = ((k + 0.5) / n) * arc;
      while (seg < path.length - 2 && at[seg + 1] < d) seg++;
      const f = (d - at[seg]) / (at[seg + 1] - at[seg] || 1);
      const A = path[seg];
      const B = path[seg + 1];
      const px = A.x + (B.x - A.x) * f;
      const pz = A.z + (B.z - A.z) * f;
      // dentro da passagem de nível os dormentes ficam sob as placas
      if (road && Math.hypot(px - x - 0.5, pz - y - 0.5) < 0.27) continue;
      if (others.some((o) => o.some((q) => Math.hypot(q.x - px, q.z - pz) < 0.12))) continue;
      const j = hash(px, pz);
      let nx = A.nx + (B.nx - A.nx) * f;
      let nz = A.nz + (B.nz - A.nz) * f;
      // madeira assentada à mão: pequenos desvios de ângulo e de comprimento
      const skew = (j - 0.5) * 0.05;
      [nx, nz] = [nx - nz * skew, nz + nx * skew];
      const l = Math.hypot(nx, nz) || 1;
      nx /= l;
      nz /= l;
      const half = (TIE_LEN + (hash(pz, px) - 0.5) * 0.024) / 2;
      const ay = A.y ?? 0;
      const by = B.y ?? 0;
      side.set(nx, 0, nz);
      // no comprimento da via, perpendicular ao dormente e seguindo a rampa
      const rise = (by - ay) / (at[seg + 1] - at[seg] || 1);
      along.set(nz, rise, -nx).normalize();
      up.crossVectors(side, along);
      place.makeBasis(along.multiplyScalar(0.043), up.multiplyScalar(0.022), side.multiplyScalar(2 * half));
      place.setPosition(px, ay + (by - ay) * f + TIE_TOP - 0.011, pz);
      this.tie(place, Math.floor(j * 997));
    }
  }
}
