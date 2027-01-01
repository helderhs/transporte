import * as THREE from 'three';
import { curveAt, trackCurve, type TrackCurve } from '@engine/rail/curve';
import { bit, PIECE_EDGES } from '@engine/rail/track';
import { EDGE_DX, EDGE_DY, Obj } from '@engine/world/types';
import type { World } from '@engine/world/World';
import type { TileBounds } from './dispose';
import { freightBack, freightTile, isFreightStation, stationTurned } from './freight';
import { companyMaterial, OWN } from './livery';
import { type Band, type PathPoint, StripBuilder } from './strips';
import { ELEV } from './terrain';

/**
 * Cerca da ferrovia: mourões de madeira e uma travessa fina na cor de quem é dono, discreta de propósito. Acompanha a borda de fora
 * da via, inclusive nas curvas. Trilhos vizinhos do mesmo
 * dono ficam dentro de uma cerca só; ela abre na passagem de nível, no túnel e na ponte (que têm a própria faixa colorida).
 */

/** do eixo da via até a cerca: na reta e na diagonal (onde o canto do tile é mais perto) */
const OFFSET = 0.43;
const OFFSET_DIAGONAL = 0.365;
/** na estação ela vira o parapeito de trás da plataforma */
const PLATFORM_OFFSET = 0.485;
const PLATFORM_TOP = 0.14;
/** fundo do terreno do depósito */
const YARD_END = 0.96;
/** duas vias paralelas mais perto que isso não têm cerca entre elas */
const TOGETHER = 0.7;
const EPS = 0.015;
/** sobra de cerca menor que isso, sem ligação com o resto, não é desenhada */
const SCRAP = 0.9;
/** pontinha de cerca que sobra na raiz de um desvio */
const STUB = 0.15;
const POST_STEP = 0.5;

const POST = new THREE.Color(0x75695a);
/** a travessa colorida: meia largura e altura */
const RAIL = { half: 0.009, y0: 0.088, y1: 0.108 };

interface Way {
  x: number;
  y: number;
  owner: number;
  curve: TrackCurve;
  /** eixo da via, em trechos retos */
  line: Stretch[];
  /** as vias do mesmo dono em volta que podem tomar o lugar da cerca desta (ela mesma inclusive) */
  rivals: Way[] | null;
}

interface Stretch {
  x: number;
  y: number;
  /** até o fim do trecho, e o quadrado do comprimento */
  ex: number;
  ey: number;
  ll: number;
  /** o rumo dele, e a que distância a cerca passa */
  dx: number;
  dy: number;
  offset: number;
}

/** O eixo de uma curva em `n` trechos retos. */
function stretches(curve: TrackCurve, n: number): Stretch[] {
  const out: Stretch[] = [];
  let a = curveAt(curve, 0);
  for (let k = 1; k <= n; k++) {
    const b = curveAt(curve, k / n);
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const ll = ex * ex + ey * ey;
    const l = Math.sqrt(ll);
    out.push({ x: a.x, y: a.y, ex, ey, ll, dx: ex / l, dy: ey / l, offset: offsetAt(ex / l, ey / l) });
    a = b;
  }
  return out;
}

interface FencePoint extends PathPoint {
  y: number;
}

type End = 'open' | 'corner' | 'joined';

interface Run {
  owner: number;
  /** tile que desenha este trecho */
  x: number;
  y: number;
  platform: boolean;
  points: FencePoint[];
  /** comprimento da cerca toda (vale no representante do grupo) */
  length: number;
  /** como acaba cada ponta: solta (vai um pilar), numa esquina (um poste) ou emendada na próxima */
  end: [End, End];
  /** trechos emendados neste (o conjunto é uma cerca só) */
  group: Run;
}

const reach = (a: FencePoint, b: FencePoint) => Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.z - a.z) * (b.z - a.z));

function measure({ points }: { points: FencePoint[] }) {
  let length = 0;
  for (let k = 1; k < points.length; k++) length += reach(points[k - 1], points[k]);
  return length;
}

