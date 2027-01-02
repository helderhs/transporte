import { Rng } from '../core/rng';
import { Economy } from '../economy/Economy';
import { applySignals, planSignals } from '../rail/signalPlan';
import { LAYER_DEPOT } from '../rail/track';
import { crossingHits, resolveCollisions, type CrossingHit, type TrainCrash } from '../sim/accidents';
import { assemble, assemblyCost, assemblyIssue, CAR_SPECS, carValue, presetCars } from '../sim/catalog';
import { CompanyVehicle, ROAD_VEHICLE_SPEC, type RoadCargo, type RoadNotice } from '../sim/CompanyVehicle';
import { editOrders, type Orderable, type OrderAction } from '../sim/orderEdit';
import { stationOrder } from '../sim/orders';
import { releaseAll } from '../sim/pbs';
import { RoadVehicle, trafficKey, type RoadTraffic } from '../sim/RoadVehicle';
import { closedCrossings, Train, trainInDepot, updateTrain, type TrainNotice } from '../sim/Train';
import type { VehicleKind } from '../sim/vehicleKinds';
import type { CargoCount } from '../economy/cargo';
import { book, bookCargo, closeMonth, COMPANY_COLORS, freeColor, newCompany, YEAR, type Company, type Entry } from '../world/company';
import {
  applyRoad,
  applyTrack,
  buildBridge,
  buildDepot,
  buildRailDepot,
  buildRoadStop,
  buildStation,
  buildTunnel,
  buildWaypoint,
  checkDemolish,
  checkDepot,
  checkRailDepot,
  checkRoad,
  checkRoadStop,
  checkStationTile,
  checkTrack,
  checkWaypoint,
  COST,
  demolish,
  planBridge,
  planTunnel,
  railLinks,
  STATION_DRAG,
  structureSpan,
  structureTiles,
  type Check,
} from '../world/construction';
import { generateWorld } from '../world/generate';
import { applyTerra, planTerra } from '../world/terraform';
import {
  AD_CAMPAIGN_COST,
  adjustRating,
  FUND_BUILDINGS_COST,
  growthInterval,
  growTown,
  initTown,
  RATING_HOUSE_DOWN,
  RATING_START,
  RATING_TREE_DOWN,
  ratingOf,
  recountPopulation,
  townZone,
  updateRadius,
  type TownX,
} from '../world/towns';
import { Obj } from '../world/types';
import type { World } from '../world/World';
import { cleanName, MAX_ORDERS, type Command, type OrderCommand, type SystemCommand } from './commands';
import { buildPrice, NO_LIMIT, type WorldSettings } from './settings';

/** Um passo da simulação, em segundos. O jogo inteiro anda só por passos deste tamanho. */
export const SIM_STEP = 0.05;
/** dias de jogo por segundo: é por eles que a produção, o pagamento e o desgaste andam */
export const DAYS_PER_SECOND = 0.5;

const AD_CAMPAIGN_RATING = 120;
const FUND_RATING = 40;
const FUND_DAYS = 90;

/** O que um comando fez. */
export interface Outcome {
  /** alguma coisa mudou (num arrasto pode mudar uma parte e ainda haver um `error`) */
  ok: boolean;
  error?: string;
  hint?: string;
  /** quanto saiu do caixa (negativo = entrou) */
  spent: number;
  /** onde aconteceu */
  at?: { x: number; y: number };
  /** o que foi construído, na lista respectiva */
  id?: number;
  /** veículo novo, ou o que mudou */
  key?: string;
  name?: string;
  /** o mapa mudou: há o que redesenhar */
  map: boolean;
}

/** O que acontece sozinho no mundo, para quem mostra. A simulação não depende de haver alguém ouvindo. */
export interface GameEvents {
  /** dinheiro que entrou (ou saiu, negativo) num lugar do mapa */
  money?(company: number, x: number, y: number, amount: number, why: 'income' | 'service'): void;
  crash?(c: TrainCrash): void;
  crossing?(h: CrossingHit): void;
  notice?(v: Train | CompanyVehicle, n: TrainNotice | RoadNotice): void;
  /** o veículo deixou de existir */
  gone?(key: string): void;
  /** a cidade construiu */
  grew?(t: TownX): void;
}

export const vehicleKey = (v: Orderable) => `${v instanceof Train ? 't' : 'r'}${v.id}`;

const TOWN_CARS: [VehicleKind, number][] = [
  ['car_0', 1], ['car_1', 1], ['car_2', 0.7], ['car_3', 1], ['car_4', 0.7], ['car_5', 0.5], ['bus', 0.9], ['truck', 0.8],
];

const POOR = 'Dinheiro insuficiente';
export const refused = (error: string, hint?: string): Outcome => ({ ok: false, error, hint, spent: 0, map: false });
const done = (o: Partial<Outcome> = {}): Outcome => ({ ok: true, spent: 0, map: false, ...o });

export const roadPrice = (s: WorldSettings, type: RoadCargo) => Math.round((type === 'bus' ? COST.bus : COST.truck) * s.roadCost);
export const roadResale = (s: WorldSettings, type: RoadCargo) => Math.round(roadPrice(s, type) * 0.5);
const trainResale = (t: Train, day: number) => t.consist.reduce((s, c) => s + carValue(c, day), 0);
export const servicePrice = (w: World, train: boolean) => Math.round(train ? COST.service * w.settings.trainUpkeep : (COST.service / 3) * w.settings.roadUpkeep);

