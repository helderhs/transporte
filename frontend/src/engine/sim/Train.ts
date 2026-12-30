import type { Rng } from '../core/rng';
import { type CargoId, type Hold } from '../economy/cargo';
import type { Economy } from '../economy/Economy';
import { curveAt, segCurve, type TrackCurve } from '../rail/curve';
import { depotChain, goalTest, isHiddenLayer, isInwardDepotSeg, nextSegs, segPoint, trackZ, type Goal } from '../rail/graph';
import { findRoute, routeLength, sameSeg } from '../rail/route';
import { bit, LAYER_DEPOT, LAYER_GROUND, type Seg } from '../rail/track';
import { EDGE_DX, EDGE_DY, EDGE_MID, Obj } from '../world/types';
import type { World } from '../world/World';
import { CAR_SPECS, CARGO_WEIGHT, carSprite, type Car, type CarSpec, type CarSpecId } from './catalog';
import { nextOrder, resolveJumps, ttArrive, ttCanDepart, ttDepart, type CondContext, type LoadMode, type Order } from './orders';
import { releaseAhead, releaseSeg, reservePath } from './pbs';
import { isPathSignal, segKey, SIG_COMBO, SIG_ENTRY, signalAgainst, signalFacing, signalRed, signalTypeOf } from './signals';

export type { LoadMode, Order, UnloadMode } from './orders';

export const CAR_LEN = 0.5;
export const CAR_SPACING = 0.54;
const lengthOf = (cars: number) => cars * CAR_SPACING - (CAR_SPACING - CAR_LEN);
/** distância do centro do veículo até cada truque (par de rodas) */
const BOGIE = 0.17;
/** segundos para a locomotiva trocar de ponta quando o trem inverte */
const SWAP_TIME = 0.9;
/** 0–1 com começo e fim suaves */
const ease = (t: number) => {
  const k = Math.max(0, Math.min(1, t));
  return k * k * (3 - 2 * k);
};
const DECEL = 1.4;
const LOOKAHEAD = 4.5;
/** 1 tile/s ≈ 40 km/h na interface */
export const KMH_PER_TILE = 40;

// física (aceleração "realista" simplificada do OpenTTD): força = potência / velocidade
const K_POWER = 0.08;
const V_MIN = 0.5;
const ROLL = 0.02;
const AIR = 0.012;
const GRAV = 0.45;
const MAX_ACCEL = 1;
/** nunca para de vez numa subida: rasteja */
const CRAWL = 0.15;

// curvas: limites em tiles/s
const CURVE_45 = 2.4;
const CURVE_TIGHT = 1.5;
const CURVE_90 = 0.9;

// manutenção (valores inspirados no OpenTTD)
export const DEFAULT_SERVICE_INTERVAL = 150; // dias
const RELIABILITY_DECAY = 0.2; // % por dia
const BREAKDOWN_TIME = 4.5; // s
const SERVICE_TIME = 2.5; // s
/** distância máxima (tiles de trilho) para procurar depósito na manutenção automática */
const SERVICE_SEARCH = 140;
/** tempo que os destroços ficam nos trilhos */
export const CRASH_TIME = 9;

export type TrainState = 'run' | 'load' | 'turn' | 'service' | 'broken' | 'crashed';

/** unidades embarcadas por vagão a cada passo de carregamento (0,25 s) */
const LOAD_STEP = 6;
const MIN_DWELL = 1.2;

export interface CarPose {
  kind: string;
  /** posição em coordenadas de tile (fracionária) */
  x: number;
  y: number;
  /** altura do trilho em níveis */
  z: number;
  dir: number;
  /** rumo exato do veículo (radianos, no plano do mapa) */
  yaw: number;
  layer: number;
  hidden: boolean;
  /** tamanho (0–1): a locomotiva some numa ponta e aparece na outra quando o trem inverte */
  scale: number;
}

export interface ArrivalEvent {
  train: Train;
  stationId: number;
  income: number;
  delivered: Partial<Record<CargoId, number>>;
}

export interface TrainNotice {
  /** `parked` = chegou à oficina, como o jogador pediu, e ficou parado lá dentro */
  kind: 'breakdown' | 'serviced' | 'parked';
  depot?: number;
}

export class Train {
  speed = 0;
  state: TrainState = 'run';
  /** quanto a locomotiva está puxando agora: 0 = parada ou freando, 1 = força total (para o som) */
  work = 0;
  timer = 0;
  /** segundos que faltam para a locomotiva terminar de trocar de ponta (estado `turn`) */
  swap = 0;
  /** quantos veículos, a partir da frente, trocaram de ponta na última inversão */
  swapped = 0;
  ahead: Seg[] = [];
  deadEnd = false;
  profit = 0;
  lastStationPos: { x: number; y: number } | null = null;
  smokeTimer = 0;
  /** segundos parado em sinal vermelho */
  waiting = 0;
  /** sem ordens: esperar até encher nas estações que fornecem a carga */
  fullLoad = false;
  /** lista de ordens (vazia = para em toda estação, como antes) */
  orders: Order[] = [];
  /** índice da ordem atual */
  cur = 0;
  /** caminho planejado até o destino atual */
  route: Seg[] = [];
  /** não achou caminho até o destino */
  lost = false;
  /** já saiu dos tiles da última estação (evita parar de novo na mesma plataforma) */
  leftStation = true;
  /** parado pelo jogador (botão iniciar/parar) */
  stopped = false;

  // ---- horário (timetable)
  autofill = false;
  lateness = 0;
  legStart = -1;
  arrivedAt = 0;

  // ---- sinais de caminho (PBS)
  /** trechos reservados por este trem */
  resv = new Set<number>();
  /** esperando num sinal de caminho sem caminho livre */
  pbsWait = false;
  /** segundos até tentar reservar de novo */
  pbsRetry = 0;

