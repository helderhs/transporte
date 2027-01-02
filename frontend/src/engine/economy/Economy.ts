import { HOUSES } from '../world/houses';
import type { WorldSettings } from '../game/settings';
import { CREW_STAYS, crewBonus, hiresWorkers, INDUSTRY, INDUSTRY_ACCEPTS, INDUSTRY_KINDS, INDUSTRY_PRODUCES, nextLevel, takesOf, type Industry, type IndustryKind } from '../world/industry';
import { GROWTH_CARGO } from '../world/towns';
import { Obj, type Catchment, type Station, type StationCargo } from '../world/types';
import type { World } from '../world/World';
import { CARGO, payment, type CargoCount, type CargoId, type Hold } from './cargo';
import { serviceGoal, spoiled } from './service';

/** Raio da área de captação (em tiles) por tipo de estação — como no OpenTTD. */
export const CATCHMENT_RADIUS: Record<Station['kind'], number> = { rail: 4, bus: 3, truck: 3 };

const PROD_INTERVAL = 3; // dias entre "rodadas" de produção
const PAX_PER_POP = 0.08; // por rodada
const MAIL_PER_POP = 0.025;
/** o que a cidade compra e quantos moradores precisa haver perto da estação */
export const ACCEPT_POP: CargoCount = { pax: 30, mail: 60, cement: 60, food: 80, roast: 80, fuel: 100, goods: 120 };
const MAX_WAITING = 4000;

/** De onde sai e para onde vai cada carga ("Cidade" ou o nome da indústria), para as lojas e janelas. Com as regras do mundo, conta também onde os passageiros trabalham. */
export function cargoRoute(c: CargoId, rules?: WorldSettings): { from: string[]; to: string[] } {
  const who = (table: Record<IndustryKind, CargoId[]>, town: boolean) => [...INDUSTRY_KINDS.filter((k) => table[k].includes(c)).map((k) => INDUSTRY[k].name), ...(town ? ['Cidade'] : [])];
  // são muitas as que recebem trabalhadores: um nome só para todas
  const work = c === 'pax' && rules && INDUSTRY_KINDS.some((k) => hiresWorkers(k, rules)) ? ['indústrias que produzem carga'] : [];
  return { from: who(INDUSTRY_PRODUCES, CARGO[c].group === 'people'), to: [...who(INDUSTRY_ACCEPTS, ACCEPT_POP[c] !== undefined), ...work] };
}

export interface DeliveryResult {
  income: number;
  delivered: CargoCount;
  /** quanto do pagamento veio de cada carga */
  paid: CargoCount;
}

/** Um trem, ônibus ou caminhão parado para carregar. */
export interface Loader {
  /** estação em que ele está */
  readonly berth: number;
  /** quando chegou (em dias) */
  readonly arrivedAt: number;
  readonly holds: readonly Hold[];
  /** está carregando e só parte cheio (ordem de carga completa) */
  readonly fills: boolean;
}

/**
 * Economia de carga (simplificação do OpenTTD):
 *  - Indústrias produzem a cada 3 dias e distribuem para as estações próximas que já
 *    foram visitadas por um veículo daquela carga, na proporção da avaliação (rating).
 *    A cada mês, a que tira da terra produz mais se foi bem atendida e volta ao normal se foi abandonada (`nextLevel`).
 *  - Passageiros levados até ela viram trabalhadores, e sai mais carga para a companhia que os trouxe (`crewBonus`).
 *  - Casas na área da estação geram passageiros e correio.
 *  - A avaliação sobe com visitas frequentes, veículos rápidos e bem cuidados e pouca carga parada (`service.ts`).
 *  - Quem espera carga completa enche por ordem de chegada (`promised`).
 *  - Entrega paga por quantidade × distância entre estações × fator de tempo.
 */
export class Economy {
  day = 0;
  /** quem está carregando neste passo, no mundo todo (`Game.lineUp`) */
  readonly loaders: Loader[] = [];
  private nextProd = 1;
  private nextRating = 1;
  private nextCatch = 0;
  private month = 0;

  /** Os relógios da economia, para gravar o mundo. */
  get clocks() {
    return [this.day, this.nextProd, this.nextRating, this.nextCatch, this.month];
  }

  set clocks(v: number[]) {
    [this.day, this.nextProd, this.nextRating, this.nextCatch, this.month] = v;
  }

  constructor(readonly w: World) {}

