import {
  pushToast,
  useGame,
  type CursorTag,
  type ConsistInfo,
  type DepotInfo,
  type HoverInfo,
  type OrdersInfo,
  type RailDepotInfo,
  type StationCargoInfo,
  type StationInfo,
  type TownInfo,
  type Tool,
  type VehicleInfo,
} from '../store';
import { CARGO, CARGO_IDS, fmtAmount, type CargoId } from './economy/cargo';
import { Economy } from './economy/Economy';
import { clamp, tileToWorld } from './core/constants';
import { Rng } from './core/rng';
import { applyManifestOverrides, buildProceduralSprites } from './gfx/buildSprites';
import type { VehicleKind } from './gfx/paintVehicles';
import { SpriteRegistry } from './gfx/registry';
import { bit, LAYER_BRIDGE, LAYER_DEPOT, LAYER_TUNNEL, makeSeg, PIECE_EDGES, PIECE_NAMES, pickPiece, railDragPath, TRACK_X, TRACK_Y, type Placement } from './rail/track';
import { HEIGHT_PX } from './world/World';
import { renderMinimapBase } from './render/minimap';
import { Renderer, type OverlayArrow, type OverlayState, type SignalView, type VehicleView } from './render/Renderer';
import { CompanyVehicle, reachableStops, ROAD_VEHICLE_SPEC, type RoadArrival, type RoadCargo } from './sim/CompanyVehicle';
import { RoadVehicle, trafficKey, type RoadTraffic } from './sim/RoadVehicle';
import { SIGNAL_TYPE_KEYS, SIGNAL_TYPE_NAMES, signalDirection, signalRed, busyKeys } from './sim/signals';
import { releaseAll } from './sim/pbs';
import {
  carPoints,
  closedCrossings,
  findCollisions,
  KMH_PER_TILE,
  Train,
  trainInDepot,
  updateTrain,
  type ArrivalEvent,
  type Order,
  type TrainKind,
  CRASH_TIME,
} from './sim/Train';
import {
  CAR_SPECS,
  carSprite,
  carValue,
  makeCar,
  MAX_CARS,
  presetCars,
  presetCost,
  REFIT_COST,
  refitCar,
  type CarSpecId,
  type EngineId,
} from './sim/catalog';
import { jumpOrder, resolveJumps, stationOrder } from './sim/orders';
import { segPoint } from './rail/graph';
import {
  applyRoad,
  applyTrack,
  buildDepot,
  buildRoadStop,
  buildStation,
  checkDemolish,
  checkDepot,
  checkRoad,
  checkRoadStop,
  checkSignal,
  checkStationTile,
  checkTrack,
  COST,
  cycleSignal,
  demolish,
  depotDirFor,
  planBridge,
  planTunnel,
  railDepotDirFor,
  checkRailDepot,
  buildRailDepot,
  buildBridge,
  buildTunnel,
  buildWaypoint,
  checkWaypoint,
  nearbyStation,
  spreadOk,
  STATION_SPREAD,
  roadDragPlan,
  SIGNAL_LABEL,
  structureSpan,
  structureTiles,
  type Check,
  type RoadPlacement,
  type StructurePlan,
} from './world/construction';
import { generateWorld } from './world/generate';
import { applyTerra, planLevel, planRaise, type TerraPlan } from './world/terraform';
import {
  AD_CAMPAIGN_COST,
  adjustRating,
  FUND_BUILDINGS_COST,
  growthInterval,
  growTown,
  initTown,
  RATING_BUILD_MIN,
  RATING_DEMOLISH_MIN,
  RATING_HOUSE_DOWN,
  RATING_TREE_DOWN,
  ratingLabel,
  recountPopulation,
  townZone,
  updateRadius,
} from './world/towns';
import { HOUSE_LABEL, HOUSES } from './world/houses';
import { CROP_NAMES, EDGE_DX, EDGE_DY, EDGE_MID, INDUSTRY_CARGO, Obj, Terrain } from './world/types';
import type { World } from './world/World';

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 3;
const DAYS_PER_SECOND = 0.5;

const money = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

const NEXT_SIGNAL_LABEL = ['remover', 'duas vias', 'mão única', 'inverter mão única'];

export class Game {
  world!: World;
  renderer!: Renderer;
  readonly minimapCanvas = document.createElement('canvas');

  private reg = new SpriteRegistry();
  private trains: Train[] = [];
  private cars: RoadVehicle[] = [];
  private fleet: CompanyVehicle[] = [];
  private rng = new Rng((Date.now() & 0xffffff) ^ 0x5bd1e995);
  private nextTrainId = 1;
  private nextRoadId = 1;
  private mounted = false;
  private disposers: (() => void)[] = [];
  private mouse = { sx: 0, sy: 0, inside: false, ctrl: false };
  private hoverKey = '';
  private drag: { tx: number; ty: number } | null = null;
  private pan: { sx: number; sy: number; cx: number; cy: number; moved: boolean } | null = null;
  private keys = new Set<string>();
  private targetZoom = 1;
  private zoomAnchor: { sx: number; sy: number } | null = null;
  private dayAcc = 0;
  private publishTimer = 0;
  private fxTimer = 0;
  private signalTimer = 0;
  private labelTimer = 0;
  eco!: Economy;
  private minimapTimer = -1;
  private visited = new Set<number>();
  private firstDelivery = new Set<string>();
  private dirty = new Set<number>();
  private overlayDirty = true;
  private townDay = -1;
  private townMonth = -1;
  private townLabelsDirty = false;

  // ------------------------------------------------------------ ciclo de vida

  async mount(host: HTMLElement) {
    if (this.mounted) return;
    this.mounted = true;
    const set = useGame.setState;

    set({ loading: 'Pintando sprites…' });
    await nextFrame();
    buildProceduralSprites(this.reg);
    await applyManifestOverrides(this.reg);

    set({ loading: 'Gerando o mundo…' });
    await nextFrame();
    const seedParam = Number(new URLSearchParams(location.search).get('seed'));
    const seed = seedParam || Math.floor(Math.random() * 1e6);
    const gen = generateWorld(seed);
    this.world = gen.world;
    console.info(`[mundo] seed=${seed} (use ?seed=${seed} para repetir este mapa)`);

    set({ loading: 'Montando a cena…' });
    await nextFrame();
    this.renderer = new Renderer(this.reg, this.world);
    await this.renderer.init(host);
    this.renderer.buildAll();

    this.eco = new Economy(this.world);
    for (const t of this.world.towns) initTown(t);
    for (const sp of gen.spawns) {
      let total = 0;
      for (const s of sp.segs) total += s.len;
      const id = this.nextTrainId++;
      // começa sem "última estação" para já parar e carregar na plataforma onde nasceu
      const t = new Train(id, `Trem ${id}`, presetCars(sp.kind, 0), sp.segs, total, -1);
      const cargo = t.mainCargo;
      // as linhas de demonstração já vêm em operação: estações recebendo a carga, com um pouco esperando
      for (const sid of [sp.lastStation, sp.otherStation]) {
        const st = this.world.stations[sid];
        if (!st) continue;
        const g = this.eco.goods(st, cargo);
        g.enabled = true;
        g.lastVisit = 0;
        if (this.eco.supplies(st, cargo)) g.waiting = Math.round(t.load.capacity * 0.75);
      }
      // ordens de exemplo: passageiros vai-e-volta; carvão enche na mina e descarrega na usina
      t.orders =
        sp.kind === 'coal'
          ? [stationOrder(sp.lastStation, 'full'), stationOrder(sp.otherStation, 'none', 'unload')]
          : [stationOrder(sp.lastStation), stationOrder(sp.otherStation)];
      t.lastService = 0;
      this.trains.push(t);
    }
    this.spawnCars();

    const f = tileToWorld(gen.focus.x + 0.5, gen.focus.y + 0.5);
    this.renderer.cam.x = f.x;
    this.renderer.cam.y = f.y;
    this.renderer.cam.zoom = this.targetZoom = 1.25;
    this.renderer.applyCamera();

    this.disposers.push(this.world.onTileChange((x, y) => this.dirty.add(this.world.idx(x, y))));
    this.bindInput();
    this.renderer.app.ticker.add((tk) => this.update(Math.min(0.05, tk.deltaMS / 1000)));
    renderMinimapBase(this.world, this.minimapCanvas);

    set({ loading: null, money: this.world.money, minimapRev: 1, zoom: this.renderer.cam.zoom });
    this.setTool('pan');
    pushToast(
      {
        kind: 'news',
        title: 'Ferrovias Horizonte fundada!',
        text: 'Ferrovia: trilhos (1), sinais (2), ponte (3), túnel (4), estação (5), depósito (6) — trens são comprados no depósito. Rodovia: estrada (7), ponto (8), garagem (9). Terreno (T).',
      },
      7000,
    );
  }

  unmount() {
    for (const d of this.disposers) d();
    this.disposers = [];
    this.renderer?.destroy();
    this.mounted = false;
  }

  // ------------------------------------------------------------ API para a UI

  setTool(tool: Tool) {
    this.drag = null;
    useGame.setState({ tool, cursorTag: null });
    if (this.renderer) this.renderer.canvas.style.cursor = tool === 'pan' ? 'grab' : 'crosshair';
    this.overlayDirty = true;
  }

  setSpeed(speed: 0 | 1 | 2 | 4) {
    useGame.setState({ speed });
  }

  togglePause() {
    const s = useGame.getState();
    this.setSpeed(s.speed === 0 ? 1 : 0);
  }

  rotateStationAxis() {
    useGame.setState((s) => ({ stationAxis: s.stationAxis === 0 ? 1 : 0 }));
    this.overlayDirty = true;
  }

  setTerraMode(mode: 'raise' | 'lower' | 'level') {
    useGame.setState({ terraMode: mode });
    this.overlayDirty = true;
  }

  setBridgeKind(kind: 'rail' | 'road') {
    useGame.setState({ bridgeKind: kind });
    this.overlayDirty = true;
  }

  setStationMode(mode: 'station' | 'waypoint') {
    useGame.setState({ stationMode: mode });
    this.overlayDirty = true;
  }

  setStationAxis(axis: 0 | 1) {
    useGame.setState({ stationAxis: axis });
    this.overlayDirty = true;
  }

  setSignalType(type: number) {
    useGame.setState({ signalType: type });
    this.overlayDirty = true;
  }

  toggleFullLoad(key: string) {
    const id = Number(key.slice(1));
    const t = this.trains.find((x) => x.id === id);
    if (!t) return;
    t.fullLoad = !t.fullLoad;
    pushToast(
      {
        kind: 'info',
        title: `${t.name}: ${t.fullLoad ? 'carga completa' : 'carga normal'}`,
        text: t.fullLoad ? 'Vai esperar encher nas estações que fornecem a carga dele.' : 'Parte assim que não houver mais o que carregar.',
      },
      2500,
    );
    this.publishTimer = 0;
  }

  openStation(id: number | null) {
    useGame.setState({ station: id === null ? null : this.stationInfo(id), depot: null, orders: null, railDepot: null, town: null });
    this.overlayDirty = true;
  }

  // ------------------------------------------------------------ ordens (como no OpenTTD)

  private trainById(id: number) {
    return this.trains.find((t) => t.id === id);
  }

  /** Veículo com ordens a partir da chave ("t3" trem, "r5" rodoviário). */
  private orderable(key: string): Train | CompanyVehicle | undefined {
    const id = Number(key.slice(1));
    return key[0] === 't' ? this.trainById(id) : this.fleet.find((v) => v.id === id);
  }

  /** Abre/fecha a janela de ordens de um veículo. */
  openOrders(key: string | null) {
    useGame.setState({ orders: key === null ? null : this.ordersInfo(key, false), depot: null, station: null, railDepot: null, town: null });
    this.overlayDirty = true;
  }

  /** Modo "clique numa estação para adicionar à rota". */
  setOrderPick(on: boolean) {
    const o = useGame.getState().orders;
    if (!o) return;
    useGame.setState({ orders: this.ordersInfo(o.key, on) });
    if (on) this.setTool('pan');
    this.renderer.canvas.style.cursor = on ? 'copy' : 'grab';
    this.overlayDirty = true;
  }

  /** Veículos que usam a mesma lista de ordens (ordens compartilhadas). */
  private sharers(v: Train | CompanyVehicle): (Train | CompanyVehicle)[] {
    return [...this.trains, ...this.fleet].filter((o) => o.orders === v.orders);
  }

  private changedOrders(key: string) {
    const v = this.orderable(key);
    for (const o of v ? this.sharers(v) : []) {
      if (o instanceof Train) o.replan(this.world);
      else o.replan();
    }
    const o = useGame.getState().orders;
    if (o?.key === key) useGame.setState({ orders: this.ordersInfo(key, o.picking) });
    this.publishTimer = 0;
    this.overlayDirty = true;
  }

  addOrder(key: string, kind: 'station' | 'depot' | 'waypoint', target: number) {
    const v = this.orderable(key);
    if (!v) return;
    const prev = v.orders[v.orders.length - 1];
    if (prev && prev.kind === kind && prev.target === target) {
      pushToast({ kind: 'error', title: 'Ordem repetida', text: 'Esse destino já é o último da lista.' }, 2500);
      return;
    }
    v.orders.push({ kind, target, load: 'normal', unload: 'normal' });
    if (v.orders.length === 1) for (const o of this.sharers(v)) o.cur = 0;
    this.changedOrders(key);
  }

  /** Ordem condicional: "saltar para a ordem N se ...". */
  addJump(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    v.orders.push(jumpOrder(0));
    this.changedOrders(key);
  }

  removeOrder(key: string, i: number) {
    const v = this.orderable(key);
    if (!v || !v.orders[i]) return;
    v.orders.splice(i, 1);
    // saltos apontam por índice: corrige
    for (const o of v.orders) if (o.kind === 'jump' && o.target > i) o.target--;
    for (const o of this.sharers(v)) {
      if (i < o.cur) o.cur--;
      if (o.cur >= o.orders.length) o.cur = 0;
    }
    this.changedOrders(key);
  }

  moveOrder(key: string, i: number, d: -1 | 1) {
    const v = this.orderable(key);
    const j = i + d;
    if (!v || !v.orders[i] || !v.orders[j]) return;
    [v.orders[i], v.orders[j]] = [v.orders[j], v.orders[i]];
    for (const o of v.orders) if (o.kind === 'jump') o.target = o.target === i ? j : o.target === j ? i : o.target;
    for (const o of this.sharers(v)) {
      if (o.cur === i) o.cur = j;
      else if (o.cur === j) o.cur = i;
    }
    this.changedOrders(key);
  }