/** parte do preço que um veículo gasta por dia na rua (tripulação e combustível) */
const RUNNING = 0.0004;

/** Custo de um dia de serviço deste veículo. Guardado no depósito, não gasta nada. */
export function runningCost(w: World, v: Orderable) {
  if (!(v instanceof Train)) return Math.round((v.type === 'bus' ? COST.bus : COST.truck) * RUNNING * w.settings.roadUpkeep);
  return Math.round(v.consist.reduce((n, c) => n + CAR_SPECS[c.spec].cost, 0) * RUNNING * w.settings.trainUpkeep);
}

/** Quanto uma conta andou neste mês e nos últimos doze. `marks` = quanto ela marcava em cada virada. */
const lately = (now: number, marks: readonly number[]) => ({ month: now - (marks.at(-1) ?? 0), year: now - (marks.length < YEAR ? 0 : marks[0]) });
/** O que um veículo rendeu, já sem o custo dele. */
export const earnings = (v: Orderable) => lately(v.profit, v.marks);
/** O que um veículo gastou: rodar e revisões. */
export const expenses = (v: Orderable) => ({ ...lately(v.costs, v.costMarks), total: v.costs });

/**
 * Um mundo em andamento: o mapa, os veículos, a economia e as companhias. É o mesmo no servidor e na tela de cada jogador: partindo do
 * mesmo ponto e recebendo os mesmos comandos nos mesmos passos (`tick`), todos chegam ao mesmo lugar. Por isso nada aqui pode
 * depender de relógio, de sorteio que não venha de `rng` ou de quem está olhando.
 */
export class Game {
  readonly eco: Economy;
  trains: Train[] = [];
  /** ônibus e caminhões das companhias */
  fleet: CompanyVehicle[] = [];
  /** trânsito das cidades, de ninguém */
  cars: RoadVehicle[] = [];
  nextTrainId = 1;
  nextRoadId = 1;
  /** passos já dados */
  tick = 0;
  /** dias corridos: produção, pagamento, desgaste e horários contam por aqui */
  day = 0;
  /** a data do calendário, que pode andar em outro ritmo (`settings.calendar`) */
  date = 0;
  townDay = -1;
  townMonth = -1;
  events: GameEvents = {};
  /** quem está em cada tile neste passo (ver `trafficIndex`): a lista de cada um (0 = ninguém), as listas e os tiles ocupados */
  private readonly slots: Uint16Array;
  private readonly lists: RoadVehicle[][] = [];
  private readonly taken: number[] = [];
  private readonly traffic: RoadTraffic = { at: (k) => (this.slots[k] ? this.lists[this.slots[k] - 1] : undefined) };

  constructor(
    readonly world: World,
    readonly rng: Rng,
  ) {
    this.eco = new Economy(world);
    this.slots = new Uint16Array(world.size * world.size * 2);
  }

  /**
   * Mundo novo. `demo` = partida de um jogador só: a companhia dele já existe, com duas linhas de trem andando. Sem isso é um mundo
   * compartilhado, que começa sem companhia nenhuma: cada jogador funda a sua ao entrar. `focus` = um bom lugar para começar a olhar.
   */
  static create(seed: number, settings: WorldSettings, demo: boolean): { game: Game; focus: { x: number; y: number } } {
    const gen = generateWorld(seed, settings.mapSize, settings, demo);
    const w = gen.world;
    if (!demo) w.companies = [];
    const g = new Game(w, new Rng(seed ^ 0x5bd1e995));
    for (const t of w.towns) initTown(t);
    for (const sp of gen.spawns) {
      const id = g.nextTrainId++;
      const t = new Train(id, `Trem ${id}`, presetCars(sp.kind, 0), sp.segs, sp.segs.reduce((n, s) => n + s.len, 0), -1);
      const cargo = t.mainCargo;
      for (const sid of [sp.lastStation, sp.otherStation]) {
        const st = w.stations[sid];
        if (!st) continue;
        const goods = g.eco.goods(st, cargo);
        goods.enabled = true;
        goods.lastVisit = 0;
        if (g.eco.supplies(st, cargo)) goods.waiting = Math.round(t.load.capacity * 0.75);
      }
      t.orders =
        sp.kind === 'coal'
          ? [stationOrder(sp.lastStation, 'full'), stationOrder(sp.otherStation, 'none', 'unload')]
          : [stationOrder(sp.lastStation), stationOrder(sp.otherStation)];
      t.lastService = 0;
      g.trains.push(t);
    }
    g.spawnCars();
    return { game: g, focus: gen.focus };
  }

  private spawnCars() {
    const { world: w, rng } = this;
    const town: number[] = [];
    const country: number[] = [];
    for (let i = 0; i < w.size * w.size; i++) {
      if (!w.road[i] || w.track[i]) continue;
      (w.roadTown[i] ? town : country).push(i);
    }
    const pop = w.towns.reduce((s, t) => s + t.population, 0);
    const total = Math.min(130, Math.round(pop / 220) + 12);
    for (let k = 0; k < total; k++) {
      const list = country.length && rng.chance(0.22) ? country : town;
      if (!list.length) break;
      const i = rng.pick(list);
      const mask = w.road[i];
      const edges = [0, 1, 2, 3].filter((e) => mask & (1 << e));
      if (!edges.length) continue;
      const from = rng.pick(edges);
      const others = edges.filter((e) => e !== from);
      const to = others.length ? rng.pick(others) : from;
      const kind = rng.weighted(TOWN_CARS);
      const speed = kind === 'bus' || kind === 'truck' ? 0.9 : rng.float(1.05, 1.35);
      const c = new RoadVehicle(k + 1, kind, i % w.size, (i / w.size) | 0, from, to, speed);
      c.t = rng.float(0, 0.9);
      this.cars.push(c);
    }
  }