function makeRun(owner: number, x: number, y: number, platform: boolean, points: FencePoint[]): Run {
  const run = { owner, x, y, platform, points, length: measure({ points }), end: ['open', 'open'] } as Run;
  run.group = run;
  return run;
}

function groupOf(r: Run): Run {
  while (r.group !== r) r = r.group = r.group.group;
  return r;
}

const offsetAt = (dx: number, dy: number) => OFFSET_DIAGONAL + (OFFSET - OFFSET_DIAGONAL) * Math.abs(dx * dx - dy * dy);

type XY = TrackCurve['a'];
const follows = (p: XY, t: XY, q: XY, u: XY) => Math.abs(p[0] - q[0]) < 0.01 && Math.abs(p[1] - q[1]) < 0.01 && Math.abs(t[0] * u[0] + t[1] * u[1]) > 0.97;
/** A ponta p, que chega no rumo t, emenda de frente numa das pontas da curva? */
const meets = (p: XY, t: XY, c: TrackCurve) => follows(p, t, c.a, c.t0) || follows(p, t, c.b, c.t1);

/** A via b é a continuação suave da a, no tile seguinte? (numa dobra em ângulo reto não: a cerca de dentro se cruzaria) */
function continues(a: Way, b: Way) {
  if (a.x === b.x && a.y === b.y) return false;
  const c = a.curve;
  const d = b.curve;
  if (!meets(c.a, c.t0, d) && !meets(c.b, c.t1, d)) return false;
  const along = ((c.b[0] - c.a[0]) / c.len) * ((d.b[0] - d.a[0]) / d.len) + ((c.b[1] - c.a[1]) / c.len) * ((d.b[1] - d.a[1]) / d.len);
  return Math.abs(along) >= 0.3;
}

const NO_WAYS: Way[] = [];

/** As vias de um pedaço do mapa e o traçado das cercas em volta delas. */
class Yard {
  private ways = new Map<number, Way[]>();

  constructor(private w: World) {}

  at(x: number, y: number): Way[] {
    const { w } = this;
    if (!w.inside(x, y)) return NO_WAYS;
    const i = w.idx(x, y);
    if (!w.track[i]) return NO_WAYS;
    let list = this.ways.get(i);
    if (list) return list;
    list = [];
    for (let p = 0; p < 6; p++) {
      if (!(w.track[i] & bit(p))) continue;
      const curve = trackCurve(w, x, y, PIECE_EDGES[p][0], PIECE_EDGES[p][1]);
      list.push({ x, y, owner: w.railOwner[i], curve, line: stretches(curve, curve.curved ? 12 : 1), rivals: null });
    }
    this.ways.set(i, list);
    return list;
  }

  /** As vias que podem estar perto demais da cerca de `own`: ela passa no máximo a um tile dela. */
  private rivalsOf(own: Way): Way[] {
    if (own.rivals) return own.rivals;
    const list: Way[] = [];
    for (let y = own.y - 2; y <= own.y + 2; y++) {
      for (let x = own.x - 2; x <= own.x + 2; x++) for (const way of this.at(x, y)) if (way.owner === own.owner && !continues(own, way)) list.push(way);
    }
    return (own.rivals = list);
  }

  /** O ponto (px, pz), com o lado de fora em (nx, nz), está na borda da ferrovia (e não no meio dela)? */
  private outer(own: Way, { x: px, z: pz, nx, nz }: FencePoint) {
    for (const way of this.rivalsOf(own)) {
      // o tile inteiro está longe demais para importar
      const fx = Math.max(way.x - px, 0, px - way.x - 1);
      const fy = Math.max(way.y - pz, 0, pz - way.y - 1);
      if (fx * fx + fy * fy >= TOGETHER * TOGETHER) continue;
      // com a própria via só se a curva for tão fechada que a cerca se dobraria
      const share = way === own ? 0.8 : 1;
      for (const s of way.line) {
        const t = Math.max(0, Math.min(1, ((px - s.x) * s.ex + (pz - s.y) * s.ey) / s.ll));
        const qx = s.x + s.ex * t - px;
        const qy = s.y + s.ey * t - pz;
        const d = Math.sqrt(qx * qx + qy * qy);
        if (d >= TOGETHER) continue;
        if (d < s.offset * share - EPS) return false;
        // do outro lado da cerca corre uma via irmã, quase paralela: as duas dividem o mesmo terreno
        if (qx * nx + qy * nz > d * 0.5 && Math.abs(s.dx * nz - s.dy * nx) > 0.88) return false;
      }
    }
    return true;
  }

