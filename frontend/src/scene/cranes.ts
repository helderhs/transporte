import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CargoId } from '@engine/economy/cargo';
import { CAR_SPACING, type Train } from '@engine/sim/Train';
import type { World } from '@engine/world/World';
import { CRANE_TOP, craneRuns, RAIL_Z, RUNWAY, type CraneRun } from './freight';
import { LiveBatch } from './instances';
import { PILES, type WorldLife } from './life';
import { companyColor } from './livery';
import { ELEV } from './terrain';

/**
 * Os guindastes da estação de carga. Cada um rola pela plataforma até o vagão, com o carro correndo de lado por cima das vias, e leva a
 * carga da pilha para o trem (ou o contrário). É só desenho: ele segue o que cada vagão recebeu ou entregou de verdade, então sem
 * trem fica parado. Trem comum carrega em uns 2 segundos; por isso ele pega a primeira carga quando o trem ainda está chegando.
 *
 * Medidas de cada guindaste: `u` ao longo da via, `v` de uma via para a outra (0 = eixo da via do armazém, 1 = a seguinte) e `h` para
 * cima, a partir do chão da estação.
 */

/** um guindaste para cada tantos quadros de plataforma */
const REACH = 5;
const DECK = 0.14;
/** o gancho recolhido, e a altura a partir da qual ele já pode andar de lado */
const HIGH = 0.67;
const CLEAR = 0.52;
/** quanto cada viagem do gancho leva de um vagão */
const LIFT_UNITS = 12;
const SCAN = 0.2;
/** Daqui em diante ele não trabalha e perde a treliça; mais longe ainda, some. */
const WORK_DIST = 75;
const DRAW_DIST = 260;

type Way = 'grab' | 'sling' | 'door' | 'hose';
/** Como o guindaste lida com cada carga. Gente e gado embarcam sozinhos. */
const HOW: Partial<Record<CargoId, Way>> = {
  coal: 'grab',
  iron: 'grab',
  stone: 'grab',
  grain: 'grab',
  wood: 'sling',
  cane: 'sling',
  steel: 'sling',
  // vagão fechado: a carga pousa ao lado da porta e é empurrada para dentro
  goods: 'door',
  food: 'door',
  coffee: 'door',
  roast: 'door',
  cement: 'door',
  mail: 'door',
  // tanque: em vez de carga, desce a mangueira no bocal
  oil: 'hose',
  fuel: 'hose',
};

interface Axis {
  p: number;
  v: number;
}

interface Step {
  u: number;
  v: number;
  h: number;
  /** quanto fica parado ali antes de `act` */
  wait: number;
  act?: 'grip' | 'drop';
}

/** Carga solta pelo gancho, a caminho do vagão ou sumindo na plataforma. */
interface Falling {
  cargo: CargoId;
  from: [number, number, number];
  to: [number, number, number];
  t: number;
  time: number;
}

/** Um vagão e o que falta passar pelo gancho. */
interface Job {
  car: number;
  /** lugar no mapa, em tiles */
  x: number;
  y: number;
  cargo: CargoId;
  /** o vagão entregou (senão, recebeu) */
  out: boolean;
  units: number;
  /** quantas vezes o gancho já veio aqui */
  lifts: number;
}

interface Visit {
  station: number;
  jobs: Job[];
}

interface Crane {
  key: string;
  station: number;
  run: CraneRun;
  /** até onde pode rolar */
  lo: number;
  hi: number;
  u: Axis;
  v: Axis;
  h: Axis;
  /** balanço da carga, ao longo de u e de v */
  sway: [Axis, Axis];
  steps: Step[];
  /** trem para o qual trabalha, e há quantas viagens seguidas */
  train: number;
  turns: number;
  out: boolean;
  head: Way;
  /** a carga do serviço em andamento, e a que está no gancho */
  cargo: CargoId | null;
  load: CargoId | null;
  falls: Falling[];
}

const clamp = THREE.MathUtils.clamp;

/** Leva um eixo até `to`, acelerando e freando. */
function drive(a: Axis, to: number, max: number, acc: number, dt: number) {
  const d = to - a.p;
  const want = Math.sign(d) * Math.min(max, Math.sqrt(2 * acc * Math.abs(d)));
  a.v += clamp(want - a.v, -acc * 2 * dt, acc * 2 * dt);
  const move = a.v * dt;
  if (Math.abs(d) < 0.002 || (Math.sign(move) === Math.sign(d) && Math.abs(move) >= Math.abs(d))) {
    a.p = to;
    a.v = 0;
  } else a.p += move;
}