  goods(st: Station, c: CargoId): StationCargo {
    st.cargo ??= {};
    return (st.cargo[c] ??= { waiting: 0, rating: 175, lastVisit: -999, enabled: false, lastSpeed: 0, frac: 0, lastCare: 100 });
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
      const { kind } = w.industries[id];
      takesOf(kind, w.settings).forEach((c) => accepts.add(c));
      INDUSTRY_PRODUCES[kind].forEach((c) => supplies.add(c));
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
        for (const [c, o] of Object.entries(ind.out ?? {})) {
          o.lastMade = o.made;
          o.lastMoved = o.moved;
          o.made = 0;
          o.moved = 0;
          if (INDUSTRY[ind.kind].digs?.[c as CargoId]) o.level = nextLevel(this.w.settings, o);
        }
      }
    }
  }

  private stations() {
    return this.w.stations.filter((s) => !s.removed && s.tiles.length);
  }

  private produce() {
    const w = this.w;
    for (const ind of w.industries) {
      const spec = INDUSTRY[ind.kind];
      for (const [c, rate] of Object.entries(spec.digs ?? {})) this.output(ind, c as CargoId, (rate * w.settings.production * (ind.out?.[c as CargoId]?.level ?? 1) * PROD_INTERVAL) / 30);
      for (const r of spec.recipes ?? []) {
        // transforma aos poucos o que recebeu; com dois ingredientes, manda o que tiver menos
        const stock = (ind.stock ??= {});
        const needs = Object.entries(r.needs) as [CargoId, number][];
        const ready = Math.min(...needs.map(([c, n]) => (stock[c] ?? 0) / n));
        const use = Math.min(ready, Math.max(10, ready * 0.5));
        if (use <= 0) continue;
        for (const [c, n] of needs) stock[c] = Math.max(0, stock[c]! - use * n);
        this.output(ind, r.makes, use * r.gives);
      }
      // os trabalhadores vão indo embora aos poucos
      for (const [owner, n] of Object.entries(ind.crew ?? {})) {
        if (n * CREW_STAYS < 0.5) delete ind.crew![+owner];
        else ind.crew![+owner] = n * CREW_STAYS;
      }
    }
    for (const st of this.stations()) {
      const c = this.catchment(st);
      if (c.pop <= 0) continue;
      this.addTo(st, 'pax', c.pop * PAX_PER_POP * w.settings.cityCargo);
      this.addTo(st, 'mail', c.pop * MAIL_PER_POP * w.settings.cityCargo);
    }
  }

  /** Anota o que a indústria fez e entrega às estações que a atendem. */
  private output(ind: Industry, c: CargoId, amount: number) {
    const o = ((ind.out ??= {})[c] ??= { made: 0, moved: 0, lastMade: 0, lastMoved: 0, level: 1 });
    const { made, moved } = this.distribute(ind, c, amount);
    o.made += made;
    o.moved += moved;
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

  /**
   * Divide a produção de uma indústria entre as estações que a atendem, como no OpenTTD: sai dela o que o melhor serviço
   * consegue levar (o resto se perde), e isso se reparte entre as companhias pelo melhor serviço de cada uma. Só depois
   * cada companhia reparte a sua parte entre as próprias estações: ter mais estações no mesmo lugar não rende mais.
   * Os trabalhadores aumentam só a parte da companhia que os trouxe.
   */
  private distribute(ind: Industry, cargo: CargoId, amount: number): { made: number; moved: number } {
    const targets = this.stations().filter((st) => this.catchment(st).industries.includes(ind.id) && this.goods(st, cargo).enabled);
    const firms = new Map<number, { best: number; sum: number; part: number }>();
    for (const st of targets) {
      const r = this.goods(st, cargo).rating;
      const f = firms.get(st.owner) ?? { best: 0, sum: 0, part: 0 };
      firms.set(st.owner, { best: Math.max(f.best, r), sum: f.sum + r, part: 0 });
    }
    let best = 0;
    let rivals = 0;
    for (const f of firms.values()) {
      best = Math.max(best, f.best);
      rivals += f.best;
    }
    // estações largadas, todas em zero: ninguém leva nada (e a conta abaixo dividiria por zero)
    if (best <= 0) return { made: amount, moved: 0 };
    let made = 0;
    for (const [owner, f] of firms) {
      f.part = ((amount * f.best) / rivals) * (hiresWorkers(ind.kind, this.w.settings) ? 1 + crewBonus(this.w.settings, ind.crew?.[owner]) : 1);
      made += f.part;
    }
    let moved = 0;
    for (const st of targets) {
      const g = this.goods(st, cargo);
      const f = firms.get(st.owner)!;
      const add = f.sum > 0 ? (((f.part * best) / 255) * g.rating) / f.sum + g.frac : g.frac;
      const whole = Math.floor(add);
      g.frac = add - whole;
      g.waiting = Math.min(MAX_WAITING, g.waiting + whole);
      moved += whole;
    }
    return { made, moved };
  }

  /** O serviço de cada carga em cada estação anda até a nota dela (`serviceParts`), no máximo 6 pontos de 255 por vez. */
  private updateRatings() {
    for (const st of this.stations()) {
      for (const g of Object.values(st.cargo ?? {})) {
        if (!g.enabled) continue;
        g.rating += Math.max(-6, Math.min(6, (serviceGoal(g, this.day) * 255) / 100 - g.rating));
        g.waiting -= spoiled(g);
      }
    }
  }

  /** Um veículo chegou: a estação passa a receber essas cargas e a avaliação melhora. `care` = a confiabilidade dele (%). */
  visit(st: Station, cargos: CargoId[], speedKmh: number, care: number) {
    for (const c of cargos) {
      const g = this.goods(st, c);
      g.enabled = true;
      g.lastVisit = this.day;
      g.lastSpeed = Math.max(speedKmh, g.lastSpeed * 0.8);
      g.lastCare = care;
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
    const out: DeliveryResult = { income: 0, delivered: {}, paid: {} };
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
      const pay = payment(h.cargo, h.amount, dist, this.day - h.day);
      out.income += pay;
      out.paid[h.cargo] = (out.paid[h.cargo] ?? 0) + pay;
      out.delivered[h.cargo] = (out.delivered[h.cargo] ?? 0) + h.amount;
      const ind = this.buyer(st, h.cargo);
      const work = h.cargo === 'pax' && this.workplace(st);
      if (work) {
        const crew = (work.crew ??= {});
        crew[st.owner] = (crew[st.owner] ?? 0) + h.amount * w.settings.workers;
      } else if (ind) {
        (ind.got ??= {})[h.cargo] = (ind.got[h.cargo] ?? 0) + h.amount;
        if (INDUSTRY[ind.kind].recipes) (ind.stock ??= {})[h.cargo] = (ind.stock[h.cargo] ?? 0) + h.amount;
      } else if (GROWTH_CARGO[h.cargo] && w.towns[st.townId]) {
        const got = (w.towns[st.townId].got ??= {});
        got[h.cargo] = (got[h.cargo] ?? 0) + h.amount;
      }
      h.amount = 0;
      h.source = -1;
    }
    return out;
  }

  /** Indústria que fica com a carga: primeiro quem a transforma e, entre essas, a que tem menos guardado. */
  private buyer(st: Station, c: CargoId): Industry | undefined {
    const left = (i: Industry) => (INDUSTRY[i.kind].recipes ? (i.stock?.[c] ?? 0) : Infinity);
    return this.catchment(st)
      .industries.map((id) => this.w.industries[id])
      .filter((i) => INDUSTRY_ACCEPTS[i.kind].includes(c))
      .sort((a, b) => (left(a) === left(b) ? 0 : left(a) - left(b)))[0];
  }

  /** Onde trabalha quem desembarca aqui: das indústrias por perto, a que tem menos gente desta companhia. */
  private workplace(st: Station): Industry | undefined {
    const people = (i: Industry) => i.crew?.[st.owner] ?? 0;
    return this.catchment(st)
      .industries.map((id) => this.w.industries[id])
      .filter((i) => hiresWorkers(i.kind, this.w.settings))
      .sort((a, b) => people(a) - people(b))[0];
  }

  /**
   * Quanto de uma carga já tem dono na estação de `me`: o que falta para encher quem chegou antes dele e só parte cheio. Como no OpenTTD,
   * quem chegou primeiro enche e vai embora, em vez de todos dividirem o pouco que há. Quem chegou junto segue a ordem de `loaders`, a
   * mesma em toda máquina.
   */
  private promised(me: Loader, c: CargoId) {
    let sum = 0;
    let after = false;
    for (const o of this.loaders) {
      if (o === me) after = true;
      else if (o.berth === me.berth && o.fills && (o.arrivedAt < me.arrivedAt || (o.arrivedAt === me.arrivedAt && !after))) {
        for (const h of o.holds) if (h.cargo === c) sum += h.capacity - h.amount;
      }
    }
    return sum;
  }

  /** Está na fila? Alguém que chegou antes ainda espera encher com uma carga que também falta a ele. */
  inLine(me: Loader) {
    return me.holds.some((h) => h.amount < h.capacity && this.promised(me, h.cargo) > 0);
  }

  /** Carrega até `max` unidades no total, sem tocar no que é de quem chegou antes. Retorna quanto embarcou. */
  load(who: Loader, max: number) {
    const { holds, berth } = who;
    const st = this.w.stations[berth];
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
      const take = Math.min(space, Math.floor(g.waiting - this.promised(who, h.cargo)), left);
      if (take <= 0) continue;
      h.day = (h.day * h.amount + this.day * take) / (h.amount + take);
      if (h.amount === 0 || h.source < 0) h.source = berth;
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