  // ------------------------------------------------------------ consultas

  find(key: string | null | undefined): Orderable | undefined {
    if (!key) return undefined;
    const id = Number(key.slice(1));
    return key[0] === 't' ? this.trains.find((t) => t.id === id) : this.fleet.find((v) => v.id === id);
  }

  company(id: number): Company | undefined {
    return this.world.companies[id - 1];
  }

  /** Quanto já passou do mês das contas (0 a 1). */
  get monthElapsed() {
    return (this.day % 30) / 30;
  }

  /** Quanto vale uma companhia: o caixa mais o que a frota dela renderia se fosse vendida hoje. */
  worth(id: number) {
    let sum = this.company(id)?.money ?? 0;
    for (const t of this.trains) if (t.owner === id && t.state !== 'crashed') sum += trainResale(t, this.day);
    for (const v of this.fleet) if (v.owner === id) sum += roadResale(this.world.settings, v.type);
    return sum;
  }

  /** O que impede quem está construindo de demolir aqui, contando os veículos. O preço já é o deste mundo. */
  demolishCheck(x: number, y: number): Check {
    const w = this.world;
    const c = checkDemolish(w, x, y);
    if (!c.ok) return c;
    const no = (reason: string): Check => ({ ...c, ok: false, reason });
    const i = w.idx(x, y);
    if (w.obj[i] === Obj.RailDepot && this.trains.some((t) => t.occupies(x, y, LAYER_DEPOT))) return no('Há um trem dentro do depósito');
    if (w.obj[i] === Obj.Depot && this.fleet.some((v) => v.inDepotId === w.objData[i])) return no('Há veículos dentro da garagem');
    if (w.road[i]) {
      const b = w.obj[i] === Obj.BridgeHead ? w.bridges[w.objData[i]] : undefined;
      const tiles = b ? structureTiles(b, structureSpan(b)) : [{ x, y }];
      if (this.fleet.some((v) => v.owner !== w.player && v.inDepotId < 0 && tiles.some((t) => t.x === v.x && t.y === v.y))) return no('Há um veículo de outra companhia passando aqui');
    }
    return { ...c, cost: buildPrice(w.settings, c.cost) };
  }

  // ------------------------------------------------------------ comandos

  /** Cumpre o comando de uma companhia. Falha igual em todo lugar: quem recebe a mesma ordem no mesmo passo chega ao mesmo resultado. */
  apply(cmd: Command, by: number): Outcome {
    const w = this.world;
    const me = w.player;
    if (!this.company(by)) return refused('Companhia desconhecida');
    w.player = by;
    try {
      const out = this.run(cmd);
      if (out.map) {
        for (const t of this.trains) if (t.owner === by) t.replan(w);
        this.eco.invalidate();
      }
      return out;
    } finally {
      w.player = me;
    }
  }

  /** Cumpre um comando do histórico, de jogador ou do servidor. Um erro no meio dele acontece igual em todo lugar, então não separa ninguém. */
  obey(cmd: Command | SystemCommand, by: number, onError?: (err: unknown) => void): Outcome | null {
    try {
      return cmd.type === 'join' || cmd.type === 'settings' || cmd.type === 'sync' ? this.system(cmd) : this.apply(cmd, by);
    } catch (err) {
      onError?.(err);
      return null;
    }
  }

  /** Cumpre o que só o servidor manda. */
  system(cmd: SystemCommand): Outcome {
    const w = this.world;
    switch (cmd.type) {
      case 'join': {
        const id = w.companies.length + 1;
        w.companies.push(newCompany(id, cleanName(cmd.name) || `Companhia ${id}`, freeColor(w.companies, cmd.color), w.settings.money));
        return done({ id });
      }
      case 'settings':
        Object.assign(w.settings, cmd.patch);
        return done();
      case 'sync':
        w.rev++;
        for (const t of this.trains) t.asks = null;
        this.eco.invalidate();
        return done();
    }
  }

  private mine(key: string | undefined): Orderable | undefined {
    const v = this.find(key);
    return v?.owner === this.world.player ? v : undefined;
  }

  private cutTree(x: number, y: number) {
    const w = this.world;
    if (w.obj[w.idx(x, y)] !== Obj.Trees) return;
    const t = townZone(w, x, y);
    if (t) adjustRating(w, t, w.player, RATING_TREE_DOWN);
  }

  /** Cobra de quem está construindo (`cost` negativo = devolve). */
  private pay(cost: number, why: Entry) {
    book(this.company(this.world.player)!, why, -cost);
  }

  /** Uma obra só: confere, cobra e constrói. */
  private build(c: Check, at: { x: number; y: number }, make: () => Partial<Outcome> | void): Outcome {
    const w = this.world;
    if (!c.ok) return refused(c.reason ?? 'Não dá para construir aqui');
    if (c.noop) return done({ ok: false });
    const cost = buildPrice(w.settings, c.cost);
    if (w.money < cost) return refused(POOR);
    this.pay(cost, 'works');
    return done({ spent: cost, at, map: true, ...(make() ?? {}) });
  }

