import { CARGO, makeHold, type CargoId, type Hold } from '../economy/cargo';
import type { Economy } from '../economy/Economy';
import type { Rng } from '../core/rng';
import { EDGE_DX, EDGE_DY, Obj, opposite } from '../world/types';
import type { World } from '../world/World';
import { MAY_BREAK } from './care';
import { nextOrder, resolveJumps, ttArrive, ttCanDepart, ttDepart, type CondContext, type LoadMode, type Order } from './orders';
import { OPEN_CARGO, type VehicleKind } from './vehicleKinds';
import { garagesInReach, roadNet, stopInReach } from './roadNet';
import { roadNeighbor, RoadVehicle, trafficKey, type RoadTraffic } from './RoadVehicle';

/** Tipo de veículo rodoviário: ônibus (passageiros) ou caminhão de uma carga. */
export type RoadCargo = 'bus' | Exclude<CargoId, 'pax' | 'mail'>;

interface RoadSpec {
  speed: number;
  label: string;
  cargo: CargoId;
  capacity: number;
  stop: 'bus' | 'truck';
  reliability: number;
}

const truck = (cargo: CargoId, what: string, capacity = 20): RoadSpec => ({ speed: 0.95, label: `Caminhão de ${what}`, cargo, capacity, stop: 'truck', reliability: 86 });

export const ROAD_VEHICLE_SPEC: Record<RoadCargo, RoadSpec> = {
  bus: { speed: 1.15, label: 'Ônibus', cargo: 'pax', capacity: 31, stop: 'bus', reliability: 88 },
  coal: truck('coal', 'carvão'),
  iron: truck('iron', 'minério'),
  stone: truck('stone', 'pedra'),
  oil: truck('oil', 'petróleo'),
  grain: truck('grain', 'grãos'),
  cattle: truck('cattle', 'gado', 16),
  wood: truck('wood', 'madeira'),
  cane: truck('cane', 'cana'),
  coffee: truck('coffee', 'café'),
  steel: truck('steel', 'aço', 18),
  goods: truck('goods', 'mercadorias', 15),
  food: truck('food', 'alimentos', 15),
  fuel: truck('fuel', 'combustível', 18),
  cement: truck('cement', 'cimento', 18),
  roast: truck('roast', 'café torrado', 16),
};

// manutenção (como os trens, um pouco mais frágeis)
export const ROAD_SERVICE_INTERVAL = 150;
const RELIABILITY_DECAY = 0.25;
const BREAKDOWN_TIME = 3.5;
const SERVICE_TIME = 2;

export interface RoadArrival {
  vehicle: CompanyVehicle;
  stationId: number;
  income: number;
}

export interface RoadNotice {
  kind: 'breakdown' | 'serviced' | 'parked';
  depot?: number;
}

function stopKindAt(w: World, i: number): 'bus' | 'truck' | null {
  if (w.obj[i] !== Obj.RoadStop) return null;
  return w.objData[i] & 1 ? 'truck' : 'bus';
}

/** Rascunho das buscas, reaproveitado: um mapa grande tem 170 mil tiles e cada veículo procura caminho em cada esquina. */
let visited = new Uint32Array(0);
let firstEdge = new Uint8Array(0);
let steps = new Uint32Array(0);
let search = 0;

/** Uma busca nova num mapa de tantos tiles: o número com que ela marca os que já viu, em `visited`. */
function newSearch(tiles: number) {
  if (visited.length !== tiles) {
    visited = new Uint32Array(tiles);
    firstEdge = new Uint8Array(tiles);
    steps = new Uint32Array(tiles);
    search = 0;
  }
  return ++search;
}

/** Por onde se sai de (x, y) pela borda e, contando a garagem `depot` (índice do tile, -1 = nenhuma). -1 = não há saída. */
function roadStep(w: World, x: number, y: number, e: number, depot: number) {
  const n = roadNeighbor(w, x, y, e);
  return n < 0 && depot >= 0 && w.roadLink(x, y, e, true) && w.idx(x + EDGE_DX[e], y + EDGE_DY[e]) === depot ? depot : n;
}

