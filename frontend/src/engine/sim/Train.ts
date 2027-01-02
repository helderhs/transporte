import type { Rng } from '../core/rng';
import { type CargoId, type Hold } from '../economy/cargo';
import type { Economy } from '../economy/Economy';
import { curveAt, segCurve, type TrackCurve } from '../rail/curve';
import { depotChain, goalTest, isHiddenLayer, isInwardDepotSeg, nextSegs, segPoint, trackZ, type Goal } from '../rail/graph';
import type { Line } from '../rail/layout';
import { depotsAhead, findRoute, routeLength, sameSeg } from '../rail/route';
import { bit, LAYER_DEPOT, LAYER_GROUND, reverseSeg, type Seg } from '../rail/track';
import { EDGE_DX, EDGE_DY, EDGE_MID, Obj } from '../world/types';
import type { World } from '../world/World';
import { MAY_BREAK } from './care';
import { CAR_SPECS, CARGO_WEIGHT, carSprite, type Car, type CarSpec, type CarSpecId } from './catalog';
import { evalCond, nextOrder, resolveJumps, ttArrive, ttCanDepart, ttDepart, type CondContext, type LoadMode, type Order } from './orders';
import { backHome, backOff, blockerId, choiceCost, claim, facing, releaseExcept, releaseSeg, reservePath, wayAround } from './pbs';
import { railNet, segKey, signalAgainst } from './signals';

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
const V_MIN = 0.35;
const ROLL = 0.02;
const AIR = 0.012;
const GRAV = 0.55;
/** o quanto o morro freia mais depressa do que só o peso faria: sem isso, numa rampa curta o embalo escondia a subida */
const HILL_DRAG = 4;
const MAX_ACCEL = 1;
/**
 * Quanto a inclinação segura o trem. A raiz faz a subida pesar desde o primeiro vagão na rampa: em proporção direta, um morro
 * de 1 nível, menor que o trem, quase não mudava a velocidade.
 */
const hillPull = (slope: number) => GRAV * (slope > 0 ? Math.sqrt(slope) : slope);
/** nunca para de vez numa subida: rasteja */
const CRAWL = 0.25;

// curvas: limites em tiles/s
const CURVE_45 = 2.4;
const CURVE_TIGHT = 1.5;
const CURVE_90 = 0.9;

// manutenção (valores inspirados no OpenTTD)
export const DEFAULT_SERVICE_INTERVAL = 150; // dias
const RELIABILITY_DECAY = 0.2; // % por dia
/** Quanto a mais o trem se desgasta num dia inteiro de subida, com todos os vagões na rampa. */
const CLIMB_WEAR = 2.5;
const BREAKDOWN_TIME = 4.5; // s
const SERVICE_TIME = 2.5; // s
/** um depósito está no trajeto se passar por ele alonga a viagem em até tantos tiles (o OpenTTD também usa 20) */
const SERVICE_DETOUR = 20;
/** até onde (tiles de trilho) o trem vai atrás de um depósito quando não há nenhum no trajeto */
const SERVICE_SEARCH = 140;
/** confiabilidade em que o trem já anda mais devagar, e não espera mais por um depósito no trajeto */
const WORN = 40;
/** Atrás de quem não sai do lugar: de quantos em quantos segundos ele vê se recua ou volta para liberar a linha. */
const TURN_AFTER = 25;
/** Parado num sinal que não abre: de quantos em quantos segundos ele vê se é o caso de dar meia-volta (ver `wayAround`). */
const BACK_AFTER = 6;
/** segundos até avisar o jogador de que os trens se travaram */
const STUCK_AFTER = 40;
/** Tempo (`stuckFor`, em segundos) a partir do qual trem, ônibus ou caminhão conta como travado: 20 minutos, a pedido do jogador. */
export const STUCK_TIME = 20 * 60;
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
  paid: Partial<Record<CargoId, number>>;
}

export interface TrainNotice {
  /**
   * `parked` = chegou à oficina, como o jogador pediu, e ficou parado lá dentro; `unsignalled` = não sai do depósito porque há
   * outro trem numa linha sem sinais; `stuck` = este e os outros (`trains`) estão um na frente do outro; `tooLong` = não tem como
   * dar meia-volta na estação onde parou
   */
  kind: 'breakdown' | 'serviced' | 'parked' | 'unsignalled' | 'stuck' | 'noLoop' | 'tooLong';
  depot?: number;
  trains?: number[];
}