  /** Um arrasto: faz o que der, quadro a quadro, até o dinheiro acabar. */
  private buildEach<T extends { x: number; y: number }>(list: readonly T[], check: (p: T) => Check, make: (p: T) => void): Outcome {
    const w = this.world;
    const out: Outcome = { ok: false, spent: 0, map: false };
    for (const p of list) {
      const c = check(p);
      if (!c.ok) {
        out.error ??= c.reason;
        continue;
      }
      if (c.noop) continue;
      const cost = buildPrice(w.settings, c.cost);
      if (w.money < cost) {
        out.error = POOR;
        break;
      }
      this.pay(cost, 'works');
      out.spent += cost;
      this.cutTree(p.x, p.y);
      make(p);
      out.at = { x: p.x, y: p.y };
      out.ok = out.map = true;
    }
    return out;
  }

  private run(cmd: Command): Outcome {
    const w = this.world;
    for (const [k, v] of Object.entries(cmd)) if (/^(x[01]?|y[01]?|[se][xy])$/.test(k) && !(v >= 0 && v < w.size)) return refused('Fora do mapa');
    switch (cmd.type) {
      case 'track':
        return this.buildEach(cmd.pieces, (p) => checkTrack(w, p.x, p.y, p.piece), (p) => applyTrack(w, p.x, p.y, p.piece));

      case 'road':
        return this.buildEach(cmd.pieces, (p) => checkRoad(w, p.x, p.y, p.add), (p) => applyRoad(w, p.x, p.y, p.add));

      case 'signal': {
        const p = planSignals(w, cmd.sx, cmd.sy, cmd.ex, cmd.ey, cmd.kind, cmd.every, cmd.lanes);
        const same = !p.spots.some((s) => s.was !== s.now);
        return this.build({ ok: !p.reason, cost: p.cost, reason: p.reason, noop: same }, { x: Math.floor(cmd.ex), y: Math.floor(cmd.ey) }, () => applySignals(w, p));
      }

      case 'bridge': {
        const p = planBridge(w, cmd.x0, cmd.y0, cmd.x1, cmd.y1, cmd.kind);
        return this.build(p, { x: p.x0, y: p.y0 }, () => ({ id: buildBridge(w, p, cmd.kind) }));
      }

      case 'tunnel': {
        if (!w.inside(cmd.x, cmd.y)) return refused('Fora do mapa');
        const p = planTunnel(w, cmd.x, cmd.y);
        return this.build(p, { x: p.x0, y: p.y0 }, () => ({ id: buildTunnel(w, p) }));
      }

      case 'waypoint':
        return this.build(checkWaypoint(w, cmd.x, cmd.y), cmd, () => ({ id: buildWaypoint(w, cmd.x, cmd.y) }));

      case 'station':
        return this.buildStation(cmd.tiles, cmd.axis);

      case 'railDepot': {
        const links = railLinks(w, cmd.x, cmd.y, cmd.dir);
        const out = this.build(checkRailDepot(w, cmd.x, cmd.y, cmd.dir), cmd, () => {
          this.cutTree(cmd.x, cmd.y);
          return { id: buildRailDepot(w, cmd.x, cmd.y, cmd.dir) };
        });
        // liga o portão aos trilhos da frente; se faltar dinheiro, o depósito fica pronto sem a ligação
        if (out.ok) out.spent += this.buildEach(links, (p) => checkTrack(w, p.x, p.y, p.piece), (p) => applyTrack(w, p.x, p.y, p.piece)).spent;
        return out;
      }

      case 'garage':
        return this.build(checkDepot(w, cmd.x, cmd.y, cmd.dir), cmd, () => {
          this.cutTree(cmd.x, cmd.y);
          return { id: buildDepot(w, cmd.x, cmd.y, cmd.dir) };
        });

      case 'roadStop':
        return this.build(checkRoadStop(w, cmd.x, cmd.y), cmd, () => ({ id: buildRoadStop(w, cmd.x, cmd.y, cmd.kind) }));

      case 'terra': {
        const p = planTerra(w, cmd.mode, cmd.sx, cmd.sy, cmd.ex, cmd.ey);
        return this.build({ ok: p.ok, cost: p.cost, reason: p.reason, noop: !p.tiles.size }, { x: Math.floor(cmd.ex), y: Math.floor(cmd.ey) }, () => applyTerra(w, p));
      }

      case 'demolish':
        return this.demolish(cmd);

      case 'rename': {
        const v = this.mine(cmd.key);
        if (!v) return refused('Este veículo não é seu');
        v.name = cleanName(cmd.name) || `${v instanceof Train ? 'Trem' : ROAD_VEHICLE_SPEC[v.type].label} ${v.id}`;
        return done({ key: cmd.key, name: v.name });
      }

      case 'orders':
        return this.editOrders(cmd.key, cmd.action);

      case 'call':
        return this.call(cmd.key);

      case 'assemble':
        return this.assemble(cmd);

      case 'buyRoad': {
        const d = w.depots[cmd.depot];
        if (!d || d.removed || d.owner !== w.player) return refused('Esta garagem não é sua');
        if (this.fleet.filter((v) => v.owner === w.player).length >= w.settings.maxRoad) return refused('Limite de veículos', `Neste mundo cada companhia tem no máximo ${w.settings.maxRoad} ônibus e caminhões.`);
        const cost = roadPrice(w.settings, cmd.cargo);
        if (w.money < cost) return refused(POOR);
        this.pay(cost, 'bought');
        const id = this.nextRoadId++;
        const spec = ROAD_VEHICLE_SPEC[cmd.cargo];
        const v = new CompanyVehicle(id, `${spec.label} ${id}`, cmd.cargo, w.player, d.id, d.x, d.y, d.dir, spec.reliability, this.day);
        const like = this.mine(cmd.twin);
        this.fleet.push(v);
        if (like instanceof CompanyVehicle && like.stopKind === v.stopKind) {
          v.name = like.name;
          editOrders(w, this.fleet, v, { type: 'copy', from: like }, this.day);
        }
        return done({ spent: cost, at: { x: d.x, y: d.y }, key: `r${id}`, name: v.name });
      }

      case 'stop': {
        const v = this.mine(cmd.key);
        if (!v || v.state === 'crashed') return refused('Este veículo não é seu');
        // sem rota, um ônibus ou caminhão só daria a volta no quarteirão
        if (!cmd.on && v instanceof CompanyVehicle && v.inDepotId >= 0 && !v.orders.length) return refused('Falta a rota', 'Diga primeiro por onde ele passa.');
        v.stopped = cmd.on;
        if (!cmd.on && v instanceof Train && v.inDepot) v.replan(w);
        return done({ key: cmd.key });
      }

      case 'reverse': {
        const t = this.mine(cmd.key);
        if (!(t instanceof Train)) return refused('Este trem não é seu');
        if (t.inDepot || t.state === 'service' || t.state === 'crashed') return done({ ok: false });
        if (t.state === 'load') t.departed(this.day);
        t.speed = 0;
        t.state = 'turn';
        t.timer = 0.6;
        t.leftStation = true;
        return done({ key: cmd.key });
      }

      case 'service': {
        const v = this.mine(cmd.key);
        if (!v) return refused('Este veículo não é seu');
        if (v instanceof Train) {
          v.lastService = -1e9;
          v.lastDay = -1;
        } else if (!v.sendToDepot(w)) return refused('Sem garagem', 'Nenhuma garagem alcançável por estrada.');
        return done({ key: cmd.key, name: v.name });
      }

      case 'sell':
        return this.sell(cmd.key);

      case 'campaign':
      case 'fund': {
        const t0 = w.towns[cmd.town];
        if (!t0) return refused('Cidade desconhecida');
        const cost = cmd.type === 'fund' ? FUND_BUILDINGS_COST : AD_CAMPAIGN_COST;
        if (w.money < cost) return refused(POOR);
        const t = initTown(t0);
        this.pay(cost, 'town');
        if (cmd.type === 'fund') {
          t.funded = FUND_DAYS;
          t.growIn = Math.min(t.growIn, 3);
        }
        adjustRating(w, t, w.player, cmd.type === 'fund' ? FUND_RATING : AD_CAMPAIGN_RATING);
        return done({ spent: cost, at: { x: t.x, y: t.y }, id: t.id, name: t.name });
      }

      case 'company': {
        const c = this.company(w.player)!;
        const { color } = cmd;
        if (color !== undefined && color !== c.color) {
          if (!COMPANY_COLORS.some((k) => k.hex === color)) return refused('Cor desconhecida');
          if (w.companies.some((o) => o !== c && o.color === color)) return refused('Esta cor já é de outra companhia');
          c.color = color;
        }
        if (cmd.name !== undefined) c.name = cleanName(cmd.name) || c.name;
        return done({ id: c.id, name: c.name });
      }
    }
  }