  /** Passa a usar a mesma lista de ordens de outro veículo (mudanças valem para os dois). */
  shareOrders(key: string, from: string) {
    const v = this.orderable(key);
    const f = this.orderable(from);
    if (!v || !f || v === f) return;
    v.orders = f.orders;
    v.cur = 0;
    v.legStart = -1;
    this.changedOrders(key);
    pushToast({ kind: 'info', title: 'Ordens compartilhadas', text: `${v.name} agora segue as mesmas ordens de ${f.name}.` }, 2500);
  }

  /** Copia as ordens de outro veículo (listas independentes). */
  copyOrders(key: string, from: string) {
    const v = this.orderable(key);
    const f = this.orderable(from);
    if (!v || !f || v === f) return;
    v.orders = f.orders.map((o) => ({ ...o }));
    v.cur = 0;
    v.legStart = -1;
    this.changedOrders(key);
  }

  /** Deixa de compartilhar: fica com uma cópia própria. */
  unshareOrders(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    v.orders = v.orders.map((o) => ({ ...o }));
    this.changedOrders(key);
  }

  setAutofill(key: string, on: boolean) {
    const v = this.orderable(key);
    if (!v) return;
    v.autofill = on;
    if (on) v.lateness = 0;
    this.changedOrders(key);
  }

  resetLateness(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    for (const o of this.sharers(v)) o.lateness = 0;
    this.changedOrders(key);
  }

  setOrder(key: string, i: number, patch: Partial<Pick<Order, 'load' | 'unload' | 'via' | 'wait' | 'travel' | 'cond' | 'cmp' | 'value' | 'target'>>) {
    const v = this.orderable(key);
    if (!v || !v.orders[i]) return;
    Object.assign(v.orders[i], patch);
    this.changedOrders(key);
  }

  /** "Ir para" esta ordem agora (pula as anteriores). */
  skipToOrder(key: string, i: number) {
    const v = this.orderable(key);
    if (!v || !v.orders[i]) return;
    v.cur = i;
    v.legStart = -1;
    if (v instanceof Train) {
      v.leftStation = true;
      resolveJumps(v, v.condCtx(this.dayAcc));
    } else resolveJumps(v, v.condCtx());
    this.changedOrders(key);
  }

  clearOrders(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    // ordens compartilhadas: só este veículo fica sem (os outros mantêm a lista)
    v.orders = [];
    v.cur = 0;
    this.changedOrders(key);
  }

  /** Inverte o sentido do trem (ele para e segue para o outro lado). */
  reverseTrain(key: string) {
    const t = this.trainById(Number(key.slice(1)));
    if (!t || t.inDepot || t.state === 'service') return;
    if (t.state === 'load') t.departed(this.dayAcc);
    t.speed = 0;
    t.state = 'turn';
    t.timer = 0.6;
    t.leftStation = true;
    this.publishTimer = 0;
  }

  /** Iniciar/parar (como o botão vermelho/verde do OpenTTD). */
  toggleStop(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    v.stopped = !v.stopped;
    this.publishTimer = 0;
  }

  /** Manda o veículo para a revisão agora (no depósito/garagem alcançável mais próximo). */
  sendToDepot(key: string) {
    if (key[0] === 'r') {
      const v = this.fleet.find((x) => x.id === Number(key.slice(1)));
      if (!v) return;
      if (v.sendToDepot(this.world)) pushToast({ kind: 'info', title: `${v.name} vai para a garagem`, text: 'Revisão na garagem alcançável mais próxima.' }, 2500);
      else pushToast({ kind: 'error', title: 'Sem garagem', text: 'Nenhuma garagem alcançável por estrada.' }, 2500);
      return;
    }
    const t = this.trainById(Number(key.slice(1)));
    if (!t) return;
    t.lastService = -1e9; // vence a revisão: o próximo dia procura um depósito
    t.lastDay = -1;
    pushToast({ kind: 'info', title: `${t.name} vai para a manutenção`, text: 'Ele procura o depósito alcançável mais próximo.' }, 2500);
  }

  private ordersInfo(key: string, picking: boolean): OrdersInfo | null {
    const v = this.orderable(key);
    if (!v) return null;
    const w = this.world;
    const isTrain = v instanceof Train;
    const spec = CARGO[isTrain ? v.mainCargo : v.hold.cargo];
    return {
      key,
      vehicle: isTrain ? 'train' : v.stopKind,
      name: v.name,
      cargoName: spec.name,
      cargoColor: spec.css,
      cur: v.cur,
      items: v.orders.map((o) => {
        const base = { target: o.target, load: o.load, unload: o.unload, via: !!o.via, wait: o.wait, travel: o.travel };
        if (o.kind === 'jump') return { ...base, kind: 'jump', name: '', missing: false, cond: o.cond, cmp: o.cmp, value: o.value };
        if (o.kind === 'waypoint') {
          const p = w.waypoints[o.target];
          return { ...base, kind: 'waypoint', name: p?.name ?? '—', missing: !p || !!p.removed };
        }
        if (o.kind === 'depot') {
          const d = isTrain ? w.railDepots[o.target] : w.depots[o.target];
          return { ...base, kind: 'depot', name: d?.name ?? '—', missing: !d || !!d.removed };
        }
        const st = w.stations[o.target];
        return { ...base, kind: 'station', name: st?.name ?? '—', missing: !st || !!st.removed };
      }),
      picking,
      status: isTrain ? this.trainStatus(v) : this.roadStatus(v),
      lost: isTrain ? v.lost : v.noRoute,
      shared: this.sharers(v).length - 1,
      others: (isTrain ? this.trains : this.fleet.filter((f) => f.stopKind === (v as CompanyVehicle).stopKind))
        .filter((o) => o !== v)
        .map((o) => ({ key: `${o instanceof Train ? 't' : 'r'}${o.id}`, name: o.name, shared: o.orders === v.orders })),
      autofill: v.autofill,
      lateness: v.lateness,
      cycle: v.orders.length && v.orders.every((o) => o.kind === 'jump' || o.travel !== undefined)
        ? Math.round(v.orders.reduce((a, o) => a + (o.travel ?? 0) + (o.wait ?? 0), 0))
        : null,
    };
  }

  private trainStatus(t: Train) {
    const w = this.world;
    const here = w.stations[t.lastStation]?.name ?? '—';
    if (t.state === 'crashed') return 'Destruído num acidente';
    if (t.state === 'service') return `Em manutenção — ${w.railDepots[t.inDepotId]?.name ?? 'depósito'}`;
    if (t.inDepot) return t.stopped ? `Parado no ${w.railDepots[t.inDepotId]?.name ?? 'depósito'}` : 'Saindo do depósito';
    if (t.state === 'broken') return 'Quebrado! Aguardando conserto';
    if (!t.hasEngine) return 'Sem locomotiva';
    if (t.stopped) return 'Parado';
    if (t.state === 'load') {
      if (t.waitingFull) return `Esperando carga completa em ${here}`;
      return `Carregando em ${here}`;
    }
    if (t.state === 'turn') return 'Invertendo sentido';
    if (t.waiting > 0) return 'Aguardando sinal';
    const g = t.goal;
    if (g) {
      const dest = g.kind === 'depot' ? (w.railDepots[g.id]?.name ?? 'depósito') : g.kind === 'waypoint' ? (w.waypoints[g.id]?.name ?? '—') : (w.stations[g.id]?.name ?? '—');
      const verb = g.kind === 'depot' ? 'Indo para manutenção em' : g.kind === 'waypoint' ? 'Passando por' : 'Indo para';
      return t.lost ? `Perdido — sem caminho até ${dest}` : `${verb} ${dest}`;
    }
    return Math.round(t.speed * KMH_PER_TILE) === 0 ? 'Parado' : 'Em viagem (sem ordens)';
  }

  private roadStatus(v: CompanyVehicle) {
    const w = this.world;
    if (v.state === 'service') return `Em revisão — ${w.depots[v.inDepotId]?.name ?? 'garagem'}`;
    if (v.state === 'broken') return 'Quebrado! Aguardando conserto';
    if (v.stopped) return 'Parado';
    if (v.depotTarget >= 0) return `Indo para ${v.serviceDepot >= 0 ? 'revisão em ' : ''}${w.depots[v.depotTarget]?.name ?? 'garagem'}`;
    if (v.state === 'load') return v.lastStop < 0 ? 'Saindo da garagem' : `Carregando em ${w.stations[v.lastStop]?.name ?? '—'}`;
    if (v.noRoute) return v.orders.length ? `Perdido — sem caminho até ${w.stations[v.target]?.name ?? '—'}` : 'Sem rota — construa pontos';
    if (v.target >= 0) return `Indo para ${w.stations[v.target]?.name ?? '—'}`;
    return 'Em viagem';
  }

  // ------------------------------------------------------------ depósito ferroviário

  openRailDepot(id: number | null) {
    useGame.setState({ railDepot: id === null ? null : this.railDepotInfo(id), depot: null, station: null, orders: null, town: null });
  }

  private railDepotInfo(id: number): RailDepotInfo | null {
    const d = this.world.railDepots[id];
    if (!d || d.removed) return null;
    const inside = this.trains.filter((t) => t.inDepot && t.inDepotId === id);
    return {
      id,
      name: d.name,
      inside: inside.map((t) => t.id),
      trains: inside.map((t) => this.consistInfo(t)),
    };
  }

  /** Dados da composição para a janela do depósito. */
  private consistInfo(t: Train): ConsistInfo {
    const caps: Partial<Record<CargoId, number>> = {};
    for (const h of t.holds) caps[h.cargo] = (caps[h.cargo] ?? 0) + h.capacity;
    return {
      key: `t${t.id}`,
      id: t.id,
      name: t.name,
      stopped: t.stopped,
      cars: t.consist.map((c) => {
        const spec = CAR_SPECS[c.spec];
        return {
          spec: c.spec,
          name: spec.name,
          type: spec.type,
          sprite: carSprite(c),
          cargo: c.cargo,
          cargoName: c.cargo ? CARGO[c.cargo].name : null,
          cargoColor: c.cargo ? CARGO[c.cargo].css : null,
          capacity: c.hold?.capacity ?? 0,
          refits: (Object.keys(spec.capacity) as CargoId[]).map((k) => ({ cargo: k, name: CARGO[k].name, capacity: spec.capacity[k]! })),
          value: carValue(c, this.dayAcc),
        };
      }),
      maxSpeedKmh: Math.round(t.maxSpeed * KMH_PER_TILE),
      power: t.power,
      weight: Math.round(t.mass),
      capacity: Object.entries(caps).map(([c, v]) => ({ cargo: c, name: CARGO[c as CargoId].name, color: CARGO[c as CargoId].css, amount: v!, unit: CARGO[c as CargoId].unit })),
      value: t.consist.reduce((s, c) => s + carValue(c, this.dayAcc), 0),
    };
  }

  private spend(cost: number, at?: { x: number; y: number }) {
    const w = this.world;
    if (w.money < cost) {
      pushToast({ kind: 'error', title: 'Não foi possível', text: 'Dinheiro insuficiente' }, 3000);
      return false;
    }
    w.money -= cost;
    useGame.setState({ money: w.money });
    if (at && cost > 0) this.renderer.popup(at.x, at.y, `-${money(cost)}`, 0xffd166);
    return true;
  }

  /** Compra um trem pronto no depósito: ele nasce parado lá dentro, esperando ordens. */
  buyTrainAtDepot(depotId: number, kind: TrainKind) {
    const w = this.world;
    const d = w.railDepots[depotId];
    if (!d || d.removed || !this.spend(presetCost(kind), d)) return;
    const cars = presetCars(kind, this.dayAcc);
    const t = trainInDepot(w, depotId, cars, this.nextTrainId++, this.engineReliability(cars[0].spec), this.dayAcc);
    this.trains.push(t);
    pushToast({ kind: 'success', title: `${t.name} pronto no ${d.name}`, text: 'Dê as ordens e clique em Partir (▶).' });
    this.publishTimer = 0;
    useGame.setState({ railDepot: this.railDepotInfo(depotId) });
  }

  private engineReliability(spec: CarSpecId) {
    const base = CAR_SPECS[spec].type === 'engine' ? CAR_SPECS[spec].reliability : 90;
    return Math.min(99, base + this.rng.float(-4, 4));
  }

  /** Compra só uma locomotiva: vira um trem novo (sem vagões) dentro do depósito. */
  buyEngine(depotId: number, engine: EngineId) {
    const w = this.world;
    const d = w.railDepots[depotId];
    if (!d || d.removed || !this.spend(CAR_SPECS[engine].cost, d)) return;
    const t = trainInDepot(w, depotId, [makeCar(engine, this.dayAcc)], this.nextTrainId++, this.engineReliability(engine), this.dayAcc);
    this.trains.push(t);
    this.publishTimer = 0;
    useGame.setState({ railDepot: this.railDepotInfo(depotId), depotSel: `t${t.id}` });
  }

  /** O trem está parado dentro de um depósito (única situação em que dá para mexer na composição)? */
  private editableTrain(key: string): Train | null {
    const t = this.trainById(Number(key.slice(1)));
    if (!t) return null;
    if (!t.inDepot || !t.stopped || t.state === 'service') {
      pushToast({ kind: 'error', title: 'Não foi possível', text: 'O trem precisa estar parado dentro de um depósito.' }, 3000);
      return null;
    }
    return t;
  }

  private changedConsist(t: Train) {
    t.refreshConsist();
    t.fitInDepot(this.world);
    this.publishTimer = 0;
    useGame.setState({ railDepot: this.railDepotInfo(t.inDepotId) });
  }

  /** Engata um veículo (vagão ou locomotiva extra) no fim do trem. */
  addCar(key: string, spec: CarSpecId, cargo?: CargoId) {
    const t = this.editableTrain(key);
    if (!t) return;
    if (t.consist.length >= MAX_CARS) {
      pushToast({ kind: 'error', title: 'Trem longo demais', text: `No máximo ${MAX_CARS} veículos por trem.` }, 3000);
      return;
    }
    const d = this.world.railDepots[t.inDepotId];
    if (!this.spend(CAR_SPECS[spec].cost, d)) return;
    t.consist.push(makeCar(spec, this.dayAcc, cargo));
    this.changedConsist(t);
  }

  /** Vende um veículo da composição (o trem some se ficar vazio). */
  removeCar(key: string, index: number) {
    const t = this.editableTrain(key);
    if (!t || !t.consist[index]) return;
    const car = t.consist[index];
    const refund = carValue(car, this.dayAcc);
    this.world.money += refund;
    useGame.setState({ money: this.world.money });
    t.consist.splice(index, 1);
    const depot = t.inDepotId;
    if (!t.consist.length) {
      this.trains = this.trains.filter((x) => x !== t);
      useGame.setState({ railDepot: this.railDepotInfo(depot) });
      this.publishTimer = 0;
      return;
    }
    this.changedConsist(t);
  }