/**
 * Busca do caminho mais curto pela malha de ruas (atravessa pontes rodoviárias): a primeira borda a tomar a partir de (sx, sy) para chegar
 * a um tile onde `isTarget` é verdadeiro, e a distância até ele. Evita voltar por `from`, a não ser que seja o único jeito
 * (retorno). `depot` = índice do tile da garagem que pode ser usado como destino. null se não houver caminho.
 */
export function roadSearch(w: World, sx: number, sy: number, from: number, isTarget: (i: number) => boolean, depot = -1): { edge: number; dist: number } | null {
  const N = w.size;
  const s = w.idx(sx, sy);
  for (const allowBack of [false, true]) {
    const search = newSearch(N * N);
    visited[s] = search;
    // uma fila por distância: a ponte é um passo só da busca, mas pode ter dezenas de tiles
    const rings: (number[] | undefined)[] = [];
    const reach = (n: number, x: number, y: number, edge: number, before: number) => {
      if (n < 0) return;
      const dist = before + Math.abs((n % N) - x) + Math.abs(((n / N) | 0) - y);
      if (visited[n] === search && steps[n] <= dist) return;
      visited[n] = search;
      firstEdge[n] = edge;
      steps[n] = dist;
      (rings[dist] ??= []).push(n);
    };
    steps[s] = 0;
    for (let e = 0; e < 4; e++) if ((e !== from) !== allowBack) reach(roadStep(w, sx, sy, e, depot), sx, sy, e, 0);
    for (let d = 0; d < rings.length; d++) {
      for (const i of rings[d] ?? []) {
        // já se chegou aqui por um caminho mais curto
        if (steps[i] !== d) continue;
        if (isTarget(i)) return { edge: firstEdge[i], dist: d };
        if (i === depot) continue;
        const x = i % N;
        const y = (i / N) | 0;
        for (let e = 0; e < 4; e++) reach(roadStep(w, x, y, e, depot), x, y, firstEdge[i], d);
      }
      rings[d] = undefined;
    }
  }
  return null;
}

/** Só a borda a tomar (-1 = sem caminho). */
const roadRoute = (...args: Parameters<typeof roadSearch>) => roadSearch(...args)?.edge ?? -1;

/** Percorre a malha de ruas a partir de um tile (atravessando pontes), até `visit` devolver true. */
function roadFlood(w: World, sx: number, sy: number, visit: (i: number) => boolean | void) {
  const N = w.size;
  const search = newSearch(N * N);
  const s = w.idx(sx, sy);
  const q = [s];
  visited[s] = search;
  for (let k = 0; k < q.length; k++) {
    const i = q[k];
    if (visit(i) === true) return;
    const x = i % N;
    const y = (i / N) | 0;
    for (let e = 0; e < 4; e++) {
      const n = roadNeighbor(w, x, y, e);
      if (n < 0 || visited[n] === search) continue;
      visited[n] = search;
      q.push(n);
    }
  }
}

/** Pontos (de um tipo) alcançáveis por estrada a partir de um tile. `owner` = só os desta companhia. */
export function reachableStops(w: World, sx: number, sy: number, kind: 'bus' | 'truck', owner = 0): number[] {
  const out = new Set<number>();
  roadFlood(w, sx, sy, (i) => {
    if (stopKindAt(w, i) === kind && w.station[i] >= 0 && (!owner || w.stations[w.station[i]]?.owner === owner)) out.add(w.station[i]);
  });
  return [...out].sort((a, b) => a - b);
}