type Box = [size: [number, number, number], at: [number, number, number], color?: number];

const tinted = (g: THREE.BufferGeometry, hex: number) => {
  const f = g.index ? g.toNonIndexed() : g;
  f.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const col = new Float32Array(f.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
  f.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return f;
};
const box = ([size, at, color = 0xffffff]: Box) => tinted(new THREE.BoxGeometry(...size).translate(...at), color);
/** barra de a até b */
const bar = (a: [number, number, number], b: [number, number, number], w: number, color = 0xffffff) => {
  const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
  const m = new THREE.Matrix4().lookAt(q, p, new THREE.Vector3(0, 1, 0)).setPosition(p.clone().add(q).multiplyScalar(0.5));
  return tinted(new THREE.BoxGeometry(w, w, p.distanceTo(q)).applyMatrix4(m), color);
};
const wheel = (r: number, x: number, y: number, z: number) => tinted(new THREE.CylinderGeometry(r, r, 0.012, 8).rotateX(Math.PI / 2).translate(x, y, z), 0x1f242a);

const SIDE = 0.065;
const DEPTH = 0.09;
/** as duas vigas sobre uma via (comprimento 1 em z), com ou sem a treliça */
function girders(lattice: boolean) {
  const parts: THREE.BufferGeometry[] = [];
  for (const x of [-SIDE, SIDE]) {
    parts.push(box([[0.03, 0.022, 1], [x, CRANE_TOP, 0]]), box([[0.022, 0.016, 1], [x, CRANE_TOP - DEPTH, 0]]));
    for (let k = 0; lattice && k < 8; k++) {
      const [a, b] = [k / 8 - 0.5, (k + 1) / 8 - 0.5];
      parts.push(bar([x, k % 2 ? CRANE_TOP - DEPTH : CRANE_TOP, a], [x, k % 2 ? CRANE_TOP : CRANE_TOP - DEPTH, b], 0.012));
    }
  }
  return mergeGeometries(parts);
}

/** O pórtico da frente, com as pernas abertas, e os pés curtos que correm na viga do beiral. As rodas ficam em `running`. */
const portal = () =>
  mergeGeometries([
    ...[-1, 1].map((s) => bar([s * SIDE, CRANE_TOP, 0], [s * 0.15, 0.185, 0], 0.032)),
    box([[0.36, 0.026, 0.032], [0, 0.188, 0]]),
    box([[0.232, 0.018, 0.022], [0, 0.46, 0]]),
  ]);
const feet = () =>
  mergeGeometries([...[-1, 1].map((s) => bar([s * SIDE, CRANE_TOP, 0], [s * 0.11, RUNWAY.y + 0.03, 0], 0.03)), box([[0.28, 0.022, 0.03], [0, RUNWAY.y + 0.034, 0]])]);
const running = () =>
  mergeGeometries([-1, 1].flatMap((s) => [box([[0.075, 0.018, 0.028], [s * 0.15, 0.171, 0], 0x39424c]), wheel(0.012, s * 0.15 - 0.024, 0.16, 0), wheel(0.012, s * 0.15 + 0.024, 0.16, 0)]));

const STEEL = 0x4a5662;
/** O carro que corre nas vigas, com o guincho e a cabine de quem opera. */
const trolley = () =>
  mergeGeometries([
    box([[0.17, 0.014, 0.13], [0, CRANE_TOP + 0.022, 0], STEEL]),
    // guincho: o tambor com o cabo enrolado entre dois mancais, o motor e a caixa do freio
    tinted(new THREE.CylinderGeometry(0.018, 0.018, 0.07, 10).rotateZ(Math.PI / 2).translate(-0.012, CRANE_TOP + 0.05, 0), 0x2b323a),
    ...[-0.052, 0.028].map((x) => tinted(new THREE.CylinderGeometry(0.025, 0.025, 0.008, 10).rotateZ(Math.PI / 2).translate(x, CRANE_TOP + 0.05, 0), 0xe8b53c)),
    box([[0.042, 0.03, 0.034], [0.054, CRANE_TOP + 0.044, 0], 0xe8b53c]),
    box([[0.044, 0.006, 0.036], [0.054, CRANE_TOP + 0.05, 0], 0x23282e]),
    // guarda-corpo do passadiço
    ...[-0.062, 0.062].flatMap((z) => [box([[0.17, 0.005, 0.005], [0, CRANE_TOP + 0.07, z], 0xe8b53c]), ...[-0.082, 0, 0.082].map((x) => box([[0.005, 0.044, 0.005], [x, CRANE_TOP + 0.05, z], 0xe8b53c]))]),
    box([[0.005, 0.005, 0.124], [-0.082, CRANE_TOP + 0.07, 0], 0xe8b53c]),
    box([[0.012, 0.07, 0.05], [0.1, CRANE_TOP - 0.006, 0], STEEL]),
    box([[0.066, 0.03, 0.08], [0.131, CRANE_TOP - 0.075, 0], 0xe9e0cd]),
    box([[0.068, 0.034, 0.082], [0.131, CRANE_TOP - 0.044, 0], 0x4d7183]),
    // montantes da vidraça, nos quatro cantos
    ...[-0.032, 0.032].flatMap((x) => [-0.039, 0.039].map((z) => box([[0.007, 0.034, 0.007], [0.131 + x, CRANE_TOP - 0.044, z], 0xe9e0cd]))),
    box([[0.074, 0.01, 0.088], [0.131, CRANE_TOP - 0.022, 0], 0xe9e0cd]),
  ]);
/** moitão e gancho; a origem é onde a carga se prende */
const block = () =>
  mergeGeometries([box([[0.036, 0.03, 0.03], [0, 0.034, 0], 0xe8b53c]), box([[0.038, 0.008, 0.032], [0, 0.034, 0], 0x23282e]), box([[0.008, 0.022, 0.008], [0, 0.011, 0], 0x23282e])]);
/** meia garra, aberta para +z: gira em volta da origem */
const jaw = () =>
  mergeGeometries([
    tinted(new THREE.CylinderGeometry(0.05, 0.05, 0.085, 5, 1, false, 0, Math.PI / 2).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), 0x3b444e),
    box([[0.1, 0.012, 0.03], [0, 0.004, 0.018], 0xe8b53c]),
  ]);