  private buildStation(tiles: readonly { x: number; y: number }[], axis: 0 | 1): Outcome {
    const w = this.world;
    const ok: { x: number; y: number }[] = [];
    let error: string | undefined;
    let total = 0;
    for (const t of tiles) {
      const c = checkStationTile(w, t.x, t.y, axis);
      if (!c.ok) {
        error ??= c.reason;
        continue;
      }
      if (c.noop || ok.some((o) => o.x === t.x && o.y === t.y)) continue;
      const cost = buildPrice(w.settings, c.cost);
      if (w.money < total + cost) {
        error = POOR;
        break;
      }
      total += cost;
      ok.push(t);
    }
    if (!ok.length) return error ? refused(error) : done({ ok: false });
    if (ok.some((t) => Math.max(Math.abs(t.x - ok[0].x), Math.abs(t.y - ok[0].y)) >= STATION_DRAG)) return refused('Estação grande demais');
    for (const t of ok) this.cutTree(t.x, t.y);
    const id = buildStation(w, ok, axis);
    this.pay(total, 'works');
    return done({ error, spent: total, at: ok[ok.length - 1], id, name: w.stations[id].name, map: true });
  }

  /** Área do arrasto do demolidor, no máximo 15 × 15 a partir do canto de cima. */
  static demolishTiles(w: World, a: { x0: number; y0: number; x1: number; y1: number }) {
    const out: { x: number; y: number }[] = [];
    const x0 = Math.min(a.x0, a.x1);
    const y0 = Math.min(a.y0, a.y1);
    for (let y = y0; y <= Math.min(Math.max(a.y0, a.y1), y0 + 14); y++) {
      for (let x = x0; x <= Math.min(Math.max(a.x0, a.x1), x0 + 14); x++) if (w.inside(x, y)) out.push({ x, y });
    }
    return out;
  }