  private ground(px: number, pz: number) {
    return this.w.surfaceZ(px, pz) * ELEV;
  }

  runsAt(x: number, y: number): Run[] {
    const { w } = this;
    if (!w.inside(x, y)) return [];
    const i = w.idx(x, y);
    const o = w.obj[i];
    const ways = this.at(x, y);
    if (!ways.length || !w.railOwner[i] || w.road[i] || o === Obj.Tunnel || o === Obj.BridgeHead) return [];
    const platform = o === Obj.Station;
    // no fundo da estação de carga quem fecha é a parede do armazém
    const wall = platform && isFreightStation(w, x, y) && freightTile(w, x, y).shed ? freightBack(stationTurned(w, x, y, w.objData[i])) : null;
    const depot = o === Obj.RailDepot ? w.railDepots[w.objData[i]] : undefined;
    const out: Run[] = [];
    for (const way of ways) {
      // no depósito a cerca passa ao lado do galpão e fecha atrás dele
      let t0 = 0;
      let t1 = 1;
      if (depot) {
        const gate = curveAt(way.curve, 1);
        const atGate = (gate.x - x - 0.5) * EDGE_DX[depot.dir] + (gate.y - y - 0.5) * EDGE_DY[depot.dir] > 0;
        if (atGate) t0 = 1 - YARD_END;
        else t1 = YARD_END;
      }
      const steps = way.curve.curved ? 12 : 8;
      for (const side of [-1, 1]) {
        if (wall && (way.line[0].dx * wall[1] - way.line[0].dy * wall[0]) * side > 0.5) continue;
        /** ainda sem a altura, que só se mede no que fica (`set`) */
        const point = (t: number): FencePoint => {
          const q = curveAt(way.curve, t);
          const nx = -q.dy * side;
          const nz = q.dx * side;
          const d = platform ? PLATFORM_OFFSET : offsetAt(q.dx, q.dy);
          return { x: q.x + nx * d, z: q.y + nz * d, nx, nz, s: 0, y: 0 };
        };
        const set = (p: FencePoint) => {
          p.y = this.ground(p.x, p.z) + (platform ? PLATFORM_TOP : 0);
          return p;
        };
        let cur: FencePoint[] | null = null;
        const close = () => {
          if (cur && cur.length > 1) out.push(makeRun(way.owner, x, y, platform, cur));
          cur = null;
        };
        // onde a cerca começa ou acaba no meio da peça: acha o ponto exato, para as duas que se cruzam fecharem o bico
        const edge = (inside: number, outside: number) => {
          for (let k = 0; k < 7; k++) {
            const m = (inside + outside) / 2;
            if (this.outer(way, point(m))) inside = m;
            else outside = m;
          }
          return set(point(inside));
        };
        let was = false;
        let last = t0;
        for (let k = 0; k <= steps; k++) {
          const t = t0 + (k / steps) * (t1 - t0);
          const p = point(t);
          const now = this.outer(way, p);
          if (now) {
            if (!cur) cur = k && !was ? [edge(t, last)] : [];
            cur.push(set(p));
          } else if (was) {
            cur!.push(edge(last, t));
            close();
          }
          was = now;
          last = t;
        }
        close();
      }
    }
    if (depot) {
      const bx = EDGE_DX[depot.dir];
      const by = EDGE_DY[depot.dir];
      if (!this.at(x - bx, y - by).some((q) => q.owner === w.railOwner[i])) {
        const cx = x + 0.5 - bx * (YARD_END - 0.5);
        const cz = y + 0.5 - by * (YARD_END - 0.5);
        const points = [-1, 1].map((s): FencePoint => {
          const px = cx - by * OFFSET * s;
          const pz = cz + bx * OFFSET * s;
          return { x: px, z: pz, nx: bx, nz: by, s: 0, y: this.ground(px, pz) };
        });
        out.push(makeRun(w.railOwner[i], x, y, platform, points));
      }
    }
    return out;
  }
}