/** Tamanho (x, y, z) de cada carga no gancho. A altura também diz onde prender o cabo. */
const SIZE: Record<Way, [number, number, number]> = { grab: [0.05, 0.05, 0.05], sling: [0.3, 0.085, 0.1], door: [0.105, 0.09, 0.09], hose: [0, 0, 0] };
/** folga entre a carga e o gancho (a lingada) */
const SLING = 0.06;
const hang = (way: Way) => (way === 'grab' ? 0.05 : way === 'hose' ? 0 : SIZE[way][1] + SLING);

export class CraneRenderer {
  readonly group = new THREE.Group();
  private span: LiveBatch;
  private spanFar: LiveBatch;
  private portal: LiveBatch;
  private feet: LiveBatch;
  private running: LiveBatch;
  private trolley: LiveBatch;
  private cable: LiveBatch;
  private block: LiveBatch;
  private jaw: LiveBatch;
  private cranes: Crane[] = [];
  private stale = true;
  private timer = 0;
  /** quanto cada vagão levava na última conferida */
  private held = new Map<number, number[]>();
  private visits = new Map<number, Visit>();
  private frame = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private r = new THREE.Matrix4();
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere(new THREE.Vector3(), 2);
  private at = new THREE.Vector3();

  constructor() {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    // a garra se vê por dentro; na sombra vale o mesmo lado das outras peças, para usar o shader que já existe
    const steel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide, shadowSide: THREE.BackSide });
    const painted = (geo: THREE.BufferGeometry) => new LiveBatch([{ geo, mat: paint, castShadow: true, tint: true }]);
    const plain = (geo: THREE.BufferGeometry, castShadow = true) => new LiveBatch([{ geo, mat: steel, castShadow }]);
    this.span = painted(girders(true));
    this.spanFar = painted(girders(false));
    this.portal = painted(portal());
    this.feet = painted(feet());
    this.running = plain(running(), false);
    this.trolley = plain(trolley());
    this.cable = plain(box([[1, 1, 1], [0, 0.5, 0], 0x1d2126]), false);
    this.block = plain(block());
    this.jaw = plain(jaw());
    this.group.add(...this.batches().map((b) => b.group));
  }

  private batches() {
    return [this.span, this.spanFar, this.portal, this.feet, this.running, this.trolley, this.cable, this.block, this.jaw];
  }

  /** As estações ou as indústrias mudaram. */
  invalidate() {
    this.stale = true;
  }

  reset() {
    this.cranes = [];
    this.held.clear();
    this.visits.clear();
    this.stale = true;
  }

  /** Antes de `life.update`: as cargas no gancho são desenhadas junto com as das pilhas. `dt` parado = jogo pausado. */
  update(w: World, trains: readonly Train[], life: WorldLife, camera: THREE.PerspectiveCamera, dt: number) {
    if (this.stale) {
      this.stale = false;
      this.place(w);
    }
    if (this.cranes.length) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = SCAN;
        this.watch(w, trains, life);
      }
      camera.updateMatrixWorld();
      this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      for (const c of this.cranes) {
        this.pose(c);
        const far = this.point(c.u.p, (c.run.rows - 1) / 2, 0.4).distanceTo(camera.position);
        if (far > WORK_DIST) this.rest(c);
        else if (dt > 0) this.work(c, dt);
        this.ball.center.copy(this.at);
        this.ball.radius = 1 + c.run.rows / 2;
        if (far < DRAW_DIST && this.frustum.intersectsSphere(this.ball)) this.draw(c, life, far > WORK_DIST);
      }
    }
    for (const b of this.batches()) b.commit();
  }

  /** Lugar dos guindastes em cada estação. O que já estava lá continua o que fazia. */
  private place(w: World) {
    const old = new Map(this.cranes.map((c) => [c.key, c]));
    this.cranes = [];
    for (const st of w.stations) {
      if (st.removed) continue;
      // cada trecho da estação tem os seus (demolir o meio divide um em dois)
      for (const [part, run] of craneRuns(w, st).entries()) {
        const length = run.to - run.from + 1;
        const n = Math.max(1, Math.round(length / REACH));
        for (let k = 0; k < n; k++) {
          const lo = run.from - 0.5 + (length * k) / n + 0.24;
          const hi = run.from - 0.5 + (length * (k + 1)) / n - 0.24;
          const key = [st.id, part, run.turned, run.row, run.rows, k].join();
          const was = old.get(key);
          const home = (lo + hi) / 2;
          const axis = (p: number): Axis => ({ p, v: 0 });
          const c: Crane = was ?? { key, station: st.id, run, lo, hi, u: axis(home), v: axis(run.rows - 1 + 0.18), h: axis(HIGH), sway: [axis(0), axis(0)], steps: [], train: -1, turns: 0, out: false, head: 'sling', cargo: null, load: null, falls: [] };
          Object.assign(c, { run, lo, hi });
          if (c.u.p < lo || c.u.p > hi) {
            this.rest(c);
            c.u.p = home;
          }
          this.cranes.push(c);
        }
      }
    }
  }

  /** Larga tudo e fica parado onde está. */
  private rest(c: Crane) {
    c.steps = [];
    c.falls = [];
    c.load = null;
    c.train = -1;
    c.h.p = HIGH;
    c.u.v = c.v.v = c.h.v = 0;
    for (const s of c.sway) s.p = s.v = 0;
  }

  /** O que cada vagão recebeu ou entregou desde a última conferida, e quem vai cuidar disso. */
  private watch(w: World, trains: readonly Train[], life: WorldLife) {
    const busy = new Set(this.cranes.map((c) => c.station));
    const coming = new Map<number, Train>();
    for (const t of trains) {
      const was = this.held.get(t.id);
      const now = t.consist.map((c) => c.hold?.amount ?? 0);
      this.held.set(t.id, now);
      const at = t.state === 'load' ? t.lastStation : -1;
      let visit = this.visits.get(t.id);
      if (visit && visit.station !== at) {
        this.visits.delete(t.id);
        visit = undefined;
      }
      if (at < 0 || !busy.has(at)) {
        const st = t.state === 'run' && t.speed > 0 ? arriving(w, t) : -1;
        if (st >= 0 && busy.has(st)) coming.set(t.id, t);
        continue;
      }
      if (!was || was.length !== now.length) continue;
      let poses: ReturnType<Train['poses']> | null = null;
      now.forEach((n, k) => {
        const cargo = t.consist[k].hold?.cargo;
        if (n === was[k] || !cargo || !HOW[cargo]) return;
        if (!visit) this.visits.set(t.id, (visit = { station: at, jobs: [] }));
        const out = n < was[k];
        let job = visit.jobs.find((j) => j.car === k && j.cargo === cargo && j.out === out);
        if (!job) {
          poses ??= t.poses(w);
          visit.jobs.push((job = { car: k, x: poses[k].x, y: poses[k].y, cargo, out, units: 0, lifts: 0 }));
        }
        job.units += Math.abs(n - was[k]);
      });
    }
    const alive = new Set(trains.map((t) => t.id));
    for (const id of this.held.keys()) {
      if (alive.has(id)) continue;
      this.held.delete(id);
      this.visits.delete(id);
    }
    const stands = (c: Crane) => trains.some((t) => t.id === c.train && t.state === 'load' && t.lastStation === c.station);

    for (const c of this.cranes) {
      // o trem foi embora
      if (c.train >= 0 && !coming.has(c.train) && !stands(c)) this.dismiss(c, life);
      if (!c.steps.length) this.assign(w, c, life, coming);
    }
  }

  /** O trem partiu com o gancho no ar: a carga volta para a plataforma. */
  private dismiss(c: Crane, life: WorldLife) {
    c.train = -1;
    if (!c.load || !c.out) c.steps = c.load ? this.toDeck(c, c.load, Math.round(c.v.p), life) : [];
    if (!c.steps.length) c.steps = [{ u: c.u.p, v: c.v.p, h: HIGH, wait: 0 }];
  }

  private assign(w: World, c: Crane, life: WorldLife, coming: ReadonlyMap<number, Train>) {
    let best: Job | null = null;
    let owner = -1;
    let near = Infinity;
    let spot = { u: 0, v: 0 };
    for (const [id, visit] of this.visits) {
      if (visit.station !== c.station || (c.load && c.train !== id)) continue;
      for (const j of visit.jobs) {
        if (j.units <= 0 || (c.load && (j.out || j.cargo !== c.load))) continue;
        const [u, v] = local(c.run, j.x, j.y);
        const row = Math.round(v);
        if (u < c.lo - 0.12 || u > c.hi + 0.12 || row < 0 || row >= c.run.rows || Math.abs(v - row) > 0.1) continue;
        // o mais perto, mas revezando entre os vagões e entre os trens
        const d = Math.abs(u - c.u.p) + Math.abs(row - c.v.p) * 0.5 + j.lifts * 0.6 + (id === c.train ? c.turns * 0.35 : 0);
        if (d >= near) continue;
        [best, owner, near, spot] = [j, id, d, { u: clamp(u, c.lo, c.hi), v: row }];
      }
    }
    if (best) {
      best.units -= LIFT_UNITS;
      best.lifts++;
      c.turns = c.train === owner ? c.turns + 1 : 0;
      c.train = owner;
      c.out = best.out;
      c.steps = this.plan(c, best.cargo, spot.u, spot.v, best.out, life);
      return;
    }
    if (c.load) return;
    // nada a fazer agora: adianta-se para o trem que está chegando
    for (const [id, t] of coming) {
      const [head, tail] = [t.segs[t.segs.length - 1], t.segs[0]];
      const [u, row] = local(c.run, head.x + 0.5, head.y + 0.5).map(Math.round);
      if (row < 0 || row >= c.run.rows || u < c.run.from || u > c.run.to) continue;
      // ele para com a frente na ponta da plataforma: os vagões vão ficar ao alcance deste guindaste?
      const ahead = Math.sign(u - local(c.run, tail.x + 0.5, tail.y + 0.5)[0]);
      const end = ahead > 0 ? c.run.to + 0.5 : c.run.from - 0.5;
      const back = end - ahead * t.consist.length * CAR_SPACING;
      const [a, b] = [Math.max(c.lo, Math.min(back, end - ahead * CAR_SPACING)), Math.min(c.hi, Math.max(back, end - ahead * CAR_SPACING))];
      if (!ahead || a > b) continue;
      const st = w.stations[c.station];
      const o = t.order;
      const cargo = o?.load === 'none' ? undefined : t.consist.map((k) => k.hold).find((k) => k && HOW[k.cargo] && HOW[k.cargo] !== 'hose' && k.amount < k.capacity && (st.cargo?.[k.cargo]?.waiting ?? 0) >= 1)?.cargo;
      c.train = id;
      c.out = false;
      const pile = cargo && this.pile(c, cargo, row, life);
      // carregado, vai entregar primeiro: só espera em cima da via
      const full = t.consist.some((k) => (k.hold?.amount ?? 0) > 0);
      c.steps = !full && cargo && pile ? [this.grip(c, cargo, pile)] : [{ u: clamp(c.u.p, a, b), v: row, h: HIGH, wait: 0 }];
      return;
    }
  }

  /** Onde pegar (ou deixar) esta carga: a pilha dela mais perto, nesta via e ao alcance; senão, a plataforma ao lado de `u`. */
  private pile(c: Crane, cargo: CargoId, row: number, life: WorldLife, u = c.u.p) {
    let best = { u, v: row + 0.35, top: DECK, real: false };
    let near = Infinity;
    for (const s of life.stacksOf(c.station)) {
      if (s.cargo !== cargo) continue;
      const [su, sv] = local(c.run, s.x, s.z);
      const d = Math.abs(su - u);
      if (Math.floor(sv + 0.5) !== row || su < c.lo - 0.1 || su > c.hi + 0.1 || d >= near) continue;
      near = d;
      best = { u: clamp(su, c.lo, c.hi), v: sv, top: DECK + s.top, real: true };
    }
    return best;
  }

  private grip(c: Crane, cargo: CargoId, at: { u: number; v: number; top: number; real: boolean }): Step {
    const way = HOW[cargo]!;
    c.cargo = cargo;
    c.head = way;
    // a garra entra um pouco no monte; o resto se prende por cima
    return { u: at.u, v: at.v, h: way === 'grab' ? Math.max(DECK + 0.055, at.top + 0.02) : at.top + SLING + 0.012, wait: 0.14, act: 'grip' };
  }

  private toDeck(c: Crane, cargo: CargoId, row: number, life: WorldLife): Step[] {
    const way = HOW[cargo]!;
    const at = this.pile(c, cargo, clamp(row, 0, c.run.rows - 1), life);
    return [{ u: at.u, v: at.v, h: (way === 'grab' ? 0.09 : hang(way)) + (at.real && way !== 'door' ? at.top : DECK), wait: 0.12, act: 'drop' }];
  }

  /** O caminho do gancho numa viagem entre a plataforma e o vagão. */
  private plan(c: Crane, cargo: CargoId, u: number, row: number, out: boolean, life: WorldLife): Step[] {
    const way = HOW[cargo]!;
    c.cargo = cargo;
    c.head = way;
    if (way === 'hose') return [{ u, v: row, h: 0.375, wait: 1.6 }];
    // por cima do vagão aberto, ou no chão ao lado da porta do fechado
    const wagon: Step = way === 'door' ? { u, v: row + 0.235, h: DECK + hang(way), wait: 0.12 } : { u, v: row, h: way === 'grab' ? 0.4 : 0.3 + hang(way), wait: 0.12 };
    if (!out) return [...(c.load ? [] : [this.grip(c, cargo, this.pile(c, cargo, row, life, u))]), { ...wagon, act: 'drop' }];
    return [{ ...wagon, act: 'grip' }, ...this.toDeck(c, cargo, row, life)];
  }

  private work(c: Crane, dt: number) {
    const s = c.steps[0];
    const [u0, v0] = [c.u.v, c.v.v];
    if (s) {
      const off = Math.max(Math.abs(s.u - c.u.p), Math.abs(s.v - c.v.p));
      const free = c.h.p > CLEAR;
      drive(c.u, free || off < 0.05 ? s.u : c.u.p, 1.5, 3, dt);
      drive(c.v, free || off < 0.05 ? s.v : c.v.p, 1.3, 3.5, dt);
      drive(c.h, off > 0.03 ? HIGH : s.h, 1.25, 4.5, dt);
      if (off < 0.004 && Math.abs(c.h.p - s.h) < 0.004 && (s.wait -= dt) <= 0) {
        c.steps.shift();
        if (s.act === 'grip') c.load = c.cargo;
        else if (s.act === 'drop') this.release(c);
        // acabou: recolhe o gancho
        if (!c.steps.length && s.h < HIGH) c.steps = [{ u: c.u.p, v: c.v.p, h: HIGH, wait: 0 }];
      }
    }
    // a carga balança com as arrancadas e as freadas
    [c.u.v - u0, c.v.v - v0].forEach((kick, k) => {
      const a = c.sway[k];
      a.v += -kick * 1.1 - (a.p * 95 + a.v * 5) * dt;
      a.p = clamp(a.p + a.v * dt, -0.25, 0.25);
    });
    for (const f of c.falls) f.t += dt / f.time;
    c.falls = c.falls.filter((f) => f.t < 1);
  }

  private release(c: Crane) {
    const { load } = c;
    c.load = null;
    if (!load) return;
    const way = HOW[load]!;
    const bottom = c.h.p - hang(way);
    const onDeck = Math.abs(c.v.p - Math.round(c.v.p)) > 0.12;
    const from: [number, number, number] = [c.u.p, bottom, c.v.p];
    // porta do vagão fechado: empurrada para dentro; na plataforma: fica um instante e some no monte; vagão aberto: cai dentro
    const door = way === 'door' && !c.out && c.train >= 0;
    const to: [number, number, number] = door ? [c.u.p, DECK, Math.floor(c.v.p + 0.5) + 0.04] : onDeck ? [c.u.p, way === 'grab' ? DECK : bottom, c.v.p] : [c.u.p, bottom - 0.08, c.v.p];
    c.falls.push({ cargo: load, from, to, t: 0, time: door ? 0.45 : onDeck ? 1.1 : 0.3 });
  }

  // ------------------------------------------------------------------ desenho

  /** Do sistema do guindaste (u, h, v) para a cena. */
  private pose(c: Crane) {
    const { turned, row, base } = c.run;
    if (turned) this.frame.set(0, 0, 1, row + 0.5, 0, 1, 0, base * ELEV, -1, 0, 0, 0.5, 0, 0, 0, 1);
    else this.frame.set(1, 0, 0, 0.5, 0, 1, 0, base * ELEV, 0, 0, 1, row + 0.5, 0, 0, 0, 1);
  }

  private point(u: number, v: number, h: number) {
    return this.at.set(u, h, v).applyMatrix4(this.frame);
  }

  private put(batch: { add(m: THREE.Matrix4, tint?: THREE.Color): void }, u: number, h: number, v: number, size?: [number, number, number], turn?: [number, number, number], tint?: THREE.Color) {
    const { m } = this;
    if (turn) m.makeRotationFromEuler(EULER.set(...turn));
    else m.identity();
    if (size) m.scale(SCALE.set(...size));
    m.setPosition(u, h, v);
    batch.add(this.r.multiplyMatrices(this.frame, m), tint);
  }

  /** Cabo de um ponto a outro. */
  private line(u0: number, h0: number, v0: number, u1: number, h1: number, v1: number, w: number) {
    const d = SCALE.set(u1 - u0, h1 - h0, v1 - v0);
    const len = d.length();
    this.m.makeRotationFromQuaternion(TURN.setFromUnitVectors(UP, d.divideScalar(len))).scale(SCALE.set(w, len, w)).setPosition(u0, h0, v0);
    this.cable.add(this.r.multiplyMatrices(this.frame, this.m));
  }

  private draw(c: Crane, life: WorldLife, far: boolean) {
    const paint = companyColor(c.run.owner);
    const { rows } = c.run;
    const u = c.u.p;
    const front = rows - 1 + RAIL_Z;
    for (let k = 0; k < rows; k++) {
      const a = k ? k - 0.5 : RUNWAY.z - 0.02;
      const b = k === rows - 1 ? front + 0.016 : k + 0.5;
      this.put(far ? this.spanFar : this.span, u, 0, (a + b) / 2, [1, 1, b - a], undefined, paint);
    }
    this.put(this.portal, u, 0, front, undefined, undefined, paint);
    this.put(this.feet, u, 0, RUNWAY.z, undefined, undefined, paint);
    this.put(this.trolley, u, 0, c.v.p);
    if (far) return;
    this.put(this.running, u, 0, front);
    this.put(this.running, u, RUNWAY.y - 0.148, RUNWAY.z, [0.73, 1, 0.9]);
    for (const s of [-0.15, 0.15]) this.put(life.shades, u + s, DECK + 0.003, front, [0.14, 1, 0.08]);

    // cabo, gancho e o que estiver nele, com o balanço
    const top = CRANE_TOP + 0.02;
    const len = top - c.h.p;
    const [su, sv] = [c.sway[0].p, c.sway[1].p];
    const hu = u + Math.sin(su) * len;
    const hv = c.v.p + Math.sin(sv) * len;
    const lean: [number, number, number] = [-sv, 0, su];
    // do gancho para cima, até o carro
    const rope = (w: number) => this.put(this.cable, hu, c.h.p, hv, [w, len, w], lean);
    this.falling(c, life);
    if (c.head === 'hose' && c.steps.length && c.train >= 0) {
      rope(0.02);
      this.put(this.cable, hu, c.h.p - 0.022, hv, [0.036, 0.034, 0.036]);
      return;
    }
    rope(0.007);
    const way = c.head;
    const tone = c.load ? PILES[c.load]!.tones[0] : undefined;
    if (way === 'grab') {
      const grabbing = c.steps[0]?.act === 'grip' && c.h.p < c.steps[0].h + 0.16;
      const open = c.load ? 0.12 : grabbing || c.falls.some((f) => f.t < 0.9) ? 0.75 : 0.02;
      this.put(this.jaw, hu, c.h.p, hv, undefined, [-open, 0, 0]);
      this.put(this.jaw, hu, c.h.p, hv, undefined, [open, Math.PI, 0]);
      if (c.load) this.put(life.pileBatch(c.load), hu, c.h.p - 0.012, hv, [0.062, 0.03, 0.062], undefined, tone);
      return;
    }
    this.put(this.block, hu, c.h.p, hv, undefined, lean);
    if (!c.load) return;
    const [sx, sy] = SIZE[way];
    // a lingada: cabos abertos do gancho, que descem abraçando o feixe até embaixo dele
    for (const s of [-1, 1]) {
      const wide = sx * 0.34;
      if (way !== 'sling') this.line(hu + s * wide, c.h.p - SLING, hv, hu, c.h.p, hv, 0.005);
      else {
        const low = c.h.p - hang(way);
        for (const z of [-1, 1]) {
          this.line(hu + s * wide, low + sy * 0.72, hv + z * 0.028, hu, c.h.p, hv, 0.005);
          this.line(hu + s * wide, low, hv + z * 0.054, hu + s * wide, low + sy * 0.72, hv + z * 0.028, 0.006);
        }
      }
    }
    this.cargo(life, c.load, hu, c.h.p - hang(way), hv, 1);
  }

  dispose() {
    for (const b of this.batches()) b.dispose();
    this.group.removeFromParent();
  }

  /** Um volume desta carga, com a base em `h`. */
  private cargo(life: WorldLife, cargo: CargoId, u: number, h: number, v: number, k: number) {
    const way = HOW[cargo]!;
    const { kind, tones } = PILES[cargo]!;
    const batch = life.pileBatch(cargo);
    const [x, y, z] = SIZE[way].map((n) => n * k);
    if (kind === 'sack') {
      for (const [du, dh, dv] of [[-0.03, 0, -0.02], [0.03, 0, -0.018], [0, 0, 0.024], [0, 0.034, -0.002]]) this.put(batch, u + du * k, h + dh * k, v + dv * k, [0.06 * k, 0.062 * k, 0.052 * k], [0, du * 20 + dv * 9, 0], tones[dh ? 1 : 0]);
    } else this.put(batch, u, h, v, [x, y, z], undefined, tones[0]);
  }

  private falling(c: Crane, life: WorldLife) {
    for (const f of c.falls) {
      const way = HOW[f.cargo]!;
      const move = way === 'door' ? f.t : Math.min(1, (f.t * f.time) / 0.28);
      const p = f.from.map((a, k) => a + (f.to[k] - a) * (k === 1 ? move * move : move));
      const gone = clamp((f.t - 0.65) / 0.35, 0, 1);
      if (way === 'grab') this.put(life.pileBatch(f.cargo), p[0], p[1], p[2], [0.075 + move * 0.05, 0.07 * (1 - gone), 0.075 + move * 0.03], undefined, PILES[f.cargo]!.tones[0]);
      else this.cargo(life, f.cargo, p[0], p[1], p[2], 1 - gone);
    }
  }
}

const EULER = new THREE.Euler();
const SCALE = new THREE.Vector3();
const TURN = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Ponto do mapa (tiles) nas medidas do guindaste: ao longo da via e de uma via para a outra. */
function local(run: CraneRun, x: number, y: number): [number, number] {
  return run.turned ? [0.5 - y, x - run.row - 0.5] : [x - 0.5, y - run.row - 0.5];
}

/** Estação em cuja plataforma este trem acaba de entrar para parar, ou -1. */
function arriving(w: World, t: Train) {
  const head = t.segs[t.segs.length - 1];
  const o = t.order;
  if (!head || head.layer || (o && o.kind !== 'station')) return -1;
  const id = w.station[w.idx(head.x, head.y)];
  return id >= 0 && (o ? o.target === id : true) && t.leftStation ? id : -1;
}