  private demolish(area: { x0: number; y0: number; x1: number; y1: number }): Outcome {
    const w = this.world;
    const out: Outcome = { ok: false, spent: 0, map: false };
    for (const t of Game.demolishTiles(w, area)) {
      // o preço daqui já é o do mundo
      const c = this.demolishCheck(t.x, t.y);
      if (!c.ok) {
        out.error ??= c.reason;
        continue;
      }
      if (c.noop) continue;
      if (w.money < c.cost) {
        out.error = POOR;
        break;
      }
      this.pay(c.cost, 'works');
      out.spent += c.cost;
      const i = w.idx(t.x, t.y);
      if (w.obj[i] === Obj.House) {
        const zone = townZone(w, t.x, t.y);
        if (zone) adjustRating(w, zone, w.player, RATING_HOUSE_DOWN);
      }
      this.cutTree(t.x, t.y);
      demolish(w, t.x, t.y);
      if (!w.road[i]) this.cars = this.cars.filter((car) => car.x !== t.x || car.y !== t.y);
      out.at = t;
      out.ok = out.map = true;
    }
    return out;
  }

  /** A edição pedida, já com o veículo de onde se copia; o motivo, se ela não vale para este. */
  private orderAction(v: Orderable, a: OrderCommand): OrderAction | string {
    const w = this.world;
    if (a.type === 'share' || a.type === 'copy') {
      const from = this.mine(a.from);
      const alike = from && (from instanceof Train ? v instanceof Train : v instanceof CompanyVehicle && v.stopKind === from.stopKind);
      return alike ? { type: a.type, from } : 'Este veículo não serve de modelo';
    }
    if (a.type === 'add') {
      if (v.orders.length >= MAX_ORDERS) return 'Lista de ordens cheia';
      const train = v instanceof Train;
      const own = (x: number, y: number) => w.ownsRail(w.idx(x, y));
      if (a.kind === 'station') {
        const st = w.stations[a.target];
        if (!st || st.removed) return 'Esta parada não existe mais';
        if (st.owner !== w.player) return 'Esta parada é de outra companhia';
      } else if (a.kind === 'waypoint') {
        const p = w.waypoints[a.target];
        if (!train || !p || p.removed || !own(p.x, p.y)) return 'Este ponto não serve para ele';
      } else if (train) {
        const d = w.railDepots[a.target];
        if (!d || d.removed || !own(d.x, d.y)) return 'Este depósito não é seu';
      } else if (w.depots[a.target]?.owner !== w.player || w.depots[a.target].removed) return 'Esta garagem não é sua';
      return a;
    }
    if (a.type === 'addJump' && v.orders.length >= MAX_ORDERS) return 'Lista de ordens cheia';
    if (a.type === 'set') {
      const o = v.orders[a.i];
      // só um salto aponta para outra ordem da lista; o destino de uma parada não muda
      if (a.patch.target !== undefined && (o?.kind !== 'jump' || a.patch.target >= v.orders.length)) return 'Ordem inválida';
      const { wait, ...patch } = a.patch;
      return { ...a, patch: wait === undefined ? patch : { ...patch, wait: wait ?? undefined } };
    }
    return a;
  }

  private editOrders(key: string, a: OrderCommand): Outcome {
    const v = this.mine(key);
    if (!v) return refused('Este veículo não é seu');
    const act = this.orderAction(v, a);
    if (typeof act === 'string') return refused(act);
    if (editOrders(this.world, [...this.trains, ...this.fleet], v, act, this.day)) return done({ key });
    return a.type === 'add' ? refused('Ordem repetida', 'Esse destino já é o último da lista.') : done({ ok: false });
  }

  private call(key: string): Outcome {
    const w = this.world;
    const v = this.mine(key);
    if (!v || v.state === 'crashed') return refused('Este veículo não é seu');
    if (v instanceof Train) {
      if (v.inDepot && v.inDepotId >= 0) v.park();
      else if (v.toShop) v.leaveShop(w);
      else if (!v.goToShop(w)) return refused(`${v.name} não tem como chegar a uma oficina`, 'Construa um depósito (6) ligado a esta linha.');
    } else if (v.inDepotId >= 0) {
      // no meio da revisão: fica, em vez de sair assim que ela acabar
      if (v.timer > 0) v.stopped = true;
    } else if (v.toGarage) v.leaveGarage();
    else if (!v.goToGarage(w)) return refused(`${v.name} não tem como chegar a uma garagem`, 'Construa uma garagem (9) ligada a estas ruas.');
    return done({ key, name: v.name });
  }