/** Tira os pontos do meio de cada trecho reto. */
function simplify(points: FencePoint[]) {
  const out = [points[0]];
  for (let k = 1; k < points.length - 1; k++) {
    const a = out[out.length - 1];
    const p = points[k];
    const b = points[k + 1];
    const la = reach(a, p);
    const lb = reach(p, b);
    if (la < 1e-4) continue;
    const bend = Math.abs((p.x - a.x) * (b.z - p.z) - (p.z - a.z) * (b.x - p.x)) / (la * lb || 1);
    const dip = Math.abs((p.y - a.y) / la - (b.y - p.y) / (lb || 1));
    if (bend > 0.01 || dip > 0.01) out.push(p);
  }
  out.push(points[points.length - 1]);
  return out;
}

const DOWN = -0.06;

/** Barra de seção retangular ao longo da cerca (meia largura h, de y0 a y1). */
function bar(h: number, y0: number, y1: number, tint: THREE.Color): Band[] {
  const at = (o: number, y: number): [number, number, number] => [o, y, 0];
  return [
    [at(-h, y0), at(-h, y1)],
    [at(-h, y1), at(h, y1)],
    [at(h, y1), at(h, y0)],
  ].map(([from, to]) => ({ from, to, tintFrom: tint, tintTo: tint }));
}
const RAIL_BARS = bar(RAIL.half, RAIL.y0, RAIL.y1, OWN);
/** de longe: mais larga que a travessa; fina assim, sumiria antes de dar para reconhecer a cor */
const FAR_BARS = bar(0.034, 0.06, RAIL.y1, OWN);

/** Poste quadrado de meia largura h, alinhado à cerca. */
function post(b: StripBuilder, p: FencePoint, h: number, y0: number, y1: number, tint: THREE.Color) {
  const ax = p.nx * h;
  const az = p.nz * h;
  const v = (k: number, y: number) => {
    const s = (k & 3) === 0 || (k & 3) === 3 ? 1 : -1;
    const t = (k & 3) < 2 ? 1 : -1;
    return b.vertex(p.x + ax * s - az * t, y, p.z + az * s + ax * t, 0, 0, tint, p.y);
  };
  // os pontos saem em sequência: quatro por lado, mais os quatro da tampa
  for (let k = 0; k < 4; k++) {
    const a = v(k, y0);
    v(k + 1, y0);
    v(k + 1, y1);
    v(k, y1);
    b.tri(a, a + 2, a + 1);
    b.tri(a, a + 3, a + 2);
  }
  const a = v(0, y1);
  for (let k = 1; k < 4; k++) v(k, y1);
  b.tri(a, a + 2, a + 1);
  b.tri(a, a + 3, a + 2);
}

export interface Fences {
  /** com mourões e travessas */
  near: THREE.Mesh[];
  /** de longe: uma fita colorida */
  far: THREE.Mesh[];
}

/** Descobre onde as cercas se emendam. `runs` vem na ordem do mapa, igual em qualquer bloco. */
function join(runs: readonly Run[]) {
  const ends: { p: FencePoint; run: Run; k: 0 | 1; order: number }[] = [];
  runs.forEach((run, order) => {
    run.end = ['open', 'open'];
    ends.push({ p: run.points[0], run, k: 0, order }, { p: run.points[run.points.length - 1], run, k: 1, order });
  });
  const cells = new Map<number, typeof ends>();
  const cell = (x: number, z: number) => Math.round(x * 4) * 65536 + Math.round(z * 4);
  for (const e of ends) {
    const key = cell(e.p.x, e.p.z);
    const list = cells.get(key);
    if (list) list.push(e);
    else cells.set(key, [e]);
  }
  const near = new Set<number>();
  for (const e of ends) {
    near.clear();
    for (const dx of [-0.05, 0.05]) for (const dz of [-0.05, 0.05]) near.add(cell(e.p.x + dx, e.p.z + dz));
    for (const key of near) {
      for (const q of cells.get(key) ?? []) {
        if (q.run === e.run || q.run.owner !== e.run.owner || reach(q.p, e.p) > 0.05) continue;
        if (q.run.platform === e.run.platform && e.run.end[e.k] !== 'corner') {
          const bend = q.p.nx * e.p.nx + q.p.nz * e.p.nz < 0.95;
          e.run.end[e.k] = bend && e.order < q.order ? 'corner' : 'joined';
        }
        const a = groupOf(e.run);
        const b = groupOf(q.run);
        if (a === b) continue;
        a.group = b;
        b.length += a.length;
      }
    }
  }
}