export class Train {
  speed = 0;
  state: TrainState = 'run';
  /** quanto a locomotiva está puxando agora: 0 = parada ou freando, 1 = força total (para o som) */
  work = 0;
  timer = 0;
  /** quanto da força da rampa ele vence agora, por tonelada: 0 = no plano ou descendo, 1 = o trem todo numa subida */
  climb = 0;
  /** o mesmo, somado desde a última virada do dia: 1 = subiu o dia inteiro */
  climbed = 0;
  /** segundos que faltam para a locomotiva terminar de trocar de ponta (estado `turn`) */
  swap = 0;
  /** quantos veículos, a partir da frente, trocaram de ponta na última inversão */
  swapped = 0;
  ahead: Seg[] = [];
  deadEnd = false;
  profit = 0;
  /** `profit` em cada virada de mês (ver `earnings`) */
  marks: number[] = [];
  /** o que já gastou para rodar e em revisões; o que recebeu é `profit + costs` */
  costs = 0;
  /** `costs` em cada virada de mês (ver `expenses`) */
  costMarks: number[] = [];
  /** saldo que já tinha quando o jogo passou a anotar o gasto à parte (0 = foi comprado depois disso) */
  before = 0;
  lastStationPos: { x: number; y: number } | null = null;
  smokeTimer = 0;
  /** segundos parado em sinal vermelho */
  waiting = 0;
  held = 0;
  /** segundos sem chegar mais perto do destino por falta de passagem (ver `countStuck`) */
  stuckFor = 0;
  /** destino da ordem atual e o mais perto dele que o trem já esteve (tiles de trilho) */
  private aim = '';
  private nearest = Infinity;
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

  // ---- sinais (pbs.ts)
  /** trechos ocupados ou reservados por este trem */
  resv = new Set<number>();
  /** sem caminho livre pela frente: espera */
  pbsWait = false;
  /** segundos até tentar reservar de novo */
  pbsRetry = 0;
  reach = -1;
  best: Seg[] = [];
  asks: Line | null = null;
  pass: Seg[] = [];
  leads = false;
  home: Seg[] = [];
  yielding: 'turn' | 'back' | 'home' | null = null;
  avoid = -1;
  shun = 0;
  /** quantas vezes deu meia-volta à toa desde a última parada: nem ele nem o outro tinham para onde ir */
  jams = 0;
  /** estação onde ele não coube para voltar: a cauda ficou além do desvio (-1 = nenhuma) */
  tooLong = -1;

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
  /** companhia dona */
  owner = 1;
  /** hora (em dias) do último passo */
  clock = 0;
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
  loadMode: LoadMode = 'normal';
  private orderFull = false;
  /** em quantas estações já parou com a revisão vencida, sem ter achado depósito no trajeto */
  dueStops = 0;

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