  /** Reforma: troca a carga de um vagão (ou de todos com idx = -1). A carga a bordo se perde. */
  refit(key: string, index: number, cargo: CargoId) {
    const t = this.editableTrain(key);
    if (!t) return;
    const targets = index < 0 ? t.consist.filter((c) => CAR_SPECS[c.spec].capacity[cargo] && c.cargo !== cargo) : [t.consist[index]].filter(Boolean);
    if (!targets.length) return;
    const d = this.world.railDepots[t.inDepotId];
    if (!this.spend(REFIT_COST * targets.length, d)) return;
    for (const c of targets) refitCar(c, cargo);
    this.changedConsist(t);
  }

  renameTrain(key: string, name: string) {
    const t = this.trainById(Number(key.slice(1)));
    if (!t || !name.trim()) return;
    t.name = name.trim().slice(0, 28);
    this.publishTimer = 0;
  }

  /** Seleção na janela do depósito (qual trem está sendo montado). */
  selectDepotTrain(key: string | null) {
    useGame.setState({ depotSel: key });
  }


  private spriteCache = new Map<string, string>();

  /** Imagem (data URL) de um sprite do atlas — para mostrar veículos nas janelas. */
  spriteURL(key: string): string {
    let url = this.spriteCache.get(key);
    if (url) return url;
    const e = this.reg.get(key);
    const src = e.texture.source.resource as CanvasImageSource;
    const f = e.texture.frame;
    const c = document.createElement('canvas');
    c.width = f.width;
    c.height = f.height;
    c.getContext('2d')!.drawImage(src, f.x, f.y, f.width, f.height, 0, 0, f.width, f.height);
    url = c.toDataURL();
    this.spriteCache.set(key, url);
    return url;
  }

  setRoadStopKind(kind: 'bus' | 'truck') {
    useGame.setState({ roadStopKind: kind });
    this.overlayDirty = true;
  }

  zoomBy(f: number) {
    this.targetZoom = clamp(this.targetZoom * f, ZOOM_MIN, ZOOM_MAX);
    this.zoomAnchor = null;
  }

  centerOnTile(x: number, y: number) {
    const p = tileToWorld(x, y);
    this.renderer.cam.x = p.x;
    this.renderer.cam.y = p.y;
    useGame.setState({ followId: null });
    this.overlayDirty = true;
  }

  follow(id: string | null) {
    useGame.setState({ followId: id });
    if (id !== null && this.targetZoom < 1) this.targetZoom = 1.4;
  }

  sellVehicle(key: string) {
    const id = Number(key.slice(1));
    let refund = 0;
    let name = '';
    let pos: [number, number] = [0, 0];
    if (key[0] === 't') {
      const t = this.trains.find((x) => x.id === id);
      if (!t) return;
      this.trains = this.trains.filter((x) => x !== t);
      releaseAll(this.world, t);
      refund = t.state === 'crashed' ? 0 : t.consist.reduce((s, c) => s + carValue(c, this.dayAcc), 0);
      name = t.name;
      pos = t.pointAt(t.head);
    } else {
      const v = this.fleet.find((x) => x.id === id);
      if (!v) return;
      this.fleet = this.fleet.filter((x) => x !== v);
      refund = Math.round((v.type === 'bus' ? COST.bus : COST.truck) * 0.5);
      name = v.name;
      const p = v.pose();
      pos = [p.x, p.y];
    }
    this.world.money += refund;
    this.renderer.popup(pos[0] - 0.5, pos[1] - 0.5, `+${money(refund)}`, 0x7ee787);
    if (useGame.getState().followId === key) useGame.setState({ followId: null });
    if (useGame.getState().selectedVehicle === key) useGame.setState({ selectedVehicle: null });
    useGame.setState({ money: this.world.money });
    pushToast({ kind: 'info', title: `${name} vendido`, text: `Reembolso de ${money(refund)}.` });
    this.publishTimer = 0;
  }

  openDepot(id: number | null) {
    if (id === null) {
      useGame.setState({ depot: null });
      return;
    }
    useGame.setState({ depot: this.depotInfo(id), station: null, orders: null, railDepot: null, town: null });
  }

  buyRoadVehicle(depotId: number, cargo: RoadCargo) {
    const w = this.world;
    const d = w.depots[depotId];
    if (!d || d.removed) return;
    const cost = cargo === 'bus' ? COST.bus : COST.truck;
    if (w.money < cost) {
      pushToast({ kind: 'error', title: 'Não foi possível', text: 'Dinheiro insuficiente' }, 3000);
      return;
    }
    const id = this.nextRoadId++;
    const label = ROAD_VEHICLE_SPEC[cargo].label;
    const rel = Math.min(99, ROAD_VEHICLE_SPEC[cargo].reliability + this.rng.float(-4, 4));
    const v = new CompanyVehicle(id, `${label} ${id}`, cargo, depotId, d.x, d.y, d.dir, rel, this.dayAcc);
    // veículos comprados em sequência saem da garagem um de cada vez
    const queued = this.fleet.filter((o) => o.x === d.x && o.y === d.y).length;
    if (queued) {
      v.state = 'load';
      v.timer = queued * 1.8;
    }
    this.fleet.push(v);
    w.money -= cost;
    useGame.setState({ money: w.money });
    this.renderer.popup(d.x, d.y, `-${money(cost)}`, 0xffd166);
    const stops = reachableStops(w, d.x, d.y, v.stopKind);
    pushToast(
      stops.length
        ? { kind: 'success', title: `${v.name} em serviço`, text: `Rota automática por ${stops.length} ponto(s) de ${cargo === 'bus' ? 'ônibus' : 'carga'}. Leva ${v.cargoName.toLowerCase()}.` }
        : {
            kind: 'info',
            title: `${v.name} sem rota`,
            text: `Construa ${cargo === 'bus' ? 'pontos de ônibus' : 'terminais de carga'} ligados por estrada a esta garagem.`,
          },
    );
    this.publishTimer = 0;
  }

  minimapOverlay() {
    return {
      corners: this.renderer.viewCorners(),
      trains: this.trains.map((t) => t.pointAt(t.head)),
    };
  }

  // ------------------------------------------------------------ loop

  private update(dt: number) {
    const s = useGame.getState();
    const cam = this.renderer.cam;
    const screen = this.renderer.screen;
    const simDt = dt * s.speed;

    // teclado
    let kx = 0;
    let ky = 0;
    if (this.keys.has('arrowleft') || this.keys.has('a')) kx -= 1;
    if (this.keys.has('arrowright') || this.keys.has('d')) kx += 1;
    if (this.keys.has('arrowup') || this.keys.has('w')) ky -= 1;
    if (this.keys.has('arrowdown') || this.keys.has('s')) ky += 1;
    if (kx || ky) {
      cam.x += (kx * 900 * dt) / cam.zoom;
      cam.y += (ky * 900 * dt) / cam.zoom;
      if (s.followId !== null) useGame.setState({ followId: null });
      this.overlayDirty = true;
    }

    // zoom suave ancorado no cursor
    if (Math.abs(cam.zoom - this.targetZoom) > 1e-4) {
      const anchor = this.zoomAnchor ?? { sx: screen.width / 2, sy: screen.height / 2 };
      const before = {
        x: cam.x + (anchor.sx - screen.width / 2) / cam.zoom,
        y: cam.y + (anchor.sy - screen.height / 2) / cam.zoom,
      };
      cam.zoom +=(this.targetZoom - cam.zoom) * Math.min(1, dt * 14);
      if (Math.abs(cam.zoom - this.targetZoom) < 0.003) cam.zoom = this.targetZoom;
      if (s.followId === null) {
        cam.x = before.x - (anchor.sx - screen.width / 2) / cam.zoom;
        cam.y = before.y - (anchor.sy - screen.height / 2) / cam.zoom;
      }
      useGame.setState({ zoom: cam.zoom });
      this.overlayDirty = true;
    }

    // seguir veículo
    if (s.followId !== null) {
      const p = this.vehiclePos(s.followId);
      if (p) {
        const wp = tileToWorld(p[0], p[1]);
        cam.x += (wp.x - cam.x) * Math.min(1, dt * 5);
        cam.y += (wp.y - cam.y) * Math.min(1, dt * 5);
      } else useGame.setState({ followId: null });
    }

    const N = this.world.size;
    cam.x = clamp(cam.x, -N * 32, N * 32);
    cam.y = clamp(cam.y, 0, N * 32);

    // simulação
    if (simDt > 0) {
      for (const t of this.trains) {
        const ev = updateTrain(this.world, t, simDt, this.rng, this.trains, this.eco);
        if (ev) this.onArrival(ev);
        this.trainSmoke(t, simDt);
      }
      this.handleCollisions();
      this.world.closedCrossings = closedCrossings(this.world, this.trains);
      const traffic = this.trafficIndex();
      for (const c of this.cars) c.update(this.world, simDt, this.rng, traffic);
      for (const v of this.fleet) {
        const ev = v.update(this.world, simDt, this.rng, traffic, this.eco);
        if (ev) this.onRoadArrival(ev);
      }
      this.crossingCrashes();
      this.industrySmoke(simDt);
      this.dayAcc += simDt * DAYS_PER_SECOND;
      this.eco.tick(this.dayAcc);
      this.tickTowns();
      const day = Math.floor(this.dayAcc);
      if (day !== s.day) useGame.setState({ day });
    }

    // mudanças no mapa
    if (this.dirty.size) {
      this.crossingTiles = null;
      for (const i of this.dirty) this.renderer.refreshTile(i % N, (i / N) | 0);
      this.dirty.clear();
      this.minimapTimer = 0.25;
      this.hoverKey = '';
      this.overlayDirty = true;
      this.signalTimer = 0;
    }
    if (this.minimapTimer > 0) {
      this.minimapTimer -= dt;
      if (this.minimapTimer <= 0) {
        renderMinimapBase(this.world, this.minimapCanvas);
        useGame.setState((st) => ({ minimapRev: st.minimapRev + 1 }));
      }
    }

    this.signalTimer -= dt;
    if (this.signalTimer <= 0) {
      this.signalTimer = 0.12;
      this.renderer.syncSignals(this.signalViews());
    }

    this.renderer.syncVehicles(this.vehicleViews());
    this.renderer.update(dt, simDt);
    this.renderer.applyCamera();
    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.refreshPreview();
    }

    this.publishTimer -= dt;
    if (this.publishTimer <= 0) {
      this.publishTimer = 0.4;
      const st = useGame.getState();
      useGame.setState({
        vehicles: this.vehicleInfos(),
        depot: st.depot ? this.depotInfo(st.depot.id) : null,
        station: st.station ? this.stationInfo(st.station.id) : null,
        orders: st.orders ? this.ordersInfo(st.orders.key, st.orders.picking) : null,
        railDepot: st.railDepot ? this.railDepotInfo(st.railDepot.id) : null,
        town: st.town ? this.townInfo(st.town.id) : null,
      });
      this.drainNotices();
      // janela de ordens aberta: a rota desenhada acompanha o trem
      if (st.orders) this.overlayDirty = true;
    }