  private assemble(cmd: Extract<Command, { type: 'assemble' }>): Outcome {
    const w = this.world;
    const { settings } = w;
    const d = w.railDepots[cmd.depot];
    if (!d || d.removed || !w.ownsRail(w.idx(d.x, d.y))) return refused('Este depósito não é seu');
    const old = cmd.train ? this.mine(cmd.train) : undefined;
    if (cmd.train && !(old instanceof Train && old.inDepot && old.inDepotId === d.id && old.state !== 'crashed')) return refused('O trem não está mais neste depósito');
    const t0 = old instanceof Train ? old : null;
    const today = t0?.consist ?? [];
    const issue = assemblyIssue(cmd.pieces, settings.maxCars);
    if (issue) return refused(issue);
    const own = cmd.pieces.flatMap((p) => (p.own === null ? [] : [p.own]));
    if (new Set(own).size !== own.length || cmd.pieces.some((p) => p.own !== null && today[p.own]?.spec !== p.spec)) return refused('O trem mudou enquanto você montava', 'Abra a oficina de novo.');
    if (!t0 && this.trains.filter((t) => t.owner === w.player).length >= settings.maxTrains) return refused('Limite de trens', `Neste mundo cada companhia tem no máximo ${settings.maxTrains} trens.`);
    const cost = assemblyCost(cmd.pieces, today.map((c) => ({ cargo: c.cargo, value: carValue(c, this.day) })), settings.trainCost);
    if (cost > 0 && cost > w.money) return refused(POOR);
    const cars = assemble(cmd.pieces, today, this.day, settings.trainCost);
    let t = t0;
    if (t) {
      t.park();
      t.recompose(w, cars);
    } else {
      t = trainInDepot(w, d.id, cars, this.nextTrainId++, this.day);
      this.trains.push(t);
      const like = this.mine(cmd.twin);
      if (like instanceof Train) {
        t.name = like.name;
        if (cmd.orders) editOrders(w, this.trains, t, { type: 'copy', from: like }, this.day);
      }
    }
    // tirar peças do trem devolve dinheiro
    this.pay(cost, cost < 0 ? 'sold' : 'bought');
    return done({ spent: cost, at: { x: d.x, y: d.y }, id: d.id, key: `t${t.id}`, name: t.name });
  }

  private sell(key: string): Outcome {
    const w = this.world;
    const v = this.mine(key);
    if (!v) return refused('Este veículo não é seu');
    let refund: number;
    if (v instanceof Train) {
      if (!v.inDepot || v.state === 'crashed') return refused('Só se vende trem dentro do depósito');
      releaseAll(w, v);
      refund = trainResale(v, this.day);
      this.trains = this.trains.filter((x) => x !== v);
    } else {
      if (v.inDepotId < 0) return refused('Só se vende veículo dentro da garagem');
      refund = roadResale(w.settings, v.type);
      this.fleet = this.fleet.filter((x) => x !== v);
    }
    this.pay(-refund, 'sold');
    this.events.gone?.(key);
    return done({ spent: -refund, key, name: v.name });
  }

  // ------------------------------------------------------------ o tempo passando

  private trafficIndex(): RoadTraffic {
    const w = this.world;
    const { slots, lists, taken } = this;
    for (const k of taken) slots[k] = 0;
    taken.length = 0;
    // os guardados entram: podem sair no meio do passo, e quem vem atrás precisa enxergá-los
    for (const group of [this.cars, this.fleet]) {
      for (const v of group) {
        const k = trafficKey(w, v.x, v.y, v.onBridge >= 0);
        if (!slots[k]) {
          // as listas do passo anterior servem de novo: eram centenas jogadas fora a cada passo
          slots[k] = taken.push(k);
          (lists[slots[k] - 1] ??= []).length = 0;
        }
        lists[slots[k] - 1].push(v);
      }
    }
    return this.traffic;
  }

  /** O que um veículo ganhou ou gastou. `paid` = de que cargas veio. */
  private earn(owner: number, amount: number, why: Entry, at?: { x: number; y: number }, paid?: CargoCount) {
    const c = this.company(owner);
    if (!c) return;
    book(c, why, amount);
    if (paid) bookCargo(c, amount, paid);
    if (at) this.events.money?.(owner, at.x, at.y, amount, paid ? 'income' : 'service');
  }

  /** O que um veículo gasta sai do saldo dele e do caixa do dono. */
  private charge(v: Orderable, cost: number, why: Entry, at?: { x: number; y: number }) {
    v.profit -= cost;
    v.costs += cost;
    this.earn(v.owner, -cost, why, at);
  }

  /** Conta à economia quem está carregando agora: é ela que dá a vez a quem chegou primeiro. */
  lineUp() {
    const { loaders } = this.eco;
    loaders.length = 0;
    for (const t of this.trains) if (t.state === 'load') loaders.push(t);
    for (const v of this.fleet) if (v.state === 'load') loaders.push(v);
  }

  /** Um passo da simulação: trens, trânsito, acidentes, economia e cidades. */
  step(dt = SIM_STEP) {
    const w = this.world;
    this.lineUp();
    for (const t of this.trains) {
      const ev = updateTrain(w, t, dt, this.rng, this.trains, this.eco);
      if (!ev || ev.income <= 0) continue;
      const tiles = w.stations[ev.stationId]?.tiles ?? [];
      this.earn(t.owner, ev.income, 'trains', tiles[Math.floor(tiles.length / 2)], ev.paid);
    }
    this.trainCrashes();
    w.closedCrossings = closedCrossings(w, this.trains);
    const traffic = this.trafficIndex();
    for (const c of this.cars) c.update(w, dt, this.rng, traffic);
    for (const v of this.fleet) {
      const ev = v.update(w, dt, this.rng, traffic, this.eco);
      if (ev && ev.income > 0) this.earn(v.owner, ev.income, 'road', w.stations[ev.stationId]?.tiles[0], { [v.hold.cargo]: 1 });
    }
    this.crossingCrashes();
    this.drainNotices();
    this.tick++;
    this.day += dt * DAYS_PER_SECOND;
    this.date += dt * DAYS_PER_SECOND * w.settings.calendar;
    this.eco.tick(this.day);
    const day = Math.floor(this.day);
    if (day === this.townDay) return;
    this.townDay = day;
    this.payRunning();
    if (this.townMonth >= 0 && Math.floor(day / 30) !== this.townMonth) {
      for (const c of w.companies) closeMonth(c);
      for (const v of [...this.trains, ...this.fleet]) {
        v.marks = [...v.marks, v.profit].slice(-YEAR);
        v.costMarks = [...v.costMarks, v.costs].slice(-YEAR);
      }
    }
    this.tickTowns();
  }