/** Garagens de uma companhia alcançáveis por estrada, da mais próxima para a mais distante (`first` = só a primeira). */
function reachableDepots(w: World, sx: number, sy: number, owner: number, first = false): number[] {
  const out: number[] = [];
  roadFlood(w, sx, sy, (i) => {
    const x = i % w.size;
    const y = (i / w.size) | 0;
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (!w.inside(nx, ny)) continue;
      const ni = w.idx(nx, ny);
      if (w.obj[ni] !== Obj.Depot || !w.roadLink(x, y, e, true)) continue;
      const id = w.objData[ni];
      if (w.depots[id]?.owner === owner && !w.depots[id].removed && !out.includes(id)) out.push(id);
    }
    return first && out.length > 0;
  });
  return out;
}

/** Quem está no caminho certo: a malha em que ele foi achado, para onde, e em que tile e por que borda se entra a seguir. */
const onWay = new WeakMap<CompanyVehicle, { version: number; goal: number; at: number; from: number }>();

/**
 * Ônibus/caminhão da companhia: nasce guardado na garagem e percorre os pontos das ordens, em ciclo.
 * Em cada ponto descarrega o que é aceito (e recebe por isso) e carrega o que estiver esperando.
 * Desgasta, pode quebrar e volta à garagem para a revisão.
 */
export class CompanyVehicle extends RoadVehicle {
  /** `service` = dentro da garagem: em revisão enquanto `timer` corre, depois guardado até alguém dar a partida */
  state: 'run' | 'load' | 'broken' | 'service' = 'service';
  timer = 0;
  profit = 0;
  /** `profit` em cada virada de mês (ver `earnings`) */
  marks: number[] = [];
  /** o que já gastou para rodar e em revisões; o que recebeu é `profit + costs` */
  costs = 0;
  /** `costs` em cada virada de mês (ver `expenses`) */
  costMarks: number[] = [];
  /** saldo que já tinha quando o jogo passou a anotar o gasto à parte (0 = foi comprado depois disso) */
  before = 0;
  /** ponto de destino (-1 nenhum) */
  target = -1;
  /** garagem de destino (revisão ou ordem), -1 nenhuma */
  depotTarget = -1;
  lastStop = -1;
  noRoute = false;
  /** ordens (vazia = fica na garagem; na rua, volta para ela) */
  orders: Order[] = [];
  cur = 0;
  /** parado pelo jogador */
  stopped = true;
  /** segundos sem sair do quadro por falta de passagem: numa cancela que não abre, ou no portão da garagem */
  stuckFor = 0;
  // ---- horário (timetable)
  autofill = false;
  lateness = 0;
  legStart = -1;
  arrivedAt = 0;
  // ---- manutenção
  reliability: number;
  maxReliability: number;
  lastService = 0;
  serviceInterval = ROAD_SERVICE_INTERVAL;
  breakdowns = 0;
  /** garagem escolhida para a revisão automática (-1 nenhuma) */
  serviceDepot = -1;
  /** garagem em que está guardado (-1 = na rua) */
  inDepotId: number;
  /** chamado para a garagem: ao entrar, fica parado lá dentro */
  toGarage = false;
  notices: RoadNotice[] = [];
  lastDay = -1;
  readonly hold: Hold;
  private loadTick = 0;
  private loadedLast = 0;
  loadMode: LoadMode = 'normal';
  private orderFull = false;

  constructor(
    id: number,
    public name: string,
    readonly type: RoadCargo,
    /** companhia dona */
    readonly owner: number,
    readonly depotId: number,
    x: number,
    y: number,
    dir: number,
    maxReliability = ROAD_VEHICLE_SPEC[type].reliability,
    day = 0,
  ) {
    super(id, type === 'bus' ? 'bus_co' : `truck_${type}`, x, y, dir, dir, ROAD_VEHICLE_SPEC[type].speed);
    this.t = 0.5;
    this.hidden = true;
    this.inDepotId = depotId;
    const spec = ROAD_VEHICLE_SPEC[type];
    this.hold = makeHold(spec.cargo, spec.capacity);
    this.maxReliability = maxReliability;
    this.reliability = maxReliability;
    this.lastService = day;
  }