    // letreiros das estações com a carga esperando
    this.labelTimer -= dt;
    if (this.labelTimer <= 0) {
      this.labelTimer = 1;
      this.renderer.setStationSubtitles((st) => this.eco.waitingSummary(st));
    }
  }

  /** Dados da janela da estação. */
  private stationInfo(id: number): StationInfo | null {
    const w = this.world;
    const st = w.stations[id];
    if (!st || st.removed) return null;
    const c = this.eco.catchment(st);
    const cargo: StationCargoInfo[] = [];
    for (const cid of CARGO_IDS) {
      const g = st.cargo?.[cid];
      if (!g?.enabled && !c.supplies.includes(cid)) continue;
      const spec = CARGO[cid];
      cargo.push({
        id: cid,
        name: spec.name,
        color: spec.css,
        waiting: Math.floor(g?.waiting ?? 0),
        unit: spec.unit,
        rating: Math.round(((g?.rating ?? 175) / 255) * 100),
        enabled: !!g?.enabled,
      });
    }
    const names = (ids: string[]) => ids.map((k) => CARGO[k as CargoId]?.name ?? k);
    return {
      id,
      name: st.name,
      kind: st.kind,
      cargo,
      accepts: names(c.accepts),
      supplies: names(c.supplies),
      pop: c.pop,
      industries: c.industries.map((i) => w.industries[i].name),
      radius: c.radius,
    };
  }

  private vehiclePos(key: string): [number, number] | null {
    const id = Number(key.slice(1));
    if (key[0] === 't') {
      const t = this.trains.find((x) => x.id === id);
      return t ? t.pointAt(t.head - 1) : null;
    }
    const v = this.fleet.find((x) => x.id === id);
    if (!v) return null;
    const p = v.pose();
    return [p.x, p.y];
  }

  private vehicleViews(): VehicleView[] {
    const out: VehicleView[] = [];
    const w = this.world;
    for (const t of this.trains) {
      const poses = t.poses(w);
      for (let k = 0; k < poses.length; k++) {
        const p = poses[k];
        out.push({
          id: `t${t.id}_${k}`,
          kind: p.kind,
          dir: p.dir,
          x: p.x,
          y: p.y,
          z: p.z,
          hidden: p.hidden,
          bias: p.layer === LAYER_BRIDGE ? 0.8 : 0,
          tint: t.state === 'crashed' ? 0x4a4440 : undefined,
        });
      }
    }
    for (const c of [...this.cars, ...this.fleet]) {
      const p = c.pose();
      const id = c instanceof CompanyVehicle ? `r${c.id}` : `c${c.id}`;
      out.push({ id, kind: c.kind, dir: p.dir, x: p.x, y: p.y, z: c.zAt(w, p.x, p.y), hidden: c.hidden, bias: c.onBridge >= 0 ? 0.8 : 0 });
    }
    return out;
  }

  private crossingTiles: number[] | null = null;

  /** Luzes das passagens de nível (piscam com a cancela fechada). */
  private crossingViews(out: SignalView[]) {
    const w = this.world;
    if (!this.crossingTiles) {
      this.crossingTiles = [];
      for (let i = 0; i < w.size * w.size; i++) if (w.road[i] && w.track[i]) this.crossingTiles.push(i);
    }
    const blink = Math.floor(performance.now() / 450) % 2 ? 'a' : 'b';
    for (const i of this.crossingTiles) {
      const x = i % w.size;
      const y = (i / w.size) | 0;
      const alongX = w.track[i] === 1 << TRACK_X;
      const closed = w.closedCrossings.has(i);
      const spots: [number, number][] = alongX
        ? [
            [0.2, 0.1],
            [0.8, 0.9],
          ]
        : [
            [0.9, 0.2],
            [0.1, 0.8],
          ];
      spots.forEach(([u, v], k) => {
        out.push({ id: `x${i}_${k}`, x: x + u, y: y + v, z: w.surfaceZ(x + u, y + v), red: closed, key: `crossing.light.${closed ? blink : 'off'}` });
      });
    }
  }

  /** Sinais visíveis: um poste por sentido controlado, à direita do trilho, na entrada da peça. */
  private signalViews(): SignalView[] {
    const w = this.world;
    const out: SignalView[] = [];
    this.crossingViews(out);
    const busy = busyKeys(w, this.trains, null);
    for (const i of w.signalTiles) {
      const x = i % w.size;
      const y = (i / w.size) | 0;
      for (let p = 0; p < 6; p++) {
        const mode = w.signalAt(i, p);
        if (!mode) continue;
        const [e0, e1] = PIECE_EDGES[p];
        const dirs: [number, number][] = mode === 1 ? [[e0, e1], [e1, e0]] : mode === 2 ? [[e0, e1]] : [[e1, e0]];
        for (const [from, to] of dirs) {
          const A = EDGE_MID[from];
          const B = EDGE_MID[to];
          const L = Math.hypot(B[0] - A[0], B[1] - A[1]);
          const hu = (B[0] - A[0]) / L;
          const hv = (B[1] - A[1]) / L;
          const u = A[0] + hu * 0.16 - hv * 0.2;
          const v = A[1] + hv * 0.16 + hu * 0.2;
          const red = signalRed(w, this.trains, null, makeSeg(x, y, p, from, to), busy);
          const type = SIGNAL_TYPE_KEYS[w.signalTypeAt(i, p)] ?? 'block';
          out.push({ id: `${i}_${p}_${from}`, x: x + u, y: y + v, z: w.surfaceZ(x + u, y + v), red, key: `signal.${type}.${red ? 'red' : 'green'}` });
        }
      }
    }
    return out;
  }

  private trainSmoke(t: Train, dt: number) {
    if (t.state === 'crashed') {
      // destroços pegando fogo
      t.smokeTimer -= dt;
      if (t.smokeTimer > 0) return;
      t.smokeTimer = 0.12;
      const i = this.rng.int(0, t.consist.length - 1);
      const p = t.sampleAt(this.world, t.carCenter(i));
      if (p.layer === LAYER_TUNNEL) return;
      this.renderer.smoke(p.x, p.y, p.z * HEIGHT_PX + 8, { size: 0.5, life: 2.6, tint: this.rng.chance(0.3) ? 0xff8a3d : 0x2e2e2e, rise: 16, abs: true });
      return;
    }
    if (t.state !== 'run' || t.speed < 0.05) return;
    t.smokeTimer -= dt;
    if (t.smokeTimer > 0) return;
    let steam = false;
    for (let i = 0; i < t.consist.length; i++) {
      const spec = CAR_SPECS[t.consist[i].spec];
      if (!spec.smoke) continue;
      // chaminé fica na frente da locomotiva (ou atrás, se ela vai de ré)
      const off = t.consist[i].flip ? 0.38 : 0.12;
      const p = t.sampleAt(this.world, t.head - i * 0.54 - off);
      if (p.layer === LAYER_TUNNEL || p.layer === LAYER_DEPOT) continue; // dentro do túnel / galpão
      const z = p.z * HEIGHT_PX;
      if (spec.smoke === 'steam') {
        steam = true;
        this.renderer.smoke(p.x, p.y, z + 15, { size: 0.32, life: 1.9, tint: 0xf4f4f4, abs: true });
      } else this.renderer.smoke(p.x, p.y, z + 13, { size: 0.16, life: 1.1, tint: 0x6a6a6a, rise: 10, abs: true });
    }
    t.smokeTimer = steam ? 0.07 + (1 - t.speed / Math.max(0.1, t.maxSpeed)) * 0.14 : 0.35;
  }

  /** Cidades: crescimento diário e avaliação mensal da prefeitura. */
  private tickTowns() {
    const w = this.world;
    const day = Math.floor(this.dayAcc);
    if (day === this.townDay) return;
    this.townDay = day;
    const month = Math.floor(day / 30);
    const newMonth = month !== this.townMonth;
    this.townMonth = month;
    for (const t0 of w.towns) {
      const t = initTown(t0);
      if (newMonth) {
        // estações da companhia na cidade atendidas nos últimos 20 dias
        let served = 0;
        let present = 0;
        for (const st of w.stations) {
          if (st.removed || !st.tiles.length || st.townId !== t.id) continue;
          present++;
          if (Object.values(st.cargo ?? {}).some((g) => g.enabled && this.eco.day - g.lastVisit < 20)) served++;
        }
        t.served = served;
        // sem estações na cidade a nota volta devagar ao normal; com estações, depende do serviço
        if (!present) adjustRating(t, Math.sign(500 - t.rating) * Math.min(8, Math.abs(500 - t.rating)));
        else adjustRating(t, served ? Math.min(40, 12 * served) : -15);
      }
      if (t.funded > 0) t.funded--;
      t.growIn--;
      if (t.growIn > 0) continue;
      t.growIn = growthInterval(t) * this.rng.float(0.7, 1.3);
      const added = growTown(w, t, this.rng);
      if (added > 0) {
        t.built++;
        if (added >= 1) {
          recountPopulation(w, t);
          updateRadius(w, t);
        }
        this.townLabelsDirty = true;
      }
    }
    if (this.townLabelsDirty && day % 3 === 0) {
      this.townLabelsDirty = false;
      this.renderer.refreshTownLabels();
      this.eco.invalidate();
    }
  }

  /** A prefeitura recusa? (avaliação baixa demais na área da cidade) */
  private refusal(x: number, y: number, what: 'build' | 'demolish'): string | undefined {
    const t = townZone(this.world, x, y);
    if (!t) return undefined;
    const min = what === 'build' ? RATING_BUILD_MIN : RATING_DEMOLISH_MIN;
    if (t.rating >= min) return undefined;
    return `A prefeitura de ${t.name} recusa (avaliação: ${ratingLabel(t.rating).toLowerCase()})`;
  }

  /** Derrubar árvores na área da cidade irrita a prefeitura. */
  private treeCut(x: number, y: number) {
    const w = this.world;
    if (w.obj[w.idx(x, y)] !== Obj.Trees) return;
    const t = townZone(w, x, y);
    if (t) adjustRating(t, RATING_TREE_DOWN);
  }

  /** Janela da cidade. */
  openTown(id: number | null) {
    useGame.setState({ town: id === null ? null : this.townInfo(id), depot: null, station: null, orders: null, railDepot: null });
  }

  private townInfo(id: number): TownInfo | null {
    const w = this.world;
    const t0 = w.towns[id];
    if (!t0) return null;
    const t = initTown(t0);
    let houses = 0;
    const R = Math.ceil(t.radius + 6);
    for (let y = t.y - R; y <= t.y + R; y++)
      for (let x = t.x - R; x <= t.x + R; x++) if (w.inside(x, y) && w.obj[w.idx(x, y)] === Obj.House && w.townAt[w.idx(x, y)] === t.id) houses++;
    return {
      id,
      name: t.name,
      population: t.population,
      houses,
      radius: t.radius,
      rating: t.rating,
      ratingLabel: ratingLabel(t.rating),
      served: t.served,
      growEvery: Math.round(growthInterval(t)),
      funded: t.funded,
      built: t.built,
      stations: w.stations.filter((s) => !s.removed && s.tiles.length && s.townId === id).map((s) => s.name),
      canAct: true,
    };
  }

  /** Ação da prefeitura: campanha publicitária (melhora a avaliação e a das estações da cidade). */
  townAdCampaign(id: number) {
    const w = this.world;
    const t = w.towns[id] && initTown(w.towns[id]);
    if (!t || !this.spend(AD_CAMPAIGN_COST, { x: t.x, y: t.y })) return;
    adjustRating(t, 120);
    for (const st of w.stations) {
      if (st.removed || st.townId !== id) continue;
      for (const g of Object.values(st.cargo ?? {})) if (g.enabled) g.rating = Math.min(255, g.rating + 40);
    }
    pushToast({ kind: 'news', title: `Campanha publicitária em ${t.name}`, text: 'A cidade passa a ver a companhia com bons olhos; as estações atraem mais carga.' });
    useGame.setState({ town: this.townInfo(id) });
  }

  /** Ação da prefeitura: financiar construções (a cidade cresce 3× mais rápido por 3 meses). */
  townFundBuildings(id: number) {
    const w = this.world;
    const t = w.towns[id] && initTown(w.towns[id]);
    if (!t || !this.spend(FUND_BUILDINGS_COST, { x: t.x, y: t.y })) return;
    t.funded = 90;
    t.growIn = Math.min(t.growIn, 3);
    adjustRating(t, 40);
    pushToast({ kind: 'news', title: `${t.name} recebe investimento!`, text: 'Novos prédios vão surgir rapidamente nos próximos 3 meses.' });
    useGame.setState({ town: this.townInfo(id) });
  }

  /** Veículos rodoviários por tile (para fila e ultrapassagem). */
  private trafficIndex(): RoadTraffic {
    const w = this.world;
    const map = new Map<number, RoadVehicle[]>();
    for (const v of [...this.cars, ...this.fleet]) {
      if (v.hidden) continue;
      const k = trafficKey(w, v.x, v.y, v.onBridge >= 0);
      const list = map.get(k);
      if (list) list.push(v);
      else map.set(k, [v]);
    }
    return { at: (k) => map.get(k) };
  }

  /** Explosão (fumaça escura + fogo) num ponto do mapa. */
  private explosion(x: number, y: number, z: number) {
    for (let k = 0; k < 14; k++) {
      const fire = k % 3 === 0;
      this.renderer.smoke(x + this.rng.float(-0.3, 0.3), y + this.rng.float(-0.3, 0.3), z + 4 + k, {
        size: fire ? 0.45 : 0.7,
        life: fire ? 1.2 : 3,
        tint: fire ? 0xffa040 : 0x2a2a2a,
        rise: fire ? 22 : 12,
        abs: true,
      });
    }
  }

  /** Trens que se tocaram viram destroços (como no OpenTTD); depois de um tempo somem. */
  private handleCollisions() {
    const w = this.world;
    for (const [a, b] of findCollisions(w, this.trains)) {
      let dead = 0;
      for (const t of [a, b]) {
        if (t.state === 'crashed') continue;
        dead += 2 + t.holds.filter((h) => h.cargo === 'pax').reduce((s, h) => s + Math.round(h.amount), 0);
        t.state = 'crashed';
        releaseAll(w, t);
        t.timer = CRASH_TIME;
        t.speed = 0;
        t.ahead = [];
        t.route = [];
      }
      const p = a.sampleAt(w, a.head - 0.2);
      this.explosion(p.x, p.y, p.z * HEIGHT_PX);
      pushToast(
        {
          kind: 'error',
          title: 'Acidente ferroviário!',
          text: `${a.name} e ${b.name} colidiram. ${dead} pessoa${dead === 1 ? '' : 's'} morre${dead === 1 ? 'u' : 'ram'}. Use sinais para separar os trens.`,
        },
        6000,
      );
      this.publishTimer = 0;
    }
    const gone = this.trains.filter((t) => t.state === 'crashed' && t.timer <= 0);
    if (gone.length) {
      this.trains = this.trains.filter((t) => !gone.includes(t));
      const f = useGame.getState().followId;
      if (f && gone.some((t) => `t${t.id}` === f)) useGame.setState({ followId: null });
      this.publishTimer = 0;
    }
  }

  /** Veículo rodoviário parado na passagem de nível quando o trem chega: destruído. */
  private crossingCrashes() {
    const w = this.world;
    if (!w.closedCrossings.size) return;
    const onCrossing = new Map<number, (RoadVehicle | CompanyVehicle)[]>();
    for (const v of [...this.cars, ...this.fleet]) {
      if (v.hidden || v.onBridge >= 0) continue;
      const i = w.idx(v.x, v.y);
      if (!w.closedCrossings.has(i)) continue;
      const list = onCrossing.get(i) ?? [];
      list.push(v);
      onCrossing.set(i, list);
    }
    if (!onCrossing.size) return;
    for (const t of this.trains) {
      if (t.inDepot) continue;
      for (const p of carPoints(w, t)) {
        if (p.layer !== 0) continue;
        const list = onCrossing.get(w.idx(Math.floor(p.x), Math.floor(p.y)));
        if (!list) continue;
        for (const v of list) {
          const q = v.pose();
          if ((q.x - p.x) ** 2 + (q.y - p.y) ** 2 > 0.45 * 0.45) continue;
          this.explosion(q.x, q.y, p.z * HEIGHT_PX);
          if (v instanceof CompanyVehicle) {
            this.fleet = this.fleet.filter((x) => x !== v);
            const dead = 1 + (v.hold.cargo === 'pax' ? Math.round(v.hold.amount) : 0);
            pushToast({ kind: 'error', title: 'Acidente na passagem de nível!', text: `${v.name} foi atingido pelo ${t.name}. ${dead} pessoa${dead === 1 ? '' : 's'} morre${dead === 1 ? 'u' : 'ram'}.` }, 6000);
            this.publishTimer = 0;
          } else this.cars = this.cars.filter((x) => x !== v);
          list.splice(list.indexOf(v), 1);
        }
      }
    }
  }

  private industrySmoke(dt: number) {
    this.fxTimer -= dt;
    if (this.fxTimer > 0) return;
    this.fxTimer = 0.22;
    for (const ind of this.world.industries) {
      if (ind.kind === 'power') {
        this.renderer.smoke(ind.x + 0.4, ind.y + 0.45, 82, { size: 0.5, life: 3.2, tint: 0xb8b8b8, rise: 12 });
        this.renderer.smoke(ind.x + 0.68, ind.y + 0.6, 82, { size: 0.5, life: 3.2, tint: 0xb8b8b8, rise: 12 });
        if (this.rng.chance(0.7)) this.renderer.smoke(ind.x + 2.5, ind.y + 0.5, 50, { size: 1.1, life: 3.6, tint: 0xffffff, rise: 9 });
      } else if (ind.kind === 'farm' && this.rng.chance(0.15)) {
        this.renderer.smoke(ind.x + 0.4, ind.y + 0.4, 26, { size: 0.18, life: 1.8, tint: 0xd8d8d8 });
      } else if (ind.kind === 'factory' && (ind.stock ?? 0) > 0) {
        this.renderer.smoke(ind.x + 1.55, ind.y + 0.45, 74, { size: 0.42, life: 3, tint: 0x9a9a9a, rise: 12 });
      }
    }
  }

  private onArrival(ev: ArrivalEvent) {
    const st = this.world.stations[ev.stationId];
    if (ev.income > 0) {
      this.world.money += ev.income;
      useGame.setState({ money: this.world.money });
      const mid = st.tiles[Math.floor(st.tiles.length / 2)];
      if (this.renderer.cam.zoom > 0.3) this.renderer.popup(mid.x, mid.y, `+${money(ev.income)}`, 0x7ee787);
    }
    const first = Object.entries(ev.delivered).find(([c]) => !this.firstDelivery.has(c));
    if (first) {
      const [c, amount] = first;
      this.firstDelivery.add(c);
      pushToast({
        kind: 'news',
        title: `Primeira entrega de ${CARGO[c as CargoId].name.toLowerCase()}!`,
        text: `${ev.train.name} entregou ${fmtAmount(c as CargoId, amount ?? 0)} em ${st.name}. Receita: ${money(ev.income)}.`,
      });
    }
  }

  private onRoadArrival(ev: RoadArrival) {
    const st = this.world.stations[ev.stationId];
    if (ev.income > 0) {
      this.world.money += ev.income;
      useGame.setState({ money: this.world.money });
      const tile = st.tiles[0];
      if (tile && this.renderer.cam.zoom > 0.3) this.renderer.popup(tile.x, tile.y, `+${money(ev.income)}`, 0x7ee787);
    }
    if (!this.visited.has(ev.stationId)) {
      this.visited.add(ev.stationId);
      pushToast({ kind: 'news', title: `${st.name} inaugurado!`, text: `${ev.vehicle.name} fez a primeira parada.` });
    }
  }

  private spawnCars() {
    const w = this.world;
    const town: number[] = [];
    const country: number[] = [];
    for (let i = 0; i < w.size * w.size; i++) {
      if (!w.road[i] || w.track[i]) continue;
      (w.roadTown[i] ? town : country).push(i);
    }
    let pop = 0;
    for (const t of w.towns) pop += t.population;
    const total = Math.min(80, Math.round(pop / 140) + 10);
    const kinds: [VehicleKind, number][] = [
      ['car_0', 1],
      ['car_1', 1],
      ['car_2', 0.7],
      ['car_3', 1],
      ['car_4', 0.7],
      ['car_5', 0.5],
      ['bus', 0.9],
      ['truck', 0.8],
    ];
    for (let k = 0; k < total; k++) {
      const list = country.length && this.rng.chance(0.2) ? country : town;
      if (!list.length) break;
      const i = this.rng.pick(list);
      const mask = w.road[i];
      const edges = [0, 1, 2, 3].filter((e) => mask & (1 << e));
      if (!edges.length) continue;
      const from = this.rng.pick(edges);
      const others = edges.filter((e) => e !== from);
      const to = others.length ? this.rng.pick(others) : from;
      const kind = this.rng.weighted(kinds);
      const speed = kind === 'bus' || kind === 'truck' ? 0.9 : this.rng.float(1.05, 1.35);
      const c = new RoadVehicle(k + 1, kind, i % w.size, (i / w.size) | 0, from, to, speed);
      c.t = this.rng.float(0, 0.9);
      this.cars.push(c);
    }
  }

  private vehicleInfos(): VehicleInfo[] {
    const w = this.world;
    const out: VehicleInfo[] = this.trains.map((t) => {
      const speedKmh = Math.round(t.speed * KMH_PER_TILE);
      const load = t.load;
      const status = this.trainStatus(t);
      const spec = CARGO[t.mainCargo];
      const cargos = t.cargos;
      return {
        id: t.id,
        type: 'train',
        name: t.name,
        subtitle: `${t.leadEngine?.name ?? 'Sem locomotiva'} · ${t.consist.length} veíc. · ${Math.round(t.maxSpeed * KMH_PER_TILE)} km/h`,
        speedKmh,
        status,
        profit: t.profit,
        cargoName: cargos.length > 1 ? cargos.map((c) => CARGO[c].name).join(' + ') : spec.name,
        cargoColor: spec.css,
        load: Math.round(load.amount),
        capacity: load.capacity,
        unit: cargos.length > 1 ? 'un.' : spec.unit,
        fullLoad: t.fullLoad,
        crashed: t.state === 'crashed',
        orders: t.orders.length,
        stopped: t.stopped,
        inDepot: t.inDepot,
        reliability: Math.round(t.reliability),
        breakdowns: t.breakdowns,
        serviceIn: Math.max(0, Math.round(t.lastService + t.serviceInterval - this.dayAcc)),
      };
    });
    for (const v of this.fleet) {
      const spec = CARGO[v.hold.cargo];
      out.push({
        id: v.id,
        type: v.type === 'bus' ? 'bus' : 'truck',
        name: v.name,
        subtitle: w.depots[v.depotId]?.name ?? '',
        speedKmh: v.state === 'load' || v.stopped ? 0 : Math.round(v.speed * KMH_PER_TILE),
        status: this.roadStatus(v),
        profit: v.profit,
        depotId: v.depotId,
        cargoName: spec.name,
        cargoColor: spec.css,
        load: Math.round(v.hold.amount),
        capacity: v.hold.capacity,
        unit: spec.unit,
        orders: v.orders.length,
        stopped: v.stopped,
        reliability: Math.round(v.reliability),
        breakdowns: v.breakdowns,
        serviceIn: Math.max(0, Math.round(v.lastService + v.serviceInterval - this.dayAcc)),
      });
    }
    return out;
  }

  private depotInfo(id: number): DepotInfo | null {
    const w = this.world;
    const d = w.depots[id];
    if (!d || d.removed) return null;
    const names = (kind: 'bus' | 'truck') => reachableStops(w, d.x, d.y, kind).map((s) => w.stations[s].name);
    return { id, name: d.name, bus: names('bus'), truck: names('truck') };
  }

  // ------------------------------------------------------------ entrada

  private bindInput() {
    const cv = this.renderer.canvas;
    const pos = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      return { sx: e.clientX - r.left, sy: e.clientY - r.top };
    };

    const onDown = (e: PointerEvent) => {
      const p = pos(e);
      this.mouse = { ...p, inside: true, ctrl: e.ctrlKey };
      // escolhendo destino para a ordem de um veículo
      const ord = useGame.getState().orders;
      if (ord?.picking && e.button === 0) {
        const pick = this.orderPickAt(ord.vehicle);
        if (pick) this.addOrder(ord.key, pick.kind, pick.id);
        else
          pushToast(
            {
              kind: 'error',
              title: 'Destino inválido',
              text:
                ord.vehicle === 'train'
                  ? 'Clique numa estação ferroviária ou num depósito.'
                  : `Clique num ${ord.vehicle === 'bus' ? 'ponto de ônibus' : 'terminal de carga'}.`,
            },
            2500,
          );
        return;
      }
      cv.setPointerCapture(e.pointerId);
      const tool = useGame.getState().tool;
      if (e.button === 1 || e.button === 2 || tool === 'pan') {
        this.pan = { sx: e.clientX, sy: e.clientY, cx: this.renderer.cam.x, cy: this.renderer.cam.y, moved: false };
        cv.style.cursor = 'grabbing';
        return;
      }
      if (e.button === 0) {
        const t = this.renderer.screenToTile(p.sx, p.sy);
        this.drag = { tx: t.x, ty: t.y };
        this.overlayDirty = true;
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = pos(e);
      this.mouse = { ...p, inside: true, ctrl: e.ctrlKey };
      if (this.pan) {
        const dx = e.clientX - this.pan.sx;
        const dy = e.clientY - this.pan.sy;
        if (Math.abs(dx) + Math.abs(dy) > 3 && !this.pan.moved) {
          this.pan.moved = true;
          if (useGame.getState().followId !== null) useGame.setState({ followId: null });
        }
        this.renderer.cam.x = this.pan.cx - dx / this.renderer.cam.zoom;
        this.renderer.cam.y = this.pan.cy - dy / this.renderer.cam.zoom;
      }
      this.overlayDirty = true;
    };
    const onUp = (e: PointerEvent) => {
      if (cv.hasPointerCapture(e.pointerId)) cv.releasePointerCapture(e.pointerId);
      if (this.pan) {
        const click = !this.pan.moved && e.button === 0;
        this.pan = null;
        cv.style.cursor = useGame.getState().tool === 'pan' ? 'grab' : 'crosshair';
        if (click) this.clickTile();
        return;
      }
      if (this.drag && e.button === 0) {
        this.commit();
        this.drag = null;
        this.overlayDirty = true;
      }
    };
    const onLeave = () => {
      this.mouse.inside = false;
      this.overlayDirty = true;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = pos(e);
      this.targetZoom = clamp(this.targetZoom * Math.exp(-e.deltaY * 0.0016), ZOOM_MIN, ZOOM_MAX);
      this.zoomAnchor = p;
    };
    const onContext = (e: Event) => e.preventDefault();
    const TOOL_KEYS: Record<string, Tool> = {
      '1': 'rail',
      '2': 'signal',
      '3': 'bridge',
      '4': 'tunnel',
      '5': 'station',
      '6': 'raildepot',
      '7': 'road',
      '8': 'roadstop',
      '9': 'depot',
      t: 'terraform',
      delete: 'demolish',
      b: 'demolish',
      h: 'pan',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA')) return;
      const k = e.key.toLowerCase();
      if (e.key === 'Control') {
        this.mouse.ctrl = true;
        this.overlayDirty = true;
        return;
      }
      if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'w', 'a', 's', 'd'].includes(k)) {
        this.keys.add(k);
        e.preventDefault();
        return;
      }
      if (TOOL_KEYS[k]) {
        this.setTool(TOOL_KEYS[k]);
        return;
      }
      switch (k) {
        case 'escape':
          if (useGame.getState().orders?.picking) {
            this.setOrderPick(false);
            break;
          }
          if (this.drag) {
            this.drag = null;
            this.overlayDirty = true;
          } else this.setTool('pan');
          useGame.setState({ showHelp: false, depot: null, station: null, orders: null, railDepot: null, town: null });
          break;
        case 'r':
          this.rotateStationAxis();
          break;
        case ' ':
          e.preventDefault();
          this.togglePause();
          break;
        case '+':
        case '=':
          this.zoomBy(1.3);
          break;
        case '-':
          this.zoomBy(1 / 1.3);
          break;
        case '?':
          useGame.setState((s) => ({ showHelp: !s.showHelp }));
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.key.toLowerCase());
      if (e.key === 'Control') {
        this.mouse.ctrl = false;
        this.overlayDirty = true;
      }
    };
    const onBlur = () => this.keys.clear();

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('contextmenu', onContext);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    this.disposers.push(() => {
      cv.removeEventListener('pointerdown', onDown);
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerup', onUp);
      cv.removeEventListener('pointerleave', onLeave);
      cv.removeEventListener('wheel', onWheel);
      cv.removeEventListener('contextmenu', onContext);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    });
  }

  /** Clique simples com a ferramenta Mover: abre a garagem clicada. */
  /** Trem ou veículo da companhia sob o mouse (pelo sprite desenhado), ou null. */
  private vehicleAtMouse(): string | null {
    const w = this.world;
    const p = this.renderer.screenToWorld(this.mouse.sx, this.mouse.sy);
    let best: string | null = null;
    let bd = 13 * 13; // px de mundo (meio veículo)
    const test = (key: string, x: number, y: number, z: number) => {
      const q = tileToWorld(x, y, z * HEIGHT_PX);
      // o corpo do veículo fica uns 6 px acima do ponto no chão
      const d = (q.x - p.x) ** 2 + (q.y - 6 - p.y) ** 2;
      if (d < bd) {
        bd = d;
        best = key;
      }
    };
    for (const t of this.trains) {
      for (const c of t.poses(w)) if (!c.hidden) test(`t${t.id}`, c.x, c.y, c.z);
    }
    for (const v of this.fleet) {
      if (v.hidden) continue;
      const q = v.pose();
      test(`r${v.id}`, q.x, q.y, v.zAt(w, q.x, q.y));
    }
    return best;
  }

  /** Abre a janela de veículos com este veículo em destaque. */
  selectVehicle(key: string | null) {
    useGame.setState(key ? { selectedVehicle: key, vehiclesOpen: true } : { selectedVehicle: null });
  }

  setVehiclesOpen(open: boolean) {
    useGame.setState({ vehiclesOpen: open });
  }

  private clickTile() {
    // clique num trem / ônibus / caminhão: abre a janela de veículos focada nele (como no OpenTTD)
    const veh = this.vehicleAtMouse();
    if (veh) {
      this.selectVehicle(veh);
      this.publishTimer = 0;
      return;
    }
    const m = this.mouseTile();
    if (!m) return;
    const i = this.world.idx(m.x, m.y);
    const o = this.world.obj[i];
    if (o === Obj.Depot) this.openDepot(this.world.objData[i]);
    else if (o === Obj.RailDepot) this.openRailDepot(this.world.objData[i]);
    else if (o === Obj.Station || o === Obj.RoadStop) this.openStation(this.world.station[i]);
    else if (o === Obj.House && this.world.townAt[i] >= 0) this.openTown(this.world.townAt[i]);
    else if (this.world.roadTown[i] && this.world.townAt[i] >= 0) this.openTown(this.world.townAt[i]);
  }

  /**
   * Com Ctrl: junta a construção à estação mais próxima (até 8 tiles), como o "distant join" do OpenTTD.
   * Sem Ctrl, a junção acontece só com estações encostadas (feita na construção).
   */
  private joinTarget(tiles: { x: number; y: number }[]): { id: number; label: string; error?: string } {
    const w = this.world;
    if (!this.mouse.ctrl || !tiles.length) return { id: -1, label: '' };
    const id = nearbyStation(w, tiles);
    if (id < 0) return { id: -1, label: ' · nenhuma estação a até 8 tiles' };
    const name = w.stations[id].name;
    if (!spreadOk(w, id, tiles)) return { id, label: ` · juntar a ${name}`, error: `${name} ficaria grande demais (máx. ${STATION_SPREAD}×${STATION_SPREAD})` };
    return { id, label: ` · juntar a ${name}` };
  }

  /** Tiles da área de captação + texto do que seria aceito/fornecido. */
  private coverage(tiles: { x: number; y: number }[], kind: 'rail' | 'bus' | 'truck') {
    const c = this.eco.catchmentFor(tiles, kind);
    const names = (ids: string[]) => ids.map((k) => CARGO[k as CargoId]?.name ?? k).join(', ') || 'nada';
    return { tiles: c.tiles, text: `Aceita: ${names(c.accepts)} · Fornece: ${names(c.supplies)}` };
  }

  private addCoverage(ov: OverlayState, tiles: number[], color = 0x7fc8ff) {
    const N = this.world.size;
    for (const i of tiles) ov.tiles.push({ x: i % N, y: (i / N) | 0, color, alpha: 0.1 });
  }

  // ------------------------------------------------------------ ferramentas

  private mouseTile() {
    if (!this.mouse.inside) return null;
    const t = this.renderer.screenToTile(this.mouse.sx, this.mouse.sy);
    const x = Math.floor(t.x);
    const y = Math.floor(t.y);
    if (!this.world.inside(x, y)) return null;
    return { x, y, fx: t.x, fy: t.y };
  }

  private railPlan(): Placement[] {
    const m = this.mouseTile();
    if (!m) return [];
    if (this.drag) return railDragPath(this.drag.tx, this.drag.ty, m.fx, m.fy);
    return [{ x: m.x, y: m.y, piece: pickPiece(m.fx - m.x, m.fy - m.y) }];
  }

  /** Peça de trilho existente sob o mouse (para sinais e trens). */
  private trackPieceAt(m: { x: number; y: number; fx: number; fy: number }) {
    const bits = this.world.track[this.world.idx(m.x, m.y)];
    if (!bits) return -1;
    const want = pickPiece(m.fx - m.x, m.fy - m.y);
    if (bits & bit(want)) return want;
    for (let p = 0; p < 6; p++) if (bits & bit(p)) return p;
    return -1;
  }

  private roadPlan(): RoadPlacement[] {
    const m = this.mouseTile();
    if (!m) return [];
    const s = this.drag ?? { tx: m.fx, ty: m.fy };
    return roadDragPlan(this.world, s.tx, s.ty, m.fx, m.fy);
  }

  private stationPlan(): { tiles: { x: number; y: number }[]; axis: 0 | 1 } {
    const m = this.mouseTile();
    if (!m) return { tiles: [], axis: 0 };
    const axisAt = (x: number, y: number): 0 | 1 => {
      const tr = this.world.track[this.world.idx(x, y)];
      if (tr === bit(TRACK_X)) return 0;
      if (tr === bit(TRACK_Y)) return 1;
      return useGame.getState().stationAxis;
    };
    if (!this.drag) return { tiles: [{ x: m.x, y: m.y }], axis: axisAt(m.x, m.y) };
    const sx = Math.floor(this.drag.tx);
    const sy = Math.floor(this.drag.ty);
    if (!this.world.inside(sx, sy)) return { tiles: [], axis: 0 };
    const axis = axisAt(sx, sy);
    // retângulo: comprimento ao longo do eixo, plataformas lado a lado na outra direção
    const lenMax = STATION_SPREAD;
    const wideMax = 8;
    const clampTo = (a: number, b: number, max: number) => (b >= a ? Math.min(b, a + max - 1) : Math.max(b, a - max + 1));
    const ex = clampTo(sx, m.x, axis === 0 ? lenMax : wideMax);
    const ey = clampTo(sy, m.y, axis === 0 ? wideMax : lenMax);
    const tiles = [];
    for (let y = Math.min(sy, ey); y <= Math.max(sy, ey); y++) {
      for (let x = Math.min(sx, ex); x <= Math.max(sx, ex); x++) if (this.world.inside(x, y)) tiles.push({ x, y });
    }
    return { tiles, axis };
  }

  /** Plano da terraplanagem sob o mouse: canto mais próximo (clique) ou área de cantos (arrasto). */
  private terraPlan(): TerraPlan | null {
    const m = this.mouseTile();
    if (!m) return null;
    const w = this.world;
    const n1 = w.size + 1;
    const cl = (v: number) => Math.max(0, Math.min(w.size, Math.round(v)));
    const c1 = { x: cl(m.fx), y: cl(m.fy) };
    const c0 = this.drag ? { x: cl(this.drag.tx), y: cl(this.drag.ty) } : c1;
    const mode = useGame.getState().terraMode;
    if (Math.abs(c1.x - c0.x) > 24 || Math.abs(c1.y - c0.y) > 24) return { ok: false, reason: 'Área grande demais (máx. 24×24)', cost: 0, changes: new Map(), tiles: new Set() };
    if (mode === 'level') return planLevel(w, c0.x, c0.y, c1.x, c1.y, w.heights[c0.y * n1 + c0.x]);
    const corners: number[] = [];
    for (let y = Math.min(c0.y, c1.y); y <= Math.max(c0.y, c1.y); y++) for (let x = Math.min(c0.x, c1.x); x <= Math.max(c0.x, c1.x); x++) corners.push(y * n1 + x);
    return planRaise(w, corners, mode === 'raise' ? 1 : -1);
  }

  private demolishPlan(): { x: number; y: number }[] {
    const m = this.mouseTile();
    if (!m) return [];
    if (!this.drag) return [{ x: m.x, y: m.y }];
    const sx = Math.floor(this.drag.tx);
    const sy = Math.floor(this.drag.ty);
    const out = [];
    for (let y = Math.min(sy, m.y); y <= Math.max(sy, m.y); y++) {
      for (let x = Math.min(sx, m.x); x <= Math.max(sx, m.x); x++) {
        if (this.world.inside(x, y)) out.push({ x, y });
        if (out.length >= 400) return out;
      }
    }
    return out;
  }

  private trainOn(x: number, y: number) {
    return this.trains.some((t) => t.occupies(x, y));
  }

  private fleetOn(x: number, y: number) {
    return this.fleet.some((v) => v.x === x && v.y === y);
  }

  /** Algum trem está em cima/dentro do túnel ou da ponte? */
  private trainOnStructure(kind: 'tunnel' | 'bridge', id: number) {
    const s = kind === 'tunnel' ? this.world.tunnels[id] : this.world.bridges[id];
    if (!s) return false;
    const tiles = structureTiles(s, structureSpan(s));
    const layer = kind === 'tunnel' ? LAYER_TUNNEL : LAYER_BRIDGE;
    return this.trains.some((t) =>
      t.segs.some((g) => tiles.some((tt, k) => tt.x === g.x && tt.y === g.y && (g.layer === layer || k === 0 || k === tiles.length - 1))),
    );
  }

  private checkDemolishTile(x: number, y: number): Check {
    const w = this.world;
    const i = w.idx(x, y);
    if (w.obj[i] === Obj.Tunnel && this.trainOnStructure('tunnel', w.objData[i])) return { ok: false, cost: 0, reason: 'Há um trem no túnel' };
    if (w.obj[i] === Obj.BridgeHead && this.trainOnStructure('bridge', w.objData[i])) return { ok: false, cost: 0, reason: 'Há um trem na ponte' };
    if (w.obj[i] === Obj.BridgeHead && [...this.cars, ...this.fleet].some((v) => v.onBridge === w.objData[i] || (w.bridges[w.objData[i]]?.kind === 'road' && w.obj[w.idx(v.x, v.y)] === Obj.BridgeHead && w.objData[w.idx(v.x, v.y)] === w.objData[i]))) {
      return { ok: false, cost: 0, reason: 'Há um veículo na ponte' };
    }
    if (w.obj[i] === Obj.RailDepot && this.trains.some((t) => t.segs.some((s) => s.x === x && s.y === y))) {
      return { ok: false, cost: 0, reason: 'Há um trem no depósito' };
    }
    if ((w.track[i] || w.obj[i] === Obj.Station) && this.trainOn(x, y)) return { ok: false, cost: 0, reason: 'Há um trem no caminho' };
    if (w.obj[i] === Obj.House) {
      const r = this.refusal(x, y, 'demolish');
      if (r) return { ok: false, cost: 0, reason: r };
    }
    if (w.road[i] && (w.roadOwner[i] || w.obj[i] === Obj.RoadStop) && this.fleetOn(x, y)) {
      return { ok: false, cost: 0, reason: 'Há um veículo no caminho' };
    }
    return checkDemolish(w, x, y);
  }

  /** Caminhos reservados pelos sinais PBS (como a opção "mostrar reservas" do OpenTTD). */
  private reservationOverlay(ov: OverlayState) {
    const w = this.world;
    for (const k of w.reservations.keys()) {
      const layer = k & 3;
      if (layer !== 0) continue;
      const piece = (k >> 2) & 7;
      const i = k >> 5;
      const x = i % w.size;
      const y = (i / w.size) | 0;
      const [e0, e1] = PIECE_EDGES[piece];
      const a = EDGE_MID[e0];
      const b = EDGE_MID[e1];
      ov.segments!.push({ x0: x + a[0], y0: y + a[1], x1: x + b[0], y1: y + b[1], ok: true, color: 0x7fd0ff });
    }
  }

  /** Setas de direção de todos os sinais (mostradas com as ferramentas de ferrovia). */
  private signalArrows(): OverlayArrow[] {
    const w = this.world;
    const out: OverlayArrow[] = [];
    for (const i of w.signalTiles) {
      for (let p = 0; p < 6; p++) {
        const dir = signalDirection(w.signalAt(i, p));
        if (dir) out.push({ x: i % w.size, y: (i / w.size) | 0, piece: p, dir });
      }
    }
    return out;
  }

  /** Destino válido para uma ordem sob o mouse (estação/depósito para trem; ponto do tipo certo para rodoviário). */
  private orderPickAt(vehicle: 'train' | 'bus' | 'truck'): { kind: 'station' | 'depot' | 'waypoint'; id: number } | null {
    const m = this.mouseTile();
    if (!m) return null;
    const w = this.world;
    const i = w.idx(m.x, m.y);
    if (vehicle === 'train') {
      const d = w.railDepotAt(m.x, m.y);
      if (d) return { kind: 'depot', id: d.id };
      const p = w.waypointAt(m.x, m.y);
      if (p) return { kind: 'waypoint', id: p.id };
      const sid = w.station[i];
      return sid >= 0 && w.obj[i] === Obj.Station ? { kind: 'station', id: sid } : null;
    }
    if (w.obj[i] === Obj.Depot && !w.depots[w.objData[i]]?.removed) return { kind: 'depot', id: w.objData[i] };
    const sid = w.station[i];
    const stopKind = w.obj[i] === Obj.RoadStop ? (w.objData[i] & 1 ? 'truck' : 'bus') : null;
    return sid >= 0 && stopKind === vehicle ? { kind: 'station', id: sid } : null;
  }

  /** Destinos das ordens destacados e o caminho planejado até o destino atual. */
  private ordersOverlay(ov: OverlayState, key: string) {
    const v = this.orderable(key);
    if (!v) return;
    const w = this.world;
    v.orders.forEach((o, k) => {
      const current = k === v.cur;
      const color = current ? 0xf5b942 : 0xffe2a0;
      const alpha = current ? 0.5 : 0.22;
      if (o.kind === 'jump') return;
      if (o.kind === 'depot' || o.kind === 'waypoint') {
        const d = o.kind === 'depot' ? (v instanceof Train ? w.railDepots[o.target] : w.depots[o.target]) : w.waypoints[o.target];
        if (d && !d.removed) ov.tiles.push({ x: d.x, y: d.y, color, alpha });
        return;
      }
      const st = w.stations[o.target];
      if (!st || st.removed) return;
      for (const tile of st.tiles) ov.tiles.push({ x: tile.x, y: tile.y, color, alpha });
    });
    if (v instanceof Train) {
      for (const s of [...v.ahead, ...v.route]) {
        if (s.layer === LAYER_DEPOT) continue;
        const a = segPoint(s, 0);
        const b = segPoint(s, 1);
        ov.segments!.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], ok: true, color: 0xf5b942 });
      }
    }
  }

  /** Avisos dos trens e rodoviários (quebras, revisões) viram notícias. */
  private drainNotices() {
    for (const v of this.fleet) {
      while (v.notices.length) {
        const n = v.notices.shift()!;
        const p = v.pose();
        if (n.kind === 'breakdown') {
          pushToast({ kind: 'error', title: `${v.name} quebrou!`, text: `Confiabilidade em ${Math.round(v.reliability)}%. Revisão na garagem resolve.` }, 3500);
          for (let k = 0; k < 4; k++) this.renderer.smoke(p.x, p.y, 8 + k * 2, { size: 0.28, life: 2, tint: 0x3a3a3a });
        } else {
          const cost = Math.round(COST.service / 3);
          this.world.money -= cost;
          useGame.setState({ money: this.world.money });
          const d = this.world.depots[n.depot ?? -1];
          if (d && this.renderer.cam.zoom > 0.3) this.renderer.popup(d.x, d.y, `Revisão -${money(cost)}`, 0xffd166);
        }
      }
    }
    for (const t of this.trains) {
      while (t.notices.length) {
        const n = t.notices.shift()!;
        const [px, py] = t.pointAt(t.head);
        if (n.kind === 'breakdown') {
          pushToast({ kind: 'error', title: `${t.name} quebrou!`, text: `Confiabilidade em ${Math.round(t.reliability)}%. Faça a manutenção num depósito.` }, 3500);
          for (let k = 0; k < 6; k++) this.renderer.smoke(px, py, 12 + k * 2, { size: 0.35, life: 2.4, tint: 0x3a3a3a });
        } else {
          this.world.money -= COST.service;
          useGame.setState({ money: this.world.money });
          const d = this.world.railDepots[n.depot ?? -1];
          if (d && this.renderer.cam.zoom > 0.3) this.renderer.popup(d.x, d.y, `Revisão -${money(COST.service)}`, 0xffd166);
        }
      }
    }
  }

  /** Destaque de um túnel/ponte planejado: pontas, tiles do meio e a linha do trilho. */
  private structureOverlay(ov: OverlayState, p: StructurePlan, kind: 'tunnel' | 'bridge') {
    const span = Math.max(0, Math.abs(p.x1 - p.x0) + Math.abs(p.y1 - p.y0) - 1);
    const tiles = structureTiles(p, span);
    const color = p.ok ? (kind === 'tunnel' ? 0xf5b942 : 0x3d8bff) : 0xff4d4d;
    tiles.forEach((t, k) => {
      if (!this.world.inside(t.x, t.y)) return;
      const end = k === 0 || k === tiles.length - 1;
      ov.tiles.push({ x: t.x, y: t.y, color, alpha: end ? 0.4 : 0.14 });
    });
    if (tiles.length < 2) return;
    const a = tiles[0];
    const b = tiles[tiles.length - 1];
    const z = kind === 'bridge' ? p.h + 1 : p.h;
    const dx = EDGE_DX[p.dir] * 0.5;
    const dy = EDGE_DY[p.dir] * 0.5;
    ov.segments!.push({ x0: a.x + 0.5 + dx, y0: a.y + 0.5 + dy, x1: b.x + 0.5 - dx, y1: b.y + 0.5 - dy, z0: z, z1: z, ok: p.ok });
  }

  /** Recalcula o destaque no mapa, a etiqueta de custo e o painel de informações. */
  private refreshPreview() {
    const s = useGame.getState();
    const w = this.world;
    const m = this.mouseTile();
    const ov: OverlayState = { hover: null, hoverColor: 0xffffff, tiles: [], pieces: [], segments: [] };
    if (s.tool === 'rail' || s.tool === 'signal') ov.arrows = this.signalArrows();
    if (s.tool === 'signal') this.reservationOverlay(ov);
    // janela de estação aberta: mostra a área de captação dela
    if (s.station) {
      const st = w.stations[s.station.id];
      if (st && !st.removed) this.addCoverage(ov, this.eco.catchmentFor(st.tiles, st.kind).tiles);
    }
    // janela de ordens aberta: estações da rota e o caminho até o próximo destino
    if (s.orders) this.ordersOverlay(ov, s.orders.key);
    let tag: CursorTag | null = null;
    const tagAt = (text: string, kind: CursorTag['kind'], sub?: string): CursorTag => ({
      x: this.mouse.sx,
      y: this.mouse.sy,
      text,
      kind,
      sub,
    });
    const costOrError = (cost: number, err: string | undefined, sub?: string) => {
      if (!err && cost > w.money) err = 'Dinheiro insuficiente';
      if (err) return tagAt(err, 'error');
      return cost > 0 ? tagAt(money(cost), 'cost', sub) : null;
    };
    if (s.orders?.picking && m) {
      const pick = this.orderPickAt(s.orders.vehicle);
      if (pick?.kind === 'depot') {
        const d = s.orders.vehicle === 'train' ? w.railDepots[pick.id] : w.depots[pick.id];
        ov.tiles.push({ x: d.x, y: d.y, color: 0x5dff9a, alpha: 0.45 });
        tag = tagAt(`Manutenção em ${d.name}`, 'info', `às ordens de ${s.orders.name}`);
      } else if (pick?.kind === 'waypoint') {
        const d = w.waypoints[pick.id];
        ov.tiles.push({ x: d.x, y: d.y, color: 0x5dff9a, alpha: 0.45 });
        tag = tagAt(`Passar por ${d.name}`, 'info', `às ordens de ${s.orders.name}`);
      } else if (pick) {
        const st = w.stations[pick.id];
        for (const t of st.tiles) ov.tiles.push({ x: t.x, y: t.y, color: 0x5dff9a, alpha: 0.45 });
        tag = tagAt(`Adicionar ${st.name}`, 'info', `às ordens de ${s.orders.name}`);
      } else {
        const what = s.orders.vehicle === 'train' ? 'estação, ponto de passagem ou depósito' : s.orders.vehicle === 'bus' ? 'ponto de ônibus' : 'terminal de carga';
        tag = tagAt(`Clique num(a) ${what}`, 'info', 'Esc para terminar');
      }
    }

    // ferramenta Mover: nome do veículo sob o mouse
    if (m && s.tool === 'pan' && !s.orders?.picking && !this.pan) {
      const veh = this.vehicleAtMouse();
      if (veh) {
        const v = this.orderable(veh);
        if (v) tag = tagAt(v.name, 'info', 'Clique para ver na lista de veículos');
        this.renderer.canvas.style.cursor = veh ? 'pointer' : 'grab';
      } else this.renderer.canvas.style.cursor = 'grab';
    }
    if (m) {
      ov.hover = { x: m.x, y: m.y };
      switch (s.tool) {
        case 'rail': {
          ov.hover = null;
          const plan = this.railPlan();
          let cost = 0;
          let err: string | undefined;
          for (const p of plan) {
            const c = checkTrack(w, p.x, p.y, p.piece);
            ov.pieces.push({ ...p, ok: c.ok });
            if (c.ok) cost += c.cost;
            else err ??= c.reason;
          }
          tag = costOrError(cost, err, this.drag ? `${plan.length} peça${plan.length > 1 ? 's' : ''}` : PIECE_NAMES[plan[0].piece]);
          break;
        }
        case 'signal': {
          const piece = this.trackPieceAt(m);
          if (piece < 0) {
            tag = tagAt('Clique sobre um trilho', 'info');
            break;
          }
          const c = checkSignal(w, m.x, m.y, piece);
          ov.pieces.push({ x: m.x, y: m.y, piece, ok: c.ok });
          ov.hover = null;
          const mode = w.signalAt(w.idx(m.x, m.y), piece);
          const curType = w.signalTypeAt(w.idx(m.x, m.y), piece);
          const next = mode && curType !== s.signalType ? `Trocar para ${SIGNAL_TYPE_NAMES[s.signalType]}` : `${SIGNAL_TYPE_NAMES[s.signalType]}: ${NEXT_SIGNAL_LABEL[(mode + 1) & 3]}`;
          tag = c.ok ? tagAt(c.cost ? money(c.cost) : next, c.cost ? 'cost' : 'info', c.cost ? next : 'Clique para alternar') : tagAt(c.reason!, 'error');
          break;
        }
        case 'raildepot': {
          const i = w.idx(m.x, m.y);
          if (w.obj[i] === Obj.RailDepot) {
            ov.tiles.push({ x: m.x, y: m.y, color: 0xf5b942, alpha: 0.3 });
            tag = tagAt('Clique para abrir o depósito', 'info');
            break;
          }
          const dir = railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
          const c = checkRailDepot(w, m.x, m.y, dir);
          ov.tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5b942 : 0xff4d4d, alpha: 0.35 });
          if (dir >= 0) ov.pieces.push({ x: m.x, y: m.y, piece: dir === 1 || dir === 3 ? TRACK_X : TRACK_Y, ok: c.ok });
          ov.hover = null;
          tag = costOrError(c.cost, c.reason, `Depósito · portão ${['↗', '↘', '↙', '↖'][dir] ?? ''}`);
          break;
        }
        case 'tunnel': {
          const p = planTunnel(w, m.x, m.y);
          this.structureOverlay(ov, p, 'tunnel');
          ov.hover = null;
          tag = p.ok ? costOrError(p.cost, undefined, `Túnel · ${p.span + 2} tiles`) : tagAt(p.reason!, 'error');
          break;
        }
        case 'bridge': {
          ov.hover = null;
          if (!this.drag) {
            const flat = w.isFlat(m.x, m.y);
            ov.tiles.push({ x: m.x, y: m.y, color: flat ? 0x3d8bff : 0xff4d4d, alpha: 0.35 });
            tag = tagAt(flat ? 'Arraste até a outra cabeceira' : 'A cabeceira precisa de terreno plano', flat ? 'info' : 'error');
            break;
          }
          const p = planBridge(w, Math.floor(this.drag.tx), Math.floor(this.drag.ty), m.x, m.y, s.bridgeKind);
          this.structureOverlay(ov, p, 'bridge');
          tag = p.ok
            ? costOrError(p.cost, undefined, `Ponte ${s.bridgeKind === 'road' ? 'rodoviária' : 'ferroviária'} · vão de ${p.span} tile${p.span === 1 ? '' : 's'}`)
            : tagAt(p.reason!, 'error');
          break;
        }
        case 'station': {
          if (s.stationMode === 'waypoint') {
            const c = checkWaypoint(w, m.x, m.y);
            ov.tiles.push({ x: m.x, y: m.y, color: c.ok ? 0x9d7bff : 0xff4d4d, alpha: 0.35 });
            ov.hover = null;
            tag = c.noop ? tagAt('Já existe um ponto de passagem aqui', 'info') : costOrError(c.cost, c.reason, 'Ponto de passagem · use nas ordens ("passar por")');
            break;
          }
          const { tiles, axis } = this.stationPlan();
          const join = this.joinTarget(tiles);
          if (join.id >= 0) for (const t of w.stations[join.id].tiles) ov.tiles.push({ x: t.x, y: t.y, color: 0x5dff9a, alpha: 0.3 });
          let cost = 0;
          let err: string | undefined;
          for (const t of tiles) {
            const c = checkStationTile(w, t.x, t.y, axis);
            ov.tiles.push({ x: t.x, y: t.y, color: c.ok ? 0x3d8bff : 0xff4d4d, alpha: 0.35 });
            if (c.ok) cost += c.cost;
            else err ??= c.reason;
            ov.pieces.push({ x: t.x, y: t.y, piece: axis === 0 ? TRACK_X : TRACK_Y, ok: c.ok });
          }
          ov.hover = null;
          const cov = this.coverage(tiles, 'rail');
          this.addCoverage(ov, cov.tiles);
          if (join.error) err ??= join.error;
          if (tiles.length) err ??= this.refusal(tiles[0].x, tiles[0].y, 'build');
          const platforms = axis === 0 ? new Set(tiles.map((t) => t.y)).size : new Set(tiles.map((t) => t.x)).size;
          tag = costOrError(
            cost,
            err,
            `${platforms > 1 ? `${platforms} plataformas` : 'Plataforma'} ${axis === 0 ? '↘' : '↙'} · ${tiles.length} tile${tiles.length > 1 ? 's' : ''}${join.label} · ${cov.text}`,
          );
          break;
        }
        case 'road': {
          ov.hover = null;
          const plan = this.roadPlan();
          let cost = 0;
          let err: string | undefined;
          let tiles = 0;
          for (const p of plan) {
            const c = checkRoad(w, p.x, p.y, p.add);
            if (c.ok) cost += c.cost;
            else err ??= c.reason;
            if (!c.noop) tiles++;
            for (let e = 0; e < 4; e++) {
              if (!(p.add & (1 << e))) continue;
              const mid = EDGE_MID[e];
              ov.segments!.push({ x0: p.x + 0.5, y0: p.y + 0.5, x1: p.x + mid[0], y1: p.y + mid[1], ok: c.ok });
            }
          }
          tag = costOrError(cost, err, `Estrada · ${tiles} tile${tiles === 1 ? '' : 's'}`);
          break;
        }
        case 'roadstop': {
          const c = checkRoadStop(w, m.x, m.y);
          const join = this.joinTarget([{ x: m.x, y: m.y }]);
          if (join.id >= 0) for (const t of w.stations[join.id].tiles) ov.tiles.push({ x: t.x, y: t.y, color: 0x5dff9a, alpha: 0.3 });
          ov.tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5b942 : 0xff4d4d, alpha: 0.35 });
          const cov = this.coverage([{ x: m.x, y: m.y }], s.roadStopKind);
          this.addCoverage(ov, cov.tiles, 0xf5b942);
          tag = c.noop
            ? tagAt('Já existe um ponto aqui', 'info')
            : costOrError(c.cost, c.reason ?? join.error ?? this.refusal(m.x, m.y, 'build'), `${s.roadStopKind === 'bus' ? 'Ponto de ônibus' : 'Terminal de carga'}${join.label} · ${cov.text}`);
          break;
        }
        case 'depot': {
          const i = w.idx(m.x, m.y);
          if (w.obj[i] === Obj.Depot) {
            ov.tiles.push({ x: m.x, y: m.y, color: 0xf5b942, alpha: 0.3 });
            tag = tagAt('Clique para abrir a garagem', 'info');
            break;
          }
          const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
          const c = checkDepot(w, m.x, m.y, dir);
          ov.tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5b942 : 0xff4d4d, alpha: 0.35 });
          if (dir >= 0) {
            const mid = EDGE_MID[dir];
            ov.segments!.push({ x0: m.x + 0.5, y0: m.y + 0.5, x1: m.x + mid[0] + EDGE_DX[dir] * 0.3, y1: m.y + mid[1] + EDGE_DY[dir] * 0.3, ok: c.ok });
          }
          tag = costOrError(c.cost, c.reason, 'Garagem rodoviária');
          break;
        }
        case 'terraform': {
          ov.hover = null;
          const p = this.terraPlan();
          if (!p) break;
          const N = w.size;
          for (const i of p.tiles) ov.tiles.push({ x: i % N, y: (i / N) | 0, color: p.ok ? 0xc8a46a : 0xff4d4d, alpha: 0.28 });
          // canto(s) escolhidos
          const cl = (v: number) => Math.max(0, Math.min(N, Math.round(v)));
          const c1 = { x: cl(m.fx), y: cl(m.fy) };
          const c0 = this.drag ? { x: cl(this.drag.tx), y: cl(this.drag.ty) } : c1;
          for (const c of this.drag ? [c0, c1] : [c1]) {
            const d = 0.18;
            ov.segments!.push({ x0: c.x - d, y0: c.y, x1: c.x + d, y1: c.y, ok: p.ok, color: 0xffe08a });
            ov.segments!.push({ x0: c.x, y0: c.y - d, x1: c.x, y1: c.y + d, ok: p.ok, color: 0xffe08a });
          }
          const label = s.terraMode === 'raise' ? 'Subir terreno' : s.terraMode === 'lower' ? 'Baixar terreno' : 'Nivelar';
          tag = !p.ok ? tagAt(p.reason!, 'error') : p.changes.size ? costOrError(p.cost, undefined, `${label} · ${p.changes.size} canto${p.changes.size > 1 ? 's' : ''}`) : tagAt(`${label}: nada a mudar`, 'info');
          break;
        }
        case 'demolish': {
          let cost = 0;
          let err: string | undefined;
          for (const t of this.demolishPlan()) {
            const c = this.checkDemolishTile(t.x, t.y);
            if (c.noop) continue;
            ov.tiles.push({ x: t.x, y: t.y, color: c.ok ? 0xff6b3d : 0x888888, alpha: c.ok ? 0.35 : 0.2 });
            if (c.ok) cost += c.cost;
            else err ??= c.reason;
          }
          ov.hoverColor = 0xff6b3d;
          if (cost > 0) tag = tagAt(money(cost), 'cost', 'Demolir');
          else if (err) tag = tagAt(err, 'error');
          break;
        }
      }
    }
    this.renderer.drawOverlay(ov);
    useGame.setState({ cursorTag: tag });

    const key = m ? `${m.x},${m.y}` : '';
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      useGame.setState({ hover: m ? this.describe(m.x, m.y) : null });
    }
  }

  private commit() {
    const st = useGame.getState();
    const tool = st.tool;
    const w = this.world;
    let spent = 0;
    let err: string | undefined;
    let last: { x: number; y: number } | null = null;
    const pay = (c: Check) => {
      if (w.money < c.cost) {
        err = 'Dinheiro insuficiente';
        return false;
      }
      w.money -= c.cost;
      spent += c.cost;
      return true;
    };

    if (tool === 'rail') {
      for (const p of this.railPlan()) {
        const c = checkTrack(w, p.x, p.y, p.piece);
        if (!c.ok) {
          err ??= c.reason;
          continue;
        }
        if (c.noop) continue;
        if (!pay(c)) break;
        this.treeCut(p.x, p.y);
        applyTrack(w, p.x, p.y, p.piece);
        last = p;
      }
    } else if (tool === 'signal') {
      const m = this.mouseTile();
      const piece = m ? this.trackPieceAt(m) : -1;
      if (!m || piece < 0) err = 'Clique sobre um trilho';
      else {
        const c = checkSignal(w, m.x, m.y, piece);
        if (!c.ok) err = c.reason;
        else if (pay(c)) {
          const r = cycleSignal(w, m.x, m.y, piece, st.signalType);
          if (c.cost) last = m;
          pushToast(
            r.mode
              ? { kind: 'info', title: `Sinal ${SIGNAL_TYPE_NAMES[st.signalType].toLowerCase()} · ${SIGNAL_LABEL[r.mode]}`, text: r.converted ? 'Tipo trocado. Clique de novo para mudar o sentido.' : 'Clique de novo para mudar o sentido.' }
              : { kind: 'info', title: 'Sinal removido' },
            2000,
          );
        }
      }
    } else if (tool === 'raildepot') {
      const m = this.mouseTile();
      if (m) {
        const i = w.idx(m.x, m.y);
        if (w.obj[i] === Obj.RailDepot) this.openRailDepot(w.objData[i]);
        else {
          const dir = railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
          const c = checkRailDepot(w, m.x, m.y, dir);
          if (!c.ok) err = c.reason;
          else if (pay(c)) {
            this.treeCut(m.x, m.y);
            const id = buildRailDepot(w, m.x, m.y, dir);
            last = m;
            this.openRailDepot(id);
            pushToast({ kind: 'success', title: w.railDepots[id].name, text: 'Ligue um trilho ao portão. Compre trens aqui; eles também voltam para manutenção.' });
          }
        }
      }
    } else if (tool === 'tunnel' || tool === 'bridge') {
      const m = this.mouseTile();
      if (m && this.drag) {
        const p = tool === 'tunnel' ? planTunnel(w, m.x, m.y) : planBridge(w, Math.floor(this.drag.tx), Math.floor(this.drag.ty), m.x, m.y, st.bridgeKind);
        if (!p.ok) err = p.reason;
        else if (pay({ ok: true, cost: p.cost })) {
          if (tool === 'tunnel') buildTunnel(w, p);
          else buildBridge(w, p, st.bridgeKind);
          last = { x: p.x0, y: p.y0 };
          pushToast({
            kind: 'success',
            title: tool === 'tunnel' ? 'Túnel construído' : 'Ponte construída',
            text: `${p.span + 2} tiles. Ligue ${tool === 'bridge' && st.bridgeKind === 'road' ? 'as estradas' : 'os trilhos'} nas duas pontas.`,
          });
        }
      }
    } else if (tool === 'station' && st.stationMode === 'waypoint') {
      const m = this.mouseTile();
      if (m) {
        const c = checkWaypoint(w, m.x, m.y);
        if (!c.ok) err = c.reason;
        else if (!c.noop && pay(c)) {
          const id = buildWaypoint(w, m.x, m.y);
          last = m;
          pushToast({ kind: 'success', title: w.waypoints[id].name, text: 'Use nas ordens: o trem passa por aqui sem parar.' });
        }
      }
    } else if (tool === 'station') {
      const { tiles, axis } = this.stationPlan();
      const join = this.joinTarget(tiles);
      if (join.error) err = join.error;
      const refused = tiles.length ? this.refusal(tiles[0].x, tiles[0].y, 'build') : undefined;
      if (refused) err = refused;
      const ok: { x: number; y: number }[] = [];
      let total = 0;
      for (const t of tiles) {
        const c = checkStationTile(w, t.x, t.y, axis);
        if (!c.ok) {
          err ??= c.reason;
          continue;
        }
        if (c.noop) continue;
        if (w.money < total + c.cost) {
          err = 'Dinheiro insuficiente';
          break;
        }
        total += c.cost;
        ok.push(t);
      }
      if (ok.length && !join.error && !refused) {
        for (const t of ok) this.treeCut(t.x, t.y);
        const id = buildStation(w, ok, axis, join.id);
        w.money -= total;
        spent += total;
        last = ok[ok.length - 1];
        this.renderer.syncStationLabels();
        pushToast({ kind: 'success', title: `Estação ${w.stations[id].name}`, text: `${w.stations[id].tiles.length} tile(s) de plataforma.` });
      }
    } else if (tool === 'road') {
      for (const p of this.roadPlan()) {
        const c = checkRoad(w, p.x, p.y, p.add);
        if (!c.ok) {
          err ??= c.reason;
          continue;
        }
        if (c.noop) continue;
        if (!pay(c)) break;
        this.treeCut(p.x, p.y);
        applyRoad(w, p.x, p.y, p.add);
        last = p;
      }
    } else if (tool === 'roadstop') {
      const m = this.mouseTile();
      if (m) {
        const c = checkRoadStop(w, m.x, m.y);
        const join = this.joinTarget([{ x: m.x, y: m.y }]);
        const refused = this.refusal(m.x, m.y, 'build');
        if (!c.ok) err = c.reason;
        else if (join.error) err = join.error;
        else if (refused) err = refused;
        else if (!c.noop && pay(c)) {
          const id = buildRoadStop(w, m.x, m.y, st.roadStopKind, join.id);
          last = m;
          this.renderer.syncStationLabels();
          pushToast({ kind: 'success', title: w.stations[id].name, text: 'Ônibus e caminhões da companhia incluem este ponto na rota automaticamente.' });
        }
      }
    } else if (tool === 'depot') {
      const m = this.mouseTile();
      if (m) {
        const i = w.idx(m.x, m.y);
        if (w.obj[i] === Obj.Depot) this.openDepot(w.objData[i]);
        else {
          const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
          const c = checkDepot(w, m.x, m.y, dir);
          if (!c.ok) err = c.reason;
          else if (pay(c)) {
            this.treeCut(m.x, m.y);
            const id = buildDepot(w, m.x, m.y, dir);
            last = m;
            this.openDepot(id);
          }
        }
      }
    } else if (tool === 'terraform') {
      const p = this.terraPlan();
      if (p && !p.ok) err = p.reason;
      else if (p && p.changes.size && pay({ ok: true, cost: p.cost })) {
        applyTerra(w, p);
        const n1 = w.size + 1;
        const border = [...p.changes.keys()].some((c) => c % n1 === 0 || c % n1 === w.size || c < n1 || c >= n1 * w.size);
        if (border) this.renderer.drawBase();
        const m = this.mouseTile();
        if (m) last = m;
        this.renderer.refreshTownLabels();
        this.renderer.syncStationLabels();
      }
    } else if (tool === 'demolish') {
      let towns = false;
      let labels = false;
      for (const t of this.demolishPlan()) {
        const c = this.checkDemolishTile(t.x, t.y);
        if (!c.ok) {
          err ??= c.reason;
          continue;
        }
        if (c.noop) continue;
        if (!pay(c)) break;
        const i = w.idx(t.x, t.y);
        const o = w.obj[i];
        if (o === Obj.House) {
          towns = true;
          const tz = townZone(w, t.x, t.y);
          if (tz) adjustRating(tz, RATING_HOUSE_DOWN);
        }
        this.treeCut(t.x, t.y);
        if (o === Obj.Station || o === Obj.RoadStop) labels = true;
        if (o === Obj.Depot && useGame.getState().depot?.id === w.objData[i]) useGame.setState({ depot: null });
        demolish(w, t.x, t.y);
        // carros da cidade sobre uma estrada removida somem
        if (!w.road[i]) this.cars = this.cars.filter((car) => car.x !== t.x || car.y !== t.y);
        last = t;
      }
      if (towns) this.renderer.refreshTownLabels();
      if (labels) this.renderer.syncStationLabels();
    }

    if (spent > 0 && last) this.renderer.popup(last.x, last.y, `-${money(spent)}`, 0xffd166);
    if (err) pushToast({ kind: 'error', title: 'Não foi possível', text: err }, 3000);
    if (spent > 0 || tool === 'signal') {
      for (const t of this.trains) t.replan(w);
      useGame.setState({ money: w.money });
    }
  }

  // ------------------------------------------------------------ informações do tile

  private describe(x: number, y: number): HoverInfo {
    const w = this.world;
    const i = w.idx(x, y);
    const town = w.nearestTown(x, y);
    const lines: HoverInfo['lines'] = [];
    let title = 'Gramado';
    let subtitle: string | undefined;
    const o = w.obj[i];
    const tr = w.track[i];

    if (o === Obj.Station) {
      const st = w.stations[w.station[i]];
      title = `Estação ${st?.name ?? ''}`;
      subtitle = 'Estação ferroviária';
      lines.push({ label: 'Plataforma', value: `${st?.tiles.length ?? 0} tile(s)` });
      if (st) lines.push({ label: 'Esperando', value: this.eco.waitingSummary(st) || 'nada' });
      subtitle = 'Estação ferroviária — clique para detalhes';
    } else if (o === Obj.RoadStop) {
      const st = w.stations[w.station[i]];
      title = st?.name ?? 'Ponto';
      subtitle = `${st?.kind === 'truck' ? 'Terminal de carga' : 'Ponto de ônibus'} — clique para detalhes`;
      if (st) lines.push({ label: 'Esperando', value: this.eco.waitingSummary(st) || 'nada' });
    } else if (o === Obj.Waypoint) {
      const p = w.waypoints[w.objData[i]];
      title = p?.name ?? 'Ponto de passagem';
      subtitle = 'Ponto de passagem — use nas ordens dos trens';
    } else if (o === Obj.RailDepot) {
      const d = w.railDepots[w.objData[i]];
      title = d?.name ?? 'Depósito';
      subtitle = 'Depósito ferroviário — clique para abrir';
      lines.push({ label: 'Trens dentro', value: String(this.trains.filter((t) => t.inDepot && t.inDepotId === d?.id).length) });
    } else if (o === Obj.Depot) {
      const d = w.depots[w.objData[i]];
      title = d?.name ?? 'Garagem';
      subtitle = 'Garagem rodoviária — clique para abrir';
      lines.push({ label: 'Veículos', value: String(this.fleet.filter((v) => v.depotId === d?.id).length) });
    } else if (o === Obj.House) {
      const def = HOUSES[w.objData[i]];
      title = HOUSE_LABEL[def.kind];
      subtitle = w.towns[w.townAt[i]] ? `${w.towns[w.townAt[i]].name} — clique para ver a cidade` : undefined;
      if (def.pop) lines.push({ label: 'Moradores', value: String(def.pop) });
      if (def.floors && def.kind !== 'park') lines.push({ label: 'Andares', value: String(def.floors) });
    } else if (o === Obj.Industry) {
      const ind = w.industries[w.industryAt[i]];
      title = ind?.name ?? 'Indústria';
      subtitle = 'Indústria';
      if (ind) {
        const spec = INDUSTRY_CARGO[ind.kind];
        if (spec.produces) {
          const c = spec.produces as CargoId;
          const prod = ind.lastProduced ?? 0;
          const pct = prod > 0 ? Math.round(((ind.lastTransported ?? 0) / prod) * 100) : 0;
          lines.push({ label: 'Produz', value: CARGO[c].name });
          lines.push({ label: 'Mês passado', value: `${fmtAmount(c, prod)} (${pct}% transportado)` });
        }
        if (spec.accepts.length) lines.push({ label: 'Aceita', value: spec.accepts.map((c) => CARGO[c as CargoId].name).join(', ') });
        if (ind.kind === 'factory') lines.push({ label: 'Grãos em estoque', value: fmtAmount('grain', ind.stock ?? 0) });
      }
    } else if (tr) {
      title = w.road[i] ? 'Passagem de nível' : 'Ferrovia';
      subtitle = 'Ferrovias Horizonte';
      const names = [];
      for (let p = 0; p < 6; p++) if (tr & bit(p)) names.push(PIECE_NAMES[p]);
      lines.push({ label: 'Peças', value: names.join(', ') });
      for (let p = 0; p < 6; p++) {
        const mode = w.signalAt(i, p);
        if (mode) lines.push({ label: 'Sinal', value: `${SIGNAL_TYPE_NAMES[w.signalTypeAt(i, p)]} · ${mode === 1 ? 'duas vias' : 'mão única'}` });
      }
    } else if (w.road[i]) {
      title = w.roadTown[i] ? 'Rua' : 'Estrada';
      subtitle = w.roadOwner[i] ? 'Ferrovias Horizonte' : 'Pertence à cidade';
    } else if (o === Obj.Trees) {
      const n = w.objData[i] & 7;
      title = n >= 3 ? 'Floresta' : 'Árvores';
      lines.push({ label: 'Árvores', value: String(n) });
    } else {
      switch (w.terrain[i]) {
        case Terrain.Water:
          title = 'Água';
          break;
        case Terrain.Field:
          title = 'Plantação';
          subtitle = CROP_NAMES[w.crop[i] & 7];
          break;
        case Terrain.Rough:
          title = 'Terreno acidentado';
          break;
        case Terrain.Dirt:
          title = 'Terra batida';
          break;
        case Terrain.Paved:
          title = 'Calçamento';
          break;
      }
    }
    if (o === Obj.Tunnel) {
      const t = w.tunnels[w.objData[i]];
      title = 'Túnel ferroviário';
      subtitle = 'Ferrovias Horizonte';
      if (t) lines.push({ label: 'Comprimento', value: `${structureSpan(t) + 2} tiles` });
    } else if (o === Obj.BridgeHead) {
      const b = w.bridges[w.objData[i]];
      title = b?.kind === 'road' ? 'Ponte rodoviária' : 'Ponte ferroviária';
      subtitle = 'Ferrovias Horizonte';
      if (b) lines.push({ label: 'Vão', value: `${structureSpan(b)} tiles` });
    }
    if (w.bridgeAt[i] >= 0) lines.push({ label: 'Por cima', value: w.bridges[w.bridgeAt[i]]?.kind === 'road' ? 'Ponte rodoviária' : 'Ponte ferroviária' });
    if (w.tunnelAt[i] >= 0) lines.push({ label: 'Por baixo', value: 'Túnel ferroviário' });
    const base = w.tileBase(x, y);
    lines.push({ label: 'Altitude', value: `${base * 25} m${w.isFlat(x, y) ? '' : ' (encosta)'}` });
    if (town) lines.push({ label: 'Cidade próxima', value: `${town.name} (${town.population.toLocaleString('pt-BR')} hab.)` });
    lines.push({ label: 'Coordenadas', value: `${x}, ${y}` });
    return { x, y, title, subtitle, lines };
  }
}

export const game = new Game();