export function buildFences(w: World, bounds: TileBounds): Fences {
  const yard = new Yard(w);
  let runs: Run[] = [];
  // dois tiles a mais em volta: é preciso saber se a cerca continua no bloco vizinho
  for (let y = bounds.y0 - 2; y <= bounds.y1 + 2; y++) for (let x = bounds.x0 - 2; x <= bounds.x1 + 2; x++) runs.push(...yard.runsAt(x, y));
  if (!runs.length) return { near: [], far: [] };
  join(runs);
  runs = runs.filter((r) => measure(r) > STUB || !r.end.includes('open')).map((r) => makeRun(r.owner, r.x, r.y, r.platform, r.points));
  join(runs);
  const mine = runs.filter((r) => r.x >= bounds.x0 && r.x <= bounds.x1 && r.y >= bounds.y0 && r.y <= bounds.y1);

  const builders = new Map<number, [near: StripBuilder, far: StripBuilder]>();
  for (const run of mine) {
    if (groupOf(run).length < SCRAP) continue;
    let pair = builders.get(run.owner);
    if (!pair) builders.set(run.owner, (pair = [new StripBuilder(() => 0, true), new StripBuilder(() => 0, true)]));
    const [near, far] = pair;
    const path = simplify(run.points);
    // no lado esquerdo da via o "para fora" é o contrário do sentido do caminho
    const a = path[0];
    const b = path[1];
    const right = a.nx * -(b.z - a.z) + a.nz * (b.x - a.x) > 0;
    const strip: PathPoint[] = right ? path : [...path].reverse();
    const low = run.platform;

    for (const b of RAIL_BARS) near.band(strip, b);
    for (const b of FAR_BARS) far.band(strip, b);

    // mourões a passos iguais dentro do trecho
    let len = 0;
    const at = [0];
    for (let k = 1; k < path.length; k++) at.push((len += reach(path[k - 1], path[k])));
    const n = Math.round(len / POST_STEP);
    let seg = 0;
    for (let k = 0; k < n; k++) {
      const d = ((k + 0.5) / n) * len;
      while (seg < path.length - 2 && at[seg + 1] < d) seg++;
      const f = (d - at[seg]) / (at[seg + 1] - at[seg] || 1);
      const p = path[seg];
      const q = path[seg + 1];
      const mid = { ...p, x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, y: p.y + (q.y - p.y) * f };
      post(near, mid, low ? 0.009 : 0.013, low ? 0 : DOWN, RAIL.y1 + (low ? -0.006 : 0.014), POST);
    }
    // ponta solta: pilar com a tampa colorida
    for (const k of [0, 1] as const) {
      if (run.end[k] === 'joined' || low) continue;
      const p = path[k ? path.length - 1 : 0];
      if (run.end[k] === 'corner') {
        post(near, p, 0.014, DOWN, RAIL.y1 + 0.014, POST);
        continue;
      }
      post(near, p, 0.018, DOWN, 0.125, POST);
      post(near, p, 0.022, 0.125, 0.145, OWN);
    }
  }

  const out: Fences = { near: [], far: [] };
  for (const [owner, [near, far]] of builders) {
    out.near.push(near.build(companyMaterial(owner), true));
    out.far.push(far.build(companyMaterial(owner)));
  }
  return out;
}
