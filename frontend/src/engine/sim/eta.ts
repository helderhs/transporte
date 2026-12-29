import { goalTest } from '../rail/graph';
import { findRoute, routeLength } from '../rail/route';
import type { Seg } from '../rail/track';
import { Obj } from '../world/types';
import type { World } from '../world/World';
import { CompanyVehicle, roadSearch } from './CompanyVehicle';
import { Train } from './Train';

/** Trechos entre a frente do trem e o destino atual (os já planejados e o resto da rota); null = sem destino ou sem caminho. */
export function pathToGoal(w: World, t: Train): Seg[] | null {
  const goal = t.goal;
  if (!goal) return null;
  const test = goalTest(w, goal);
  const front = t.segs[t.segs.length - 1];
  if (t.state === 'run' && test(front)) return [];
  const at = t.ahead.findIndex(test);
  if (at >= 0) return t.ahead.slice(0, at + 1);
  const rest = findRoute(w, t.ahead[t.ahead.length - 1] ?? front, test);
  if (rest) return [...t.ahead, ...rest];
  // parado na plataforma: vai inverter para sair
  return t.ahead.length ? null : findRoute(w, t.reversedFront(), test);
}

/** O que identifica a viagem atual: mudou, a previsão antiga não vale mais. */
export function tripKey(v: Train | CompanyVehicle): string | null {
  if (v.stopped || v.state !== 'run') return null;
  if (v instanceof Train) return v.goal && !v.lost && !v.inDepot ? `${v.goal.kind}${v.goal.id}` : null;
  if (v.noRoute) return null;
  return v.depotTarget >= 0 ? `depot${v.depotTarget}` : v.target >= 0 ? `station${v.target}` : null;
}

/** Quanto falta até o destino atual, em tiles; null = parado, perdido ou sem destino. */
export function distanceToGoal(w: World, v: Train | CompanyVehicle): number | null {
  if (!tripKey(v)) return null;
  if (v instanceof Train) {
    const path = pathToGoal(w, v);
    return path && routeLength(v.segs) - v.head + routeLength(path);
  }
  const depot = w.depots[v.depotTarget];
  const di = depot ? w.idx(depot.x, depot.y) : -1;
  const isGoal = depot ? (i: number) => i === di : (i: number) => w.station[i] === v.target && w.obj[i] === Obj.RoadStop;
  if (isGoal(w.idx(v.x, v.y))) return 0;
  const r = roadSearch(w, v.x, v.y, v.from, isGoal, di);
  return r && r.dist;
}

/**
 * Dia de chegada previsto. A velocidade média sai do próprio andamento da viagem (subidas, curvas e sinais já contam) e
 * começa num palpite a partir da velocidade máxima.
 */
export class ArrivalClock {
  private trips = new Map<string, { trip: string; dist: number; day: number; pace: number; arrive: number }>();
  private next = 0;

  /** Refaz a conta de alguns veículos por vez (cada uma procura caminho no mapa). */
  update(w: World, day: number, fleet: readonly { key: string; v: Train | CompanyVehicle }[], count = 2) {
    for (let k = 0; k < Math.min(count, fleet.length); k++) this.measure(w, day, fleet[this.next++ % fleet.length]);
  }

  private measure(w: World, day: number, { key, v }: { key: string; v: Train | CompanyVehicle }) {
    const trip = tripKey(v);
    const dist = trip ? distanceToGoal(w, v) : null;
    if (!trip || dist === null) {
      this.trips.delete(key);
      return;
    }
    const old = this.trips.get(key);
    // um dia dura 2 segundos de jogo
    let pace = old?.pace ?? (v instanceof Train ? v.maxSpeed : v.speed) * 2 * 0.75;
    if (old?.trip === trip && day > old.day) {
      const real = (old.dist - dist) / (day - old.day);
      if (real > 0) pace += (real - pace) * 0.25;
    }
    this.trips.set(key, { trip, dist, day, pace, arrive: day + dist / Math.max(0.2, pace) });
  }

  /** Dias que faltam (0 = chegando) ou null se não há previsão. */
  daysLeft(key: string, v: Train | CompanyVehicle, day: number): number | null {
    const t = this.trips.get(key);
    return t && t.trip === tripKey(v) ? Math.max(0, Math.ceil(t.arrive - day - 0.4)) : null;
  }

  forget(key: string) {
    this.trips.delete(key);
  }

  clear() {
    this.trips.clear();
  }
}
