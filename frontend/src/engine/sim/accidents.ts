import type { World } from '../world/World';
import { CompanyVehicle } from './CompanyVehicle';
import { releaseExcept } from './pbs';
import type { RoadVehicle } from './RoadVehicle';
import { carPoints, CRASH_TIME, findCollisions, type Train } from './Train';

/** Dois trens que se tocaram neste passo. */
export interface TrainCrash {
  a: Train;
  b: Train;
  dead: number;
  x: number;
  y: number;
  z: number;
  layer: number;
}

/** Veículo rodoviário atingido numa passagem de nível. */
export interface CrossingHit {
  train: Train;
  vehicle: RoadVehicle;
  dead: number;
  x: number;
  y: number;
  z: number;
}

const passengers = (t: Train) => t.holds.reduce((s, h) => s + (h.cargo === 'pax' ? Math.round(h.amount) : 0), 0);

/** Trens que se tocaram viram destroços (somem quando `timer` zera, depois de CRASH_TIME). */
export function resolveCollisions(w: World, trains: readonly Train[]): TrainCrash[] {
  const out: TrainCrash[] = [];
  for (const [a, b] of findCollisions(w, trains)) {
    let dead = 0;
    for (const t of [a, b]) {
      if (t.state === 'crashed') continue;
      dead += 2 + passengers(t);
      t.state = 'crashed';
      t.timer = CRASH_TIME;
      t.speed = 0;
      t.ahead = [];
      t.route = [];
      // os destroços continuam no caminho até sumirem
      releaseExcept(w, t, t.segs);
    }
    const p = a.sampleAt(w, a.head - 0.2);
    out.push({ a, b, dead, x: p.x, y: p.y, z: p.z, layer: p.layer });
  }
  return out;
}

/** Veículos parados numa passagem de nível fechada no momento em que um trem passa. */
export function crossingHits(w: World, trains: readonly Train[], vehicles: readonly RoadVehicle[]): CrossingHit[] {
  const out: CrossingHit[] = [];
  if (!w.closedCrossings.size) return out;
  const at = new Map<number, RoadVehicle[]>();
  for (const v of vehicles) {
    if (v.hidden || v.onBridge >= 0) continue;
    const i = w.idx(v.x, v.y);
    if (!w.closedCrossings.has(i)) continue;
    const list = at.get(i);
    if (list) list.push(v);
    else at.set(i, [v]);
  }
  if (!at.size) return out;
  const hit = new Set<RoadVehicle>();
  for (const t of trains) {
    if (t.inDepot) continue;
    for (const p of carPoints(w, t)) {
      if (p.layer !== 0) continue;
      for (const v of at.get(w.idx(Math.floor(p.x), Math.floor(p.y))) ?? []) {
        if (hit.has(v)) continue;
        const q = v.pose();
        if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 > 0.45 * 0.45) continue;
        hit.add(v);
        const pax = v instanceof CompanyVehicle && v.hold.cargo === 'pax' ? Math.round(v.hold.amount) : 0;
        out.push({ train: t, vehicle: v, dead: 1 + pax, x: q.x, y: q.y, z: p.z });
      }
    }
  }
  return out;
}