  get look(): VehicleKind {
    const { cargo, amount } = this.hold;
    return this.type !== 'bus' && OPEN_CARGO.has(cargo) && amount < 1 ? `truck_${this.type}_e` : this.kind;
  }

  protected get goal() {
    return this.target;
  }

  protected get parkedAt() {
    return this.stopped ? -1 : this.state === 'load' ? this.lastStop : null;
  }

  get holds() {
    return [this.hold];
  }

  get berth() {
    return this.lastStop;
  }

  /** Está carregando e só parte cheio, por causa de uma ordem de carga completa? */
  get fills() {
    return this.state === 'load' && this.loadMode === 'full';
  }

  /** Esperando chegar mais carga para encher? */
  get waitingFull() {
    return this.fills && this.hold.amount < this.hold.capacity && this.timer <= 0 && this.loadedLast === 0;
  }

  get stopKind() {
    return ROAD_VEHICLE_SPEC[this.type].stop;
  }

  get cargoName() {
    return CARGO[this.hold.cargo].name;
  }

  /** Ordens mudaram: recalcula o destino. */
  replan() {
    this.target = -1;
    if (this.serviceDepot < 0) this.depotTarget = -1;
    this.noRoute = false;
    this.legStart = -1;
    if (this.state === 'load') this.readLoadMode();
  }

  /** Está parado no ponto da ordem atual? Falso quando o jogador escolheu outra ordem com ele já no ponto. */
  private get serving() {
    const o = this.order;
    return !!o && o.kind === 'station' && o.target === this.lastStop;
  }

  /** Como carregar aqui. Mudar a ordem durante a parada já vale nela, como no OpenTTD. */
  private readLoadMode() {
    const order = this.serving && !this.order!.via ? this.order! : null;
    this.loadMode = order?.load ?? 'normal';
    this.orderFull = order?.load === 'full';
  }

  get order(): Order | undefined {
    return this.orders.length ? this.orders[this.cur % this.orders.length] : undefined;
  }

  condCtx(day = this.lastDay): CondContext {
    return {
      loadPct: (this.hold.amount / this.hold.capacity) * 100,
      reliability: this.reliability,
      serviceDue: day - this.lastService >= this.serviceInterval,
    };
  }

  /** Garagem para onde ir daqui: de preferência a de origem, senão a mais perto (-1 = nenhuma alcançável). */
  private garageFrom(w: World) {
    const near = garagesInReach(w, this.x, this.y);
    const mine = (id: number) => w.depots[id]?.owner === this.owner && !w.depots[id].removed;
    if (near?.has(this.depotId) && mine(this.depotId)) return this.depotId;
    if (near && ![...near].some(mine)) return -1;
    const list = reachableDepots(w, this.x, this.y, this.owner, !!near);
    return list.includes(this.depotId) ? this.depotId : (list[0] ?? -1);
  }

  /** Dá para chegar daqui a esta garagem, e ela é desta companhia? */
  private reachesGarage(w: World, id: number) {
    const near = garagesInReach(w, this.x, this.y);
    return near ? near.has(id) && w.depots[id]?.owner === this.owner && !w.depots[id].removed : reachableDepots(w, this.x, this.y, this.owner).includes(id);
  }

  /**
   * A borda a tomar para chegar ao destino (-1 = não há caminho). `goal` = um número que o identifica. Quem já vinha pelo caminho
   * certo e só tem uma saída segue por ela: o caminho continua por ali enquanto nenhuma rua mudar, então não procura de novo.
   */
  private wayTo(w: World, goal: number, isTarget: (i: number) => boolean, depot = -1): number {
    const { version } = roadNet(w);
    const { x, y, from } = this;
    const was = onWay.get(this);
    let e = -1;
    if (was && was.version === version && was.goal === goal && was.from === from && was.at === w.idx(x, y)) {
      for (let k = 0, ways = 0; k < 4; k++) if (k !== from && roadStep(w, x, y, k, depot) >= 0) e = ways++ ? -1 : k;
    }
    if (e < 0) e = roadRoute(w, x, y, from, isTarget, depot);
    if (e >= 0) onWay.set(this, { version, goal, at: roadStep(w, x, y, e, depot), from: opposite(e) });
    return e;
  }