  // ---- manutenção
  /** confiabilidade atual (0–100 %); cai com o tempo, volta ao máximo na revisão */
  reliability: number;
  maxReliability: number;
  lastService = 0;
  serviceInterval = DEFAULT_SERVICE_INTERVAL;
  breakdowns = 0;
  /** depósito escolhido para a manutenção automática (-1 nenhum) */
  serviceDepot = -1;
  /** depósito onde o trem está (-1 = fora) */
  inDepotId = -1;
  /** o jogador chamou para a oficina: ao entrar num depósito, fica parado lá dentro */
  toShop = false;
  notices: TrainNotice[] = [];
  /** último dia (inteiro) processado por daily() */
  lastDay = -1;

  // ---- composição
  /** veículos do trem, da frente (0) para trás */
  consist: Car[];
  /** compartimentos de carga (um por vagão / automotriz) */
  holds: Hold[] = [];
  maxSpeed = 0;
  power = 0;
  private emptyWeight = 0;

  private loadTick = 0;
  private loadedLast = 0;
  private loadMode: LoadMode = 'normal';
  private orderFull = false;

  constructor(
    readonly id: number,
    public name: string,
    consist: Car[],
    /** trechos ocupados, do fim do trem (índice 0) até a frente */
    public segs: Seg[],
    /** distância da cabeça medida a partir do início de segs[0] */
    public head: number,
    public lastStation = -1,
    maxReliability?: number,
  ) {
    this.consist = consist;
    this.refreshConsist();
    this.maxReliability = maxReliability ?? this.leadEngine?.reliability ?? 90;
    this.reliability = this.maxReliability;
  }

  /** Recalcula dados derivados da composição (depois de comprar, vender ou reformar veículos). */
  refreshConsist() {
    const specs = this.consist.map((c) => CAR_SPECS[c.spec]);
    this.holds = this.consist.flatMap((c) => (c.hold ? [c.hold] : []));
    this.power = specs.reduce((s, c) => s + c.power, 0);
    this.emptyWeight = specs.reduce((s, c) => s + c.weight, 0);
    this.maxSpeed = this.power > 0 ? Math.min(...specs.map((c) => c.speed)) : 0;
  }

  get leadEngine(): CarSpec | undefined {
    for (const c of this.consist) {
      const s = CAR_SPECS[c.spec];
      if (s.type === 'engine') return s;
    }
    return undefined;
  }

  get hasEngine() {
    return this.power > 0;
  }

  /** Peso total (t), com a carga a bordo. */
  get mass() {
    let m = this.emptyWeight;
    for (const h of this.holds) m += h.amount * CARGO_WEIGHT[h.cargo];
    return Math.max(1, m);
  }

  /** Cargas que o trem leva (sem repetição). */
  get cargos(): CargoId[] {
    return [...new Set(this.holds.map((h) => h.cargo))];
  }

  /** Carga principal (a de maior capacidade) — para ícones e listas. */
  get mainCargo(): CargoId {
    const cap: Partial<Record<CargoId, number>> = {};
    for (const h of this.holds) cap[h.cargo] = (cap[h.cargo] ?? 0) + h.capacity;
    let best: CargoId = 'pax';
    let bv = -1;
    for (const [c, v] of Object.entries(cap)) {
      if (v! > bv) {
        bv = v!;
        best = c as CargoId;
      }
    }
    return best;
  }

  get load() {
    let a = 0;
    let cap = 0;
    for (const h of this.holds) {
      a += h.amount;
      cap += h.capacity;
    }
    return { amount: a, capacity: cap };
  }

  get isFull() {
    return this.holds.every((h) => h.amount >= h.capacity);
  }

  /** Ordem atual (undefined sem ordens). */
  get order(): Order | undefined {
    return this.orders.length ? this.orders[this.cur % this.orders.length] : undefined;
  }

  /** Destino atual: depósito de manutenção, ou a ordem atual. */
  get goal(): Goal | null {
    if (this.serviceDepot >= 0) return { kind: 'depot', id: this.serviceDepot };
    const o = this.order;
    if (!o || o.kind === 'jump') return null;
    return { kind: o.kind, id: o.target };
  }

  /** Valores para as ordens condicionais. */
  condCtx(day: number): CondContext {
    const l = this.load;
    return {
      loadPct: l.capacity ? (l.amount / l.capacity) * 100 : 0,
      reliability: this.reliability,
      serviceDue: day - this.lastService >= this.serviceInterval,
    };
  }

  /** Estação de destino (-1 se o destino não for uma estação). */
  get target() {
    const g = this.goal;
    return g?.kind === 'station' ? g.id : -1;
  }

  get depotTarget() {
    const g = this.goal;
    return g?.kind === 'depot' ? g.id : -1;
  }

  /** O trem inteiro está dentro de um galpão? */
  get inDepot() {
    return this.segs.every((s) => s.layer === LAYER_DEPOT);
  }

  /**
   * Esquece o planejamento (trilhos mudaram, ordens mudaram...). O trecho já reservado por um sinal
   * de caminho continua valendo (o trem já passou pelo sinal), se os trilhos ainda existirem.
   */
  replan(w?: World) {
    let keep = 0;
    if (w && this.resv.size) {
      while (keep < this.ahead.length) {
        const s = this.ahead[keep];
        if (!this.resv.has(segKey(w, s))) break;
        if (s.layer === LAYER_GROUND && !(w.track[w.idx(s.x, s.y)] & bit(s.piece))) break;
        keep++;
      }
    }
    this.ahead = this.ahead.slice(0, keep);
    if (w) {
      // libera o resto da reserva
      const ok = new Set([...this.segs, ...this.ahead].map((s) => segKey(w, s)));
      for (const k of [...this.resv]) {
        if (ok.has(k)) continue;
        if (w.reservations.get(k) === this.id) w.reservations.delete(k);
        this.resv.delete(k);
      }
    }
    this.route = [];
    this.deadEnd = false;
    this.lost = false;
    this.pbsWait = false;
  }