  /**
   * Por onde o trem ainda vai, depois do que já está em `ahead`: o destino e, enquanto ele for só de passagem (`pass`), o
   * da ordem seguinte.
   */
  goals(w: World): { goal: Goal; pass: boolean }[] {
    if (this.serviceDepot >= 0) return [{ goal: { kind: 'depot', id: this.serviceDepot }, pass: false }];
    const out: { goal: Goal; pass: boolean }[] = [];
    const n = this.orders.length;
    for (let k = 0, i = this.cur; k < n; k++) {
      const o = this.orders[i % n];
      if (o.kind === 'jump') {
        i = evalCond(o, this.condCtx(this.lastDay)) ? Math.max(0, Math.min(n - 1, o.target)) : i + 1;
        continue;
      }
      const goal: Goal = { kind: o.kind, id: o.target };
      const pass = passesBy(o);
      if (!pass || !this.ahead.some(goalTest(w, goal))) out.push({ goal, pass });
      if (!pass) break;
      i++;
    }
    return out;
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
   * Esquece o planejamento (trilhos mudaram, ordens mudaram...). O que ele já reservou continua valendo, se os trilhos
   * ainda existirem: pode não dar tempo de frear.
   */
  replan(w: World) {
    const exists = (s: Seg) => s.layer !== LAYER_GROUND || (w.track[w.idx(s.x, s.y)] & bit(s.piece)) !== 0;
    const cut = this.ahead.findIndex((s) => !this.resv.has(segKey(w, s)) || !exists(s));
    if (cut >= 0) this.ahead = this.ahead.slice(0, cut);
    const { pass } = this;
    const going =
      cut < 0 && this.home.every(exists) && pass.every((s) => exists(s) && !signalAgainst(w, s)) && (!pass.length || railNet(w, pass[0]).guarded);
    releaseExcept(w, this, [...this.segs, ...this.ahead], going);
    this.route = [];
    this.reach = -1;
    this.deadEnd = false;
    this.lost = false;
    this.pbsWait = false;
    if (this.state === 'load') this.readLoadMode();
  }

  /**
   * Há quanto tempo o trem não acha passagem. Parado num sinal ele às vezes dá meia-volta e tenta de novo, o que zera `waiting`; aqui
   * só zera quem chega mais perto do destino das ordens, para numa estação ou fica guardado. Ir à revisão e voltar para a mesma fila
   * também não é avançar. A distância é vista uma vez por dia (2 s).
   */
  countStuck(dt: number, newDay: boolean) {
    this.stuckFor += dt;
    const away = this.serviceDepot >= 0;
    if (this.stopped || this.state === 'load' || (this.lost && !away)) {
      this.stuckFor = 0;
      this.nearest = Infinity;
      return;
    }
    // voltando para dar passagem, o caminho que ele guarda não é o do destino
    if (!newDay || away || this.state !== 'run' || this.yielding === 'turn' || this.yielding === 'back') return;
    const { goal } = this;
    const rest = this.route.length ? this.route : this.best;
    if (!goal || !rest.length) {
      if (!this.waiting) this.stuckFor = 0;
      return;
    }
    const left = this.chainLen() - this.head + routeLength(this.ahead) + routeLength(rest);
    const aim = `${goal.kind} ${goal.id}`;
    if (aim !== this.aim) {
      this.aim = aim;
      this.nearest = left;
    } else if (left < this.nearest - 1) {
      this.nearest = left;
      this.stuckFor = 0;
    }
  }

  /** Está parado na estação da ordem atual? Falso quando o jogador escolheu outra ordem com ele já na plataforma. */
  private get serving() {
    const o = this.order;
    return !!o && o.kind === 'station' && o.target === this.lastStation;
  }

  /** Como carregar aqui. Mudar a ordem durante a parada já vale nela, como no OpenTTD. */
  private readLoadMode() {
    const order = this.serving && !this.order!.via ? this.order! : null;
    this.loadMode = order?.load ?? (this.fullLoad ? 'full' : 'normal');
    this.orderFull = order?.load === 'full';
  }

  /** Começa a parada numa estação: descarrega (pagamento) e prepara o carregamento. */
  arriveAt(eco: Economy, sid: number): ArrivalEvent {
    const st = eco.w.stations[sid];
    const o = this.orders.length ? this.orders[this.cur] : null;
    const order = o && o.kind === 'station' && o.target === sid ? o : null;
    const unload = order?.unload ?? 'normal';
    const res = unload === 'none' ? { income: 0, delivered: {}, paid: {} } : eco.unload(this.holds, sid, unload === 'unload');
    if (st) eco.visit(st, this.cargos, this.maxSpeed * KMH_PER_TILE, this.reliability);
    this.lastStation = sid;
    this.arrivedAt = eco.day;
    this.readLoadMode();
    this.leftStation = false;
    this.jams = 0;
    this.avoid = -1;
    this.shun = 0;
    if (order) ttArrive(this, eco.day);
    if (eco.day - this.lastService >= this.serviceInterval) this.dueStops++;
    this.state = 'load';
    this.timer = MIN_DWELL;
    this.loadTick = 0.35;
    this.loadedLast = this.loadMode === 'none' ? 0 : 1;
    const income = Math.round(res.income * eco.w.settings.trainIncome);
    this.profit += income;
    return { train: this, stationId: sid, income, delivered: res.delivered, paid: res.paid };
  }

  /** Carrega aos poucos; retorna true quando o trem pode partir. */
  loadStep(eco: Economy, dt: number) {
    // o jogador mandou seguir para outra ordem: vai com o que tem
    if (this.orders.length && !this.serving) return true;
    this.timer -= dt;
    if (this.loadMode !== 'none') {
      this.loadTick -= dt;
      if (this.loadTick <= 0) {
        this.loadTick = 0.25;
        this.loadedLast = eco.load(this, LOAD_STEP * this.holds.length);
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

  /** Terminou a parada: passa para a próxima ordem (se o jogador já não escolheu outra). */
  departed(day: number) {
    if (this.serving) {
      ttDepart(this, day);
      nextOrder(this, this.condCtx(day));
    } else {
      this.legStart = -1;
      resolveJumps(this, this.condCtx(day));
    }
    this.route = [];
  }

  get berth() {
    return this.lastStation;
  }

  /** Está carregando e só parte cheio, por causa de uma ordem/opção de carga completa? */
  get fills() {
    return this.state === 'load' && this.loadMode === 'full';
  }

  /** Esperando chegar mais carga para encher? */
  get waitingFull() {
    return this.fills && !this.isFull && this.timer <= 0 && this.loadedLast === 0;
  }

  /** Entrou inteiro no galpão: revisão (confiabilidade volta ao máximo). */
  enterDepot(w: World, day: number) {
    // a cauda para bem na linha do portão: o tile de fora já não é dele
    while (this.segs.length > 1 && this.segs[0].layer !== LAYER_DEPOT) {
      const gone = this.segs.shift()!;
      this.head -= gone.len;
      releaseSeg(w, this, gone);
    }
    const s = this.segs[this.segs.length - 1];
    const d = w.railDepotAt(s.x, s.y);
    this.inDepotId = d?.id ?? -1;
    if (this.yielding === 'back' && this.serviceDepot < 0 && !this.toShop) {
      // só voltou para dentro para destravar a linha: não é revisão, e sai de novo quando houver caminho
      this.state = 'turn';
      this.timer = 0.6;
      this.speed = 0;
      this.route = [];
      return;
    }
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
    // subir morro puxando peso gasta mais a locomotiva
    this.reliability = Math.max(10, this.reliability - RELIABILITY_DECAY * w.settings.trainWear * (1 + CLIMB_WEAR * Math.min(1, this.climbed)));
    this.climbed = 0;
    // quebra: chance cresce conforme a confiabilidade cai (só andando)
    if (this.state === 'run' && this.speed > 0.2 && this.reliability < MAY_BREAK) {
      const p = ((MAY_BREAK - this.reliability) / MAY_BREAK) ** 2 * 0.09;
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
    else this.seekService(w, day);
  }

  /**
   * Revisão vencida: vai a um depósito, se for a hora. Quem tem depósito nas ordens não desvia por conta própria (como no
   * OpenTTD). Os outros param no que menos alonga a viagem até a próxima parada; se não há nenhum no trajeto, continuam a viagem
   * e só saem dele depois de dar a volta inteira nas ordens, ou já gastos demais. Pedido do jogador: o mais perto, já.
   */
  seekService(w: World, day: number) {
    if (day - this.lastService < this.serviceInterval) {
      this.dueStops = 0;
      return;
    }
    // na plataforma, ou ainda por inverter, a frente não diz para onde ele vai
    if (this.state !== 'run' || this.serviceDepot >= 0 || this.depotTarget >= 0 || this.yielding === 'turn' || this.yielding === 'back') return;
    const asked = this.lastService < 0;
    if (!asked && this.orders.some((o) => o.kind === 'depot' && w.railDepots[o.target] && !w.railDepots[o.target].removed)) return;
    // o que ele já reservou ou combinou vai percorrer de qualquer jeito
    const kept = [...this.ahead.filter((s) => this.resv.has(segKey(w, s))), ...this.pass];
    const from = kept[kept.length - 1] ?? this.segs[this.segs.length - 1];
    let depot = -1;
    if (asked) depot = depotsAhead(w, from, SERVICE_SEARCH)[0]?.id ?? -1;
    else {
      const next = this.goals(w).find(({ goal, pass }) => !pass || !kept.some(goalTest(w, goal)));
      const test = next && goalTest(w, next.goal);
      // já vai parar: decide na saída
      if (test && kept.some(test)) return;
      const direct = test && findRoute(w, from, test);
      const stops = this.orders.filter((o) => o.kind === 'station' && !o.via).length;
      const anywhere = !direct || this.dueStops >= stops || this.reliability < WORN;
      const trip = direct ? routeLength(direct) : 0;
      const near = depotsAhead(w, from, Math.max(direct ? trip + SERVICE_DETOUR : 0, anywhere ? SERVICE_SEARCH : 0));
      let least = anywhere ? Infinity : SERVICE_DETOUR;
      for (const { id, gate, dist } of near) {
        // daqui em diante, só a ida já alonga mais
        if (!test || dist - trip >= least) break;
        const back = findRoute(w, reverseSeg(gate), test);
        const extra = back ? dist + routeLength(back) - trip : Infinity;
        if (extra >= least) continue;
        least = extra;
        depot = id;
      }
      if (depot < 0 && anywhere) depot = near[0]?.id ?? -1;
    }
    if (depot < 0) return;
    this.serviceDepot = depot;
    this.replan(w);
  }

  /**
   * Passou da hora da revisão e não tem onde fazê-la: nenhum depósito está ligado à linha, ou ele já deu duas voltas nas ordens
   * sem achar um ao alcance. Só olha: é para a tela avisar.
   */
  lacksService(w: World, day: number): boolean {
    if (this.inDepot || this.state === 'crashed' || this.depotTarget >= 0) return false;
    if (this.reliability >= MAY_BREAK || day - this.lastService < this.serviceInterval) return false;
    const net = railNet(w, this.segs[this.segs.length - 1]);
    const linked = w.railDepots.some((d) => {
      const out = d.removed ? undefined : nextSegs(w, depotChain(w, d.id, 1)[0])[0];
      return out && railNet(w, out) === net;
    });
    if (!linked) return true;
    // com depósito nas ordens, a revisão é lá
    if (this.orders.some((o) => o.kind === 'depot')) return false;
    const stops = this.orders.filter((o) => o.kind === 'station' && !o.via).length;
    return stops > 0 && this.dueStops >= stops * 2;
  }

  /** Depósito mais perto de quem anda para a frente a partir deste trecho (-1 = nenhum). */
  private nearestDepot(w: World, from: Seg) {
    const route = findRoute(w, from, (s) => s.layer === LAYER_GROUND && s.from === w.railDepotAt(s.x, s.y)?.dir);
    if (!route) return -1;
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

  /** Só a altura a uma distância d. */
  private zAt(w: World, d: number) {
    const { s, t } = this.locate(d);
    return trackZ(w, s, t);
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

  /** Inclinação sob o trem (1 = ele todo numa subida, negativa = descida), pelo peso de cada veículo que está na rampa. */
  private slope(w: World) {
    let f = 0;
    for (let i = 0; i < this.consist.length; i++) {
      const car = this.consist[i];
      const d = this.carCenter(i);
      const z1 = this.zAt(w, d + 0.15);
      const z0 = this.zAt(w, d - 0.15);
      if (z1 === z0) continue;
      let m = CAR_SPECS[car.spec].weight;
      if (car.hold) m += car.hold.amount * CARGO_WEIGHT[car.hold.cargo];
      f += (m * (z1 - z0)) / 0.3;
    }
    return f / this.mass;
  }

  /** Aceleração disponível agora (tiles/s²), pela potência, peso, atrito e rampa. */
  accel(w: World) {
    const m = this.mass;
    const v = this.speed;
    const F = (this.power * K_POWER) / Math.max(v, V_MIN);
    const slope = this.slope(w);
    this.climb = Math.max(0, slope);
    const a = F / m - (ROLL + AIR * v * v) - hillPull(slope);
    return a < 0 && slope > 0 ? a * HILL_DRAG : Math.min(MAX_ACCEL, a);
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

/** Rumo (0–7, passos de 45°) de quem entra por uma borda e sai por outra: índice = entrada × 4 + saída. */
const HEADINGS = Array.from({ length: 16 }, (_, k) => {
  const a = EDGE_MID[k >> 2];
  const b = EDGE_MID[k & 3];
  return ((Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 4)) % 8) + 8) % 8;
});
const headingOf = (s: Seg) => HEADINGS[s.from * 4 + s.to];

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
  // num só rumo não há curva nenhuma: o mais comum
  const way = headingOf(t.segs[0]);
  if (t.segs.every((s) => headingOf(s) === way) && t.ahead.every((s) => headingOf(s) === way)) return Infinity;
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

/** Ordem que o trem cumpre sem parar: ponto de passagem ou estação "via". */
const passesBy = (o: Order) => o.kind === 'waypoint' || (o.kind === 'station' && !!o.via);

/** O trem deve parar no fim deste trecho? (`next` = a estação da ordem seguinte, quando a atual é só de passagem) */
function isStopSeg(w: World, t: Train, s: Seg, next = -1) {
  if (s.layer !== LAYER_GROUND) return false;
  const i = w.idx(s.x, s.y);
  const sid = w.station[i];
  if (sid < 0 || w.obj[i] !== Obj.Station) return false;
  if (t.orders.length || t.serviceDepot >= 0) {
    // com ordens: só para na estação da ordem atual (passa direto pelas outras e pelas "via")
    if (sid !== (t.serviceDepot < 0 && t.order?.via ? -1 : t.target) && sid !== next) return false;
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
  if (dist >= LOOKAHEAD) return;
  const depot = t.depotTarget;
  let next = -1;
  if (t.serviceDepot < 0 && t.order && passesBy(t.order)) {
    const end = t.goals(w).pop();
    if (end && !end.pass && end.goal.kind === 'station') next = end.goal.id;
  }
  const wait = () => {
    t.pbsWait = true;
    if (t.pbsRetry <= 0) t.pbsRetry = 0.4;
  };
  while (dist < LOOKAHEAD) {
    if (isStopSeg(w, t, last, next)) return;
    if (backHome(w, t, last)) {
      t.deadEnd = true;
      return;
    }
    const opts = nextSegs(w, last, depot).filter((o) => !signalAgainst(w, o));
    if (!opts.length) {
      t.deadEnd = true;
      return;
    }
    let pick = opts[0];
    const net = railNet(w, pick);
    if (net.guarded && !isInwardDepotSeg(w, pick)) {
      // linha com sinais: só anda pelo que reservou
      const path = t.pbsRetry > 0 ? null : reservePath(w, t, last, (s) => isStopSeg(w, t, s, next));
      if (!path) return wait();
      for (const s of path) {
        t.ahead.push(s);
        dist += s.len;
      }
      last = path[path.length - 1] ?? last;
      continue;
    }
    // sem sinais, um trem só sai do depósito com a linha vazia, como no OpenTTD
    if (last.layer === LAYER_DEPOT && pick.layer !== LAYER_DEPOT) {
      const here = (s: Seg) => s.layer !== LAYER_DEPOT && railNet(w, s) === net;
      if (t.pbsRetry > 0 || trains.some((o) => o !== t && (o.segs.some(here) || o.ahead.some(here)))) return wait();
    }
    if (opts.length > 1) {
      let routed: Seg | undefined;
      const goal = t.goals(w)[0]?.goal;
      if (goal) {
        // segue o caminho calculado até o destino; recalcula se saiu dele
        if (!t.route.length || !opts.some((o) => sameSeg(o, t.route[0]))) {
          t.route = findRoute(w, last, goalTest(w, goal), undefined, choiceCost(w, t.id)) ?? [];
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
    // avança no caminho planejado
    if (t.route.length && sameSeg(pick, t.route[0])) t.route.shift();
    else if (t.route.length) t.route = [];
    t.ahead.push(pick);
    dist += pick.len;
    last = pick;
  }
}

/** O destino só é alcançável pelo outro lado? (`anyway` = basta ser alcançável também por lá) */
function shouldReverseForRoute(w: World, t: Train, anyway = false) {
  const goal = t.goal;
  if (!goal) return false;
  const test = goalTest(w, goal);
  const front = t.segs[t.segs.length - 1];
  if (!anyway && findRoute(w, front, test)) return false;
  const back = t.reversedFront();
  return test(back) || !!findRoute(w, back, test);
}

/** Quem está no caminho deste trem parado. */
function blockerOf(w: World, t: Train, trains: readonly Train[]): Train | undefined {
  const id = blockerId(w, t, t.ahead[t.ahead.length - 1] ?? t.segs[t.segs.length - 1]);
  return id < 0 ? undefined : trains.find((o) => o.id === id);
}

/** Os trens que se travaram em círculo, um esperando o outro (vazio = este só está na fila de alguém que vai sair). */
function deadlock(w: World, t: Train, trains: readonly Train[]): Train[] {
  const ring = [t];
  for (;;) {
    const o = blockerOf(w, ring[ring.length - 1], trains);
    if (o === t) return ring;
    if (!o || !o.waiting || o.inDepot || ring.includes(o)) return [];
    ring.push(o);
  }
}

/** Parado à espera de caminho: percebe quando ninguém mais vai sair do lugar sozinho. */
function waitForPath(w: World, t: Train, dt: number, trains: readonly Train[]) {
  const before = t.waiting;
  let met: ReturnType<typeof facing> = null;
  let around: ReturnType<typeof wayAround> = null;
  t.waiting += dt;
  const reached = (s: number) => before < s && t.waiting >= s;
  const every = (s: number) => Math.floor(before / s) < Math.floor(t.waiting / s);
  if (t.inDepot) {
    const out = nextSegs(w, t.segs[t.segs.length - 1])[0];
    if (reached(1) && out && !railNet(w, out).guarded) t.notices.push({ kind: 'unsignalled' });
  } else if (every(1) && (met = facing(w, t))) {
    const { from, jam } = met;
    // da segunda vez sem ninguém ter chegado a lugar nenhum, os dois vão continuar indo e voltando: um aviso só
    if (jam && ++t.jams === 2 && !trains.some((o) => o.id === from.id && o.jams > 1)) t.notices.push({ kind: 'noLoop', trains: [t.id, from.id] });
    t.yielding = 'turn';
    t.waiting = 0;
    t.state = 'turn';
    t.timer = 0.5;
  } else if (every(BACK_AFTER) && !((blockerOf(w, t, trains)?.speed ?? 0) > 0) && (around = wayAround(w, t, t.waiting >= 2 * BACK_AFTER))) {
    if (around === 'home') t.yielding = 'turn';
    t.waiting = 0;
    t.state = 'turn';
    t.timer = 0.5;
  } else if (every(TURN_AFTER)) {
    if (!((blockerOf(w, t, trains)?.speed ?? 0) > 0) && backOff(w, t)) t.yielding = 'turn';
    else if (!deadlock(w, t, trains).length) return;
    else if (t.segs[0].layer === LAYER_DEPOT) {
      // travados em círculo, e este com a cauda ainda no galpão: volta para dentro e libera a linha
      releaseExcept(w, t, t.segs);
      t.yielding = 'turn';
    } else if (!reached(TURN_AFTER) || !shouldReverseForRoute(w, t, true)) return;
    t.waiting = 0;
    t.state = 'turn';
    t.timer = 0.5;
  } else if (reached(STUCK_AFTER)) {
    const ring = deadlock(w, t, trains);
    // um aviso só, com todos eles
    if (ring.length && ring.every((o) => o.id >= t.id)) t.notices.push({ kind: 'stuck', trains: ring.map((o) => o.id) });
  }
}

/** O caminho de volta sai de um desvio que está debaixo do trem: ele precisaria caber entre o desvio e o fim da plataforma. */
function sitsOnSwitch(w: World, t: Train) {
  const goal = t.goal;
  if (!goal) return false;
  const test = goalTest(w, goal);
  if (findRoute(w, t.segs[t.segs.length - 1], test) || findRoute(w, t.reversedFront(), test)) return false;
  return t.segs.some((s) => findRoute(w, reverseSeg(s), test));
}

type StopKind = 'station' | 'end' | 'signal' | 'depot' | 'none';

/** Distância até o próximo ponto de parada obrigatória (estação, caminho ocupado, depósito ou fim de linha). */
function stopDistance(w: World, t: Train): { d: number; kind: StopKind } {
  // entrando no galpão: para quando o trem inteiro estiver lá dentro
  let acc = 0;
  for (const s of t.segs) {
    if (isInwardDepotSeg(w, s)) return { d: Math.max(0, t.length - (t.head - acc)), kind: 'depot' };
    acc += s.len;
  }
  const front = t.segs[t.segs.length - 1];
  let d = t.chainLen() - t.head;
  if (isStopSeg(w, t, front)) return { d, kind: 'station' };
  for (const a of t.ahead) {
    if (isInwardDepotSeg(w, a)) return { d: d + t.length, kind: 'depot' };
    d += a.len;
    if (isStopSeg(w, t, a)) return { d, kind: 'station' };
  }
  if (t.pbsWait) return { d, kind: 'signal' };
  if (t.deadEnd) return { d, kind: 'end' };
  return { d: Infinity, kind: 'none' };
}

export function updateTrain(w: World, t: Train, dt: number, rng: Rng, trains: readonly Train[], eco: Economy): ArrivalEvent | null {
  if (t.state === 'crashed') {
    t.timer -= dt;
    t.stuckFor = 0;
    return null;
  }
  t.work = 0;
  const passed = Math.min(0.2, eco.day - t.clock);
  t.clock = eco.day;
  if (t.pbsRetry > 0) t.pbsRetry -= dt;
  if (t.waiting > 0 || t.home.length || t.yielding) t.held += dt;
  const day = Math.floor(eco.day);
  const newDay = day !== t.lastDay;
  if (newDay) {
    t.lastDay = day;
    t.daily(w, eco.day, rng);
  }
  t.countStuck(dt, newDay);

  // ordem condicional na vez (ex.: o jogador pulou para ela): resolve
  if (t.order?.kind === 'jump') resolveJumps(t, t.condCtx(eco.day));

  const before = t.state;
  if (t.state === 'load') {
    if (!t.loadStep(eco, dt)) return null;
    t.departed(eco.day);
    t.state = 'run';
    t.ahead = [];
    releaseExcept(w, t, t.segs);
    if (shouldReverseForRoute(w, t)) {
      t.tooLong = -1;
      t.state = 'turn';
      t.timer = 0.6;
      return null;
    }
    const long = sitsOnSwitch(w, t) ? t.lastStation : -1;
    if (long >= 0 && long !== t.tooLong) t.notices.push({ kind: 'tooLong' });
    t.tooLong = long;
  } else if (t.state === 'turn' || t.state === 'service') {
    if (t.swap <= 0) {
      t.timer -= dt;
      if (t.timer > 0) return null;
      // saindo da revisão, a meia-volta é lá dentro
      const { yielding } = t;
      t.reverse();
      releaseExcept(w, t, t.segs, yielding === 'turn');
      // quem só recuou um pouco, no meio da linha, não tem de esperar a vez como quem voltou para a plataforma
      const berthed = t.segs.some((s) => s.layer === LAYER_GROUND && w.obj[w.idx(s.x, s.y)] === Obj.Station);
      t.yielding = yielding === 'turn' ? 'back' : yielding === 'back' && berthed ? 'home' : null;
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

  // de saída, antes de reservar caminho: dali em diante ele pode já estar comprometido até a próxima estação
  if (before !== 'run') t.seekService(w, eco.day);
  plan(w, t, rng, trains);
  // num mundo de trens mais rápidos eles andam como se o tempo passasse mais depressa: arrancada, curvas e freada continuam iguais
  const dtMove = dt * w.settings.trainSpeed;
  const stop = stopDistance(w, t);
  let target = t.stopped || !t.hasEngine ? 0 : t.maxSpeed;
  target = Math.min(target, curveTarget(t));
  // pouco confiável anda mais devagar até a revisão (como um motor gasto)
  if (t.reliability < WORN) target = Math.min(target, t.maxSpeed * 0.8);
  if (Number.isFinite(stop.d)) target = Math.min(target, Math.max(0.3, Math.sqrt(2 * DECEL * Math.max(0, stop.d - 0.02))));
  if (t.stopped || !t.hasEngine) target = 0;
  t.climb = 0;
  if (target > 0 && t.speed <= target) {
    // acelera conforme potência e peso, e perde velocidade na subida mesmo que viesse no máximo; nunca para de vez nela
    const next = t.speed + t.accel(w) * dtMove;
    t.work = next < target ? 1 : Math.max(0.45, Math.min(1, 0.45 + t.climb));
    t.speed = Math.min(target, Math.max(Math.min(CRAWL, target), next));
    t.climbed += t.climb * passed;
  } else {
    t.work = target > 0 || t.speed > 0 ? 0.1 : 0;
    t.speed = Math.max(target, t.speed - DECEL * 1.6 * dtMove);
  }

  let move = t.speed * dtMove;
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
    claim(w, t, s);
    C += s.len;
  }
  if (t.head > C) t.head = C;
  passWaypoint(w, t, eco.day);
  // descarta trechos que ficaram para trás do último vagão
  while (t.segs.length > 1 && t.head - t.length > t.segs[0].len + 0.05) {
    t.head -= t.segs[0].len;
    const gone = t.segs.shift()!;
    releaseSeg(w, t, gone);
  }

  if (!arrived) {
    t.waiting = 0;
    return null;
  }
  t.speed = 0;
  if (stop.kind === 'signal') {
    waitForPath(w, t, dt, trains);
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

/** Um trem fora do depósito, visto pela busca de colisões: a ponta, o comprimento e, se alguém chega perto, os vagões e a caixa que os contém. */
interface Body {
  t: Train;
  x: number;
  y: number;
  length: number;
  cars: CarPoint[] | null;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pares de trens que se tocaram (trilhos sem sinais, cruzamentos...). Compara do mais barato ao mais caro: pontas, caixas e só então os vagões. */
export function findCollisions(w: World, trains: readonly Train[]): [Train, Train][] {
  const out: [Train, Train][] = [];
  const bodies: Body[] = [];
  for (const t of trains) {
    if (t.inDepot) continue;
    const [x, y] = t.pointAt(t.head);
    bodies.push({ t, x, y, length: t.length, cars: null, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
  }
  const carsOf = (b: Body) => {
    if (b.cars) return b.cars;
    b.cars = carPoints(w, b.t);
    for (const p of b.cars) {
      b.x0 = Math.min(b.x0, p.x);
      b.x1 = Math.max(b.x1, p.x);
      b.y0 = Math.min(b.y0, p.y);
      b.y1 = Math.max(b.y1, p.y);
    }
    return b.cars;
  };
  for (let a = 0; a < bodies.length; a++) {
    const A = bodies[a];
    for (let b = a + 1; b < bodies.length; b++) {
      const B = bodies[b];
      if (Math.abs(A.x - B.x) + Math.abs(A.y - B.y) > A.length + B.length + 1.5) continue;
      if (A.t.state === 'crashed' && B.t.state === 'crashed') continue;
      const ps = carsOf(A);
      const qs = carsOf(B);
      if (A.x0 - B.x1 > HIT || B.x0 - A.x1 > HIT || A.y0 - B.y1 > HIT || B.y0 - A.y1 > HIT) continue;
      const touch = ps.some(
        (p) =>
          p.layer !== LAYER_DEPOT && qs.some((q) => q.layer === p.layer && (p.x - q.x) ** 2 + (p.y - q.y) ** 2 < HIT * HIT && Math.abs(q.z - p.z) <= 0.6),
      );
      if (touch) out.push([A.t, B.t]);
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
  t.owner = w.railOwner[w.idx(w.railDepots[depotId].x, w.railDepots[depotId].y)];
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
  return { length, power, mass, maxSpeed, slowest, flat: hold(0), climb: hold(mass * hillPull(Math.min(1, HILL / length))), capacity };
}