  private chooseTarget(w: World) {
    this.target = -1;
    if (this.toGarage && this.serviceDepot < 0) this.serviceDepot = this.garageFrom(w);
    this.depotTarget = this.serviceDepot;
    if (this.depotTarget >= 0) return;
    if (!this.orders.length) {
      this.depotTarget = this.garageFrom(w);
      this.noRoute = this.depotTarget < 0;
      return;
    }
    resolveJumps(this, this.condCtx());
    // vai para o ponto (ou garagem) da ordem atual — pula destinos demolidos
    for (let k = 0; k < this.orders.length; k++) {
      const o = this.orders[this.cur % this.orders.length];
      if (o.kind === 'depot') {
        const d = w.depots[o.target];
        if (d && !d.removed) {
          this.depotTarget = o.target;
          this.noRoute = !this.reachesGarage(w, o.target);
          return;
        }
      }
      const st = o.kind === 'station' ? w.stations[o.target] : undefined;
      if (st && !st.removed) {
        this.target = o.target;
        this.noRoute = !(stopInReach(w, this.x, this.y, this.stopKind, o.target) ?? reachableStops(w, this.x, this.y, this.stopKind).includes(o.target));
        return;
      }
      nextOrder(this, this.condCtx());
    }
    this.noRoute = true;
  }

  /** Só entra no tile de uma garagem se for o destino. */
  protected linkTo(w: World, e: number) {
    if (w.roadLink(this.x, this.y, e)) return true;
    if (this.depotTarget < 0) return false;
    const d = w.depots[this.depotTarget];
    return !!d && this.x + EDGE_DX[e] === d.x && this.y + EDGE_DY[e] === d.y && w.roadLink(this.x, this.y, e, true);
  }

  protected pickExit(w: World, rng: Rng): number {
    if (this.inDepotId >= 0) return this.from; // dentro da garagem: retorno
    // em cima da ponte só se segue em frente: a rua que passa embaixo também está neste tile, e ele descia por ela
    if (this.onBridge >= 0) return opposite(this.from);
    if ((this.target < 0 && this.depotTarget < 0) || w.stations[this.target]?.removed) this.chooseTarget(w);
    if (this.depotTarget >= 0) {
      const d = w.depots[this.depotTarget];
      if (d && !d.removed) {
        // acabou de entrar nela: quem cuida do resto é `entered`
        if (d.x === this.x && d.y === this.y) return this.from;
        const di = w.idx(d.x, d.y);
        const e = this.wayTo(w, -1 - di, (i) => i === di, di);
        if (e >= 0) return e;
      }
      // a garagem sumiu, ou a rua até ela: no próximo tile escolhe outra
      this.serviceDepot = -1;
      this.depotTarget = -1;
      this.noRoute = true;
    } else if (this.target >= 0) {
      const target = this.target;
      const here = w.idx(this.x, this.y);
      if (w.station[here] === target && w.obj[here] === Obj.RoadStop) {
        // já está no ponto de destino: atravessa reto (para no meio do tile)
        const straight = opposite(this.from);
        return w.roadLink(this.x, this.y, straight) ? straight : super.pickExit(w, rng);
      }
      const e = this.wayTo(w, target, (i) => w.station[i] === target && w.obj[i] === Obj.RoadStop);
      if (e >= 0) return e;
      this.target = -1;
    }
    return super.pickExit(w, rng);
  }