  /** Começa a parada numa estação: descarrega (pagamento) e prepara o carregamento. */
  arriveAt(eco: Economy, sid: number): ArrivalEvent {
    const st = eco.w.stations[sid];
    const o = this.orders.length ? this.orders[this.cur] : null;
    const order = o && o.kind === 'station' && o.target === sid ? o : null;
    const unload = order?.unload ?? 'normal';
    const res = unload === 'none' ? { income: 0, delivered: {} } : eco.unload(this.holds, sid, unload === 'unload');
    if (st) eco.visit(st, this.cargos, this.maxSpeed * KMH_PER_TILE);
    this.loadMode = order?.load ?? (this.fullLoad ? 'full' : 'normal');
    this.orderFull = !!order && order.load === 'full';
    this.lastStation = sid;
    this.leftStation = false;
    if (order) ttArrive(this, eco.day);
    this.state = 'load';
    this.timer = MIN_DWELL;
    this.loadTick = 0.35;
    this.loadedLast = this.loadMode === 'none' ? 0 : 1;
    this.profit += res.income;
    return { train: this, stationId: sid, income: res.income, delivered: res.delivered };
  }

  /** Carrega aos poucos; retorna true quando o trem pode partir. */
  loadStep(eco: Economy, dt: number) {
    this.timer -= dt;
    if (this.loadMode !== 'none') {
      this.loadTick -= dt;
      if (this.loadTick <= 0) {
        this.loadTick = 0.25;
        this.loadedLast = eco.load(this.holds, this.lastStation, LOAD_STEP * this.holds.length);
      }
    }
    if (this.timer > 0) return false;
    // horário: espera mínima da ordem (e recupera se estiver adiantado)
    if (this.order && !ttCanDepart(this, eco.day)) return false;
    if (this.loadMode === 'none' || this.isFull) return true;
    if (this.loadedLast > 0) return false;
    if (this.loadMode === 'full') {
      // ordem explícita de carga completa: espera sempre (como no OpenTTD);
      // modo sem ordens: só espera se a estação tiver de onde vir alguma das cargas
      const st = eco.w.stations[this.lastStation];
      if (this.orderFull || (st && this.cargos.some((c) => eco.supplies(st, c)))) return false;
    }
    return true;
  }

  /** Terminou a parada: passa para a próxima ordem. */
  departed(day: number) {
    if (this.orders.length) {
      const o = this.order;
      if (o && o.kind === 'station' && o.target === this.lastStation) ttDepart(this, day);
      else this.legStart = -1;
      nextOrder(this, this.condCtx(day));
    }
    this.route = [];
  }

  /** Esperando encher por causa de uma ordem/opção de carga completa? */
  get waitingFull() {
    return this.state === 'load' && this.loadMode === 'full' && !this.isFull && this.timer <= 0 && this.loadedLast === 0;
  }

  /** Entrou inteiro no galpão: revisão (confiabilidade volta ao máximo). */
  enterDepot(w: World, day: number) {
    // a cauda para bem na linha do portão: o tile de fora já não é dele
    while (this.segs.length > 1 && this.segs[0].layer !== LAYER_DEPOT) {
      const gone = this.segs.shift()!;
      this.head -= gone.len;
      if (this.resv.size) releaseSeg(w, this, gone);
    }
    const s = this.segs[this.segs.length - 1];
    const d = w.railDepotAt(s.x, s.y);
    this.inDepotId = d?.id ?? -1;
    const o = this.order;
    this.serviceDepot = -1;
    if (o && o.kind === 'depot' && o.target === this.inDepotId) {
      ttArrive(this, day);
      ttDepart(this, day);
      nextOrder(this, this.condCtx(day));
    }
    this.reliability = this.maxReliability;
    this.lastService = day;
    this.state = 'service';
    this.timer = SERVICE_TIME;
    this.speed = 0;
    this.route = [];
    this.notices.push({ kind: 'serviced', depot: this.inDepotId });
    if (this.toShop) {
      this.toShop = false;
      this.stopped = true;
      this.notices.push({ kind: 'parked', depot: this.inDepotId });
    }
  }

  /** Troca as peças, parado dentro do depósito. A frente fica sempre do lado do portão. */
  recompose(w: World, cars: Car[]) {
    this.consist = cars;
    this.refreshConsist();
    this.maxReliability = reliabilityOf(cars);
    this.reliability = this.maxReliability;
    this.fitInDepot(w);
    this.route = [];
  }

  /** Fica parado no depósito, já virado para sair (a revisão termina na hora). */
  park() {
    this.stopped = true;
    if (this.state !== 'service') return;
    this.reverse();
    this.state = 'run';
    this.timer = 0;
  }

  /** Coisas que acontecem uma vez por dia de jogo: desgaste, quebras e manutenção automática. */
  daily(w: World, day: number, rng: Rng) {
    if (this.inDepot || this.state === 'crashed') return;
    this.reliability = Math.max(10, this.reliability - RELIABILITY_DECAY);
    // quebra: chance cresce conforme a confiabilidade cai (só andando)
    if (this.state === 'run' && this.speed > 0.2 && this.reliability < 85) {
      const p = ((85 - this.reliability) / 85) ** 2 * 0.09;
      if (rng.chance(p)) {
        this.state = 'broken';
        this.timer = BREAKDOWN_TIME;
        this.speed = 0;
        this.breakdowns++;
        this.notices.push({ kind: 'breakdown' });
        return;
      }
    }
    // o depósito escolhido sumiu, ou os trilhos até ele: escolhe outro
    if (this.serviceDepot >= 0 && (this.lost || w.railDepots[this.serviceDepot]?.removed)) {
      this.serviceDepot = -1;
      this.replan(w);
    }
    if (this.serviceDepot >= 0) return;
    if (this.toShop) this.goToShop(w);
    // hora da revisão: procura o depósito mais próximo à frente
    else if (this.depotTarget < 0 && day - this.lastService >= this.serviceInterval) {
      const best = this.nearestDepot(w, this.segs[this.segs.length - 1], SERVICE_SEARCH);
      if (best >= 0) {
        this.serviceDepot = best;
        this.replan();
      }
    }
  }

