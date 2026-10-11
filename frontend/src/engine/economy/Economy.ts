import { HOUSES } from '../world/houses';
import { INDUSTRY_CARGO, Obj, type Catchment, type Station, type StationCargo } from '../world/types';
import type { World } from '../world/World';
import { CARGO, payment, type CargoId, type Hold } from './cargo';

/** Raio da área de captação (em tiles) por tipo de estação — como no OpenTTD. */
export const CATCHMENT_RADIUS: Record<Station['kind'], number> = { rail: 4, bus: 3, truck: 3 };

const PROD_INTERVAL = 3; // dias entre "rodadas" de produção
const PAX_PER_POP = 0.08; // por rodada
const MAIL_PER_POP = 0.025;
const ACCEPT_POP: Partial<Record<CargoId, number>> = { pax: 30, mail: 60, goods: 120 };
const MAX_WAITING = 4000;

export interface DeliveryResult {
  income: number;
  delivered: Partial<Record<CargoId, number>>;
}

/**
 * Economia de carga (simplificação do OpenTTD):
 *  - Indústrias produzem a cada 3 dias e distribuem para as estações próximas que já
 *    foram visitadas por um veículo daquela carga, na proporção da avaliação (rating).
 *  - Casas na área da estação geram passageiros e correio.
 *  - A avaliação sobe com visitas frequentes, veículos rápidos e pouca carga parada.
 *  - Entrega paga por quantidade × distância entre estações × fator de tempo.
 */
export class Economy {
  day = 0;
  private nextProd = 1;
  private nextRating = 1;
  private nextCatch = 0;
  private month = 0;

  constructor(readonly w: World) {}

  goods(st: Station, c: CargoId): StationCargo {
    st.cargo ??= {};
    return (st.cargo[c] ??= { waiting: 0, rating: 175, lastVisit: -999, enabled: false, lastSpeed: 0, frac: 0 });
  }