  /** Entrou no tile da garagem de destino: revisão. */
  protected entered(w: World) {
    if (this.depotTarget < 0) return;
    const d = w.depots[this.depotTarget];
    if (!d || d.x !== this.x || d.y !== this.y) return;
    this.inDepotId = d.id;
    this.state = 'service';
    this.timer = SERVICE_TIME;
    this.hidden = true;
    this.vel = 0;
    const day = this.lastDay;
    const o = this.order;
    if (o && o.kind === 'depot' && o.target === d.id) {
      ttArrive(this, day);
      ttDepart(this, day);
      nextOrder(this, this.condCtx());
    }
    this.serviceDepot = -1;
    this.depotTarget = -1;
    this.reliability = this.maxReliability;
    this.lastService = day;
    this.notices.push({ kind: 'serviced', depot: d.id });
    if (this.toGarage || !this.orders.length) {
      this.toGarage = false;
      this.stopped = true;
      this.notices.push({ kind: 'parked', depot: d.id });
    }
  }

  /** Uma vez por dia: desgaste, quebras e revisão automática. */
  daily(w: World, day: number, rng: Rng) {
    if (this.state === 'service') return;
    this.reliability = Math.max(10, this.reliability - RELIABILITY_DECAY * w.settings.roadWear);
    // na contramão não quebra: ficaria no caminho de quem vem
    if (this.state === 'run' && this.vel > 0.2 && this.laneShift < 0.5 && this.reliability < MAY_BREAK) {
      const p = ((MAY_BREAK - this.reliability) / MAY_BREAK) ** 2 * 0.09;
      if (rng.chance(p)) {
        this.state = 'broken';
        this.timer = BREAKDOWN_TIME;
        this.vel = 0;
        this.breakdowns++;
        this.notices.push({ kind: 'breakdown' });
        return;
      }
    }
    if (this.serviceDepot < 0 && this.depotTarget < 0 && day - this.lastService >= this.serviceInterval) {
      this.sendToDepot(w);
    }
  }

  /** Passou da hora da revisão e nenhuma garagem da companhia está ao alcance. Só olha: é para a tela avisar. */
  lacksService(w: World, day: number): boolean {
    if (this.state === 'service' || this.depotTarget >= 0) return false;
    return this.reliability < MAY_BREAK && day - this.lastService >= this.serviceInterval && this.garageFrom(w) < 0;
  }

  /** Vai para a revisão na garagem. Devolve false, e nada muda, se não alcança nenhuma. */
  sendToDepot(w: World) {
    const best = this.garageFrom(w);
    if (best < 0) return false;
    this.serviceDepot = best;
    this.depotTarget = best;
    this.target = -1;
    this.noRoute = false;
    return true;
  }

  /** Larga o que está fazendo e vai para a garagem, onde fica guardado. */
  goToGarage(w: World) {
    if (!this.sendToDepot(w)) return false;
    this.toGarage = true;
    this.stopped = false;
    this.legStart = -1;
    if (this.state === 'load') this.state = 'run';
    return true;
  }

  /** Desiste da garagem e volta para as ordens. */
  leaveGarage() {
    this.toGarage = false;
    this.serviceDepot = -1;
    this.replan();
  }

  /** O portão está livre? Quem sai junto com outros espera a vez, para não andarem um dentro do outro. */
  private gateClear(w: World, x: number, y: number, dir: number, traffic: RoadTraffic) {
    const leaving = traffic.at(trafficKey(w, x, y, false)) ?? [];
    const outside = traffic.at(trafficKey(w, x + EDGE_DX[dir], y + EDGE_DY[dir], false)) ?? [];
    return !leaving.some((o) => o !== this && !o.hidden) && !outside.some((o) => !o.hidden && o.from === opposite(dir) && o.t < 0.6);
  }