  /** O custo de mais um dia na rua ou na linha, no caixa de cada dono. */
  private payRunning() {
    for (const v of [...this.trains, ...this.fleet]) {
      if (v instanceof Train ? v.inDepot || v.state === 'crashed' : v.inDepotId >= 0) continue;
      this.charge(v, runningCost(this.world, v), v instanceof Train ? 'trainUpkeep' : 'roadUpkeep');
    }
  }

  private tickTowns() {
    const w = this.world;
    const month = Math.floor(this.townDay / 30);
    const newMonth = month !== this.townMonth;
    this.townMonth = month;
    for (const t0 of w.towns) {
      const t = initTown(t0);
      if (newMonth) this.townMonthly(t);
      if (t.funded > 0) t.funded--;
      if (w.settings.townGrowth <= 0) continue;
      // passou a ser melhor atendida: não espera o prazo antigo
      t.growIn = Math.min(t.growIn - 1, growthInterval(w, t) * 1.3);
      if (t.growIn > 0) continue;
      t.growIn = growthInterval(w, t) * this.rng.float(0.7, 1.3);
      if (growTown(w, t, this.rng) <= 0) continue;
      t.built++;
      recountPopulation(w, t);
      updateRadius(w, t);
      this.eco.invalidate();
      this.events.grew?.(t);
    }
  }

  /** Virada do mês: quem atende a cidade sobe no conceito dela; quem tem estação parada desce. */
  private townMonthly(t: TownX) {
    const w = this.world;
    const present = new Map<number, number>();
    t.served = 0;
    for (const st of w.stations) {
      if (st.removed || !st.tiles.length || st.townId !== t.id) continue;
      const active = Object.values(st.cargo ?? {}).some((g) => g.enabled && this.eco.day - g.lastVisit < 20);
      present.set(st.owner, (present.get(st.owner) ?? 0) + Number(active));
      if (active) t.served++;
    }
    t.gotLast = t.got;
    t.got = {};
    for (const c of w.companies) {
      const served = present.get(c.id);
      const off = RATING_START - ratingOf(t, c.id);
      if (served !== undefined) adjustRating(w, t, c.id, served ? Math.min(40, 12 * served) : -15);
      else if (off) adjustRating(w, t, c.id, Math.sign(off) * Math.min(8, Math.abs(off)));
    }
  }

  private trainCrashes() {
    const w = this.world;
    for (const c of resolveCollisions(w, this.trains)) this.events.crash?.(c);
    const gone = this.trains.filter((t) => t.state === 'crashed' && t.timer <= 0);
    if (!gone.length) return;
    this.trains = this.trains.filter((t) => !gone.includes(t));
    for (const t of gone) {
      releaseAll(w, t);
      this.events.gone?.(`t${t.id}`);
    }
  }

  private crossingCrashes() {
    for (const h of crossingHits(this.world, this.trains, [...this.cars, ...this.fleet])) {
      const v = h.vehicle;
      if (v instanceof CompanyVehicle) this.fleet = this.fleet.filter((c) => c !== v);
      else this.cars = this.cars.filter((c) => c !== v);
      this.events.crossing?.(h);
      if (v instanceof CompanyVehicle) this.events.gone?.(`r${v.id}`);
    }
  }

  /** Quebras e revisões que os veículos avisaram: aqui se cobra, e quem mostra é avisado. */
  private drainNotices() {
    const w = this.world;
    for (const v of [...this.trains, ...this.fleet]) {
      while (v.notices.length) {
        const n = v.notices.shift()!;
        if (n.kind === 'serviced') {
          const train = v instanceof Train;
          this.charge(v, servicePrice(w, train), 'service', (train ? w.railDepots : w.depots)[n.depot ?? -1]);
        } else this.events.notice?.(v, n);
      }
    }
  }

  // ------------------------------------------------------------ conferência

  /** Um número que resume o estado: servidor e jogadores comparam os seus de tempos em tempos. */
  hash() {
    const w = this.world;
    const f = new Float64Array(1);
    const u = new Uint32Array(f.buffer);
    let h = 0x811c9dc5;
    const add = (v: number) => {
      f[0] = v;
      h = Math.imul(h ^ u[0], 0x01000193);
      h = Math.imul(h ^ u[1], 0x01000193);
    };
    add(this.tick);
    add(this.rng.state);
    add(this.day);
    add(w.rev);
    for (const c of w.companies) add(c.money);
    for (const t of this.trains) for (const v of [t.id, t.head, t.speed, t.segs.length, t.cur, t.profit]) add(v);
    for (const v of this.fleet) for (const n of [v.id, v.x, v.y, v.t, v.vel, v.cur, v.profit]) add(n);
    for (const v of this.cars) for (const n of [v.x, v.y, v.t]) add(n);
    for (const t of w.towns) add(t.population);
    for (const i of w.industries) {
      for (const o of Object.values(i.out ?? {})) add(o.made + o.level);
      for (const n of Object.values(i.crew ?? {})) add(n);
    }
    return h >>> 0;
  }
}

/** Limite para mostrar (`null` = não há). */
export const limitOf = (n: number) => (n >= NO_LIMIT ? null : n);