  /** Calcula a área de captação de um conjunto de tiles (também usado na prévia ao construir). */
  catchmentFor(tiles: { x: number; y: number }[], kind: Station['kind']): Catchment & { tiles: number[] } {
    const w = this.w;
    const R0 = CATCHMENT_RADIUS[kind];
    let Rmax = 0;
    const set = new Set<number>();
    for (const t of tiles) {
      const o = w.inside(t.x, t.y) ? w.obj[w.idx(t.x, t.y)] : -1;
      const R = o === Obj.Station ? CATCHMENT_RADIUS.rail : o === Obj.RoadStop ? CATCHMENT_RADIUS.bus : R0;
      Rmax = Math.max(Rmax, R);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const x = t.x + dx;
          const y = t.y + dy;
          if (w.inside(x, y)) set.add(w.idx(x, y));
        }
      }
    }
    let pop = 0;
    const inds = new Set<number>();
    for (const i of set) {
      if (w.obj[i] === Obj.House) pop += HOUSES[w.objData[i]]?.pop ?? 0;
      if (w.industryAt[i] >= 0) inds.add(w.industryAt[i]);
    }
    const accepts = new Set<string>();
    const supplies = new Set<string>();
    for (const [c, min] of Object.entries(ACCEPT_POP)) if (pop >= (min ?? 0)) accepts.add(c);
    if (pop > 0) {
      supplies.add('pax');
      supplies.add('mail');
    }
    for (const id of inds) {
      const spec = INDUSTRY_CARGO[w.industries[id].kind];
      spec.accepts.forEach((c) => accepts.add(c));
      if (spec.produces) supplies.add(spec.produces);
    }
    return { radius: Rmax || R0, pop, industries: [...inds], accepts: [...accepts], supplies: [...supplies], tiles: [...set] };
  }

  catchment(st: Station): Catchment {
    if (!st.catch) {
      const { tiles: _t, ...c } = this.catchmentFor(st.tiles, st.kind);
      void _t;
      st.catch = c;
    }
    return st.catch;
  }

  invalidate(st?: Station) {
    if (st) st.catch = undefined;
    else for (const s of this.w.stations) s.catch = undefined;
  }

  accepts(st: Station, c: CargoId) {
    return this.catchment(st).accepts.includes(c);
  }

  supplies(st: Station, c: CargoId) {
    return this.catchment(st).supplies.includes(c);
  }

  /** Avança o relógio da economia (dia fracionário do jogo). */
  tick(day: number) {
    this.day = day;
    if (day >= this.nextCatch) {
      this.nextCatch = day + 5;
      this.invalidate();
    }
    while (day >= this.nextProd) {
      this.nextProd += PROD_INTERVAL;
      this.produce();
    }
    while (day >= this.nextRating) {
      this.nextRating += 2.5;
      this.updateRatings();
    }
    const m = Math.floor(day / 30);
    if (m !== this.month) {
      this.month = m;
      for (const ind of this.w.industries) {
        ind.lastProduced = ind.produced ?? 0;
        ind.lastTransported = ind.transported ?? 0;
        ind.produced = 0;
        ind.transported = 0;
      }
    }
  }

  private stations() {
    return this.w.stations.filter((s) => !s.removed && s.tiles.length);
  }

  private produce() {
    const w = this.w;
    for (const ind of w.industries) {
      const spec = INDUSTRY_CARGO[ind.kind];
      if (!spec.produces) continue;
      let amount: number;
      if (ind.kind === 'factory') {
        // a fábrica transforma o que recebeu (grãos) em mercadorias
        const stock = ind.stock ?? 0;
        const use = Math.min(stock, Math.max(10, stock * 0.5));
        ind.stock = stock - use;
        amount = use * 0.9;
      } else amount = ((spec.rate ?? 0) * PROD_INTERVAL) / 30;
      if (amount <= 0) continue;
      ind.produced = (ind.produced ?? 0) + amount;
      ind.transported = (ind.transported ?? 0) + this.distribute(ind.id, spec.produces as CargoId, amount);
    }
    for (const st of this.stations()) {
      const c = this.catchment(st);
      if (c.pop <= 0) continue;
      this.addTo(st, 'pax', c.pop * PAX_PER_POP);
      this.addTo(st, 'mail', c.pop * MAIL_PER_POP);
    }
  }

  private addTo(st: Station, cargo: CargoId, amount: number) {
    const g = this.goods(st, cargo);
    if (!g.enabled) return 0;
    const add = (amount * g.rating) / 255 + g.frac;
    const whole = Math.floor(add);
    g.frac = add - whole;
    g.waiting = Math.min(MAX_WAITING, g.waiting + whole);
    return whole;
  }

  /** Divide a produção de uma indústria entre as estações que a atendem. */
  private distribute(indId: number, cargo: CargoId, amount: number) {
    const targets = this.stations().filter((st) => this.catchment(st).industries.includes(indId) && this.goods(st, cargo).enabled);
    if (!targets.length) return 0;
    let sum = 0;
    let best = 0;
    for (const st of targets) {
      const r = this.goods(st, cargo).rating;
      sum += r;
      best = Math.max(best, r);
    }
    const moved = (amount * best) / 255;
    let total = 0;
    for (const st of targets) {
      const g = this.goods(st, cargo);
      const add = (moved * g.rating) / sum + g.frac;
      const whole = Math.floor(add);
      g.frac = add - whole;
      g.waiting = Math.min(MAX_WAITING, g.waiting + whole);
      total += whole;
    }
    return total;
  }

  private updateRatings() {
    for (const st of this.stations()) {
      for (const g of Object.values(st.cargo ?? {})) {
        if (!g.enabled) continue;
        const days = this.day - g.lastVisit;
        let r = 33;
        r += days > 21 ? 0 : days > 12 ? 25 : days > 6 ? 45 : days > 3 ? 65 : 95;
        r += g.waiting > 1500 ? -90 : g.waiting > 1000 ? -35 : g.waiting > 600 ? 0 : g.waiting > 300 ? 10 : g.waiting > 100 ? 30 : 40;
        r += Math.max(0, Math.min(42, (g.lastSpeed - 85) / 4));
        const target = Math.max(0, Math.min(255, r));
        g.rating += Math.max(-6, Math.min(6, target - g.rating));
        // carga parada demais numa estação mal avaliada se perde aos poucos
        if (g.rating < 128 && g.waiting > 200) g.waiting -= Math.ceil(g.waiting * 0.03);
      }
    }
  }

  /** Um veículo chegou: a estação passa a receber essas cargas e a avaliação melhora. */
  visit(st: Station, cargos: CargoId[], speedKmh: number) {
    for (const c of cargos) {
      const g = this.goods(st, c);
      g.enabled = true;
      g.lastVisit = this.day;
      g.lastSpeed = Math.max(speedKmh, g.lastSpeed * 0.8);
    }
  }

  private center(st: Station) {
    const t = st.tiles[Math.floor(st.tiles.length / 2)] ?? st.tiles[0] ?? { x: 0, y: 0 };
    return t;
  }

  /**
   * Descarrega o que a estação aceita e paga pela entrega. Carga não aceita continua a bordo —
   * a não ser com `all` (ordem "descarregar tudo"): aí ela fica esperando na estação (transferência).
   */
  unload(holds: Hold[], stId: number, all = false): DeliveryResult {
    const w = this.w;
    const st = w.stations[stId];
    const out: DeliveryResult = { income: 0, delivered: {} };
    if (!st) return out;
    for (const h of holds) {
      if (h.amount <= 0) continue;
      if (h.source === stId || !this.accepts(st, h.cargo)) {
        if (all) {
          const g = this.goods(st, h.cargo);
          g.enabled = true;
          g.waiting = Math.min(MAX_WAITING, g.waiting + h.amount);
          h.amount = 0;
          h.source = -1;
        }
        continue;
      }
      const src = w.stations[h.source];
      const a = src ? this.center(src) : this.center(st);
      const b = this.center(st);
      const dist = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      out.income += payment(h.cargo, h.amount, dist, this.day - h.day);
      out.delivered[h.cargo] = (out.delivered[h.cargo] ?? 0) + h.amount;
      // indústria que aceita a carga recebe o insumo
      const indId = this.catchment(st).industries.find((id) => INDUSTRY_CARGO[w.industries[id].kind].accepts.includes(h.cargo));
      if (indId !== undefined) {
        const ind = w.industries[indId];
        ind.stock = (ind.stock ?? 0) + h.amount;
        ind.delivered = (ind.delivered ?? 0) + h.amount;
      }
      h.amount = 0;
      h.source = -1;
    }
    return out;
  }

  /** Carrega até `max` unidades no total. Retorna quanto embarcou. */
  load(holds: Hold[], stId: number, max: number) {
    const st = this.w.stations[stId];
    if (!st) return 0;
    // veículo parado carregando conta como visita contínua (a avaliação não cai enquanto ele espera)
    for (const h of holds) {
      const g = this.goods(st, h.cargo);
      if (g.enabled) g.lastVisit = this.day;
    }
    let left = max;
    let loaded = 0;
    for (const h of holds) {
      if (left <= 0) break;
      const space = h.capacity - h.amount;
      if (space <= 0) continue;
      const g = this.goods(st, h.cargo);
      if (!g.enabled) continue;
      const take = Math.min(space, Math.floor(g.waiting), left);
      if (take <= 0) continue;
      h.day = (h.day * h.amount + this.day * take) / (h.amount + take);
      if (h.amount === 0 || h.source < 0) h.source = stId;
      h.amount += take;
      g.waiting -= take;
      left -= take;
      loaded += take;
    }
    return loaded;
  }

  /** Resumo da carga esperando numa estação (para o letreiro). */
  waitingSummary(st: Station) {
    const parts: string[] = [];
    for (const [c, g] of Object.entries(st.cargo ?? {})) {
      if (g.enabled && g.waiting >= 1) parts.push(`${Math.floor(g.waiting)} ${CARGO[c as CargoId].short}`);
    }
    return parts.join(' · ');
  }
}