  update(w: World, dt: number, rng: Rng, traffic: RoadTraffic, eco?: Economy): RoadArrival | null {
    const day = eco?.day ?? 0;
    const di = Math.floor(day);
    if (di !== this.lastDay) {
      this.lastDay = di;
      this.daily(w, day, rng);
    }
    this.stuckFor += dt;
    if (this.stopped || this.state === 'load' || (this.state === 'service' && this.timer > 0)) this.stuckFor = 0;
    if (this.state === 'broken') {
      this.timer -= dt;
      if (this.timer <= 0) this.state = 'run';
      return null;
    }
    if (this.state === 'service') {
      this.timer -= dt;
      if (this.timer > 0) return null;
      if (this.stopped) {
        // guardado não se desgasta: a próxima revisão conta a partir da saída
        this.lastService = day;
        return null;
      }
      // sai da garagem pelo portão
      const d = w.depots[this.inDepotId];
      if (d && !this.gateClear(w, d.x, d.y, d.dir, traffic)) return null;
      this.inDepotId = -1;
      this.hidden = false;
      this.state = 'run';
      if (d) {
        this.from = d.dir;
        this.to = d.dir;
        this.t = 0.5;
        this.build();
      }
      this.chooseTarget(w);
      return null;
    }
    if (this.state === 'load') {
      if (!this.loadStep(w, dt, day, eco) || this.stopped) return null;
      this.state = 'run';
      if (this.serving) {
        ttDepart(this, day);
        nextOrder(this, this.condCtx());
      } else this.legStart = -1;
      this.chooseTarget(w);
      return null;
    }
    if (this.stopped) {
      this.vel = 0;
      return null;
    }
    const { x, y } = this;
    const i = w.idx(x, y);
    const atStop = this.target >= 0 && this.t < 0.5 && this.onBridge < 0 && w.obj[i] === Obj.RoadStop && w.station[i] === this.target;
    const there = this.drive(w, dt * w.settings.roadSpeed, rng, traffic, atStop ? 0.5 : Infinity);
    if (this.x !== x || this.y !== y) this.stuckFor = 0;
    return there ? this.arrive(w, eco) : null;
  }

  /** Carrega aos poucos; retorna true quando já pode partir. */
  private loadStep(w: World, dt: number, day: number, eco?: Economy) {
    // o jogador mandou seguir para outra ordem: vai com o que tem
    if (this.orders.length && !this.serving) return true;
    this.timer -= dt;
    if (eco && this.loadMode !== 'none') {
      this.loadTick -= dt;
      if (this.loadTick <= 0) {
        this.loadTick = 0.25;
        this.loadedLast = eco.load(this, 6);
      }
    }
    if (this.timer > 0) return false;
    if (this.loadMode !== 'none' && this.hold.amount < this.hold.capacity) {
      if (this.loadedLast > 0) return false;
      // carga completa: espera (ordem explícita espera sempre)
      const st = w.stations[this.lastStop];
      if (this.loadMode === 'full' && (this.orderFull || (eco && st && eco.supplies(st, this.hold.cargo)))) return false;
    }
    return !this.orders.length || ttCanDepart(this, day);
  }

  private arrive(w: World, eco?: Economy): RoadArrival | null {
    const sid = this.target;
    const st = w.stations[sid];
    const o = this.orders.length ? this.orders[this.cur % this.orders.length] : null;
    const order = o && o.kind === 'station' && o.target === sid ? o : null;
    const day = eco?.day ?? 0;
    if (order?.via) {
      // "passar por": segue sem parar
      ttArrive(this, day);
      ttDepart(this, day);
      nextOrder(this, this.condCtx());
      this.chooseTarget(w);
      return null;
    }
    if (order) ttArrive(this, day);
    let income = 0;
    if (eco && st) {
      if (order?.unload !== 'none') income = Math.round(eco.unload([this.hold], sid, order?.unload === 'unload').income * w.settings.roadIncome);
      eco.visit(st, [this.hold.cargo], this.speed * 40, this.reliability);
    }
    this.profit += income;
    this.lastStop = sid;
    this.arrivedAt = day;
    this.readLoadMode();
    this.state = 'load';
    this.vel = 0;
    this.timer = 1.2;
    this.loadTick = 0.3;
    this.loadedLast = 1;
    this.target = -1;
    return { vehicle: this, stationId: sid, income };
  }
}