  /** Depósito mais perto de quem anda para a frente a partir deste trecho (-1 = nenhum). */
  private nearestDepot(w: World, from: Seg, limit = Infinity) {
    const route = findRoute(w, from, (s) => s.layer === LAYER_GROUND && s.from === w.railDepotAt(s.x, s.y)?.dir);
    if (!route || routeLength(route) >= limit) return -1;
    const gate = route[route.length - 1];
    return w.railDepotAt(gate.x, gate.y)!.id;
  }

  /**
   * Larga o que está fazendo e vai para a oficina: o depósito mais perto, dando meia-volta se for preciso, onde fica
   * parado. Devolve false, e nada muda, quando nenhum depósito está ligado à linha.
   */
  goToShop(w: World): boolean {
    const front = this.segs[this.segs.length - 1];
    const tail = this.segs[0];
    // já ia inverter: a cauda é que vai ser a frente
    const turning = this.state === 'turn' && this.swap <= 0;
    let depot = -1;
    let flip = false;
    // com uma ponta no portão, o depósito é esse mesmo
    if (front.layer === LAYER_DEPOT) depot = w.railDepotAt(front.x, front.y)?.id ?? -1;
    else if (tail.layer === LAYER_DEPOT) {
      depot = w.railDepotAt(tail.x, tail.y)?.id ?? -1;
      flip = true;
    } else {
      for (const back of [turning, !turning]) {
        depot = this.nearestDepot(w, back ? this.reversedFront() : front);
        flip = back;
        if (depot >= 0) break;
      }
    }
    if (depot < 0) return false;
    if (flip) {
      this.timer = this.state === 'broken' ? Math.max(0.6, this.timer) : 0.6;
      this.state = 'turn';
      this.swap = 0;
      this.speed = 0;
    } else if (turning || this.state === 'load') this.state = 'run';
    this.toShop = true;
    this.stopped = false;
    this.legStart = -1;
    this.serviceDepot = depot;
    this.replan(w);
    return true;
  }

  /** Desiste da oficina e volta para as ordens, dando meia-volta se o destino ficou para trás. */
  leaveShop(w: World) {
    this.toShop = false;
    this.serviceDepot = -1;
    // ainda na plataforma, retoma a parada que tinha largado
    this.leftStation = true;
    this.replan(w);
    if (this.state !== 'run' && (this.state !== 'turn' || this.swap > 0)) return;
    const back = shouldReverseForRoute(w, this);
    if (back && this.state === 'run') {
      this.timer = 0.6;
      this.speed = 0;
    }
    this.state = back ? 'turn' : 'run';
  }

  get length() {
    return lengthOf(this.consist.length);
  }

  chainLen() {
    let s = 0;
    for (const g of this.segs) s += g.len;
    return s;
  }

  /** O trem ocupa este tile (na camada indicada; padrão: superfície)? */
  occupies(x: number, y: number, layer = LAYER_GROUND) {
    return this.segs.some((s) => s.x === x && s.y === y && s.layer === layer);
  }

  /** Trecho e fração t correspondentes a uma distância d ao longo da cadeia. */
  private locate(d: number): { s: Seg; t: number } {
    let acc = 0;
    const last = this.segs[this.segs.length - 1];
    for (const s of this.segs) {
      if (d <= acc + s.len || s === last) return { s, t: Math.max(0, Math.min(1, (d - acc) / s.len)) };
      acc += s.len;
    }
    return { s: this.segs[0], t: 0 };
  }

  /** Ponto (em coordenadas de tile) a uma distância d ao longo da cadeia de trechos. */
  pointAt(d: number): [number, number] {
    const { s, t } = this.locate(d);
    return segPoint(s, t);
  }

  /** Ponto + altura + camada a uma distância d. */
  sampleAt(w: World, d: number) {
    const { s, t } = this.locate(d);
    const [x, y] = segPoint(s, t);
    return { x, y, z: trackZ(w, s, t), layer: s.layer };
  }

  /** Distância (desde o início de segs) do centro do veículo i. */
  carCenter(i: number) {
    return this.head - i * CAR_SPACING - CAR_LEN / 2;
  }

  /** Para desenhar: cada veículo se apoia nos dois truques, em cima da curva dos trilhos (rail/curve.ts). */
  poses(w: World): CarPose[] {
    const out: CarPose[] = [];
    const curves = new Map<Seg, TrackCurve>();
    const onRail = (d: number) => {
      const { s, t } = this.locate(d);
      let c = curves.get(s);
      if (!c) curves.set(s, (c = segCurve(w, s)));
      return curveAt(c, t);
    };
    const n = this.consist.length;
    const u = this.swapProgress;
    for (let i = 0; i < n; i++) {
      const car = this.consist[i];
      let mid = this.carCenter(i);
      let scale = 1;
      let back = car.flip;
      if (u < 1) {
        if (i >= this.swapped) mid += this.swapped * CAR_SPACING * (1 - ease((u - 0.25) / 0.5));
        else if (u < 0.3) {
          // ainda na ponta de onde está saindo, virada para o lado antigo
          mid = this.carCenter(n - 1 - i);
          scale = 1 - ease(u / 0.3);
          back = !back;
        } else scale = ease((u - 0.65) / 0.35);
      }
      const pf = onRail(mid + BOGIE);
      const pb = onRail(mid - BOGIE);
      const c = this.sampleAt(w, mid);
      // no fundo do galpão, onde começam os trechos virtuais
      const inside = this.locate(mid + BOGIE).s.layer === LAYER_DEPOT || this.locate(mid - BOGIE).s.layer === LAYER_DEPOT;
      let yaw = Math.atan2(pf.y - pb.y, pf.x - pb.x);
      if (back) yaw += Math.PI;
      const dir = ((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8;
      out.push({ kind: carSprite(car), x: (pf.x + pb.x) / 2, y: (pf.y + pb.y) / 2, z: c.z, dir, yaw, layer: c.layer, hidden: isHiddenLayer(c.layer) || inside || scale < 0.02, scale });
    }
    return out;
  }

  /** Força de rampa (positiva = subida) somando o peso de cada veículo sobre a inclinação embaixo dele. */
  private gradeForce(w: World) {
    let f = 0;
    for (let i = 0; i < this.consist.length; i++) {
      const car = this.consist[i];
      const d = this.carCenter(i);
      const z1 = this.sampleAt(w, d + 0.15).z;
      const z0 = this.sampleAt(w, d - 0.15).z;
      if (z1 === z0) continue;
      let m = CAR_SPECS[car.spec].weight;
      if (car.hold) m += car.hold.amount * CARGO_WEIGHT[car.hold.cargo];
      f += (m * (z1 - z0)) / 0.3;
    }
    return f * GRAV;
  }

  /** Aceleração disponível agora (tiles/s²), pela potência, peso, atrito e rampa. */
  accel(w: World) {
    const m = this.mass;
    const v = this.speed;
    const F = (this.power * K_POWER) / Math.max(v, V_MIN);
    const R = m * (ROLL + AIR * v * v) + this.gradeForce(w);
    return Math.min(MAX_ACCEL, (F - R) / m);
  }

  /** Quanto da troca de ponta da locomotiva já passou (1 = não está trocando). */
  get swapProgress() {
    return this.state === 'turn' && this.swap > 0 ? 1 - this.swap / SWAP_TIME : 1;
  }

  /**
   * Inverte o sentido. Como no OpenTTD, a locomotiva passa para a nova frente e continua puxando; os vagões ficam onde
   * estão (andam só o espaço dela). Com uma locomotiva em cada ponta nada troca de lugar: assume a outra.
   */
  reverse() {
    const C = this.chainLen();
    const tail = this.head - this.length;
    this.segs = this.segs.reverse().map((s) => ({ ...s, from: s.to, to: s.from }));
    this.head = C - tail;
    const isEngine = (c?: Car) => !!c && CAR_SPECS[c.spec].type === 'engine';
    let k = 0;
    while (isEngine(this.consist[k])) k++;
    if (k < this.consist.length && isEngine(this.consist[this.consist.length - 1])) k = 0;
    const engines = this.consist.splice(0, k);
    this.consist.reverse();
    for (const c of this.consist) c.flip = !c.flip;
    this.consist.unshift(...engines);
    if (isEngine(this.consist[0])) this.consist[0].flip = false;
    this.swapped = k;
    // no galpão ou no túnel ninguém vê a troca
    this.swap = k && !isHiddenLayer(this.segs[this.segs.length - 1].layer) ? SWAP_TIME : 0;
    this.refreshConsist();
    this.ahead = [];
    this.route = [];
    this.deadEnd = false;
  }

  /** Trecho da frente se o trem estivesse virado ao contrário. */
  reversedFront(): Seg {
    const s = this.segs[0];
    return { ...s, from: s.to, to: s.from };
  }

  /** Dentro do depósito: refaz os trechos virtuais para caber a composição inteira. */
  fitInDepot(w: World) {
    if (this.inDepotId < 0 || !this.inDepot) return;
    const n = Math.ceil(this.length) + 1;
    this.segs = depotChain(w, this.inDepotId, n);
    this.head = n;
    this.ahead = [];
  }
}

// ------------------------------------------------------------ curvas

/** Rumo (0–7, passos de 45°) de quem percorre o trecho. */
function headingOf(s: Seg) {
  const a = EDGE_MID[s.from];
  const b = EDGE_MID[s.to];
  return ((Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) % 8) + 8) % 8;
}

/** Mudança de rumo entre dois trechos seguidos, em passos de 45° (com sinal). */
function turnBetween(a: Seg, b: Seg) {
  return ((headingOf(b) - headingOf(a) + 12) % 8) - 4;
}

/**
 * Limite de velocidade para entrar no trecho L[k] vindo de L[k-1].
 * Uma curva de 45° isolada é suave; duas seguidas no mesmo sentido formam um 90° fechado; 90° de uma vez é o pior caso.
 */
function curveLimit(L: Seg[], k: number) {
  const a = turnBetween(L[k - 1], L[k]);
  if (a === 0) return Infinity;
  if (Math.abs(a) >= 2) return CURVE_90;
  const b = k + 1 < L.length ? turnBetween(L[k], L[k + 1]) : 0;
  const c = k >= 2 ? turnBetween(L[k - 2], L[k - 1]) : 0;
  return b === a || c === a ? CURVE_TIGHT : CURVE_45;
}

/** Velocidade máxima agora considerando as curvas sob o trem e as próximas (com distância para frear). */
function curveTarget(t: Train) {
  const L = t.ahead.length ? [...t.segs, ...t.ahead] : t.segs;
  const f = t.segs.length - 1;
  let target = Infinity;
  let dist = t.chainLen() - t.head;
  for (let k = 1; k < L.length; k++) {
    const lim = curveLimit(L, k);
    if (k <= f) {
      // trechos ocupados: só valem os que ainda estão sob o trem
      if (lim < target) target = lim;
      continue;
    }
    if (lim < Infinity) target = Math.min(target, Math.sqrt(lim * lim + 2 * DECEL * dist));
    dist += L[k].len;
  }
  return target;
}

// ------------------------------------------------------------ paradas e planejamento

/** O trem deve parar no fim deste trecho? */
function isStopSeg(w: World, t: Train, s: Seg) {
  if (s.layer !== LAYER_GROUND) return false;
  const i = w.idx(s.x, s.y);
  const sid = w.station[i];
  if (sid < 0 || w.obj[i] !== Obj.Station) return false;
  if (t.orders.length || t.serviceDepot >= 0) {
    // com ordens: só para na estação da ordem atual (passa direto pelas outras e pelas "via")
    if (sid !== t.target || (t.serviceDepot < 0 && t.order?.via)) return false;
    if (sid === t.lastStation && !t.leftStation) return false;
  } else if (sid === t.lastStation) return false;
  const nx = s.x + EDGE_DX[s.to];
  const ny = s.y + EDGE_DY[s.to];
  return !(w.inside(nx, ny) && w.station[w.idx(nx, ny)] === sid);
}

function plan(w: World, t: Train, rng: Rng, trains: readonly Train[]) {
  let last = t.ahead.length ? t.ahead[t.ahead.length - 1] : t.segs[t.segs.length - 1];
  let dist = t.chainLen() - t.head;
  for (const a of t.ahead) dist += a.len;
  t.deadEnd = false;
  t.pbsWait = false;
  const depot = t.depotTarget;
  const goal = t.goal;
  while (dist < LOOKAHEAD) {
    if (isStopSeg(w, t, last)) return;
    const opts = nextSegs(w, last, depot).filter((o) => !signalAgainst(w, o));
    if (!opts.length) {
      t.deadEnd = true;
      return;
    }
    let pick = opts[0];
    if (opts.length > 1) {
      let routed: Seg | undefined;
      if (goal) {
        // segue o caminho calculado até o destino; recalcula se saiu dele
        if (!t.route.length || !opts.some((o) => sameSeg(o, t.route[0]))) {
          // sinais vermelhos pesam no caminho (escolhe a plataforma livre num pátio com pré-sinais)
          const red = (n: Seg) => (signalFacing(w, n) && !isPathSignal(w, n) && signalRed(w, trains, t, n) ? 12 : 0);
          t.route = findRoute(w, last, goalTest(w, goal), 40000, undefined, red) ?? [];
          t.lost = !t.route.length;
        }
        routed = opts.find((o) => t.route.length && sameSeg(o, t.route[0]));
      }
      if (routed) pick = routed;
      else {
        // sem destino (ou perdido): prefere seguir reto, mas às vezes desvia
        const straight = opts.find((o) => o.piece < 2 && o.piece === last.piece);
        pick = straight && rng.chance(0.55) ? straight : rng.pick(opts);
      }
    }
    // sinal de caminho: só passa com um caminho reservado até o próximo ponto seguro
    if (isPathSignal(w, pick) && !t.resv.has(segKey(w, pick))) {
      const path = t.pbsRetry > 0 ? null : reservePath(w, t, trains, pick);
      if (!path) {
        t.pbsWait = true;
        if (t.pbsRetry <= 0) t.pbsRetry = 0.4;
        return;
      }
      t.route = [];
      for (const s of path) {
        t.ahead.push(s);
        dist += s.len;
      }
      last = path[path.length - 1];
      continue;
    }
    // avança no caminho planejado
    if (t.route.length && sameSeg(pick, t.route[0])) t.route.shift();
    else if (t.route.length) t.route = [];
    // passou por um pré-sinal de entrada: recalcula o caminho no pátio com os aspectos atuais das saídas
    if (signalFacing(w, pick)) {
      const ty = signalTypeOf(w, pick);
      if (ty === SIG_ENTRY || ty === SIG_COMBO) t.route = [];
    }
    t.ahead.push(pick);
    dist += pick.len;
    last = pick;
  }
}

/** Ao sair de uma parada: se o destino só é alcançável pelo outro lado, o trem inverte. */
function shouldReverseForRoute(w: World, t: Train) {
  const goal = t.goal;
  if (!goal) return false;
  const test = goalTest(w, goal);
  const front = t.segs[t.segs.length - 1];
  if (findRoute(w, front, test)) return false;
  const back = t.reversedFront();
  return test(back) || !!findRoute(w, back, test);
}

type StopKind = 'station' | 'end' | 'signal' | 'depot' | 'none';

/** Distância até o próximo ponto de parada obrigatória (estação, sinal vermelho, depósito ou fim de linha). */
function stopDistance(w: World, t: Train, trains: readonly Train[]): { d: number; kind: StopKind; mode: number } {
  // entrando no galpão: para quando o trem inteiro estiver lá dentro
  let acc = 0;
  for (const s of t.segs) {
    if (isInwardDepotSeg(w, s)) return { d: Math.max(0, t.length - (t.head - acc)), kind: 'depot', mode: 0 };
    acc += s.len;
  }
  const front = t.segs[t.segs.length - 1];
  let d = t.chainLen() - t.head;
  if (isStopSeg(w, t, front)) return { d, kind: 'station', mode: 0 };
  for (const a of t.ahead) {
    if (isInwardDepotSeg(w, a)) return { d: d + t.length, kind: 'depot', mode: 0 };
    const mode = signalFacing(w, a);
    // sinais de caminho só entram em `ahead` depois de reservados
    if (mode && !isPathSignal(w, a) && signalRed(w, trains, t, a)) return { d, kind: 'signal', mode };
    d += a.len;
    if (isStopSeg(w, t, a)) return { d, kind: 'station', mode: 0 };
  }
  if (t.pbsWait) return { d, kind: 'signal', mode: 0 };
  if (t.deadEnd) return { d, kind: 'end', mode: 0 };
  return { d: Infinity, kind: 'none', mode: 0 };
}

export function updateTrain(w: World, t: Train, dt: number, rng: Rng, trains: readonly Train[], eco: Economy): ArrivalEvent | null {
  if (t.state === 'crashed') {
    t.timer -= dt;
    return null;
  }
  t.work = 0;
  if (t.pbsRetry > 0) t.pbsRetry -= dt;
  const day = Math.floor(eco.day);
  if (day !== t.lastDay) {
    t.lastDay = day;
    t.daily(w, eco.day, rng);
  }

  // ordem condicional na vez (ex.: o jogador pulou para ela): resolve
  if (t.order?.kind === 'jump') resolveJumps(t, t.condCtx(eco.day));

  if (t.state === 'load') {
    if (!t.loadStep(eco, dt)) return null;
    t.departed(eco.day);
    t.state = 'run';
    t.ahead = [];
    releaseAhead(w, t);
    if (shouldReverseForRoute(w, t)) {
      t.state = 'turn';
      t.timer = 0.6;
      return null;
    }
  } else if (t.state === 'turn' || t.state === 'service') {
    if (t.swap <= 0) {
      t.timer -= dt;
      if (t.timer > 0) return null;
      // saindo da revisão, a meia-volta é lá dentro
      t.reverse();
      releaseAhead(w, t);
      t.ahead = [];
    } else t.swap -= dt;
    // parado enquanto a locomotiva troca de ponta
    if (t.swap > 0) return null;
    t.swap = 0;
    t.state = 'run';
  } else if (t.state === 'broken') {
    t.timer -= dt;
    if (t.timer > 0) return null;
    t.state = 'run';
  }

  if (t.inDepot) {
    // guardado: não planeja nem reserva caminho lá fora
    if (t.stopped) {
      t.speed = 0;
      // nem se desgasta: a próxima revisão conta a partir da saída
      t.lastService = eco.day;
      return null;
    }
  } else t.inDepotId = -1;

  // já saiu dos tiles da última estação?
  const head = t.segs[t.segs.length - 1];
  if (!t.leftStation && (head.layer !== LAYER_GROUND || w.station[w.idx(head.x, head.y)] !== t.lastStation)) t.leftStation = true;

  plan(w, t, rng, trains);
  const stop = stopDistance(w, t, trains);
  let target = t.stopped || !t.hasEngine ? 0 : t.maxSpeed;
  target = Math.min(target, curveTarget(t));
  // pouco confiável anda mais devagar até a revisão (como um motor gasto)
  if (t.reliability < 40) target = Math.min(target, t.maxSpeed * 0.8);
  if (Number.isFinite(stop.d)) target = Math.min(target, Math.max(0.3, Math.sqrt(2 * DECEL * Math.max(0, stop.d - 0.02))));
  if (t.stopped || !t.hasEngine) target = 0;
  t.work = t.speed < target ? 1 : t.speed > target ? 0.1 : target > 0 ? 0.45 : 0;
  if (t.speed < target) {
    // acelera conforme potência e peso (sobe rampa devagar); nunca para de vez numa subida
    const a = t.accel(w);
    t.speed = Math.min(target, Math.max(Math.min(CRAWL, target), t.speed + a * dt));
  } else t.speed = Math.max(target, t.speed - DECEL * 1.6 * dt);

  let move = t.speed * dt;
  let arrived = false;
  if (move >= stop.d) {
    move = Math.max(0, stop.d);
    arrived = !t.stopped && t.hasEngine;
  }
  t.head += move;
  let C = t.chainLen();
  while (t.head > C + 1e-6 && t.ahead.length) {
    const s = t.ahead.shift()!;
    t.segs.push(s);
    C += s.len;
  }
  if (t.head > C) t.head = C;
  passWaypoint(w, t, eco.day);
  // descarta trechos que ficaram para trás do último vagão
  while (t.segs.length > 1 && t.head - t.length > t.segs[0].len + 0.05) {
    t.head -= t.segs[0].len;
    const gone = t.segs.shift()!;
    if (t.resv.size) releaseSeg(w, t, gone);
  }

  if (!arrived) {
    t.waiting = 0;
    return null;
  }
  t.speed = 0;
  if (stop.kind === 'signal') {
    // espera no vermelho; em sinal de duas vias, desiste e inverte depois de um tempo (evita impasse)
    t.waiting += dt;
    if (stop.mode === 1 && t.waiting > 12) {
      t.waiting = 0;
      t.state = 'turn';
      t.timer = 0.5;
    }
    return null;
  }
  t.waiting = 0;
  if (stop.kind === 'depot') {
    t.enterDepot(w, eco.day);
    return null;
  }
  if (stop.kind === 'station') {
    const seg = t.segs[t.segs.length - 1];
    const sid = w.station[w.idx(seg.x, seg.y)];
    const st = w.stations[sid];
    const mid = st.tiles[Math.floor(st.tiles.length / 2)] ?? seg;
    t.lastStationPos = { x: mid.x, y: mid.y };
    return t.arriveAt(eco, sid);
  }
  t.state = 'turn';
  t.timer = 0.7;
  return null;
}

/** Ordens "passar por" (ponto de passagem ou estação via): quando a frente do trem chega lá, segue para a próxima ordem. */
function passWaypoint(w: World, t: Train, day: number) {
  if (!t.orders.length || t.serviceDepot >= 0) return;
  const o = t.order!;
  const f = t.segs[t.segs.length - 1];
  if (f.layer !== LAYER_GROUND) return;
  if (o.kind === 'waypoint') {
    const p = w.waypoints[o.target];
    if (!p || p.removed || f.x !== p.x || f.y !== p.y) return;
  } else if (o.kind === 'station' && o.via) {
    const i = w.idx(f.x, f.y);
    if (w.station[i] !== o.target || w.obj[i] !== Obj.Station) return;
  } else return;
  ttArrive(t, day);
  ttDepart(t, day);
  nextOrder(t, t.condCtx(day));
  t.route = [];
  t.leftStation = true;
}

// ------------------------------------------------------------ colisões

export interface CarPoint {
  x: number;
  y: number;
  z: number;
  layer: number;
}

/** Centro de cada veículo (para colisões entre trens e com veículos rodoviários). */
export function carPoints(w: World, t: Train): CarPoint[] {
  const out: CarPoint[] = [];
  for (let i = 0; i < t.consist.length; i++) {
    const s = t.sampleAt(w, t.carCenter(i));
    out.push({ x: s.x, y: s.y, z: s.z, layer: s.layer });
  }
  return out;
}

const HIT = 0.36;

/** Pares de trens que se tocaram (trilhos sem sinais, cruzamentos...). */
export function findCollisions(w: World, trains: readonly Train[]): [Train, Train][] {
  const out: [Train, Train][] = [];
  const pts = new Map<Train, CarPoint[]>();
  const get = (t: Train) => {
    let p = pts.get(t);
    if (!p) pts.set(t, (p = carPoints(w, t)));
    return p;
  };
  for (let a = 0; a < trains.length; a++) {
    const A = trains[a];
    if (A.inDepot) continue;
    const ha = A.pointAt(A.head);
    for (let b = a + 1; b < trains.length; b++) {
      const B = trains[b];
      if (B.inDepot) continue;
      if (A.state === 'crashed' && B.state === 'crashed') continue;
      const hb = B.pointAt(B.head);
      if (Math.abs(ha[0] - hb[0]) + Math.abs(ha[1] - hb[1]) > A.length + B.length + 1.5) continue;
      let hit = false;
      for (const p of get(A)) {
        if (p.layer === LAYER_DEPOT) continue;
        for (const q of get(B)) {
          if (q.layer !== p.layer || Math.abs(q.z - p.z) > 0.6) continue;
          if ((p.x - q.x) ** 2 + (p.y - q.y) ** 2 < HIT * HIT) {
            hit = true;
            break;
          }
        }
        if (hit) break;
      }
      if (hit) out.push([A, B]);
    }
  }
  return out;
}

/** a que distância (tiles) o trem fecha a cancela, e buzina */
const CROSSING_REACH = 2.5;

const isCrossing = (w: World, s: Seg) => s.layer === LAYER_GROUND && w.road[w.idx(s.x, s.y)] !== 0 && w.track[w.idx(s.x, s.y)] !== 0;

/** A próxima passagem de nível no caminho do trem, já no alcance da cancela (−1 = nenhuma). */
export function crossingAhead(w: World, t: Train): number {
  let d = t.chainLen() - t.head;
  for (const s of t.ahead) {
    if (d > CROSSING_REACH) break;
    if (isCrossing(w, s)) return w.idx(s.x, s.y);
    d += s.len;
  }
  return -1;
}

/** Passagens de nível fechadas: trem sobre elas ou chegando. */
export function closedCrossings(w: World, trains: readonly Train[]): Set<number> {
  const out = new Set<number>();
  for (const t of trains) {
    if (t.inDepot) continue;
    const mark = (s: Seg) => {
      if (isCrossing(w, s)) out.add(w.idx(s.x, s.y));
    };
    for (const s of t.segs) mark(s);
    let d = t.chainLen() - t.head;
    for (const s of t.ahead) {
      if (d > CROSSING_REACH) break;
      mark(s);
      d += s.len;
    }
  }
  return out;
}

// ------------------------------------------------------------ criação

/** A pior locomotiva dita a confiabilidade do trem. */
const reliabilityOf = (cars: readonly Car[]) => Math.min(...cars.map((c) => CAR_SPECS[c.spec].reliability));

/** Trem novo dentro do galpão de um depósito, parado e virado para o portão (como no OpenTTD). */
export function trainInDepot(w: World, depotId: number, cars: Car[], id: number, day: number): Train {
  const t = new Train(id, `Trem ${id}`, cars, depotChain(w, depotId, 2), 2, -1, reliabilityOf(cars));
  t.stopped = true;
  t.lastService = day;
  t.inDepotId = depotId;
  t.fitInDepot(w);
  return t;
}

// ------------------------------------------------------------ o que uma composição consegue fazer

/** altura do morro de referência (níveis): só a parte do trem que cabe nele pesa na subida */
export const HILL = 3;

export interface TrainSpecs {
  /** tiles */
  length: number;
  power: number;
  /** peso com todos os vagões cheios (t) */
  mass: number;
  /** a mais lenta das peças manda (tiles/s) */
  maxSpeed: number;
  slowest: CarSpecId;
  /** o que ele sustenta cheio, no plano e subindo `HILL` níveis (tiles/s) */
  flat: number;
  climb: number;
  capacity: Partial<Record<CargoId, number>>;
}

/** Desempenho de uma composição antes de comprá-la, com as mesmas contas de `Train.accel`. */
export function trainSpecs(cars: readonly { spec: CarSpecId; cargo: CargoId | null }[]): TrainSpecs {
  const capacity: TrainSpecs['capacity'] = {};
  let power = 0;
  let mass = 0;
  let slowest = cars[0].spec;
  for (const c of cars) {
    const s = CAR_SPECS[c.spec];
    power += s.power;
    mass += s.weight;
    if (s.speed < CAR_SPECS[slowest].speed) slowest = c.spec;
    const cap = c.cargo ? (s.capacity[c.cargo] ?? 0) : 0;
    if (c.cargo && cap) {
      capacity[c.cargo] = (capacity[c.cargo] ?? 0) + cap;
      mass += cap * CARGO_WEIGHT[c.cargo];
    }
  }
  const length = lengthOf(cars.length);
  const maxSpeed = power > 0 ? CAR_SPECS[slowest].speed : 0;
  const hold = (grade: number) => {
    let lo = Math.min(CRAWL, maxSpeed);
    let hi = maxSpeed;
    for (let k = 0; k < 18; k++) {
      const v = (lo + hi) / 2;
      if ((power * K_POWER) / Math.max(v, V_MIN) > mass * (ROLL + AIR * v * v) + grade) lo = v;
      else hi = v;
    }
    return hi;
  };
  return { length, power, mass, maxSpeed, slowest, flat: hold(0), climb: hold(mass * Math.min(1, HILL / length) * GRAV), capacity };
}
