import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CARGO, CARGO_IDS, type CargoId } from '@engine/economy/cargo';
import type { Economy } from '@engine/economy/Economy';
import { MAX_PIECES, type Command, type OrderCommand } from '@engine/game/commands';
import { earnings, expenses, Game, roadPrice, roadResale, runningCost, SIM_STEP, vehicleKey, type GameEvents, type Outcome } from '@engine/game/Game';
import { buildPrice, SOLO } from '@engine/game/settings';
import {
  bit,
  LAYER_BRIDGE,
  LAYER_DEPOT,
  LAYER_TUNNEL,
  type Seg,
  pickPiece,
  railDragPath,
  type Placement,
} from '@engine/rail/track';
import { nextSegs, segPoint, trackZ } from '@engine/rail/graph';
import { GAP_MAX, GAP_MIN, nextClick, planSignals, type SignalClick, type SignalKind, type SignalPlan } from '@engine/rail/signalPlan';
import { curveAt, segCurve } from '@engine/rail/curve';
import { CAR_SPECS, carValue, isEngine, type Car, type Piece } from '@engine/sim/catalog';
import { routeIssue, type RouteIssue } from '@engine/economy/routeCheck';
import { FREE_STOCK, FULL_CARE, FULL_SPEED, SERVICE, serviceParts, spoiled, type ServicePart } from '@engine/economy/service';
import { CompanyVehicle, reachableStops, ROAD_VEHICLE_SPEC, type RoadCargo } from '@engine/sim/CompanyVehicle';
import { CareWatch } from '@engine/sim/care';
import { ArrivalClock, pathToGoal } from '@engine/sim/eta';
import { sharers, type Orderable, type OrderAction } from '@engine/sim/orderEdit';
import type { Order } from '@engine/sim/orders';
import type { RoadVehicle } from '@engine/sim/RoadVehicle';
import { waitsFor } from '@engine/sim/pbs';
import { closedSignals, railNet, SIG_BOTH } from '@engine/sim/signals';
import { crossingAhead, KMH_PER_TILE, STUCK_TIME, Train } from '@engine/sim/Train';
import {
  adjacentStation,
  checkDepot,
  checkRailDepot,
  checkRoad,
  checkRoadStop,
  checkStationTile,
  checkTrack,
  checkWaypoint,
  depotDirFor,
  bridgeHeadIssue,
  planBridge,
  ownerAt,
  planTunnel,
  tunnelsNear,
  railDepotDirFor,
  railLinks,
  railReaches,
  ROAD_ALONG_X,
  roadDragPlan,
  stationAxisFor,
  structureTiles,
  STATION_DRAG,
} from '@engine/world/construction';
import { COMPANY_COLORS, monthlyProfit, profitOf, YEAR, type Company } from '@engine/world/company';
import { HOUSE_LABEL, HOUSES } from '@engine/world/houses';
import { planTerra, type TerraPlan } from '@engine/world/terraform';
import { GROWTH_CARGO, growthInterval, initTown, ratingLabel, ratingOf, supplyBoost, supplyLevel, type TownX } from '@engine/world/towns';
import { crewBonus, GROW_AT, hiresWorkers, INDUSTRY, INDUSTRY_ACCEPTS, INDUSTRY_PRODUCES, movedPct, nextLevel, takesOf, type Industry, type IndustryOutput } from '@engine/world/industry';
import { type Bridge, CROP_NAMES, EDGE_DX, EDGE_DY, Obj, opposite, type Station, Terrain } from '@engine/world/types';
import type { World } from '@engine/world/World';
import type {
  CarView,
  CursorTagData,
  CrewData,
  DepotPanelData,
  CompanyRowData,
  DialogId,
  DirectoryData,
  FinanceData,
  RankingRowData,
  GameUIState,
  HoverTileData,
  GrowthData,
  ServiceData,
  IndustryPanelData,
  LightingMode,
  ListTab,
  OrderRowData,
  OwnerTag,
  PlaceKind,
  RailDepotPanelData,
  WorkshopData,
  ReliefScaleData,
  StationPanelData,
  ToastItem,
  Tool,
  TownPanelData,
  VehiclePanelData,
  VehicleRowData,
} from '../types';
import { BuildOverlay, type PreviewCorner, type PreviewLine, type PreviewPiece, type PreviewSign, type PreviewSpot, type PreviewTile } from './buildOverlay';
import type { PreviewArrow, PreviewModel, PreviewSpan } from './ghost';
import { Motion, type Body, type Slot, type Spot } from './motion';
import { TOUCH } from '../device';
import { AutoGraphics, GRAPHICS, pixelRatioFor, type GraphicsLevel, type GraphicsPref } from './graphics';
import { CloudLayer, enableCloudShadows } from './clouds';
import { CHUNK_SIZE, chunkBounds, settle, stretch, type TileBounds } from './dispose';
import { MapBlocks, type Block } from './blocks';
import { SPAN_MAX, spanTile } from './bridges';
import { setLiveries, setLiveryNight } from './livery';
import { mapWays, paintMinimap, type MapData, type MapSpot, type MapWays } from './minimap';
import { enableInstanceShadows, FarScenery, shadowSamples } from './instances';
import {
  bridgeDeckMoved,
  bridgeDeckVisualY,
  bridgeVisualY,
  buildNetwork,
  createNetworkPools,
  networkMaterials,
  type NetworkPools,
  pierSite,
  type PropKind,
} from './network';
import { freightBack, isFreightStation, platformsOf, servesIndustry } from './freight';
import { PANE_GLASS } from './pieces';
import { GAUGE } from './rails';
import { RideCamera, TunnelInside, type RidePose } from './ride';
import { ROAD_TOP } from './roads';
import { RouteOverlay, type RoutePoint } from './routeOverlay';
import { buildScenery, sampleSign, windowMaterials, type DetailLevel } from './scenery';
import { Sky } from './sky';
import { FleetRenderer } from './fleet';
import { Birds } from './birds';
import { Daylight } from './daylight';
import { GroundCover } from './ground';
import { GameAudio, type Fx } from '../audio';
import { fmtInt, fmtMoney, hexColor } from '../format';
import { sampleNetwork } from './sample';
import { SoloSession, type Applied, type Session } from '../session/Session';
import { CraneRenderer } from './cranes';
import { WorldLife } from './life';
import { SmokeSystem } from './smoke';
import { SpinnerRenderer } from './spinners';
import { buildTerrain, ELEV, type TerrainResult } from './terrain';
import { TouchControl, type TouchActions } from './touch';
import { createProceduralTextures, type ProceduralTextures } from './textures';
import { updateRelief } from './relief';
import { WIND_TIME } from './wind';
import { CABIN_MAT, HEADLIGHT_BEAM_MAT } from './vehicles';

/** A névoa vale inteira até esta distância de câmera e vai rareando ao afastar (senão some com o mapa). */
const FOG_REF_DIST = 46;
/** De longe a sombra (que só cobre o centro da tela) vai sumindo entre estas distâncias, e o mapa de sombras deixa de ser desenhado. */
const SHADOW_FADE = [120, 185];
/** Fração da distância do nível 0 em que as copas das árvores ganham a malha mais fina. */
const CLOSE_UP = 0.45;
/** Carros das cidades somem daqui em diante (menores que 2 px). */
const CAR_VIEW_DIST = 170;
/** assenta as rodas no asfalto e no boleto dos trilhos (os modelos têm as rodas um pouco abaixo disso) */
const ROAD_LIFT = ROAD_TOP - 0.024;
const TRAIN_LIFT = 0.014;
/** segundos de jogo entre uma nuvem de fumaça e outra, e a distância da câmera em que ela já não se vê */
const SMOKE_BEAT = 0.08;
const SMOKE_DIST = 220;

/** O tile sob o mouse ou o dedo, e o ponto exato dentro dele. */
/** Um pedaço do mapa a redesenhar: tudo o que mudou e, dentro disso, o que mexeu em ruas e trilhos. */
interface Renewal {
  all: TileBounds;
  ways: TileBounds | null;
}

const WAY_WORKS: ReadonlySet<number> = new Set([Obj.Station, Obj.RoadStop, Obj.Depot, Obj.RailDepot, Obj.Tunnel, Obj.BridgeHead, Obj.Waypoint]);
/** Há neste tile algo que `buildNetwork` desenha? */
const isWay = (w: World, i: number) => w.road[i] !== 0 || w.track[i] !== 0 || w.bridgeAt[i] >= 0 || WAY_WORKS.has(w.obj[i]);

interface HoverTile {
  fx: number;
  fy: number;
  x: number;
  y: number;
}

/** tocando até esta distância (px) da ponta de uma obra que espera, é ela que o dedo pega */
const GRAB = 40;
/** a esta distância da borda livre, o mapa anda enquanto se desenha (px) */
const EDGE_PX = 56;

interface LabelAnchor {
  /** `town_<id>`, `st_<id>` ou `ind_<id>`; em `load`, a chave do veículo */
  id: string;
  text: string;
  sub?: string;
  kind: 'town' | 'rail' | 'road' | 'industry' | 'load';
  /** tamanho do nome em px (cidades maiores têm letreiro maior) */
  size: number;
  pos: THREE.Vector3;
}

/** O letreiro na tela: o que não muda é calculado uma vez só, e o DOM só é tocado quando algo muda. */
interface Label extends LabelAnchor {
  el: HTMLDivElement;
  /** metade da largura e altura, no tamanho normal da interface. Saem do texto: medir no DOM a cada quadro forçaria layout */
  w0: number;
  h0: number;
  /** até que distância ele aparece */
  reach: number;
  /** faz parte da rota do veículo selecionado */
  route: boolean;
  shown: boolean;
  /** onde está na tela, e a metade da largura e a altura que ocupa */
  x: number;
  y: number;
  half: number;
  h: number;
}

const LABEL_REACH = { town: 460, industry: 105, rail: 58, road: 58, load: 48 };

/** Quanto já embarcou, de 0 a 100: 100 é só cheio de verdade, e 0, só vazio (`null` = não leva carga). */
function filledPct(v: Orderable): number | null {
  let amount = 0;
  let room = 0;
  for (const h of v.holds) {
    amount += h.amount;
    room += h.capacity;
  }
  if (!room) return null;
  return amount <= 0 ? 0 : amount >= room ? 100 : THREE.MathUtils.clamp(Math.round((amount / room) * 100), 1, 99);
}

interface FloatingPopup {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  age: number;
  life: number;
}

const TOOL_KEYS: Record<string, Tool> = {
  h: 'pan',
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
  b: 'demolish',
  delete: 'demolish',
};

/** Cor da indústria nas listas e no minimapa: a do que ela produz (ou recebe). */
const industryColor = (i: Industry) => CARGO[INDUSTRY_PRODUCES[i.kind][0] ?? INDUSTRY_ACCEPTS[i.kind][0]].css;

const carViews = (t: Train) => t.consist.map((c): CarView => ({ spec: c.spec, cargo: c.cargo, fill: c.hold ? c.hold.amount / c.hold.capacity : 0, flip: c.flip }));

const roadView = (v: CompanyVehicle): CarView => ({ spec: v.type === 'bus' ? 'bus' : 'truck', cargo: v.hold.cargo, fill: v.hold.amount / v.hold.capacity });

type StopKind = Station['kind'];
/** Esta carga passa por uma parte de estação deste tipo? O ônibus só leva gente e o caminhão, tudo menos gente e correio. */
const handles = (kind: StopKind, cargo: string) => kind === 'rail' || (kind === 'bus' ? cargo === 'pax' : cargo !== 'pax' && cargo !== 'mail');

/** Estes comandos mexem no mapa: o erro deles é o motivo de não dar para construir ali. */
const WORKS: ReadonlySet<Command['type']> = new Set<Command['type']>(['track', 'signal', 'bridge', 'tunnel', 'waypoint', 'station', 'railDepot', 'road', 'roadStop', 'garage', 'terra', 'demolish']);
/** O som de cada obra e de cada compra. */
const WORK_SOUND: Partial<Record<Command['type'], Fx>> = {
  track: 'rail', waypoint: 'rail', signal: 'signal', bridge: 'bridge', tunnel: 'blast', road: 'road', station: 'works', railDepot: 'works', roadStop: 'works', garage: 'works', terra: 'earth', demolish: 'demolish',
  assemble: 'buy', buyRoad: 'buy',
};
/** E estes mudam os letreiros. */
const RENAMES: ReadonlySet<string> = new Set(['station', 'roadStop', 'railDepot', 'garage', 'demolish']);

/** De vários veículos do mesmo tipo com a mesma rota, só o primeiro. */
const onePerRoute = <V extends Orderable>(list: readonly V[]) => {
  const seen = new Set<string>();
  return list.filter((v) => {
    const key = `${v instanceof CompanyVehicle ? v.type : ''} ${JSON.stringify(v.orders)}`;
    return !seen.has(key) && !!seen.add(key);
  });
};

/** "Diesel GE U20", ou "3 locomotivas" quando elas não são uma só. */
const trainModel = (t: Train) => {
  const n = t.consist.filter((c) => isEngine(c.spec)).length;
  return n > 1 ? `${n} locomotivas` : (t.leadEngine?.name ?? 'Sem locomotiva');
};

/** Trem misto: o que leva de cada carga (vazio quando é uma só). */
const cargoes = (t: Train) => {
  const list = t.cargos;
  if (list.length < 2) return [];
  return list.map((c) => {
    const holds = t.holds.filter((h) => h.cargo === c);
    const { name, css: color, unit } = CARGO[c];
    return { name, color, unit, load: Math.round(holds.reduce((n, h) => n + h.amount, 0)), capacity: holds.reduce((n, h) => n + h.capacity, 0) };
  });
};

/** Quanto da produção do mês passado foi levado embora (null = nada foi produzido). */
/** até onde se procura entrada de túnel em volta do mouse, e de quão longe a ferramenta puxa para ela (tiles) */
/** com a ferramenta de sinais, até que distância do mouse os que já existem mostram o sentido */
const SIGNS_AROUND = 28;
const TUNNEL_SPOTS = 10;
const TUNNEL_SNAP = 2.6;
/** nestas ferramentas a altura decide tudo: o chão em volta do mouse ganha a cor de cada nível */
const HEIGHT_TOOLS: readonly Tool[] = ['tunnel', 'bridge', 'terraform'];

export class Scene3D {
  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private output = new OutputPass();
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private sky = new Sky();
  private fog: THREE.FogExp2;
  private tex: ProceduralTextures;
  private pmrem: THREE.PMREMGenerator;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private session!: Session;
  private unsubWorld: (() => void) | null = null;
  /** o que mudou no mapa desde a última reconstrução */
  private dirty: Renewal | null = null;
  private touched: number[] = [];
  /** tiles com rua, trilho ou construção de via, como estão desenhados agora */
  private wayTiles = new Uint8Array(0);
  /** como cada estação está desenhada: de carga (`true`) ou de passageiros */
  private stationLooks = new Map<number, boolean>();
  /** pontes com obra embaixo desde a última reconstrução */
  private bridgesTouched = new Set<number>();
  private terrain!: TerrainResult;
  private blocks = new MapBlocks(0);
  /** peças repetidas no mapa todo (postes, lâmpadas...), um desenho de cada */
  private pools: NetworkPools;
  private far!: FarScenery;
  private buildOverlay = new BuildOverlay();
  private worldRoot = new THREE.Group();
  private clouds: CloudLayer;
  private smoke: SmokeSystem;

  /** onde está cada veículo, entre o último passo do mundo e o anterior */
  private motion = new Motion();
  /** algo mudou de lugar sem o mundo andar (veículo montado, mundo parado) */
  private moved = false;
  private rideNow: RidePose | null = null;
  /** uma cidade cresceu: os letreiros dela mudam quando o quadro acabar */
  private labelsDue = false;
  private daylight = new Daylight();
  private ground = new GroundCover();
  private birds = new Birds();
  private spinners = new SpinnerRenderer();
  private life = new WorldLife();
  private cranes = new CraneRenderer();
  /** relógio do que dá vida ao mapa (pedestres, moinhos, hora do dia): para na pausa e não dispara em 4× */
  private lifeClock = 0;
  private vehicles = new FleetRenderer();
  /** onde cada modelo está na tela, a inclinação e a distância percorrida (gira as rodas) */
  private vehPoses = new Map<string, { x: number; y: number; z: number; pitch: number; run: number; hidden: boolean }>();
  private vehMatrix = new THREE.Matrix4();
  private vehScale = new THREE.Vector3();
  private vehEuler = new THREE.Euler();
  /** número fixo de cada vagão: o modelo 3D acompanha o vagão mesmo quando a composição inverte */
  private carIds = new WeakMap<Car, number>();
  private nextCarId = 1;
  /** blocos à espera de remontagem (`via` ou `cenário` de um bloco por quadro): cidade que cresce não trava o jogo */
  private rebuildQueue = new Set<string>();
  /** áreas que mudaram sozinhas e ainda não foram refeitas, uma por cidade que cresceu */
  private areaQueue: Renewal[] = [];
  private graphics: GraphicsLevel = GRAPHICS.high;
  private graphicsPref: GraphicsPref = 'auto';
  private autoGraphics = new AutoGraphics(TOUCH);
  private labels: Label[] = [];
  private labelsLayer: HTMLDivElement;
  private popupsLayer: HTMLDivElement;
  private popups: FloatingPopup[] = [];
  /** plaquinha com o nome sobre o veículo da janela aberta */
  private vehicleMark: HTMLDivElement;
  private arrivals = new ArrivalClock();
  /** quem está sem onde fazer a revisão */
  private care = { rail: new CareWatch(), road: new CareWatch() };
  private openedVehicle = false;
  private projTmp = new THREE.Vector3();
  private routeOverlay = new RouteOverlay();
  private routeTimer = 0;
  private minimapCanvas = document.createElement('canvas');
  /** ruas e trilhos do minimapa; null = mudaram, refazer no próximo quadro dele */
  private minimapWays: MapWays | null = null;
  private minimapPainted = 0;
  /** deslocamento suave da câmera até um ponto do mapa */
  private flyTarget: THREE.Vector3 | null = null;

  private raf = 0;
  private lastT = 0;
  private elapsed = 0;
  private keys = new Set<string>();
  private signalTimer = 0;
  private smokeTimer = 0;
  private smokeBeat = 0;
  private chimneyTimer = 0;
  private uiTimer = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private currentFps = 60;

  // estado de jogo e UI
  private tool: Tool = 'pan';
  private signalKind: SignalKind = 'oneway';
  /** `null` = o jogador ainda não escolheu: acompanha o trem mais comprido */
  private signalGap: number | null = null;
  private signalLanes = true;
  /** o último clique num sinal, enquanto o mouse não vai para outro trilho: decide se o próximo põe, vira ou tira */
  private signalClick: SignalClick | null = null;
  private bridgeKind: 'rail' | 'road' = 'rail';
  private stationMode: 'station' | 'waypoint' = 'station';
  private stationAxis: 0 | 1 = 0;
  /** o jogador girou a estação com R: vale o que ele escolheu até trocar de ferramenta */
  private stationTurned = false;
  private roadStopKind: 'bus' | 'truck' = 'bus';
  private terraMode: 'raise' | 'lower' | 'level' = 'raise';
  /** vista das alturas no mapa inteiro */
  private relief = false;
  private showLabels = true;
  private autoOrbit = false;
  private followKey: string | null = null;
  private list: ListTab | null = 'fleet';
  private dialog: DialogId | null = null;
  /** o que está na oficina: em que depósito, e o trem que está mudando (null = um novo) */
  private shop: { depotId: number; key: string | null } | null = null;
  /** velocidade a retomar quando o diálogo fechar */
  private resumeSpeed = 1;
  private uiScale = 1;
  /** tamanho da área do mapa na tela; perguntar ao navegador a cada quadro o obrigaria a refazer a página */
  private viewW: number;
  private viewH: number;
  /** veículo com a janela aberta (`t<id>` trem, `r<id>` rodoviário) */
  private selectedKey: string | null = null;
  /** próximo clique no mapa adiciona um destino às ordens do veículo selecionado */
  private orderPick = false;

  private openStationId: number | null = null;
  private openIndustryId: number | null = null;
  private openTownId: number | null = null;
  private openRailDepotId: number | null = null;
  private openDepotId: number | null = null;

  /** modo foto: só o mapa na tela, e a câmera chega mais perto do chão */
  private photo = false;
  /** veículo em que se está viajando (`t<id>` / `r<id>`) */
  private rideKey: string | null = null;
  private tunnelDay = new THREE.Color();
  private rider = new RideCamera((x, z) => this.world.surfaceZ(x, z) * ELEV);
  private tunnelInside = new TunnelInside(GAUGE);
  /** a vista normal, para onde a câmera volta: ângulo e distância de antes, em volta do lugar em que o veículo estiver */
  private rideHome = { offset: new THREE.Vector3(), fov: 38, near: 0.5, follow: null as string | null, leaving: false, target: new THREE.Vector3() };
  readonly audio = new GameAudio();
  /** para a buzina: trem que carregou e ainda não partiu, e a última passagem de nível para a qual já buzinou */
  private horns = new WeakMap<Train, { leaving: boolean; crossing: number }>();
  /** o que é desenhado para ajudar a construir e não sai na foto */
  private helpers = new THREE.Group();

  private toasts: ToastItem[] = [];
  private nextToastId = 1;
  private cursorTag: CursorTagData | null = null;
  /** até onde a maquete da prévia chega na tela, para a etiqueta do cursor não cobri-la */
  private ghostEdge: { right: number; bottom: number } | null = null;
  private cursorEl: HTMLElement | null = null;
  private hoverTile: HoverTile | null = null;
  private pointerScreen = { x: 0, y: 0 };
  /** o mouse está sobre o mapa (e não sobre um painel) */
  private pointerOver = false;
  /** de onde a câmera olhava quando o tile sob o mouse foi calculado */
  private aimedFrom = new THREE.Matrix4();
  private dragStart: HoverTile | null = null;
  private panDownScreen: { x: number; y: number } | null = null;
  /** botão do mouse apertado sobre o mapa */
  private dragging = false;
  private touch: TouchControl;
  /** a obra desenhada com o dedo espera o botão Construir (não há desfazer, e o dedo tampa o que se está fazendo) */
  private confirmWork = true;
  /** obra desenhada, esperando a confirmação */
  private pending = false;
  /** em volta de que tile as setas de túnel foram procuradas */
  private scouted = { x: -1, y: -1 };
  /** a obra que esperava antes de o dedo encostar: volta se era só para mexer no mapa */
  private kept: { start: HoverTile; end: HoverTile } | null = null;
  /** quanto a interface cobre de cada lado do mapa (px) e quanto o meio da vista já se afastou por isso */
  private cover = { top: 0, right: 0, bottom: 0, left: 0 };
  private lens = { x: 0, y: 0 };
  private toolArea: number[] | null = null;
  private hoverData: HoverTileData | null = null;

  private onUI: (s: GameUIState) => void;
  private disposed = false;
  /** o jogo só começa a rodar (e a tela de carregamento só deve sair) depois disto */
  readonly ready: Promise<void>;

  /** O mundo em andamento e o que há nele. Quem muda qualquer coisa aqui é só `session`, cumprindo comandos (`send`). */
  get game(): Game {
    return this.session.game;
  }
  private get world() {
    return this.session.game.world;
  }
  private get eco() {
    return this.session.game.eco;
  }
  private get trains() {
    return this.session.game.trains;
  }
  private get fleet() {
    return this.session.game.fleet;
  }
  private get cars() {
    return this.session.game.cars;
  }
  private get dayAcc() {
    return this.session.game.day;
  }
  private get speed() {
    return this.session.speed;
  }
  private get seed() {
    return this.world.seed;
  }
  /** Os do jogador desta tela. */
  private get myTrains() {
    return this.trains.filter((t) => t.owner === this.session.me);
  }
  private get myFleet() {
    return this.fleet.filter((v) => v.owner === this.session.me);
  }

  /** `session` = um mundo de vários jogadores; sem ela, um mapa novo só para quem está nesta tela. */
  constructor(
    private host: HTMLElement,
    onUI: (s: GameUIState) => void,
    graphics: GraphicsPref = 'auto',
    private companyColor: number = COMPANY_COLORS[0].hex,
    session?: Session,
  ) {
    this.onUI = onUI;
    const w = (this.viewW = host.clientWidth);
    const h = (this.viewH = Math.max(1, host.clientHeight));

    enableCloudShadows();
    enableInstanceShadows();
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // na sombra ninguém vê a diferença: as árvores entram na versão leve (é metade dos triângulos do quadro)
    const { shadowMap } = this.renderer;
    const drawShadows = shadowMap.render;
    shadowMap.render = (...args) => {
      if (!shadowMap.autoUpdate || !args[0].length) return;
      this.sun.shadow.updateMatrices(this.sun);
      this.blocks.shade(this.sun.shadow.getFrustum(), () => drawShadows.apply(shadowMap, args));
    };
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    host.appendChild(this.renderer.domElement);

    this.labelsLayer = document.createElement('div');
    this.labelsLayer.className = 'labels-layer';
    host.appendChild(this.labelsLayer);

    this.popupsLayer = document.createElement('div');
    this.popupsLayer.className = 'labels-layer';
    host.appendChild(this.popupsLayer);
    this.vehicleMark = document.createElement('div');
    this.vehicleMark.className = 'veh-mark';
    this.vehicleMark.hidden = true;
    this.popupsLayer.appendChild(this.vehicleMark);

    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const env = new RoomEnvironment();
    this.scene.environment = this.pmrem.fromScene(env, 0.04).texture;
    env.dispose();

    this.tex = createProceduralTextures();
    this.pools = createNetworkPools(this.tex);

    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 1800);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.085;
    this.controls.screenSpacePanning = false;
    this.controls.zoomToCursor = true;
    this.controls.panSpeed = 1.2;
    this.controls.rotateSpeed = 0.72;
    this.controls.zoomSpeed = 1.25;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.ROTATE,
    };
    // o toque é todo do `TouchControl`: aqui não vale nada
    this.controls.touches = {};
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minPolarAngle = 0.2;
    this.controls.minDistance = 3.6;
    this.controls.maxDistance = 380;
    this.controls.autoRotateSpeed = 0.7;
    this.controls.addEventListener('start', this.cameraTaken);
    this.touch = new TouchControl(this.camera, this.controls, this.renderer.domElement, this.touchActions());

    this.composer = new EffectComposer(this.renderer);
    // quem suaviza as bordas é o MSAA do alvo do pós-processamento (o antialias do canvas não valeria aqui)
    this.composer.renderTarget1.samples = 4;
    this.composer.renderTarget2.samples = 4;
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.1, 0.42, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.output);

    this.fog = new THREE.FogExp2(0xe3b68e, 0.0026);
    this.scene.fog = this.fog;

    this.scene.add(this.sky.group, this.tunnelInside.mesh);

    this.hemi = new THREE.HemisphereLight(0xffcfa4, 0x444752, 0.82);
    this.scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffca8a, 2.55);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.00045;
    this.sun.shadow.normalBias = 0.038;
    const sc = this.sun.shadow.camera;
    sc.left = -45;
    sc.right = 45;
    sc.top = 45;
    sc.bottom = -45;
    sc.near = 10;
    sc.far = 260;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.clouds = new CloudLayer();
    this.smoke = new SmokeSystem(this.clouds.puffs);
    this.scene.add(this.worldRoot);
    this.helpers.add(this.buildOverlay.group, this.routeOverlay.mesh);
    this.scene.add(this.helpers);
    this.scene.add(this.clouds.mesh);
    this.scene.add(this.smoke.mesh);
    this.scene.add(this.vehicles.group);
    this.scene.add(this.life.group);
    this.scene.add(this.cranes.group);
    this.scene.add(this.spinners.group);
    this.scene.add(this.ground.group);
    this.scene.add(this.birds.mesh);

    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    dom.addEventListener('contextmenu', this.onContextMenu);
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerdown', this.onPointerDown);
    dom.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('pointercancel', this.onPointerCancel);
    dom.addEventListener('pointerleave', this.onPointerLeave);
    dom.addEventListener('wheel', this.onWheel, { passive: true });
    dom.addEventListener('dblclick', this.onDoubleClick);

    this.setGraphics(graphics);
    this.daylight.set('auto', true);

    if (session) this.adopt(session, this.homeSpot(session));
    else this.loadSeed(Number(new URLSearchParams(location.search).get('seed')) || Math.floor(Math.random() * 1e6));
    this.emitUI();

    this.ready = this.warmUp();
  }

  /**
   * Compila os shaders todos de uma vez, em paralelo, antes do primeiro quadro. Deixar para o primeiro uso compila um por um
   * e trava a página por uns 3 segundos.
   */
  private async warmUp() {
    this.syncVehicles(0);
    // a pedra do portal só aparece com o primeiro túnel: entra aqui para não compilar no meio da obra
    const box = new THREE.BoxGeometry();
    const early = new THREE.Group().add(new THREE.Mesh(box, networkMaterials(this.tex).stone), new THREE.Mesh(box, this.buildOverlay.mark), sampleSign(this.tex));
    // e o mesmo vale para toda obra num mundo em que ninguém construiu ainda
    const sample = sampleNetwork(this.tex);
    early.add(sample.group);
    for (const [kind, list] of Object.entries(sample.props)) this.pools[kind as PropKind].set('canteiro', list);
    for (const p of Object.values(this.pools)) p.flush();
    this.scene.add(early);
    const compile = (scene: THREE.Scene, target: THREE.WebGLRenderTarget | null) => {
      this.renderer.setRenderTarget(target);
      const done = this.renderer.compileAsync(scene, this.camera);
      this.renderer.setRenderTarget(null);
      return done.catch(() => {});
    };
    // o que a cena não mostra, mas o quadro usa: as sombras (com a mesma luz, sem a névoa) e o pós-processamento
    const { bloom, output } = this;
    const shadows = new THREE.Scene().add(this.sun.clone(), this.hemi.clone(), ...shadowSamples(box));
    const glow = new THREE.Scene();
    if (bloom.enabled) for (const mat of [bloom.materialHighPassFilter, ...bloom.separableBlurMaterials, bloom.compositeMaterial, bloom.blendMaterial]) glow.add(new THREE.Mesh(box, mat));
    output.material.defines = { SRGB_TRANSFER: '', ACES_FILMIC_TONE_MAPPING: '' };
    const screen = new THREE.Scene().add(new THREE.Mesh(box, output.material));
    // com o alvo do pós-processamento ligado, que é onde a cena é desenhada: ele muda o shader
    const target = this.composer.renderTarget1;
    await Promise.all([compile(this.scene, target), compile(shadows, target), compile(glow, target), compile(screen, null)]);
    box.dispose();
    early.removeFromParent();
    sample.dispose();
    for (const p of Object.values(this.pools)) p.set('canteiro');
    if (this.disposed) return;
    this.lastT = performance.now();
    this.loop(this.lastT);
  }

  // ------------------------------------------------------------ mundo / rebuild

  /** Mapa novo para jogar sozinho. */
  loadSeed(seed: number) {
    const { game, focus } = Game.create(seed, { ...SOLO }, true);
    game.world.companies[0].color = this.companyColor;
    this.adopt(new SoloSession(game), focus);
    this.toast('news', 'Duas linhas já estão rodando', TOUCH ? 'Toque num trem, numa cidade ou numa estação para abrir. O menu fica no alto, à esquerda.' : 'Clique num trem, numa cidade ou numa estação para abrir. Esc abre o menu; ? mostra os controles.', 7000);
  }

  /** Passa a mostrar este mundo, olhando para `focus`. */
  private adopt(session: Session, focus: { x: number; y: number }) {
    if (this.session && this.session !== session) this.session.close();
    this.session = session;
    this.stopRide(true);
    this.followKey = null;
    if (session.status) this.daylight.update(0, this.daylight.untilShared);
    this.showWorld();
    const fx = focus.x + 0.5;
    const fz = focus.y + 0.5;
    const fy = this.world.surfaceZ(fx, fz) * ELEV;
    this.controls.target.set(fx, fy, fz);
    // na tela em pé cabe pouco mapa de lado a lado: começa mais de longe
    const far = this.camera.aspect < 1 ? 1.4 : 1;
    this.camera.position.set(fx + 22 * far, fy + 16 * far, fz + 24 * far);
    this.controls.update();
    this.emitUI();
  }

  /** Monta a cena do mundo da sessão, do zero. A câmera fica onde está. */
  private showWorld() {
    const { session } = this;
    const { game } = session;
    this.toolArea = null;
    this.closePanels();
    this.flyTarget = null;
    this.dragStart = null;
    this.pending = false;
    this.hoverTile = null;
    this.buildOverlay.clear();
    this.vehPoses.clear();
    this.motion.clear();
    this.life.reset();
    this.cranes.reset();
    this.birds.reset();
    this.smoke.clear();
    this.arrivals.clear();
    this.care.rail.clear();
    this.care.road.clear();
    this.openedVehicle = false;
    session.listener = {
      stepped: this.look,
      applied: (a) => this.onApplied(a),
      replaced: () => {
        const open = this.selectedKey;
        const at = this.openSpot();
        this.showWorld();
        if (open) this.selectVehicle(open);
        else if (at && at.kind !== 'vehicle') this.openPanel(at.kind, Number(at.id));
      },
      told: (text) => this.toast('info', text, undefined, 5000),
      talked: (lines) => {
        if (lines.some((l) => l.company !== session.me)) this.audio.play('chat');
        this.emitUI();
      },
    };
    game.world.player = session.me;
    game.events = this.gameEvents();
    setLiveries(game.world.companies);
    this.unsubWorld?.();
    this.unsubWorld = game.world.onTileChange((x, y) => this.markDirtyTile(x, y));
    this.rebuildWorldVisuals();
  }

  /** Onde a câmera começa num mundo de vários: na primeira estação de quem entra, ou na maior cidade. */
  private homeSpot({ game: { world: w }, me }: Session): { x: number; y: number } {
    const mine = w.stations.find((s) => s.owner === me && !s.removed && s.tiles.length)?.tiles[0];
    return mine ?? [...w.towns].sort((a, b) => b.population - a.population)[0] ?? { x: w.size / 2, y: w.size / 2 };
  }

  private markDirtyTile(x: number, y: number) {
    const i = this.world.idx(x, y);
    this.touched.push(i);
    const id = this.world.bridgeAt[i];
    let [dx, dy] = [0, 0];
    if (id >= 0) {
      this.bridgesTouched.add(id);
      // o que passa embaixo muda os pilares e a viga do vão inteiro
      const { dir } = this.world.bridges[id];
      [dx, dy] = [Math.abs(EDGE_DX[dir]) * SPAN_MAX, Math.abs(EDGE_DY[dir]) * SPAN_MAX];
    }
    const N = this.world.size - 1;
    const area = { x0: Math.max(0, x - dx), y0: Math.max(0, y - dy), x1: Math.min(N, x + dx), y1: Math.min(N, y + dy) };
    this.dirty ??= { all: { ...area }, ways: null };
    stretch(this.dirty.all, area);
    if (id >= 0) this.dirty.ways = stretch(this.dirty.ways, area);
  }

  /**
   * Fecha a lista do que mudou e separa o que mexe em ruas e trilhos (o que há ali agora ou o que havia): uma casa nova, que é quase
   * tudo o que muda numa cidade, não refaz as vias do bloco.
   */
  private takeDirty(): Renewal | null {
    const d = this.dirty;
    const { size } = this.world;
    for (const i of this.touched) {
      const now = isWay(this.world, i);
      if (d && (now || this.wayTiles[i])) {
        const [x, y] = [i % size, Math.floor(i / size)];
        d.ways = stretch(d.ways, { x0: x, y0: y, x1: x, y1: y });
      }
      this.wayTiles[i] = now ? 1 : 0;
    }
    this.touched.length = 0;
    this.dirty = null;
    return d;
  }

  private clearChunks() {
    this.blocks.clear();
    for (const p of Object.values(this.pools)) p.clear();
  }

  /** Remonta um bloco: a via, o cenário ou os dois. */
  private rebuildChunk(cx: number, cy: number, part: 'network' | 'scenery' | 'both' = 'both') {
    const block = this.blocks.at(cx, cy);
    const b = chunkBounds(cx, cy, this.world.size);
    const { level } = block;

    if (part !== 'scenery') {
      const net = buildNetwork(this.world, this.tex, b);
      settle(net.group);
      block.put('network', net);
      for (const [kind, list] of Object.entries(net.props)) this.pools[kind as PropKind].set(block.key, list);
      if (level !== undefined) net.setDetail(level);
    }
    if (part !== 'network') {
      const sc = buildScenery(this.world, this.tex, this.terrain.sampleVisualY, b);
      settle(sc.group);
      block.put('scenery', sc);
      if (level !== undefined) sc.setDetail(level);
      this.far.invalidate(block);
    }
    if (level === undefined) this.updateDetail(block);
  }

  /** Escolhe o nível de detalhe do bloco pela distância até a câmera. */
  private updateDetail(block: Block) {
    const c = this.camera.position;
    const x0 = block.cx * CHUNK_SIZE;
    const z0 = block.cy * CHUNK_SIZE;
    const dx = Math.max(x0 - c.x, 0, c.x - x0 - CHUNK_SIZE);
    const dz = Math.max(z0 - c.z, 0, c.z - z0 - CHUNK_SIZE);
    const d = Math.sqrt(dx * dx + c.y * c.y + dz * dz);
    const cur = block.level;
    // folga na volta: não fica trocando de nível com a câmera parada no limite
    const [near, far] = this.graphics.lod;
    const slack = (n: DetailLevel) => (cur !== undefined && cur < n ? 3 : 0);
    const level: DetailLevel = d < near + slack(1) ? 0 : d < far + slack(2) ? 1 : 2;
    block.scenery?.setClose(d < near * CLOSE_UP);
    if (level === cur) return;
    block.level = level;
    block.scenery?.setDetail(level);
    block.network?.setDetail(level);
  }

  /**
   * Reconstrói somente os chunks afetados pelas mudanças registradas em `world.touch()`. `lazy`: entra na fila, um pedaço por
   * quadro (para o que acontece sozinho, como o crescimento das cidades). Chame uma vez por lugar que mudou: a área é um
   * retângulo só, e dois lugares distantes juntos refariam tudo o que há entre eles.
   */
  private flushDirtyChunks(updateLabels = false, lazy = false) {
    // obra embaixo de uma ponte pode erguê-la: aí ela é refeita de ponta a ponta
    for (const id of this.bridgesTouched) {
      const b = this.world.bridges[id];
      if (!b || b.removed || !bridgeDeckMoved(this.world, b)) continue;
      this.markDirtyTile(b.x0, b.y0);
      this.markDirtyTile(b.x1, b.y1);
    }
    this.bridgesTouched.clear();
    if (this.dirty) this.restyleStations();
    const d = this.takeDirty();
    if (!d) return;
    if (lazy) {
      this.areaQueue.push(d);
      // muita coisa mudou de uma vez (a aba ficou escondida): vira uma área só
      if (this.areaQueue.length > 200) this.areaQueue = [this.areaQueue.reduce((a, b) => ({ all: stretch(a.all, b.all), ways: b.ways ? stretch(a.ways, b.ways) : a.ways }))];
    } else this.renewArea(d, false);
    if (updateLabels) this.buildLabels();
    this.life.invalidate();
    if (!d.ways) return;
    this.cranes.invalidate();
    this.signalTimer = 0;
  }

  /** Crescer ou perder um pedaço pode fazer a estação virar de carga, ou deixar de ser: aí ela é refeita inteira. */
  private restyleStations() {
    const w = this.world;
    for (const st of w.stations) {
      const at = st.removed ? undefined : platformsOf(w, st);
      if (!at?.length) {
        this.stationLooks.delete(st.id);
        continue;
      }
      const freight = isFreightStation(w, at[0].x, at[0].y);
      const before = this.stationLooks.get(st.id);
      this.stationLooks.set(st.id, freight);
      if (before !== undefined && before !== freight) for (const t of at) this.markDirtyTile(t.x, t.y);
    }
  }

  private renewArea({ all, ways }: Renewal, lazy: boolean) {
    const N = this.world.size;
    const around = (d: TileBounds, by: number): TileBounds => ({ x0: Math.max(0, d.x0 - by), y0: Math.max(0, d.y0 - by), x1: Math.min(N - 1, d.x1 + by), y1: Math.min(N - 1, d.y1 + by) });
    const area = around(all, 2);
    this.terrain.updateArea(area);
    settle(this.terrain.group);
    this.repaintMinimap(area);
    const renew = (d: TileBounds, part: 'network' | 'scenery') => {
      const of = (t: number) => Math.floor(t / CHUNK_SIZE);
      for (let cy = of(d.y0); cy <= of(d.y1); cy++) {
        for (let cx = of(d.x0); cx <= of(d.x1); cx++) {
          const key = `${cx}_${cy}_${part}`;
          if (lazy) this.rebuildQueue.add(key);
          else {
            this.rebuildQueue.delete(key);
            this.rebuildChunk(cx, cy, part);
          }
        }
      }
    };
    if (ways) {
      this.minimapWays = null;
      // a cerca da ferrovia depende do que há um pouco mais longe: na beirada, refaz também a via do bloco vizinho
      renew(around(ways, 5), 'network');
    }
    renew(area, 'scenery');
    this.ground.invalidate({ x0: area.x0 - 2, y0: area.y0 - 2, x1: area.x1 + 2, y1: area.y1 + 2 });
  }

  /** Um pedaço por quadro: primeiro o chão de cada área, depois ruas e casas dos blocos dela. */
  private drainRebuildQueue() {
    const area = this.areaQueue.shift();
    if (area) return this.renewArea(area, true);
    const [next] = this.rebuildQueue;
    if (!next) return;
    this.rebuildQueue.delete(next);
    const [cx, cy, part] = next.split('_');
    this.rebuildChunk(Number(cx), Number(cy), part as 'network' | 'scenery');
  }

  private rebuildWorldVisuals() {
    this.clearChunks();
    this.rebuildQueue.clear();
    this.areaQueue.length = 0;
    this.worldRoot.clear();
    this.stationLooks.clear();
    this.restyleStations();
    this.terrain?.dispose();
    this.terrain = buildTerrain(this.world, this.tex);
    this.blocks = new MapBlocks(this.world.size);
    this.far?.dispose();
    this.far = new FarScenery(this.blocks);
    this.worldRoot.add(this.terrain.group, this.blocks.group, this.far.group);
    for (const p of Object.values(this.pools)) this.worldRoot.add(p.group);
    settle(this.terrain.group);
    // quem está em cima também precisa estar parado, senão tudo embaixo é refeito
    for (const o of [this.scene, this.worldRoot, this.far.group]) o.matrixAutoUpdate = false;
    settle(this.blocks.group);
    for (const { cx, cy } of this.blocks.list) this.rebuildChunk(cx, cy);
    this.repaintMinimap();
    this.minimapWays = null;
    this.buildLabels();
    this.applyLook();
    this.ground.reset(this.world);
    this.signalTimer = 0;
    this.dirty = null;
    this.touched.length = 0;
    this.bridgesTouched.clear();
    this.wayTiles = Uint8Array.from(this.world.obj, (_, i) => (isWay(this.world, i) ? 1 : 0));
  }

  /** Repinta o chão dos mapas (só `area`, se vier). */
  private repaintMinimap(area?: TileBounds) {
    paintMinimap(this.world, this.minimapCanvas, this.relief, area);
    this.minimapPainted++;
  }

  // ------------------------------------------------------------ labels & popups

  /** os que estão aparecendo, na ordem de prioridade */
  private labelsShown: Label[] = [];

  private clearLabelNodes() {
    for (const a of this.labels) a.el.remove();
    this.labels = [];
    this.labelsShown.length = 0;
  }

  private buildLabels() {
    this.clearLabelNodes();
    const add = (a: LabelAnchor) => {
      const el = document.createElement('div');
      el.className = `map-label kind-${a.kind}`;
      el.style.display = 'none';
      const name = document.createElement('span');
      name.className = 'map-label-name';
      name.style.fontSize = `${a.size / 16}rem`;
      name.textContent = a.text;
      el.appendChild(name);
      if (a.sub) {
        const sub = document.createElement('span');
        sub.className = 'map-label-sub';
        sub.textContent = a.sub;
        el.appendChild(sub);
      }
      this.labelsLayer.appendChild(el);
      this.labels.push({
        ...a,
        el,
        w0: Math.max(a.text.length * a.size * 0.27, (a.sub?.length ?? 0) * 3.1) + (a.kind === 'town' ? 3 : 11),
        h0: a.size * 1.15 + (a.sub ? 14 : 9),
        reach: LABEL_REACH[a.kind],
        route: false,
        shown: false,
        x: NaN,
        y: NaN,
        half: 0,
        h: 0,
      });
    };

    // a ordem é a prioridade quando dois letreiros disputam o mesmo lugar: cidades maiores primeiro
    for (const t of [...this.world.towns].sort((a, b) => b.population - a.population)) {
      add({
        id: `town_${t.id}`,
        text: t.name,
        sub: `${t.population.toLocaleString('pt-BR')} hab.`,
        kind: 'town',
        size: t.population >= 3500 ? 19 : t.population >= 1500 ? 16.5 : 14.5,
        pos: new THREE.Vector3(t.x + 0.5, this.world.surfaceZ(t.x + 0.5, t.y + 0.5) * ELEV + 2.1, t.y + 0.5),
      });
    }
    for (const st of this.world.stations) {
      if (st.removed || !st.tiles.length) continue;
      const mid = st.tiles[Math.floor(st.tiles.length / 2)];

      add({
        id: `st_${st.id}`,
        text: st.name,
        kind: st.kind === 'rail' ? 'rail' : 'road',
        size: 13.5,
        pos: new THREE.Vector3(mid.x + 0.5, this.world.surfaceZ(mid.x + 0.5, mid.y + 0.5) * ELEV + 1.35, mid.y + 0.5),
      });
    }
    for (const ind of this.world.industries) {
      const cx = ind.x + ind.w / 2;
      const cy = ind.y + ind.h / 2;
      add({
        id: `ind_${ind.id}`,
        text: ind.name,
        kind: 'industry',
        size: 13.5,
        pos: new THREE.Vector3(cx, this.world.surfaceZ(cx, cy) * ELEV + 2.2, cy),
      });
    }
    this.markOrderLabels();
  }

  /** Numera os letreiros das estações que fazem parte da rota do veículo selecionado. */
  private markOrderLabels() {
    const orders = this.orderable(this.selectedKey)?.orders ?? [];
    for (const a of this.labels) {
      const nums = a.id.startsWith('st_')
        ? orders.flatMap((o, i) => (o.kind === 'station' && `st_${o.target}` === a.id ? [i + 1] : []))
        : [];
      a.route = nums.length > 0;
      a.reach = a.route ? 320 : LABEL_REACH[a.kind];
      if (a.route) a.el.dataset.order = nums.join('·');
      else delete a.el.dataset.order;
    }
  }

  /** A porcentagem em cima de cada veículo que está carregando (`refreshLoadTags`). */
  private loadTags = new Map<string, Label>();

  /** Quanto um veículo já carregou, enquanto isso interessa: quem só descarrega, ou está de passagem sem nada para levar, não mostra. */
  private loadingPct(v: Orderable) {
    if (v.state !== 'load' || v.loadMode === 'none') return null;
    const pct = filledPct(v);
    return pct || v.fills ? pct : null;
  }

  /** Como no OpenTTD, quem está carregando mostra no mapa quanto já encheu; cinza = na fila. Só os do jogador, e só por perto. */
  private refreshLoadTags() {
    const old = this.loadTags;
    const tags = new Map<string, Label>();
    const near = LABEL_REACH.load + 8;
    // quem chegou primeiro tem preferência também no lugar da tela
    for (const v of [...this.myTrains, ...this.myFleet].filter((o) => o.state === 'load').sort((a, b) => a.arrivedAt - b.arrivedAt)) {
      const key = vehicleKey(v);
      // o selecionado já leva a porcentagem na plaquinha do nome
      const pct = key === this.selectedKey ? null : this.loadingPct(v);
      const at = pct === null ? null : this.vehiclePos(key);
      if (!at || this.projTmp.set(at.x, at.yWorld, at.y).distanceToSquared(this.camera.position) > near * near) continue;
      let tag = old.get(key);
      if (!tag) {
        const el = document.createElement('div');
        el.className = 'map-label kind-load';
        el.style.display = 'none';
        this.labelsLayer.appendChild(el);
        tag = { id: key, text: '', kind: 'load', size: 13, pos: new THREE.Vector3(), el, w0: 20, h0: 14, reach: LABEL_REACH.load, route: false, shown: false, x: NaN, y: NaN, half: 0, h: 0 };
      }
      old.delete(key);
      tags.set(key, tag);
      tag.pos.set(at.x, at.yWorld + 0.62, at.y);
      const text = `${pct}%`;
      if (tag.text !== text) {
        tag.el.textContent = tag.text = text;
        tag.el.style.setProperty('--full', text);
      }
      tag.el.classList.toggle('in-line', v.waitingFull && this.eco.inLine(v));
    }
    for (const t of old.values()) t.el.remove();
    this.loadTags = tags;
  }

  /** o lugar que a plaquinha do veículo selecionado ocupa na tela */
  private markAt: Pick<Label, 'x' | 'y' | 'half' | 'h'> | null = null;

  /** Plaquinha com o nome sobre o veículo selecionado. */
  private placeVehicleMark() {
    const v = this.orderable(this.selectedKey);
    const at = v && this.vehiclePos(this.selectedKey!);
    const el = this.vehicleMark;
    if (at) this.projTmp.set(at.x, at.yWorld + 0.62, at.y).project(this.camera);
    const show = !!at && Math.abs(this.projTmp.z) < 1;
    if (el.hidden === show) el.hidden = !show;
    this.markAt = null;
    if (!show) return;
    const pct = this.loadingPct(v!);
    const text = pct === null ? v!.name : `${v!.name} · ${pct}%`;
    if (el.textContent !== text) el.textContent = text;
    const sx = (this.projTmp.x * 0.5 + 0.5) * this.viewW;
    const sy = (-this.projTmp.y * 0.5 + 0.5) * this.viewH;
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
    this.markAt = { x: sx, y: sy, half: this.uiScale * (text.length * 3.8 + 8), h: this.uiScale * 24 };
  }

  /** Há lugar na tela para este letreiro? Se há, ele passa a ocupar esse lugar. */
  private placeLabel(a: Label) {
    if (this.camera.position.distanceToSquared(a.pos) >= a.reach * a.reach) return false;
    const proj = this.projTmp.copy(a.pos).project(this.camera);
    if (proj.z <= -1 || proj.z >= 1) return false;
    const k = this.uiScale;
    const x = (proj.x * 0.5 + 0.5) * this.viewW;
    const y = (-proj.y * 0.5 + 0.5) * this.viewH;
    const half = k * a.w0;
    const h = k * a.h0;
    if (y - h <= 62 * k || y >= this.viewH - 112 * k || x <= 40 || x >= this.viewW - 40) return false;
    const hits = (r: Pick<Label, 'x' | 'y' | 'half' | 'h'>) => Math.abs(r.x - x) <= r.half + half && y - h <= r.y + 2 && r.y - r.h <= y + 2;
    if (a.kind === 'load' && this.markAt && hits(this.markAt)) return false;
    for (const r of this.labelsShown) if (hits(r)) return false;
    a.half = half;
    a.h = h;
    if (a.x !== x || a.y !== y) {
      a.x = x;
      a.y = y;
      a.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }
    this.labelsShown.push(a);
    return true;
  }

  private updateLabelsDOM(dt: number) {
    this.placeVehicleMark();
    const proj = this.projTmp;

    this.labelsShown.length = 0;
    if (this.labelsLayer.hidden === this.showLabels) this.labelsLayer.hidden = !this.showLabels;
    if (this.showLabels) {
      const put = (a: Label) => {
        const show = this.placeLabel(a);
        if (show === a.shown) return;
        a.shown = show;
        a.el.style.display = show ? '' : 'none';
      };
      // paradas da rota selecionada têm preferência sobre qualquer outro letreiro; a porcentagem fica com o lugar que sobrar
      for (const a of this.labels) if (a.route) put(a);
      for (const a of this.labels) if (!a.route) put(a);
      for (const a of this.loadTags.values()) put(a);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.el.remove();
        this.popups.splice(i, 1);
        continue;
      }
      proj.copy(p.pos).project(this.camera);
      const sx = (proj.x * 0.5 + 0.5) * this.viewW;
      const sy = (-proj.y * 0.5 + 0.5) * this.viewH - t * 38;
      p.el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
      p.el.style.opacity = t < 0.7 ? '1' : String((1 - t) / 0.3);
    }
  }

  /** Escreve um valor flutuando sobre o tile (só perto o bastante para ser legível). `coin` = a força do som de moeda. */
  private popupMoney(tx: number, ty: number, text: string, color: string, coin = 0) {
    if (coin > 0 && !document.hidden) this.audio.play('coin', coin);
    if (this.popups.length > 40 || document.hidden) return;
    const el = document.createElement('div');
    el.className = 'money-popup';
    el.style.color = color;
    el.textContent = text;
    this.popupsLayer.appendChild(el);
    this.popups.push({
      el,
      pos: new THREE.Vector3(tx + 0.5, this.world.surfaceZ(tx + 0.5, ty + 0.5) * ELEV + 1.0, ty + 0.5),
      age: 0,
      life: 2.0,
    });
  }

  private toast(kind: ToastItem['kind'], title: string, text?: string, ms = 4200, at?: ToastItem['at']) {
    // o que o jogo recusou soa diferente do que deu errado em algum lugar do mapa
    if (kind === 'error') this.audio.play(at ? 'alert' : 'error');
    else if (kind === 'news' || (kind === 'info' && at)) this.audio.play('notice');
    const id = this.nextToastId++;
    this.toasts = [...this.toasts.slice(-3), { id, kind, title, text, at }];
    this.emitUI();
    setTimeout(() => {
      this.toasts = this.toasts.filter((x) => x.id !== id);
      if (!this.disposed) this.emitUI();
    }, ms);
  }

  // ------------------------------------------------------------ raycast & ferramentas

  private pickTerrain(clientX: number, clientY: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - r.left) / r.width) * 2 - 1;
    const ny = -((clientY - r.top) / r.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);

    const p = new THREE.Vector3();
    if (this.terrain && this.terrain.pickRay(this.raycaster.ray, p)) {
      // acerto O(1) via raymarch
    } else if (!this.raycaster.ray.intersectPlane(this.groundPlane, p)) return null;

    const fx = p.x;
    const fy = p.z;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    if (!this.world.inside(x, y)) return null;
    return { fx, fy, x, y };
  }

  private railPlan(): Placement[] {
    const m = this.hoverTile;
    if (!m) return [];
    if (!this.dragStart) return [{ x: m.x, y: m.y, piece: pickPiece(m.fx - m.x, m.fy - m.y) }];
    return railDragPath(this.dragStart.fx, this.dragStart.fy, m.fx, m.fy);
  }

  private roadPlan() {
    const m = this.hoverTile;
    if (!m) return [];
    if (!this.dragStart) {
      const i = this.world.idx(m.x, m.y);
      let mask = 0;
      if (!this.world.road[i]) mask = Math.abs(m.fx - m.x - 0.5) > Math.abs(m.fy - m.y - 0.5) ? 10 : 5;
      else mask = 0;
      return mask ? [{ x: m.x, y: m.y, add: mask }] : [];
    }
    return roadDragPlan(this.world, this.dragStart.x, this.dragStart.y, m.x, m.y);
  }

  private stationPlan() {
    const m = this.hoverTile;
    const tiles: { x: number; y: number }[] = [];
    if (!m) return { tiles, axis: this.stationAxis, more: false };
    // o tamanho máximo conta de onde o arrasto começou
    const from = this.dragStart ?? m;
    const far = STATION_DRAG - 1;
    const tx = THREE.MathUtils.clamp(m.x, from.x - far, from.x + far);
    const ty = THREE.MathUtils.clamp(m.y, from.y - far, from.y + far);
    for (let y = Math.min(from.y, ty); y <= Math.max(from.y, ty); y++) {
      for (let x = Math.min(from.x, tx); x <= Math.max(from.x, tx); x++) {
        if (this.world.inside(x, y)) tiles.push({ x, y });
      }
    }
    if (!this.stationTurned) this.stationAxis = stationAxisFor(this.world, tiles, this.stationAxis);
    return { tiles, axis: this.stationAxis, more: tx !== m.x || ty !== m.y };
  }

  /** O retângulo do arrasto, para o demolidor. */
  private dragBox(m: { x: number; y: number }) {
    const from = this.dragStart ?? m;
    return { x0: Math.min(from.x, m.x), y0: Math.min(from.y, m.y), x1: Math.max(from.x, m.x), y1: Math.max(from.y, m.y) };
  }

  private terraPlan(): TerraPlan | null {
    const m = this.hoverTile;
    if (!m) return null;
    const from = this.dragStart ?? m;
    return planTerra(this.world, this.terraMode, from.fx, from.fy, m.fx, m.fy);
  }

  /**
   * O túnel que sairia dali: o da encosta sob o mouse ou, se ela não serve, o da entrada mais próxima. `spots` = as rampas em
   * volta onde cabe um.
   */
  private tunnelPlan(m: { x: number; y: number; fx: number; fy: number }) {
    const spots = tunnelsNear(this.world, m.fx, m.fy, TUNNEL_SPOTS);
    return { spots, plan: spots[0]?.away <= TUNNEL_SNAP ? spots[0] : planTunnel(this.world, m.x, m.y) };
  }

  /** De quantos em quantos quadros vai um sinal: cabe o trem mais comprido entre dois, até o jogador escolher outro número. */
  private get signalEvery() {
    return this.signalGap ?? THREE.MathUtils.clamp(Math.ceil(Math.max(0, ...this.myTrains.map((t) => t.length))), 4, GAP_MAX);
  }

  /** O que a ferramenta de sinais faz dali. `kind` = o que vai no comando: o clique que tira um sinal apaga, seja qual for o modo. */
  private signalPlan(m: { fx: number; fy: number }) {
    const from = this.dragStart ?? m;
    const planOf = (kind: SignalKind) => planSignals(this.world, from.fx, from.fy, m.fx, m.fy, kind, this.signalEvery, this.signalLanes);
    const plan = planOf(this.signalKind);
    const click = plan.spots.length && !plan.lanes.length ? nextClick(this.world, plan.spots[0], this.signalKind, this.signalClick) : null;
    const kind = click?.left === 'none' ? 'erase' : this.signalKind;
    // o sinal do clique anterior pode ainda não ter chegado do servidor: aí não há o que mostrar saindo
    return { plan: kind !== this.signalKind && plan.spots[0].was ? planOf(kind) : plan, kind, click };
  }

  private signalTag(p: SignalPlan): CursorTagData {
    if (p.reason) return { text: p.reason, kind: 'error' };
    const both = this.signalKind === 'twoway';
    const count = (n: number) => `${n} ${n === 1 ? 'sinal' : 'sinais'}`;
    const cost = buildPrice(this.world.settings, p.cost);
    const kind = cost > this.world.money ? 'error' : cost ? 'cost' : 'info';
    const alone = !p.noReturn ? undefined : both ? 'Linha única: em fila, um sentido por vez' : 'Sem via de volta: os trens vão e não voltam';
    if (!p.lanes.length) {
      const [s] = p.spots;
      if (!s.now) return { text: 'Tirar o sinal', kind, verb: 'Tirar' };
      if (!s.was) return { text: fmtMoney(cost), sub: alone ?? (both ? 'Sinal de mão dupla' : 'Sinal de mão única'), kind };
      return both || s.was === SIG_BOTH ? { text: `Trocar para mão ${both ? 'dupla' : 'única'}`, kind, verb: 'Trocar' } : { text: 'Inverter o sentido', kind, verb: 'Inverter' };
    }
    const where = p.lanes.length > 1 ? ` em ${p.lanes.length} vias` : '';
    if (this.signalKind === 'erase') return { text: `Tirar ${count(p.removed)}${where}`, kind, verb: 'Tirar' };
    const changed = p.spots.some((s) => s.was !== s.now);
    return { text: cost ? fmtMoney(cost) : changed ? 'Refazer sem custo' : 'Já está assim', sub: alone ?? `${count(p.spots.filter((s) => s.now).length)}${where}`, kind };
  }

  private updatePreview() {
    const w = this.world;
    const m = this.photo ? null : this.hoverTile;
    if (!m) {
      this.buildOverlay.clear();
      this.scoutTunnels();
      this.ghostEdge = null;
      this.toolArea = null;
      this.showArea();
      this.cursorTag = null;
      this.hoverData = null;
      return;
    }

    this.hoverData = this.describeTile(m.x, m.y);
    const tiles: PreviewTile[] = [];
    const pieces: PreviewPiece[] = [];
    const lines: PreviewLine[] = [];
    const corners: PreviewCorner[] = [];
    const models: PreviewModel[] = [];
    const spans: PreviewSpan[] = [];
    const arrows: PreviewArrow[] = [];
    let spots: PreviewSpot[] = [];
    const signs: PreviewSign[] = [];
    let lanes: Seg[][] = [];
    let tag: CursorTagData | null = null;
    let area: ReturnType<Economy['catchmentFor']> | null = null;
    /** o que ainda dá para fazer de uma obra com erro no meio */
    let part = 0;

    const costTag = (base: number, reason?: string, sub?: string): CursorTagData | null => {
      if (reason) return { text: reason, kind: 'error' };
      const cost = buildPrice(w.settings, base);
      if (cost > 0) return { text: fmtMoney(cost), sub, kind: cost <= w.money ? 'cost' : 'error', poor: cost > w.money };
      return null;
    };

    switch (this.tool) {
      case 'pan': {
        if (this.orderPick) {
          const at = this.orderPickTile() ?? m;
          const d = this.orderTargetAt(at.x, at.y);
          if (d) {
            for (const t of d.tiles) tiles.push({ x: t.x, y: t.y, color: 0x6dffaa, alpha: 0.42 });
            tag = { text: `+ ${d.name}`, sub: 'Adicionar às ordens', kind: 'cost' };
          } else {
            const no = this.wrongStop(w.station[w.idx(at.x, at.y)]);
            tag = no ? { text: no.title, sub: no.text, kind: 'error' } : { text: 'Escolha um destino no mapa', sub: 'Esc termina', kind: 'info' };
          }
        } else {
          for (const t of this.inspectTiles(m.x, m.y)) tiles.push({ x: t.x, y: t.y, color: 0xffffff, alpha: 0.22 });
          tag = this.inspectTag();
        }
        break;
      }

      case 'rail': {
        let cost = 0;
        let err: string | undefined;
        for (const p of this.railPlan()) {
          const c = checkTrack(w, p.x, p.y, p.piece);
          pieces.push({ ...p, ok: c.ok, foundation: c.foundation });
          if (c.ok && !c.noop) cost += c.cost;
          else if (!c.ok) err ??= c.reason;
        }
        tag = costTag(cost, err, 'Trilhos');
        if (err) part = buildPrice(w.settings, cost);
        break;
      }

      case 'signal': {
        const { plan: p, click } = this.signalPlan(m);
        // foi para outro trilho: ali a conta dos cliques começa de novo
        if (click?.key !== this.signalClick?.key) this.signalClick = null;
        lanes = p.lanes;
        const drawn = new Set<number>();
        for (const s of p.spots) {
          drawn.add(w.idx(s.x, s.y) * 8 + s.piece);
          // acabou de tirar este e o mouse continua ali: a prévia de outro pareceria o sinal que não saiu
          if (!TOUCH && this.signalClick?.left === 'none') continue;
          // onde o próximo clique vira ou tira, a seta mostra o sinal como está: quem acabou de clicar quer ver o que fez
          const again = !p.lanes.length && this.signalKind !== 'erase' && !!s.was && (!s.now || (s.was !== SIG_BOTH && s.now !== SIG_BOTH));
          const same = s.was === s.now || again;
          signs.push({ x: s.x, y: s.y, piece: s.piece, v: same ? s.was : s.now || s.was, state: same ? 'stay' : s.now ? 'new' : 'gone' });
        }
        // o sentido dos que já estão por perto
        for (const i of w.signalTiles) {
          const x = i % w.size;
          const y = Math.floor(i / w.size);
          if (Math.abs(x - m.x) > SIGNS_AROUND || Math.abs(y - m.y) > SIGNS_AROUND) continue;
          for (let piece = 0; piece < 6; piece++) {
            const v = w.signalAt(i, piece);
            if (v && !drawn.has(i * 8 + piece)) signs.push({ x, y, piece, v, state: 'stay' });
          }
        }
        tag = this.signalTag(p);
        // virar ou refazer é de graça, e ainda assim é obra
        if (!p.reason) {
          tag.poor = tag.kind === 'error';
          tag.go = !tag.poor && p.spots.some((s) => s.was !== s.now);
        }
        break;
      }

      case 'bridge': {
        const from = this.dragStart ?? m;
        const p = planBridge(w, from.x, from.y, m.x, m.y, this.bridgeKind);
        const road = this.bridgeKind === 'road';
        const same = from.x === m.x && from.y === m.y;
        if (p.ok) {
          const plan: Bridge = { id: -1, owner: w.player, kind: this.bridgeKind, x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, dir: p.dir, base: p.h };
          const deck = bridgeDeckVisualY(w, plan) / ELEV;
          const entry = [w.edgeLevel(p.x0, p.y0, opposite(p.dir)), w.edgeLevel(p.x1, p.y1, p.dir)];
          structureTiles(p, p.span).forEach((t, k) => {
            const end = k === 0 ? 0 : k === p.span + 1 ? 1 : -1;
            if (end < 0) {
              const tile = spanTile(p.span, k - 1);
              spans.push({ x: t.x, y: t.y, dir: p.dir, level: deck, road, tile, pier: tile.pier ? pierSite(w, plan, k, deck * ELEV) : undefined });
            } else models.push({ kind: road ? 'roadHead' : 'head', x: t.x, y: t.y, dir: end ? opposite(p.dir) : p.dir, ok: true, level: entry[end], rise: deck - entry[end] });
          });
          const climb = entry[1] - entry[0];
          tag = costTag(p.cost, undefined, `Ponte · ${p.span + 2} tiles${climb ? `, ${climb > 0 ? 'sobe' : 'desce'} 1 nível` : ''}`);
        } else if (same) {
          // ainda escolhendo onde ela começa
          const issue = bridgeHeadIssue(w, m.x, m.y, this.bridgeKind);
          tiles.push({ x: m.x, y: m.y, color: issue ? 0xff5a52 : 0x6dffaa, alpha: 0.36 });
          tag = { text: issue ?? 'Arraste até a outra margem', kind: 'info' };
        } else {
          for (const t of [from, m]) tiles.push({ x: t.x, y: t.y, color: 0xff5a52, alpha: 0.4 });
          tag = costTag(0, p.reason);
        }
        break;
      }

      case 'tunnel': {
        const { plan: p, spots: near } = this.tunnelPlan(m);
        const own = (x: number, y: number) => p.ok && ((x === p.x0 && y === p.y0) || (x === p.x1 && y === p.y1));
        spots = near.filter((s) => !own(s.x0, s.y0)).map((s) => ({ x: s.x0, y: s.y0, dir: s.dir, level: s.h }));
        if (p.ok) {
          models.push({ kind: 'portal', x: p.x0, y: p.y0, dir: p.dir, ok: true, level: p.h }, { kind: 'portal', x: p.x1, y: p.y1, dir: opposite(p.dir), ok: true, level: p.h });
          if (p.span) {
            const [dx, dy] = [EDGE_DX[p.dir] * 0.5, EDGE_DY[p.dir] * 0.5];
            lines.push({ x0: p.x0 + 0.5 + dx, y0: p.y0 + 0.5 + dy, x1: p.x1 + 0.5 - dx, y1: p.y1 + 0.5 - dy, z0: p.h, z1: p.h, ok: true, width: 0.3, buried: true });
          }
          tag = costTag(p.cost, undefined, `Túnel · ${p.span + 2} tiles`);
        } else {
          tiles.push({ x: m.x, y: m.y, color: 0xff5a52, alpha: 0.28 });
          tag = costTag(0, near.length ? 'Aqui não cabe túnel. As setas mostram onde cabe' : p.reason);
        }
        break;
      }

      case 'station': {
        if (this.stationMode === 'waypoint') {
          const c = checkWaypoint(w, m.x, m.y);
          tiles.push({ x: m.x, y: m.y, color: c.ok ? 0x6dffaa : 0xff5a52, alpha: 0.35 });
          tag = costTag(c.cost, c.reason, 'Ponto de passagem');
        } else {
          const { tiles: list, axis, more } = this.stationPlan();
          // encostada numa estação, vira parte dela e fica com a mesma cara
          const join = adjacentStation(w, list);
          const cargo = servesIndustry(w, join >= 0 ? [...platformsOf(w, w.stations[join]), ...list] : list);
          const back = freightBack(axis === 1);
          let cost = 0;
          let err: string | undefined;
          for (const t of list) {
            const c = checkStationTile(w, t.x, t.y, axis);
            tiles.push({ x: t.x, y: t.y, color: c.ok ? 0x5aa6ff : 0xff5a52, alpha: 0.38 });
            if (c.ok && !c.noop) cost += c.cost;
            else if (!c.ok) err ??= c.reason;
            if (c.noop) continue;
            if (!cargo) models.push({ kind: 'station', x: t.x, y: t.y, dir: axis === 0 ? 1 : 2, ok: c.ok });
            else {
              // o armazém fica só na via do fundo
              const [bx, by] = [t.x + back[0], t.y + back[1]];
              const behind = list.some((o) => o.x === bx && o.y === by) || (join >= 0 && w.inside(bx, by) && w.obj[w.idx(bx, by)] === Obj.Station && w.station[w.idx(bx, by)] === join);
              models.push({ kind: behind ? 'freightDeck' : 'freight', x: t.x, y: t.y, dir: axis === 0 ? 1 : 0, ok: c.ok });
            }
            // setas nas duas pontas de cada plataforma: é por onde os trilhos entram
            for (const dir of axis === 0 ? [1, 3] : [0, 2]) {
              const nx = t.x + EDGE_DX[dir];
              const ny = t.y + EDGE_DY[dir];
              if (!w.inside(nx, ny) || w.obj[w.idx(nx, ny)] === Obj.Station || list.some((o) => o.x === nx && o.y === ny)) continue;
              arrows.push({ x: t.x, y: t.y, dir, linked: railReaches(w, t.x, t.y, dir), ok: c.ok });
            }
          }
          const wide = new Set(list.map((t) => (axis === 0 ? t.y : t.x))).size;
          const long = list.length / Math.max(1, wide);
          const size = `${wide} plataforma${wide > 1 ? 's' : ''} de ${long} quadro${long > 1 ? 's' : ''}`;
          tag = costTag(cost, err, more ? `${size}, o máximo por vez. Para continuar, encoste outra` : list.length > 1 ? size : 'Estação');
          area = this.eco.catchmentFor(list, 'rail');
          if (tag && !err) tag.lines = this.cargoLines(area, 'rail');
          if (err) part = buildPrice(w.settings, cost);
        }
        break;
      }

      case 'raildepot': {
        const dir = railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkRailDepot(w, m.x, m.y, dir);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0x5aa6ff : 0xff5a52, alpha: 0.38 });
        let cost = c.cost;
        if (!c.noop) {
          models.push({ kind: 'raildepot', x: m.x, y: m.y, dir, ok: c.ok });
          // os trilhos que o depósito já faz sozinho; com eles desenhados, a seta só taparia a curva
          const links = c.ok ? railLinks(w, m.x, m.y, dir) : [];
          for (const p of links) {
            const curve = checkTrack(w, p.x, p.y, p.piece);
            pieces.push({ ...p, ok: true, foundation: curve.foundation, link: true });
            cost += curve.cost;
          }
          if (!links.length) arrows.push({ x: m.x, y: m.y, dir, linked: railReaches(w, m.x, m.y, dir), ok: c.ok });
        }
        tag = costTag(cost, c.reason, 'Depósito ferroviário');
        break;
      }

      case 'road': {
        let cost = 0;
        let err: string | undefined;
        const plan = this.roadPlan();
        for (const p of plan) {
          const c = checkRoad(w, p.x, p.y, p.add);
          tiles.push({ x: p.x, y: p.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.35, foundation: c.foundation });
          if (c.ok && !c.noop) cost += c.cost;
          else if (!c.ok) err ??= c.reason;
        }
        if (!plan.length) tiles.push({ x: m.x, y: m.y, color: 0xf5c04e, alpha: 0.2 });
        tag = costTag(cost, err, 'Estrada');
        if (err) part = buildPrice(w.settings, cost);
        break;
      }

      case 'roadstop': {
        const c = checkRoadStop(w, m.x, m.y);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.38 });
        // a parada acompanha a rua, então só tem lado onde dá para construir
        if (c.ok && !c.noop) models.push({ kind: this.roadStopKind, x: m.x, y: m.y, dir: w.road[w.idx(m.x, m.y)] === ROAD_ALONG_X ? 1 : 2, ok: true });
        tag = costTag(c.cost, c.reason, this.roadStopKind === 'bus' ? 'Ponto de ônibus' : 'Terminal de carga');
        area = this.eco.catchmentFor([m], this.roadStopKind);
        if (tag && c.ok) tag.lines = this.cargoLines(area, this.roadStopKind);
        break;
      }

      case 'depot': {
        const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        const c = checkDepot(w, m.x, m.y, dir);
        tiles.push({ x: m.x, y: m.y, color: c.ok ? 0xf5c04e : 0xff5a52, alpha: 0.38 });
        if (dir >= 0 && !c.noop) {
          models.push({ kind: 'garage', x: m.x, y: m.y, dir, ok: c.ok });
          arrows.push({ x: m.x, y: m.y, dir, linked: true, ok: c.ok });
        }
        tag = costTag(c.cost, c.reason, 'Garagem rodoviária');
        break;
      }

      case 'terraform': {
        const p = this.terraPlan();
        if (p) {
          for (const i of p.tiles) {
            const wet = p.dig.has(i);
            tiles.push({ x: i % w.size, y: (i / w.size) | 0, color: !p.ok ? 0xff5a52 : wet ? 0x3fa9f5 : 0xe0b970, alpha: wet ? 0.5 : p.fill.has(i) ? 0.55 : 0.28 });
          }
          const n1 = w.size + 1;
          for (const ci of p.changes.keys()) {
            if (corners.length < 48) corners.push({ cx: ci % n1, cy: (ci / n1) | 0, ok: p.ok });
          }
          const from = w.corner(Math.round(m.fx), Math.round(m.fy));
          const to = p.changes.get(Math.round(m.fy) * n1 + Math.round(m.fx)) ?? from;
          const lbl = this.terraMode === 'raise' ? 'Subir' : this.terraMode === 'lower' ? 'Baixar' : 'Nivelar';
          const count = (n: number) => `${n} ${n === 1 ? 'tile' : 'tiles'}`;
          const work = p.dig.size ? `Abre água em ${count(p.dig.size)}` : from === to ? (this.terraMode === 'level' ? `Nivelar na altura ${from}` : `${lbl} a área`) : `${lbl} da altura ${from} para ${to}`;
          const start = this.dragStart ?? m;
          if (!p.ok) tag = costTag(0, p.reason);
          else if (!p.tiles.size && this.terraMode === 'level' && w.isWater(start.x, start.y)) tag = { text: 'Comece em terra firme e arraste até a água', kind: 'info' };
          else tag = costTag(p.cost, undefined, p.fill.size ? `${work}, aterra ${count(p.fill.size)}` : work);
        }
        break;
      }

      case 'demolish': {
        let cost = 0;
        let err: string | undefined;
        for (const t of Game.demolishTiles(w, this.dragBox(m))) {
          const c = this.game.demolishCheck(t.x, t.y);
          if (c.noop) continue;
          tiles.push({ x: t.x, y: t.y, color: c.ok ? 0xff7043 : 0x888888, alpha: c.ok ? 0.38 : 0.2 });
          if (c.ok) cost += c.cost;
          else err ??= c.reason;
        }
        // aqui o preço já veio com o multiplicador do mundo
        tag = err ? costTag(0, err) : cost ? { text: fmtMoney(cost), sub: 'Demolir', kind: cost <= w.money ? 'cost' : 'error', poor: cost > w.money } : null;
        if (err) part = cost;
        break;
      }
    }

    this.buildOverlay.render(w, tiles, pieces, lines, corners, models, arrows, spots, signs, lanes, this.signalKind === 'erase', spans);
    // de túnel e ponte conta só a ponta que está no mouse: a outra pode ficar longe
    const near = this.tool === 'tunnel' ? models.slice(0, 1) : this.tool === 'bridge' ? models.slice(-1) : models;
    this.ghostEdge = this.ghostExtent(near, arrows, pieces);
    this.placeCursorTag();
    this.toolArea = area?.tiles ?? null;
    this.showArea();
    if (tag && part > 0) tag.part = part;
    if (tag) tag.go ??= tag.kind === 'cost' || part > 0;
    this.cursorTag = tag;
  }

  /** No toque não há mouse passeando: as setas de onde cabe um túnel aparecem em volta do meio da vista. */
  private scoutTunnels() {
    const at = this.viewTile;
    if (!at || this.tool !== 'tunnel' || this.photo) return;
    const spots = tunnelsNear(this.world, at.fx, at.fy, TUNNEL_SPOTS).map((s) => ({ x: s.x0, y: s.y0, dir: s.dir, level: s.h }));
    this.buildOverlay.render(this.world, [], [], [], [], [], [], spots, [], [], false, []);
  }

  /** O tile no meio da vista, que no toque faz as vezes do que estaria sob o mouse (null = há mouse). */
  private get viewTile(): HoverTile | null {
    const { x: fx, z: fy } = this.controls.target;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    return TOUCH && this.world.inside(x, y) ? { fx, fy, x, y } : null;
  }

  /** Borda direita e de baixo, em pixels, do que a prévia ocupa na tela. */
  private ghostExtent(models: readonly PreviewModel[], arrows: readonly PreviewArrow[], pieces: readonly PreviewPiece[]) {
    if (!models.length) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector3();
    const edge = { right: -Infinity, bottom: -Infinity };
    const reach = (x: number, y: number, r: number) => {
      const z = this.world.surfaceZ(x, y) * ELEV;
      for (const [dx, dy] of [[-r, -r], [r, -r], [-r, r], [r, r]]) {
        v.set(x + dx, z, y + dy).project(this.camera);
        edge.right = Math.max(edge.right, rect.left + (v.x * 0.5 + 0.5) * rect.width);
        edge.bottom = Math.max(edge.bottom, rect.top + (0.5 - v.y * 0.5) * rect.height);
      }
    };
    for (const m of models) reach(m.x + 0.5, m.y + 0.5, 0.5);
    for (const p of pieces) if (p.link) reach(p.x + 0.5, p.y + 0.5, 0.5);
    for (const a of arrows) reach(a.x + 0.5 + EDGE_DX[a.dir] * 0.9, a.y + 0.5 + EDGE_DY[a.dir] * 0.9, 0.27);
    return edge;
  }

  /** Área atendida: a da estação que está sendo colocada ou a da janela aberta. */
  private showArea() {
    const st = this.openStationId === null ? null : this.world.stations[this.openStationId];
    const tiles = this.toolArea ?? (st && !st.removed && st.tiles.length ? this.eco.catchmentFor(st.tiles, st.kind).tiles : null);
    this.buildOverlay.setArea(this.world, tiles);
  }

  /** O que uma estação ali embarca e o que ela aceita receber. */
  private cargoLines(c: { supplies: string[]; accepts: string[] }, kind: StopKind): CursorTagData['lines'] {
    const items = (ids: string[]) => ids.filter((id) => handles(kind, id)).map((id) => ({ name: CARGO[id as CargoId].name, color: CARGO[id as CargoId].css }));
    return [
      { label: 'Embarca', items: items(c.supplies) },
      { label: 'Recebe', items: items(c.accepts) },
    ];
  }

  /** Etiqueta do que está sob o cursor quando nenhuma ferramenta está ligada. */
  private inspectTag(): CursorTagData | null {
    const m = this.hoverTile;
    if (!m || this.dragging) return null;
    const w = this.world;
    const vehicle = this.vehicleAt(this.pointerScreen.x, this.pointerScreen.y);
    if (vehicle) return this.describe({ kind: 'vehicle', id: vehicle });
    const i = w.idx(m.x, m.y);
    if (w.station[i] >= 0) return this.describe({ kind: 'station', id: w.station[i] });
    if (w.obj[i] === Obj.Industry) return this.describe({ kind: 'industry', id: w.industryAt[i] });
    const rival = this.rivalAt(i);
    if (rival) return { text: this.describeTile(m.x, m.y).title, sub: rival.name, kind: 'info' };
    return this.relief && !w.isWater(m.x, m.y) ? this.heightTag(m.x, m.y) : null;
  }

  /** Com a vista das alturas ligada, o chão vazio diz em que nível está. */
  private heightTag(x: number, y: number): CursorTagData {
    const c = this.world.tileCorners(x, y);
    const low = Math.min(...c);
    return Math.max(...c) > low ? { text: `Encosta, altura ${low} a ${low + 1}`, kind: 'info' } : { text: `Altura ${low}`, sub: 'Plano', kind: 'info' };
  }

  /** O resumo de um lugar ou veículo, para a etiqueta do cursor e a dos mapas. */
  describe(spot: MapSpot): CursorTagData | null {
    const w = this.world;
    if (spot.kind === 'vehicle') {
      const key = String(spot.id);
      const v = this.orderable(key);
      if (!v) return null;
      const eta = this.etaOf(v);
      const { status } = this.statusOf(v);
      if (v.owner !== this.session.me) return { text: v.name, sub: this.game.company(v.owner)?.name, kind: 'info' };
      return { text: v.name, sub: eta === null ? status : `${status}, ${eta ? `chega em ${eta} ${eta === 1 ? 'dia' : 'dias'}` : 'chegando'}`, kind: 'info' };
    }
    const id = Number(spot.id);
    if (spot.kind === 'station') {
      const st = w.stations[id];
      if (!st || st.removed) return null;
      const items = CARGO_IDS.flatMap((c) => {
        const n = Math.round(st.cargo?.[c]?.waiting ?? 0);
        return n ? [{ name: `${n.toLocaleString('pt-BR')} ${CARGO[c].name.toLowerCase()}`, color: CARGO[c].css }] : [];
      });
      const rival = st.owner === this.session.me ? undefined : this.game.company(st.owner)?.name;
      return { text: st.name, sub: rival ?? (items.length ? undefined : 'Nada esperando'), lines: items.length ? [{ label: 'Espera', items }] : undefined, kind: 'info' };
    }
    if (spot.kind === 'town') {
      const t = w.towns[id];
      return t ? { text: t.name, sub: `${t.population.toLocaleString('pt-BR')} habitantes`, kind: 'info' } : null;
    }
    const ind = w.industries[id];
    if (!ind) return null;
    const items = (ids: CargoId[]) => ids.map((c) => ({ name: CARGO[c].name, color: CARGO[c].css }));
    return {
      text: ind.name,
      kind: 'info',
      lines: [
        { label: 'Produz', items: items(INDUSTRY_PRODUCES[ind.kind]) },
        { label: 'Recebe', items: items(takesOf(ind.kind, w.settings)) },
      ].filter((l) => l.items.length),
    };
  }

  // ------------------------------------------------------------ comandos

  /** Pede ao mundo que cumpra um comando. Erro vira aviso; `then` só roda se deu certo. */
  private send(cmd: Command, then?: (o: Outcome) => void) {
    this.session.send(cmd, (o) => {
      if (o.error) {
        if (cmd.type === 'signal') this.signalClick = null;
        if (WORKS.has(cmd.type)) this.toast('error', 'Não foi possível', o.error, 2800);
        else this.toast('error', o.error, o.hint, o.hint ? 5000 : 3000);
      }
      if (o.ok) then?.(o);
      this.emitUI();
    });
  }

  /** Um comando acabou de valer, dado aqui ou por outra companhia: a tela acompanha. */
  private onApplied({ cmd, out, mine }: Applied) {
    if (cmd.type === 'join' || cmd.type === 'company') {
      setLiveries(this.world.companies);
      this.minimapWays = null;
    }
    if (mine && out.spent && out.at) this.popupMoney(out.at.x, out.at.y, `${out.spent > 0 ? '-' : '+'}${fmtMoney(Math.abs(out.spent))}`, out.spent > 0 ? '#ffd166' : '#8fe3a4', out.spent < 0 ? Math.max(0.25, this.nearness(out.at.x, out.at.y)) : 0);
    this.moved = true;
    this.uiTimer = 0;
    const sound = cmd.type === 'signal' && cmd.kind === 'erase' ? 'demolish' : WORK_SOUND[cmd.type as Command['type']];
    if (mine && sound && (out.map || (sound === 'buy' && out.spent > 0))) this.audio.play(sound);
    if (!out.map) return;
    // a obra dos outros pode esperar um quadro ou dois; a de quem está jogando aparece na hora
    this.flushDirtyChunks(RENAMES.has(cmd.type), !mine);
    if (this.hoverTile && this.tool !== 'pan') this.updatePreview();
  }

  /** O que acontece sozinho no mundo e merece ser mostrado. Dinheiro e avisos, só os do jogador. */
  private gameEvents(): GameEvents {
    const mine = (owner: number) => owner === this.session.me;
    return {
      money: (owner, x, y, amount, why) => {
        if (!mine(owner) || !amount) return;
        // só se ouve a entrega que está por perto: com a frota grande, as do mapa inteiro tilintavam sem parar
        if (why === 'income') this.popupMoney(x, y, `+${fmtMoney(amount)}`, '#7ce897', this.nearness(x, y));
        else this.popupMoney(x, y, `Revisão -${fmtMoney(-amount)}`, '#ffd166');
      },
      crash: (c) => {
        const w = this.world;
        this.explosion(c.x, bridgeVisualY(w, c.x, c.y, c.z, c.layer === LAYER_BRIDGE), c.y);
        const people = `${c.dead} ${c.dead === 1 ? 'pessoa morreu' : 'pessoas morreram'}`;
        if (mine(c.a.owner)) this.toast('error', 'Acidente ferroviário!', `${c.a.name} e ${c.b.name} colidiram; ${people}. Sinais (2) mantêm os trens separados.`, 9000, { x: c.x, y: c.y });
      },
      crossing: (h) => {
        this.explosion(h.x, h.z * ELEV, h.y);
        const v = h.vehicle;
        if (v instanceof CompanyVehicle && mine(v.owner)) this.toast('error', 'Acidente na passagem de nível!', `${v.name} foi atingido pelo ${h.train.name}.`, 9000, { x: h.x, y: h.y });
      },
      notice: (v, n) => this.onNotice(v, n),
      gone: (key) => this.forget(key),
      grew: () => {
        this.flushDirtyChunks(false, true);
        this.labelsDue = true;
      },
    };
  }

  private onNotice(v: Orderable, n: Parameters<NonNullable<GameEvents['notice']>>[1]) {
    const w = this.world;
    const isTrain = v instanceof Train;
    const here = () => this.vehiclePos(vehicleKey(v)) ?? undefined;
    // ele se conserta sozinho, em segundos: só a fumaça no lugar. Com a frota grande, um aviso a cada quebra não parava mais
    if (n.kind === 'breakdown') {
      const p = here();
      if (p) for (let k = 0; k < 5; k++) this.smoke.emit(p.x, p.yWorld + 0.3 + k * 0.06, p.y, 0.4, 0x3a3a3a, 2.6, 0.5);
    }
    if (v.owner !== this.session.me) return;
    const names = 'trains' in n ? (n.trains ?? []).map((id) => this.trains.find((t) => t.id === id)?.name).filter(Boolean) : [];
    switch (n.kind) {
      case 'unsignalled': {
        const at = w.railDepots[isTrain ? v.inDepotId : -1];
        const text = 'Já há um trem nesta linha. Com sinais (2), vários andam juntos.';
        // vários de uma vez (cópias): basta um aviso
        if (!this.toasts.some((t) => t.text === text)) this.toast('info', `${v.name} espera no depósito`, text, 8000, at && { x: at.x, y: at.y });
        return;
      }
      case 'tooLong':
        if (isTrain) this.toast('error', `${v.name} é comprido demais para voltar em ${w.stations[v.tooLong]?.name ?? 'uma estação'}`, 'A cauda dele fica além do desvio. Faça o desvio mais longe da plataforma, ou tire vagões.', 9000, here());
        return;
      case 'stuck':
        this.toast('error', 'Trens travados', `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]} estão um na frente do outro. Inverta um deles ou faça um desvio com sinais, para se cruzarem.`, 9000, here());
        return;
      case 'noLoop':
        this.toast('error', 'Trens sem lugar para se cruzar', `${names.join(' e ')} se encontram de frente e voltam. Ligue mais uma plataforma à linha ou faça um desvio com sinais no caminho.`, 9000, here());
        return;
      case 'parked': {
        const at = (isTrain ? w.railDepots : w.depots)[n.depot ?? -1];
        const what = isTrain ? 'Abra o trem para trocar peças, duplicar ou vender.' : v.orders.length ? 'Abra a garagem para duplicar ou vender.' : 'Está sem ordens: diga por onde ele passa.';
        this.toast('info', `${v.name} chegou à ${isTrain ? 'oficina' : 'garagem'}`, what, 6000, at && { x: at.x, y: at.y });
      }
    }
  }

  /** Avisa, todos de uma vez, de quem passou da hora da revisão e não tem aonde ir. */
  private watchCare() {
    const look = (watch: CareWatch, list: readonly Orderable[], place: string, todo: string) => {
      const keys = watch.update(this.world, this.dayAcc, performance.now(), list, vehicleKey);
      const first = list.find((v) => vehicleKey(v) === keys[0]);
      if (!first) return;
      const many = keys.length > 1;
      const who = many ? `${keys.length} ${first instanceof Train ? 'trens' : 'veículos'}` : first.name;
      this.toast('info', `${who} sem ${place} para a revisão`, `${many ? 'Passaram da hora e quebram' : 'Passou da hora e quebra'} cada vez mais. ${todo}`, 9000, this.whereIs(first));
    };
    look(this.care.rail, this.myTrains, 'depósito', 'Ligue um depósito à linha.');
    look(this.care.road, this.myFleet, 'garagem', 'Faça uma garagem numa rua ligada à rota.');
  }

  /** Solta o arrasto (ou o clique) da ferramenta na mão: vira um comando. */
  private commitTool() {
    const w = this.world;
    const m = this.hoverTile;
    if (!m) return;
    const from = this.dragStart ?? m;
    const no = (reason?: string) => this.toast('error', 'Não foi possível', reason, 2800);
    const i = w.idx(m.x, m.y);

    switch (this.tool) {
      case 'rail':
        return this.send({ type: 'track', pieces: this.railPlan().slice(0, MAX_PIECES).map(({ x, y, piece }) => ({ x, y, piece })) });

      case 'road': {
        const pieces = this.roadPlan().slice(0, MAX_PIECES);
        if (pieces.length) this.send({ type: 'road', pieces });
        return;
      }

      case 'signal': {
        const { kind, click } = this.signalPlan(m);
        this.signalClick = click;
        return this.send({ type: 'signal', sx: from.fx, sy: from.fy, ex: m.fx, ey: m.fy, kind, every: this.signalEvery, lanes: this.signalLanes });
      }

      case 'bridge': {
        const kind = this.bridgeKind;
        const p = planBridge(w, from.x, from.y, m.x, m.y, kind);
        return this.send({ type: 'bridge', x0: from.x, y0: from.y, x1: m.x, y1: m.y, kind }, () => this.toast('success', 'Ponte construída!', `${p.span + 2} tiles.`));
      }

      case 'tunnel': {
        const { plan: p } = this.tunnelPlan(m);
        if (!p.ok) return no(p.reason);
        return this.send({ type: 'tunnel', x: p.x0, y: p.y0 }, () => this.toast('success', 'Túnel construído!', `${p.span + 2} tiles.`));
      }

      case 'station': {
        if (this.stationMode === 'waypoint') return this.send({ type: 'waypoint', x: m.x, y: m.y }, (o) => this.toast('success', w.waypoints[o.id!].name, 'Ponto de passagem criado.'));
        const { tiles, axis } = this.stationPlan();
        return this.send({ type: 'station', tiles, axis }, (o) => {
          const ends = axis === 0 ? [1, 3] : [0, 2];
          const linked = w.stations[o.id!].tiles.some((t) => ends.some((e) => railReaches(w, t.x, t.y, e) && w.obj[w.idx(t.x + EDGE_DX[e], t.y + EDGE_DY[e])] !== Obj.Station));
          this.toast('success', `Estação ${o.name}`, linked ? 'Pronta e ligada aos trilhos. Agora dê ordens a um trem.' : 'Pronta. Agora ligue os trilhos e dê ordens a um trem.');
        });
      }

      case 'raildepot':
        if (w.obj[i] === Obj.RailDepot && w.ownsRail(i)) return this.openPanel('railDepot', w.objData[i]);
        return this.send({ type: 'railDepot', x: m.x, y: m.y, dir: railDepotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y) }, (o) => {
          this.openPanel('railDepot', o.id!);
          const d = w.railDepots[o.id!];
          this.toast('success', d.name, railReaches(w, d.x, d.y, d.dir) ? 'Pronto e ligado aos trilhos. Agora monte um trem.' : 'Ligue um trilho ao portão e monte um trem.');
        });

      case 'roadstop':
        return this.send({ type: 'roadStop', x: m.x, y: m.y, kind: this.roadStopKind }, (o) => this.toast('success', this.world.stations[o.id!].name, 'Ponto incluído na rede rodoviária.'));

      case 'depot': {
        if (w.obj[i] === Obj.Depot && w.depots[w.objData[i]]?.owner === w.player) return this.openPanel('depot', w.objData[i]);
        const dir = depotDirFor(w, m.x, m.y, m.fx - m.x, m.fy - m.y);
        if (dir < 0) return no(checkDepot(w, m.x, m.y, dir).reason);
        return this.send({ type: 'garage', x: m.x, y: m.y, dir }, (o) => this.openPanel('depot', o.id!));
      }

      case 'terraform':
        return this.send({ type: 'terra', mode: this.terraMode, sx: from.fx, sy: from.fy, ex: m.fx, ey: m.fy });

      case 'demolish':
        return this.send({ type: 'demolish', ...this.dragBox(m) });
    }
  }

  /** Companhia dona do que há neste tile, se não é a do jogador. */
  private rivalAt(i: number) {
    const w = this.world;
    const owner = ownerAt(w, i);
    return owner && owner !== w.player ? this.game.company(owner) : undefined;
  }

  /** Tiles da construção clicável sob o cursor (vazio se não há nada para abrir ali). */
  private inspectTiles(x: number, y: number): { x: number; y: number }[] {
    const w = this.world;
    const i = w.idx(x, y);
    const o = w.obj[i];
    if (o === Obj.Station || o === Obj.RoadStop) return w.stations[w.station[i]]?.tiles ?? [];
    if (o === Obj.Industry) {
      const ind = w.industries[w.industryAt[i]];
      if (!ind) return [];
      return Array.from({ length: ind.w * ind.h }, (_, k) => ({ x: ind.x + (k % ind.w), y: ind.y + Math.floor(k / ind.w) }));
    }
    if (o === Obj.House || ((o === Obj.RailDepot || o === Obj.Depot) && !this.rivalAt(i))) return [{ x, y }];
    return [];
  }

  /** Destino válido para as ordens do veículo selecionado neste tile. */
  private orderTargetAt(x: number, y: number): { kind: 'station' | 'depot' | 'waypoint'; id: number; name: string; tiles: { x: number; y: number }[] } | null {
    const v = this.orderable(this.selectedKey);
    if (!v) return null;
    const w = this.world;
    const i = w.idx(x, y);
    // cada um só para no que é seu
    if (this.rivalAt(i)) return null;
    const o = w.obj[i];
    const isTrain = v instanceof Train;
    if (o === Obj.Station || o === Obj.RoadStop) {
      const st = w.stations[w.station[i]];
      return st && !this.wrongStop(st.id) ? { kind: 'station', id: st.id, name: st.name, tiles: st.tiles } : null;
    }
    if (o === (isTrain ? Obj.RailDepot : Obj.Depot)) {
      const d = (isTrain ? w.railDepots : w.depots)[w.objData[i]];
      return d && !d.removed ? { kind: 'depot', id: d.id, name: d.name, tiles: [{ x, y }] } : null;
    }
    if (isTrain && o === Obj.Waypoint) {
      const p = w.waypoints[w.objData[i]];
      return p && !p.removed ? { kind: 'waypoint', id: p.id, name: p.name, tiles: [{ x, y }] } : null;
    }
    return null;
  }

  /** Quem para nesta estação. Vem dos tiles: ela pode misturar plataformas, pontos de ônibus e paradas de carga. */
  private stopKinds(st: Station): Set<StopKind> {
    const w = this.world;
    return new Set(st.tiles.map(({ x, y }) => (w.obj[w.idx(x, y)] === Obj.Station ? 'rail' : w.objData[w.idx(x, y)] & 1 ? 'truck' : 'bus')));
  }

  /** Por que o veículo selecionado não pode parar nesta estação (`null` = pode, ou não há estação). */
  private wrongStop(id: number): { title: string; text: string } | null {
    const v = this.orderable(this.selectedKey);
    const st = this.world.stations[id];
    if (!v || !st || st.removed) return null;
    if (st.owner !== v.owner) return { title: `${st.name} é de ${this.game.company(st.owner)?.name ?? 'outra companhia'}`, text: 'Seus veículos só param no que é seu.' };
    const kinds = this.stopKinds(st);
    const need: StopKind = v instanceof Train ? 'rail' : v.stopKind;
    if (kinds.has(need)) return null;
    const title = kinds.size > 1 ? `Aqui ${{ rail: 'trem', bus: 'ônibus', truck: 'caminhão' }[need]} não para` : `Aqui só param ${kinds.has('rail') ? 'trens' : kinds.has('bus') ? 'ônibus' : 'caminhões'}`;
    return { title, text: { rail: 'Trem precisa de uma estação.', bus: 'Ônibus precisa de uma parada do tipo Ônibus.', truck: 'Caminhão precisa de uma parada do tipo Carga.' }[need] };
  }

  /** Clicou, como destino, numa estação que não serve: diz por quê, uma vez só. */
  private refuseStop(id: number) {
    const no = this.wrongStop(id);
    if (no && !this.toasts.some((t) => t.title === no.title)) this.toast('error', no.title, no.text, 5000);
    return !!no;
  }

  /** Veículo da companhia sob o cursor (o mais próximo, com folga para clicar de longe). */
  private vehicleAt(clientX: number, clientY: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const pxPerUnit = r.height / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    let best: string | null = null;
    let bestD = Infinity;
    for (const [id, e] of this.vehPoses) {
      if ((id[0] !== 't' && id[0] !== 'r') || e.hidden) continue;
      const p = this.projTmp.set(e.x, e.z + 0.2, e.y);
      const reach = Math.max(TOUCH ? 22 : 10, (0.34 * pxPerUnit) / this.camera.position.distanceTo(p));
      p.project(this.camera);
      if (p.z > 1) continue;
      const d = Math.hypot(r.left + (p.x * 0.5 + 0.5) * r.width - clientX, r.top + (-p.y * 0.5 + 0.5) * r.height - clientY);
      if (d < reach && d < bestD) {
        bestD = d;
        best = id.split('_')[0];
      }
    }
    return best;
  }

  /** Letreiro sob o ponto da tela (o da frente, se houver mais de um). */
  private labelAt(clientX: number, clientY: number): LabelAnchor | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    return this.labelsShown.find((l) => Math.abs(l.x - x) <= l.half && y <= l.y && y >= l.y - l.h) ?? null;
  }

  /** Tile para onde o clique aponta ao escolher destino: o letreiro vale pela estação dele. */
  private orderPickTile() {
    const l = this.labelAt(this.pointerScreen.x, this.pointerScreen.y);
    return l?.id.startsWith('st_') ? { x: Math.floor(l.pos.x), y: Math.floor(l.pos.z) } : this.hoverTile;
  }

  private clickInspect() {
    if (this.orderPick && this.selectedKey) {
      const m = this.orderPickTile();
      const d = m && this.orderTargetAt(m.x, m.y);
      if (d) this.editOrders(this.selectedKey, { type: 'add', kind: d.kind, target: d.id });
      else if (m) this.refuseStop(this.world.station[this.world.idx(m.x, m.y)]);
      return;
    }
    const label = this.labelAt(this.pointerScreen.x, this.pointerScreen.y);
    if (label?.kind === 'load') return this.selectVehicle(label.id);
    if (label) {
      const [kind, id] = label.id.split('_');
      this.openPanel(kind === 'town' ? 'town' : kind === 'st' ? 'station' : 'industry', Number(id));
      return;
    }
    const hit = this.vehicleAt(this.pointerScreen.x, this.pointerScreen.y);
    if (hit) {
      this.selectVehicle(hit);
      return;
    }
    const m = this.hoverTile;
    if (!m) return;
    const w = this.world;
    const i = w.idx(m.x, m.y);
    const o = w.obj[i];
    if (o === Obj.Industry) {
      this.openPanel('industry', w.industryAt[i]);
    } else if (o === Obj.Station || o === Obj.RoadStop) {
      this.openPanel('station', w.station[i]);
    } else if (o === Obj.RailDepot || o === Obj.Depot) {
      // depósito e garagem dos outros são só para olhar por fora
      if (!this.rivalAt(i)) this.openPanel(o === Obj.Depot ? 'depot' : 'railDepot', w.objData[i]);
    } else if (o === Obj.House || (w.road[i] && w.roadTown[i])) {
      const tid = w.townAt[i] >= 0 ? w.townAt[i] : w.nearestTown(m.x, m.y)?.id;
      if (tid !== undefined && tid >= 0) this.openPanel('town', tid);
    } else {
      this.closePanels();
    }
  }

  private describeTile(x: number, y: number): HoverTileData {
    const w = this.world;
    const i = w.idx(x, y);
    const rival = this.rivalAt(i)?.name;
    const o = w.obj[i];
    let title = 'Campo';
    let sub: string | undefined;
    if (o === Obj.Station) title = `Estação ${w.stations[w.station[i]]?.name ?? ''}`;
    else if (o === Obj.RoadStop) title = w.stations[w.station[i]]?.name ?? 'Ponto';
    else if (o === Obj.RailDepot) title = w.railDepots[w.objData[i]]?.name ?? 'Depósito';
    else if (o === Obj.Depot) title = w.depots[w.objData[i]]?.name ?? 'Garagem';
    else if (o === Obj.House) {
      title = HOUSE_LABEL[HOUSES[w.objData[i]]?.kind ?? 'house'];
      sub = w.towns[w.townAt[i]]?.name;
    } else if (o === Obj.Industry) title = w.industries[w.industryAt[i]]?.name ?? 'Indústria';
    else if (w.track[i]) {
      title = w.road[i] ? 'Passagem de nível' : 'Ferrovia';
      sub = this.game.company(w.railOwner[i])?.name;
    } else if (w.road[i]) title = w.roadTown[i] ? 'Rua urbana' : 'Estrada';
    else if (o === Obj.Trees) title = 'Floresta';
    else if (w.terrain[i] === Terrain.Water) title = 'Água';
    else if (w.terrain[i] === Terrain.Field) {
      title = 'Plantação';
      sub = CROP_NAMES[w.crop[i] & 7];
    } else if (w.terrain[i] === Terrain.Rough) title = 'Terreno acidentado';
    else if (w.terrain[i] === Terrain.Dirt) title = 'Terra batida';

    return {
      title,
      sub: sub ?? rival,
      altitude: w.tileBase(x, y) * 25,
      slope: !w.isFlat(x, y),
      coords: `${x}, ${y}`,
    };
  }

  // ------------------------------------------------------------ eventos de input

  private onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return this.touch.move(e);
    if (this.rideKey) {
      if (e.buttons) this.rider.drag(e.clientX - this.pointerScreen.x, e.clientY - this.pointerScreen.y);
      this.pointerScreen = { x: e.clientX, y: e.clientY };
      return;
    }
    this.pointerScreen = { x: e.clientX, y: e.clientY };
    this.pointerOver = true;
    this.dragging = e.buttons !== 0;
    this.aimCursor();
    this.placeCursorTag();
  };

  /** Refaz o que está sob o mouse: tile marcado, prévia da obra e etiqueta. */
  private aimCursor() {
    this.aimedFrom.copy(this.camera.matrixWorld);
    this.hoverTile = this.pickTerrain(this.pointerScreen.x, this.pointerScreen.y);
    const before = JSON.stringify(this.cursorTag);
    this.updatePreview();
    this.updateCursor(this.dragging);
    // texto novo aparece no próximo quadro; a posição não passa pelo React
    if (JSON.stringify(this.cursorTag) !== before) this.uiTimer = 0;
  }

  /** Elemento da etiqueta do cursor: a cena o move direto, a cada evento do mouse. */
  attachCursorTag(el: HTMLElement | null) {
    this.cursorEl = el;
    this.placeCursorTag();
  }

  private placeCursorTag() {
    if (!this.cursorEl) return;
    let x = this.pointerScreen.x + 18;
    let y = this.pointerScreen.y + 14;
    if (this.touch.drawing) {
      // acima do dedo, que tampa o que está embaixo dele (e abaixo, se não couber)
      const half = this.cursorEl.offsetWidth / 2;
      const tall = this.cursorEl.offsetHeight;
      x = THREE.MathUtils.clamp(this.pointerScreen.x - half, 8, Math.max(8, this.host.clientWidth - half * 2 - 8));
      y = this.pointerScreen.y - 64 - tall;
      if (y < this.cover.top + 6) y = this.pointerScreen.y + 60;
      this.cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      return;
    }
    if (this.ghostEdge) {
      // sai de cima da maquete pelo lado mais curto; se ela for grande demais, fica junto do mouse
      const right = this.ghostEdge.right + 8 - x;
      const down = this.ghostEdge.bottom + 6 - y;
      const step = Math.min(right, down);
      if (step > 0 && step < 240) {
        if (right < down) x += right;
        else y += down;
      }
    }
    this.cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  private updateCursor(dragging = false) {
    const m = this.hoverTile;
    let cursor = 'crosshair';
    if (this.tool === 'pan') {
      if (this.orderPick) {
        const t = this.orderPickTile();
        cursor = t && this.orderTargetAt(t.x, t.y) ? 'copy' : 'default';
      } else if (dragging) cursor = 'grabbing';
      else if (this.labelAt(this.pointerScreen.x, this.pointerScreen.y) || this.vehicleAt(this.pointerScreen.x, this.pointerScreen.y) || (m && this.inspectTiles(m.x, m.y).length)) cursor = 'pointer';
      else cursor = 'grab';
    }
    this.renderer.domElement.style.cursor = cursor;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return this.touch.down(e);
    this.pointerScreen = { x: e.clientX, y: e.clientY };
    if (this.rideKey) {
      // arrastar vale mesmo passando por cima da barra ou saindo da janela
      this.renderer.domElement.setPointerCapture(e.pointerId);
      this.renderer.domElement.style.cursor = 'grabbing';
      return;
    }
    if (this.tool === 'pan') {
      if (e.button === 0) this.panDownScreen = { x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button === 0) {
      this.hoverTile = this.pickTerrain(e.clientX, e.clientY);
      if (this.hoverTile) {
        this.dragStart = { ...this.hoverTile };
        this.updatePreview();
      }
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return this.touch.up(e);
    if (this.rideKey) {
      this.renderer.domElement.style.cursor = 'grab';
      return;
    }
    if (this.tool === 'pan') {
      if (e.button === 0 && this.panDownScreen) {
        const moved = Math.hypot(e.clientX - this.panDownScreen.x, e.clientY - this.panDownScreen.y);
        if (moved < 5 && !this.photo) {
          this.hoverTile = this.pickTerrain(e.clientX, e.clientY);
          this.clickInspect();
        }
      }
      this.panDownScreen = null;
      return;
    }
    if (e.button === 0 && this.dragStart) {
      this.hoverTile = this.pickTerrain(e.clientX, e.clientY) ?? this.hoverTile;
      this.commitTool();
      this.dragStart = null;
      this.updatePreview();
    }
  };

  private onWheel = (e: WheelEvent) => {
    if (this.rideKey) this.rider.zoom(e.deltaY * (e.deltaMode ? 30 : 1));
  };

  private onDoubleClick = () => {
    if (this.rideKey) this.rider.recenter();
  };

  private onPointerCancel = (e: PointerEvent) => {
    if (e.pointerType === 'touch') this.touch.lost(e);
  };

  /** O jogador pegou a câmera: ela larga o que estava fazendo sozinha. */
  private cameraTaken = () => {
    this.followKey = null;
    this.flyTarget = null;
    if (!this.autoOrbit) return;
    this.autoOrbit = false;
    this.controls.autoRotate = false;
  };

  // ------------------------------------------------------------ toque

  private touchActions(): TouchActions {
    const aim = (x: number, y: number) => {
      this.pointerScreen = { x, y };
      this.aimCursor();
      this.placeCursorTag();
    };
    return {
      riding: () => !!this.rideKey,
      tooled: () => this.tool !== 'pan',
      taken: this.cameraTaken,
      look: (dx, dy) => this.rider.drag(dx, dy),
      pinch: (k) => this.rider.zoom(-Math.log(k) * 900),
      recenter: () => this.rider.recenter(),
      floor: (x, y) => {
        const at = this.pickTerrain(x, y);
        return at ? this.world.surfaceZ(at.fx, at.fy) * ELEV : this.controls.target.y;
      },
      begin: (x, y) => {
        const { dragStart, hoverTile, pending } = this;
        this.kept = pending && dragStart && hoverTile ? { start: dragStart, end: hoverTile } : null;
        const at = this.pickTerrain(x, y);
        if (!at) return;
        // pegou a ponta da obra que esperava: continua dali, em vez de começar outra
        const grabbed = this.kept && this.nearOnScreen(this.kept.end, x, y, GRAB);
        if (!grabbed) this.dragStart = { ...at };
        this.pending = false;
        this.pointerOver = true;
        aim(x, y);
        this.uiTimer = 0;
      },
      draw: (x, y) => this.pointerOver && aim(x, y),
      end: () => {
        this.pointerOver = false;
        if (!this.dragStart || !this.hoverTile) return this.dropWork();
        const own = this.tool === 'depot' || this.tool === 'raildepot' ? this.ownDepotAt(this.hoverTile) : false;
        if (this.confirmWork && !own) this.pending = true;
        else this.finishWork();
        this.emitUI();
      },
      cancel: () => {
        this.pointerOver = false;
        const { kept } = this;
        this.dragStart = kept?.start ?? null;
        this.hoverTile = kept?.end ?? null;
        this.pending = !!kept;
        this.updatePreview();
        this.emitUI();
      },
      tap: (x, y) => {
        if (this.photo) return;
        this.pointerScreen = { x, y };
        this.tapInspect(x, y);
        // o dedo já saiu: nada fica marcado embaixo dele
        this.hoverTile = null;
        this.updatePreview();
        this.emitUI();
      },
    };
  }

  /** Este tile aparece perto daquele ponto da tela? */
  private nearOnScreen(t: HoverTile, x: number, y: number, px: number) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const p = this.projTmp.set(t.fx, this.world.surfaceZ(t.fx, t.fy) * ELEV, t.fy).project(this.camera);
    return p.z < 1 && Math.hypot(r.left + (p.x * 0.5 + 0.5) * r.width - x, r.top + (-p.y * 0.5 + 0.5) * r.height - y) < px;
  }

  private ownDepotAt(t: HoverTile) {
    const w = this.world;
    const i = w.idx(t.x, t.y);
    return this.tool === 'depot' ? w.obj[i] === Obj.Depot && w.depots[w.objData[i]]?.owner === w.player : w.obj[i] === Obj.RailDepot && w.ownsRail(i);
  }

  /** O dedo é bem maior que a ponta do mouse: se não acertou nada, vale o que houver logo ao lado. */
  private tapInspect(x: number, y: number) {
    const hits = (tx: number, ty: number) => {
      this.pointerScreen = { x: tx, y: ty };
      this.hoverTile = this.pickTerrain(tx, ty);
      if (this.orderPick) {
        const t = this.orderPickTile();
        return !!t && !!this.orderTargetAt(t.x, t.y);
      }
      return !!this.labelAt(tx, ty) || !!this.vehicleAt(tx, ty) || (!!this.hoverTile && this.inspectTiles(this.hoverTile.x, this.hoverTile.y).length > 0);
    };
    let found = hits(x, y);
    for (const r of [13, 24]) for (let k = 0; k < 8 && !found; k++) found = hits(x + Math.cos((k * Math.PI) / 4) * r, y + Math.sin((k * Math.PI) / 4) * r);
    if (!found) hits(x, y);
    this.clickInspect();
  }

  setConfirmWork(on: boolean) {
    this.confirmWork = on;
  }

  /** Faz a obra que esperava (botão Construir). */
  finishWork() {
    if (this.dragStart && this.hoverTile) this.commitTool();
    this.dropWork();
  }

  /** Desiste da obra desenhada, sem largar a ferramenta. */
  dropWork() {
    this.pending = false;
    this.dragStart = null;
    this.hoverTile = null;
    this.updatePreview();
    this.emitUI();
  }

  /** Desenhando perto da borda, o mapa anda para lá: a obra pode ser maior que a tela. */
  private edgeScroll(dt: number) {
    const { x, y } = this.pointerScreen;
    const { top, right, bottom, left } = this.cover;
    const near = (d: number) => THREE.MathUtils.clamp((EDGE_PX - d) / EDGE_PX, 0, 1);
    const sx = near(this.host.clientWidth - right - x) - near(x - left);
    const sy = near(y - top) - near(this.host.clientHeight - bottom - y);
    if (!sx && !sy) return;
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    const step = this.camera.position.distanceTo(this.controls.target) * 0.55 * dt;
    const move = new THREE.Vector3(-ahead.z * sx + ahead.x * sy, 0, ahead.x * sx + ahead.z * sy).multiplyScalar(step);
    this.controls.target.add(move);
    this.camera.position.add(move);
  }

  /** Quanto a interface cobre de cada lado do mapa: o meio da vista passa a ser o meio do que sobra. */
  setCover(cover: { top: number; right: number; bottom: number; left: number }) {
    this.cover = cover;
  }

  private aimLens(dt: number, plain: boolean) {
    const { cover: c, lens } = this;
    const x = plain ? 0 : (c.left - c.right) / 2;
    const y = plain ? 0 : (c.top - c.bottom) / 2;
    if (lens.x === x && lens.y === y) return;
    const k = dt ? 1 - Math.exp(-dt * 9) : 1;
    lens.x += (x - lens.x) * k;
    lens.y += (y - lens.y) * k;
    if (Math.hypot(x - lens.x, y - lens.y) < 0.5) this.lens = { x, y };
    this.applyLens();
  }

  private applyLens() {
    const { x, y } = this.lens;
    const w = this.host.clientWidth;
    const h = Math.max(1, this.host.clientHeight);
    if (x || y) this.camera.setViewOffset(w, h, -x, -y, w, h);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
  }

  /** Botões de câmera de quem joga com uma mão só: valem enquanto apertados. */
  holdCamera(key: 'q' | 'e' | 'up' | 'down' | 'in' | 'out', on: boolean) {
    if (on) this.keys.add(key);
    else this.keys.delete(key);
  }

  private onPointerLeave = (e?: PointerEvent) => {
    // o dedo que sai da tela não leva junto a obra que espera
    if (e?.pointerType === 'touch') return;
    this.pointerOver = false;
    this.hoverTile = null;
    this.cursorTag = null;
    this.buildOverlay.clear();
    this.toolArea = null;
    this.showArea();
  };

  private onResize = () => {
    const w = (this.viewW = this.host.clientWidth);
    const h = (this.viewH = Math.max(1, this.host.clientHeight));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyLens();
    const ratio = pixelRatioFor(this.graphics, w, h);
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  };

  private onKeyDown = (e: KeyboardEvent) => {
    // digitando num campo (ou usando um atalho do navegador): não é comando do jogo
    const el = e.target as HTMLElement | null;
    if (el?.matches?.('input, select, textarea')) return;
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.dialog) {
      // o mapa grande não para o jogo: a pausa continua valendo nele
      const map = this.dialog === 'map';
      if (k === 'escape' || (map && k === 'n') || (this.dialog === 'ranking' && k === 'j') || (this.dialog === 'finances' && k === 'f')) this.setDialog(null);
      if (!map || (k !== ' ' && k !== 'g')) return;
    }
    if (this.rideKey) {
      if (k === 'escape') this.stopRide();
      else if (k === 'c') this.toggleRideView();
      if (k !== ' ') return;
    }
    if (['w', 'a', 's', 'd', 'q', 'e', 'shift', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
      this.keys.add(k);
      return;
    }
    if (k === 'p' || (this.photo && k === 'escape')) {
      this.setPhoto(!this.photo);
      return;
    }
    if (this.photo && k !== ' ') return;
    if (TOOL_KEYS[k]) {
      this.setTool(TOOL_KEYS[k]);
      return;
    }
    if (k === 'c' && this.selectedKey) this.ride(this.selectedKey);
    else if (k === 'n') this.setDialog('map');
    else if (k === 'j' && this.session.status) this.setDialog('ranking');
    else if (k === 'f') this.setDialog('finances');
    else if (k === 'g') this.toggleRelief();
    else if (k === 'r') this.rotateStationAxis();
    else if (k === ' ') {
      e.preventDefault();
      if (!this.session.status || this.session.status.admin) this.setSpeed(this.speed === 0 ? 1 : 0);
    } else if (k === 'escape') {
      if (this.dragStart) {
        this.dragStart = null;
        this.updatePreview();
      } else if (this.orderPick) {
        this.setOrderPick(false);
      } else if (this.tool !== 'pan') {
        this.setTool('pan');
      } else if (this.anyPanelOpen()) {
        this.closePanels();
      } else {
        this.setDialog('menu');
      }
      this.emitUI();
    } else if (k === '?' || k === 'f1') {
      e.preventDefault();
      this.setDialog('help');
    }
  };

  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.key.toLowerCase());
  private onBlur = () => this.keys.clear();
  private onContextMenu = (e: Event) => e.preventDefault();

  // ------------------------------------------------------------ API para UI

  setTool(tool: Tool) {
    this.tool = tool;
    if (tool !== 'pan') this.orderPick = false;
    this.dragStart = null;
    if (TOUCH) this.hoverTile = null;
    this.pending = false;
    this.stationTurned = false;
    this.signalClick = null;
    this.controls.mouseButtons.LEFT = tool === 'pan' ? THREE.MOUSE.PAN : null as unknown as THREE.MOUSE;
    this.updatePreview();
    this.updateCursor();
    this.emitUI();
  }

  setSignals(o: { kind?: SignalKind; gap?: number; lanes?: boolean }) {
    this.signalKind = o.kind ?? this.signalKind;
    if (o.gap !== undefined) this.signalGap = THREE.MathUtils.clamp(o.gap, GAP_MIN, GAP_MAX);
    this.signalLanes = o.lanes ?? this.signalLanes;
    this.signalClick = null;
    this.updatePreview();
    this.emitUI();
  }

  setBridgeKind(k: 'rail' | 'road') {
    this.bridgeKind = k;
    this.updatePreview();
    this.emitUI();
  }

  setStationMode(m: 'station' | 'waypoint') {
    this.stationMode = m;
    this.updatePreview();
    this.emitUI();
  }

  rotateStationAxis() {
    this.stationAxis = this.stationAxis === 0 ? 1 : 0;
    this.stationTurned = true;
    this.updatePreview();
    this.emitUI();
  }

  setRoadStopKind(k: 'bus' | 'truck') {
    this.roadStopKind = k;
    this.updatePreview();
    this.emitUI();
  }

  setTerraMode(m: 'raise' | 'lower' | 'level') {
    this.terraMode = m;
    this.updatePreview();
    this.emitUI();
  }

  /** Leva a luz do momento (`daylight.look`) para céu, sol, água, nuvens e tudo o que acende. */
  private applyLook() {
    const p = this.daylight.look;
    this.fog.color.setHex(p.fog);
    this.fog.density = p.fogDensity;

    this.sun.color.setHex(p.sunColor);
    this.sun.intensity = p.sunInt;

    this.hemi.color.setHex(p.hemiSky);
    this.hemi.groundColor.setHex(p.hemiGround);
    this.hemi.intensity = p.hemiInt;
    this.renderer.toneMappingExposure = p.exposure;
    this.scene.environmentIntensity = p.envInt;

    this.bloom.strength = p.bloomStrength;
    this.bloom.threshold = p.bloomThreshold;

    this.clouds.setLook(p.cloud, p.sunDir, p.fog);
    this.sky.setLook(p.sky, p.disc, p.night);
    // na fumaça bate o sol e a luz do céu
    this.smoke.setLook(new THREE.Color(p.sunColor).multiplyScalar(Math.min(1, p.sunInt * 0.42)).add(new THREE.Color(p.hemiSky).multiplyScalar(p.hemiInt * 0.18)), p.sunDir, p.fog);
    HEADLIGHT_BEAM_MAT.opacity = p.beam;
    HEADLIGHT_BEAM_MAT.visible = HEADLIGHT_BEAM_MAT.opacity > 0;
    CABIN_MAT.emissiveIntensity = p.winEmissive;

    if (this.terrain) {
      this.terrain.water.setLook({ ...p.water, sun: p.sunColor, fog: p.fog });
    }
    for (const m of windowMaterials(this.tex)) m.emissiveIntensity = p.winEmissive;
    PANE_GLASS.emissiveIntensity = p.winEmissive;
    const { lamp, glow } = networkMaterials(this.tex);
    lamp.emissiveIntensity = p.lampEmissive;
    glow.opacity = p.halo;
    setLiveryNight(p.night);
    glow.visible = glow.opacity > 0;
  }

  /** `auto` = o dia passa sozinho; `instant` pula a passagem de uma luz à outra. */
  setLighting(mode: LightingMode, instant = false) {
    this.daylight.set(mode, instant);
    this.applyLook();
    this.emitUI();
  }

  setCompanyColor(hex: number) {
    if (hex !== this.game.company(this.session.me)?.color) this.send({ type: 'company', color: hex });
  }

  renameCompany(name: string) {
    this.send({ type: 'company', name });
  }

  /** Grava o mundo agora (quem administra). */
  saveWorld() {
    this.session.save?.();
  }

  /** Diz algo no chat do mundo. false = sem conexão, não foi. */
  talk(text: string) {
    return this.session.talk?.(text) ?? false;
  }

  setVolume(v: number) {
    this.audio.setVolume(v);
  }

  /** Modo foto: tira a interface da frente e deixa a câmera descer até quase o chão. */
  setPhoto(on: boolean) {
    this.photo = on;
    this.helpers.visible = !on;
    this.controls.maxPolarAngle = Math.PI * (on ? 0.488 : 0.44);
    this.controls.minPolarAngle = on ? 0.05 : 0.2;
    this.setOrderPick(false);
    this.setTool('pan');
  }

  /** Viaja com o veículo: a câmera entra na cabine e a interface dá lugar à barrinha da viagem. */
  ride(key: string) {
    if (!this.orderable(key) || this.photo) return;
    const home = this.rideHome;
    if (!this.rideKey && !home.leaving) {
      home.offset.copy(this.camera.position).sub(this.controls.target);
      home.fov = this.camera.fov;
      home.near = this.camera.near;
      home.follow = this.followKey;
    }
    home.leaving = false;
    this.setOrderPick(false);
    this.setTool('pan');
    this.follow(null);
    this.autoOrbit = this.controls.autoRotate = false;
    this.keys.clear();
    this.onPointerLeave();
    this.controls.enabled = false;
    this.helpers.visible = false;
    this.rideKey = key;
    this.moved = true;
    this.rider.start(this.camera, 'cab');
    this.renderer.domElement.style.cursor = 'grab';
    this.emitUI();
  }

  toggleRideView() {
    this.rider.view = this.rider.view === 'cab' ? 'chase' : 'cab';
    this.emitUI();
  }

  /** Volta para a vista normal, com o veículo no meio da tela. `now` = sem a passagem. */
  stopRide(now = false) {
    const home = this.rideHome;
    if (this.rideKey) {
      const p = this.vehiclePos(this.rideKey);
      if (p) home.target.set(p.x, p.yWorld, p.y);
      else home.target.copy(this.controls.target);
      // de muito longe não daria para ver onde ele está
      home.offset.clampLength(9, 60);
      home.leaving = true;
      this.rideKey = null;
      this.tunnelInside.mesh.visible = false;
      this.updateCursor();
      this.emitUI();
    }
    if (!home.leaving) return;
    if (now) this.arriveHome();
  }

  private arriveHome() {
    const home = this.rideHome;
    home.leaving = false;
    this.controls.target.copy(home.target);
    this.camera.position.copy(home.target).add(home.offset);
    this.camera.fov = home.fov;
    this.camera.near = home.near;
    this.camera.updateProjectionMatrix();
    this.controls.enabled = true;
    this.controls.update();
    this.helpers.visible = !this.photo;
    if (home.follow && this.orderable(home.follow)) this.follow(home.follow);
  }

  /** Onde a viagem está neste quadro, entre o último passo do mundo e o anterior. */
  private rideShown(key: string): RidePose | null {
    const v = this.orderable(key);
    const now = this.rideNow;
    if (!v || !now) return null;
    const front = this.motion.at('@front') ?? now.front;
    const pitch = this.vehPoses.get(v instanceof Train ? `${key}_${this.carId(v.consist[0])}` : key)?.pitch ?? 0;
    return { ...now, front: { x: front.x, y: front.y, z: front.z, yaw: front.yaw, pitch }, mid: this.motion.at('@mid') ?? now.mid };
  }

  /** Onde está o veículo da viagem neste passo do mundo. */
  private ridePose(key: string): RidePose | null {
    const w = this.world;
    const v = this.orderable(key);
    if (!v) return null;
    const shedAt = (d?: { x: number; y: number; dir: number }) =>
      d ? { x: d.x + 0.5, y: w.surfaceZ(d.x + 0.5, d.y + 0.5) * ELEV, z: d.y + 0.5, yaw: Math.atan2(-EDGE_DY[d.dir], -EDGE_DX[d.dir]) } : null;
    if (!(v instanceof Train)) {
      const p = v.pose();
      const y = bridgeVisualY(w, p.x, p.y, v.zAt(w, p.x, p.y), v.onBridge >= 0) + ROAD_LIFT;
      const at = { x: p.x, y, z: p.y, yaw: p.yaw };
      return { front: { ...at, pitch: 0 }, mid: at, length: 0.6, train: false, shed: v.hidden ? shedAt(w.depots[v.inDepotId >= 0 ? v.inDepotId : v.depotId]) : null, crashed: false, tunnel: null };
    }
    const lead = v.poses(w)[0];
    const yaw = lead.yaw + (v.consist[0].flip ? Math.PI : 0);
    const front = { x: lead.x, y: bridgeVisualY(w, lead.x, lead.y, lead.z, lead.layer === LAYER_BRIDGE) + TRAIN_LIFT, z: lead.y, yaw, pitch: 0 };
    // a parte que está para fora do galpão
    let from = v.head - v.length;
    let to = v.head;
    let d = 0;
    let shed = -1;
    for (const s of v.segs) {
      if (s.layer === LAYER_DEPOT) {
        if (d < v.head - v.length / 2) from = Math.max(from, d + s.len);
        else to = Math.min(to, d);
        shed = w.obj[w.idx(s.x, s.y)] === Obj.RailDepot ? w.objData[w.idx(s.x, s.y)] : shed;
      }
      d += s.len;
    }
    const m = v.sampleAt(w, (from + to) / 2);
    const a = v.sampleAt(w, Math.max(from, (from + to) / 2 - 0.4));
    const b = v.sampleAt(w, Math.min(to, (from + to) / 2 + 0.4));
    const mid = { x: m.x, y: bridgeVisualY(w, m.x, m.y, m.z, m.layer === LAYER_BRIDGE), z: m.y, yaw: Math.atan2(b.y - a.y, b.x - a.x) };
    // na boca do túnel o trilho ainda é de superfície, mas a câmera já está lá dentro
    const i = w.idx(Math.floor(lead.x), Math.floor(lead.y));
    const tid = lead.layer === LAYER_TUNNEL ? (w.obj[i] === Obj.Tunnel ? w.objData[i] : w.tunnelAt[i]) : w.obj[i] === Obj.Tunnel ? w.objData[i] : -1;
    return { front, mid, length: v.length, train: true, shed: lead.layer === LAYER_DEPOT || lead.hidden && lead.layer !== LAYER_TUNNEL && v.swapProgress === 1 ? shedAt(w.railDepots[v.inDepotId >= 0 ? v.inDepotId : shed]) : null, crashed: v.state === 'crashed', tunnel: tid >= 0 ? w.tunnels[tid] : null };
  }

  /** Câmera da viagem neste quadro (ou a volta para a vista normal). */
  private rideCamera(dt: number) {
    const home = this.rideHome;
    if (this.rideKey) {
      const pose = this.rideShown(this.rideKey);
      if (!pose) this.stopRide();
      else {
        this.rider.update(dt, pose, this.camera);
        this.tunnelInside.update(this.rider.inCab ? pose.tunnel : null, this.camera, this.tunnelDay.copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.22).add(this.hemi.color));
      }
    }
    if (home.leaving && this.rider.leave(dt, { pos: this.projTmp.copy(home.target).add(home.offset), target: home.target, fov: home.fov }, this.camera)) this.arriveHome();
    if (!this.rideKey && !home.leaving) return;
    // névoa, sombra, sons e passarinhos se guiam pelo alvo da câmera: põe ele à frente de quem olha
    const ahead = this.camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
    const eye = this.camera.position;
    this.controls.target.set(eye.x + ahead.x * 12, Math.max(0, eye.y - 0.4), eye.z + ahead.z * 12);
  }

  /** Baixa o que está na tela em PNG, na resolução cheia do nível de gráficos. */
  savePhoto() {
    const { clientWidth: w } = this.host;
    const now = this.renderer.getPixelRatio();
    const ratio = Math.max(now, Math.min(this.graphics.pixelRatio, 3840 / w));
    const shoot = (r: number) => {
      this.renderer.setPixelRatio(r);
      this.composer.setPixelRatio(r);
      this.draw();
    };
    shoot(ratio);
    this.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `kargo-lines-mapa-${this.seed}-dia-${Math.floor(this.dayAcc)}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }, 'image/png');
    // a cópia já foi tirada: volta ao tamanho da tela no mesmo quadro, sem piscar
    if (ratio !== now) shoot(now);
    this.audio.play('shutter');
  }

  /** Desenha um quadro, só com os blocos do mapa que aparecem nele. */
  private draw() {
    this.blocks.look(this.camera);
    this.composer.render();
  }

  setSpeed(v: number) {
    this.session.setSpeed(v);
    this.emitUI();
  }

  setGraphics(pref: GraphicsPref) {
    this.graphicsPref = pref;
    this.applyGraphics();
  }

  private applyGraphics() {
    const g = this.graphicsPref === 'auto' ? this.autoGraphics.level : GRAPHICS[this.graphicsPref];
    if (g === this.graphics) return;
    this.graphics = g;
    this.bloom.enabled = g.bloom;
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      t.samples = g.samples;
      t.dispose();
    }
    const s = this.sun.shadow;
    s.mapSize.set(g.shadowSize, g.shadowSize);
    s.map?.dispose();
    s.map = null;
    this.onResize();
  }

  /** Vista das alturas no mapa inteiro (chão, minimapa e mapa grande). */
  toggleRelief() {
    this.relief = !this.relief;
    this.repaintMinimap();
    this.updatePreview();
    this.emitUI();
  }

  /** A legenda das alturas e onde o mouse está nela; null = nada pintado por altura agora. */
  private reliefScale(): ReliefScaleData | null {
    if (!this.relief && !HEIGHT_TOOLS.includes(this.tool)) return null;
    const w = this.world;
    const m = this.photo ? null : this.hoverTile;
    const c = m && !w.isWater(m.x, m.y) ? w.tileCorners(m.x, m.y) : null;
    return { top: Math.max(5, w.maxHeight), at: c && [Math.min(...c), Math.max(...c)] };
  }

  toggleLabels() {
    this.showLabels = !this.showLabels;
    this.emitUI();
  }

  toggleAutoOrbit() {
    this.autoOrbit = !this.autoOrbit;
    this.controls.autoRotate = this.autoOrbit;
    if (this.autoOrbit) this.followKey = null;
    this.emitUI();
  }

  /** Abre uma aba da lista (ou fecha a lista, com null). */
  setList(tab: ListTab | null) {
    this.list = tab;
    this.emitUI();
  }

  /** Menu e diálogos pausam o jogo de quem joga sozinho; fechar devolve a velocidade de antes. Um mundo de vários não para por isso. */
  setDialog(d: DialogId | null) {
    const stops = (x: DialogId | null) => !this.session.status && x !== null && x !== 'map' && x !== 'workshop' && x !== 'finances';
    if (stops(d) && !stops(this.dialog)) {
      this.resumeSpeed = this.speed;
      this.session.setSpeed(0);
    } else if (!stops(d) && stops(this.dialog)) this.session.setSpeed(this.resumeSpeed);
    this.dialog = d;
    if (d !== 'workshop') this.shop = null;
    this.keys.clear();
    this.emitUI();
  }

  /** Tamanho da interface (1 = normal): os letreiros acompanham. */
  setUiScale(k: number) {
    this.uiScale = k;
  }

  /** Abre a janela de um lugar e leva a câmera até ele. */
  visit(kind: PlaceKind, id: number) {
    const w = this.world;
    const p =
      kind === 'station' ? w.stations[id]?.tiles[0]
      : kind === 'town' ? w.towns[id]
      : kind === 'railDepot' ? w.railDepots[id]
      : kind === 'depot' ? w.depots[id]
      : w.industries[id] && { x: w.industries[id].x + w.industries[id].w / 2, y: w.industries[id].y + w.industries[id].h / 2 };
    if (!p) return;
    this.openPanel(kind, id);
    this.flyTo(p.x + 0.5, p.y + 0.5);
  }

  private anyPanelOpen() {
    return !!this.selectedKey || [this.openStationId, this.openIndustryId, this.openTownId, this.openRailDepotId, this.openDepotId].some((id) => id !== null);
  }

  openPanel(kind: PlaceKind, id: number) {
    this.clearSelection();
    this.openStationId = kind === 'station' ? id : null;
    this.openIndustryId = kind === 'industry' ? id : null;
    this.openTownId = kind === 'town' ? id : null;
    this.openRailDepotId = kind === 'railDepot' ? id : null;
    this.openDepotId = kind === 'depot' ? id : null;
    this.showArea();
    this.emitUI();
  }

  closePanels() {
    this.clearSelection();
    this.openStationId = null;
    this.openIndustryId = null;
    this.openTownId = null;
    this.openRailDepotId = null;
    this.openDepotId = null;
    this.showArea();
    this.emitUI();
  }

  /** Leva o jogador ao que falta fazer num dos primeiros passos (na ordem de `FirstSteps`). */
  startStep(step: number) {
    const w = this.world;
    if (step === 0) {
      const t = this.myTrains[0];
      if (!t) return;
      this.selectVehicle(`t${t.id}`);
      this.focusVehicle(`t${t.id}`);
    } else if (step === 1) {
      this.closePanels();
      this.setRoadStopKind('bus');
      this.setTool('roadstop');
      // a cidade de bom tamanho mais perto de onde a câmera está
      const c = this.controls.target;
      const far = (t: { x: number; y: number }) => Math.hypot(t.x - c.x, t.y - c.z);
      const town = [...w.towns].filter((t) => t.population >= 1200).sort((a, b) => far(a) - far(b))[0] ?? w.towns[0];
      if (town) this.flyTo(town.x + 0.5, town.y + 0.5);
    } else if (step === 2) {
      this.closePanels();
      this.setTool('depot');
      const stop = w.stations.filter((s) => s.kind === 'bus' && !s.removed && s.owner === w.player).pop()?.tiles[0];
      if (stop) this.flyTo(stop.x + 0.5, stop.y + 0.5);
    } else if (step === 3) {
      this.setTool('pan');
      const d = w.depots.findIndex((q) => !q.removed && q.owner === w.player);
      if (d >= 0) this.visit('depot', d);
    } else if (step === 4) {
      const v = this.myFleet.find((q) => q.orders.length < 2) ?? this.myFleet[0];
      if (!v) return;
      this.planRoute(`r${v.id}`);
      this.focusVehicle(`r${v.id}`);
    } else {
      const v = this.myFleet.find((q) => q.inDepotId < 0) ?? this.myFleet[0];
      if (!v) return;
      this.setTool('pan');
      this.selectVehicle(`r${v.id}`);
      this.follow(`r${v.id}`);
    }
  }

  private clearSelection() {
    this.selectedKey = null;
    this.orderPick = false;
    this.routeOverlay.clear();
    this.markOrderLabels();
  }

  /** Abre a janela do veículo (estado + ordens) no lugar de qualquer outra. */
  selectVehicle(key: string) {
    if (!this.orderable(key)) return;
    this.closePanels();
    this.selectedKey = key;
    this.openedVehicle = true;
    this.routeTimer = 0;
    this.markOrderLabels();
    this.emitUI();
  }

  /** Nome escolhido pelo jogador: pode repetir o de outro. Em branco, volta ao original. */
  renameVehicle(key: string, name: string) {
    this.send({ type: 'rename', key, name });
  }

  /** Abre a janela de um veículo já pronta para clicar nos destinos, se ele ainda não tem rota. */
  planRoute(key: string) {
    this.selectVehicle(key);
    if ((this.orderable(key)?.orders.length ?? 2) < 2) this.setOrderPick(true);
  }

  private orderable(key: string | null): Orderable | undefined {
    return this.game.find(key);
  }

  setOrderPick(on: boolean) {
    if (on && this.orderable(this.selectedKey)?.owner !== this.session.me) return;
    if (on && this.tool !== 'pan') this.setTool('pan');
    this.orderPick = on;
    this.updatePreview();
    this.updateCursor();
    this.emitUI();
  }

  editOrders(key: string, a: OrderAction) {
    let action: OrderCommand;
    if (a.type === 'share' || a.type === 'copy') action = { type: a.type, from: vehicleKey(a.from) };
    // campo apagado: sem espera mínima. Os dias da tela são os do calendário
    else if (a.type === 'set' && 'wait' in a.patch) action = { ...a, patch: { ...a.patch, wait: a.patch.wait === undefined ? null : a.patch.wait / this.pace } };
    else action = a as OrderCommand;
    this.send({ type: 'orders', key, action }, () => {
      this.routeTimer = 0;
      this.markOrderLabels();
    });
  }

  /** Usa ou copia as ordens de outro veículo. */
  copyOrdersFrom(key: string, from: string, share: boolean) {
    this.orderPick = false;
    this.send({ type: 'orders', key, action: { type: share ? 'share' : 'copy', from } }, () => {
      this.routeTimer = 0;
      this.markOrderLabels();
    });
  }

  /** Quantos dias do calendário passam em cada dia do mundo. */
  private get pace() {
    return this.world.settings.calendar;
  }

  /** Dias do mundo mostrados como dias do calendário. */
  private shownDays(days: number) {
    return Math.round(days * this.pace);
  }

  /** Leva a câmera até um ponto do mapa (deslizando, ou na hora ao arrastar no minimapa). */
  flyTo(x: number, y: number, instant = false) {
    this.followKey = null;
    const t = new THREE.Vector3(x, this.world.surfaceZ(x, y) * ELEV, y);
    if (instant) {
      this.flyTarget = null;
      this.moveCameraTo(t, 1);
    } else this.flyTarget = t;
  }

  private moveCameraTo(t: THREE.Vector3, k: number) {
    const d = t.clone().sub(this.controls.target).multiplyScalar(k);
    this.controls.target.add(d);
    this.camera.position.add(d);
  }

  /** Mostra o veículo no mapa (sem travar a câmera nele). */
  focusVehicle(key: string) {
    const p = this.vehiclePos(key);
    if (p) this.flyTo(p.x, p.y);
  }

  /** Onde o veículo aparece neste quadro. */
  private vehiclePos(key: string): { x: number; y: number; yWorld: number } | null {
    const p = this.orderable(key) && this.motion.at(`@${key}`);
    return p ? { x: p.x, y: p.z, yWorld: p.y } : this.placeOf(key);
  }

  private placeOf(key: string): { x: number; y: number; yWorld: number } | null {
    const v = this.orderable(key);
    return v ? this.whereIs(v) : null;
  }

  private whereIs(v: Orderable): { x: number; y: number; yWorld: number } {
    const w = this.world;
    if (v instanceof Train) {
      const sp = v.sampleAt(w, v.head - 0.5);
      return { x: sp.x, y: sp.y, yWorld: bridgeVisualY(w, sp.x, sp.y, sp.z, sp.layer === LAYER_BRIDGE) };
    }
    const vp = v.pose();
    return { x: vp.x, y: vp.y, yWorld: bridgeVisualY(w, vp.x, vp.y, v.zAt(w, vp.x, vp.y), v.onBridge >= 0) };
  }

  /** Clique num dos mapas: abre o que está ali; no resto, só leva a câmera até o ponto. */
  mapGo(spot: MapSpot | null, x: number, y: number) {
    if (this.dialog === 'map') this.setDialog(null);
    if (spot?.kind === 'station' && this.orderPick && this.selectedKey) {
      if (this.refuseStop(Number(spot.id))) return;
      this.editOrders(this.selectedKey, { type: 'add', kind: 'station', target: Number(spot.id) });
      return;
    }
    // com uma ferramenta na mão o clique é para ir até lá, não para abrir janela
    if (!spot || this.tool !== 'pan' || this.orderPick) {
      const N = this.world.size - 0.01;
      this.flyTo(Math.max(0, Math.min(N, x)), Math.max(0, Math.min(N, y)));
    } else if (spot.kind === 'vehicle') {
      this.selectVehicle(String(spot.id));
      this.focusVehicle(String(spot.id));
    } else this.visit(spot.kind, Number(spot.id));
  }

  get mapSize() {
    return this.world.size;
  }

  /** Etiqueta do que está sob o mouse num dos mapas. */
  mapTag(spot: MapSpot): CursorTagData | null {
    const tag = this.describe(spot);
    const no = this.orderPick && spot.kind === 'station' && this.wrongStop(Number(spot.id));
    if (no) return { text: no.title, sub: no.text, kind: 'error' };
    return tag && this.orderPick ? { text: `+ ${tag.text}`, sub: 'Adicionar às ordens', kind: 'cost' } : tag;
  }

  /** O que está com a janela aberta, para os mapas marcarem. */
  private openSpot(): MapSpot | null {
    if (this.selectedKey) return { kind: 'vehicle', id: this.selectedKey };
    if (this.openStationId !== null) return { kind: 'station', id: this.openStationId };
    if (this.openTownId !== null) return { kind: 'town', id: this.openTownId };
    return this.openIndustryId !== null ? { kind: 'industry', id: this.openIndustryId } : null;
  }

  /** Dados dos mapas neste instante (lidos pelos componentes a cada quadro deles). */
  mapData(): MapData {
    const w = this.world;
    const frustum: [number, number][] = [];
    let horizon = false;
    const reach = this.camera.position.distanceTo(this.controls.target) * 2.6 + 30;
    const o = this.camera.position;
    for (const [nx, ny] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const d = this.projTmp.set(nx, ny, 0.5).unproject(this.camera).sub(o).normalize();
      const flat = Math.hypot(d.x, d.z) || 1e-6;
      // acima do horizonte (ou longe demais): corta no alcance
      const hit = d.y < -1e-3 ? (-o.y / d.y) * flat : Infinity;
      horizon ||= hit > reach;
      const r = Math.min(hit, reach) / flat;
      frustum.push([o.x + d.x * r, o.z + d.z * r]);
    }
    const vehicles: MapData['vehicles'] = [];
    for (const v of [...this.myTrains, ...this.myFleet]) {
      const train = v instanceof Train;
      const key = vehicleKey(v);
      const p = this.whereIs(v);
      const alert = train && (v.state === 'crashed' || v.lost);
      const ahead = train ? v.sampleAt(w, v.head - 0.1) : null;
      const yaw = ahead ? Math.atan2(ahead.y - p.y, ahead.x - p.x) : (v as CompanyVehicle).pose().yaw;
      vehicles.push({ key, x: p.x, y: p.y, dx: Math.cos(yaw), dy: Math.sin(yaw), train, alert });
    }
    return {
      base: this.minimapCanvas,
      painted: this.minimapPainted,
      ways: (this.minimapWays ??= mapWays(w)),
      size: w.size,
      x: this.controls.target.x,
      y: this.controls.target.z,
      yaw: this.controls.getAzimuthalAngle(),
      frustum,
      horizon,
      open: this.openSpot(),
      picking: this.orderPick,
      vehicles,
      towns: w.towns,
      industries: w.industries.map((i) => ({
        id: i.id,
        name: i.name,
        x: i.x + i.w / 2,
        y: i.y + i.h / 2,
        color: industryColor(i),
        makes: INDUSTRY_PRODUCES[i.kind],
        takes: takesOf(i.kind, w.settings),
      })),
      stations: w.stations
        .filter((s) => !s.removed && s.tiles.length && s.owner === this.session.me)
        .map((s) => {
          const mean = (f: (t: { x: number; y: number }) => number) => s.tiles.reduce((a, t) => a + f(t), 0) / s.tiles.length + 0.5;
          return { id: s.id, name: s.name, x: mean((t) => t.x), y: mean((t) => t.y), rail: s.kind === 'rail' };
        }),
    };
  }

  follow(key: string | null) {
    this.followKey = key;
    this.flyTarget = null;
    if (key) {
      this.autoOrbit = false;
      this.controls.autoRotate = false;
    }
    this.emitUI();
  }

  /** Abre a oficina para montar um trem novo neste depósito. */
  openWorkshop(depotId: number) {
    const d = this.world.railDepots[depotId];
    if (!d || d.removed) return;
    this.shop = { depotId, key: null };
    this.setDialog('workshop');
  }

  /** Oficina para um trem que já existe: guardado no depósito, ela abre; na linha, ele vai até um e espera lá dentro. */
  changeTrain(key: string) {
    this.send({ type: 'call', key }, () => {
      const t = this.orderable(key);
      if (!(t instanceof Train)) return;
      if (t.inDepot && t.inDepotId >= 0) {
        this.shop = { depotId: t.inDepotId, key };
        this.setDialog('workshop');
      } else if (t.toShop) this.toast('info', `${t.name} vai para a oficina`, 'Ele espera por você no depósito mais próximo.', 3000);
    });
  }

  /**
   * Fecha o negócio na oficina: aplica as mudanças no trem que está lá ou compra o que foi montado. Com `twinOf`
   * é sempre um trem novo, que sai com o nome desse outro e, se `withOrders`, com uma cópia das ordens dele.
   */
  assembleTrain(pieces: Piece[], twinOf?: string, withOrders = true) {
    const { shop } = this;
    if (!shop) return;
    const old = twinOf ? null : shop.key;
    this.send({ type: 'assemble', depot: shop.depotId, pieces, train: old ?? undefined, twin: twinOf, orders: withOrders }, (o) => {
      const t = this.orderable(o.key!);
      if (!t) return;
      if (twinOf && t.orders.length) this.toast('success', `Cópia de ${t.name} pronta, com as mesmas ordens`, 'Para os dois andarem na mesma linha, coloque sinais (2).', 6000);
      else this.toast('success', `${t.name} ${old ? 'mudou de peças' : 'pronto no depósito'}`, t.orders.length ? 'Clique em Partir para ele voltar à linha.' : 'Dê ordens ou clique em Partir.');
      this.setDialog(null);
      // trem novo: a janela do depósito mostra os que estão lá dentro
      if (!old) this.openPanel('railDepot', shop.depotId);
    });
  }

  /** Leva um ônibus ou caminhão para a garagem, onde ele espera para ser duplicado ou vendido; de novo, desiste. */
  callToGarage(key: string) {
    this.send({ type: 'call', key }, () => {
      const v = this.orderable(key);
      if (!(v instanceof CompanyVehicle)) return;
      if (v.inDepotId >= 0) this.openPanel('depot', v.inDepotId);
      else if (v.toGarage) this.toast('info', `${v.name} vai para a garagem`, 'Ele espera por você lá dentro.', 3000);
    });
  }

  /** O veículo novo fica guardado na garagem. Com `twinOf`, já vem com o nome e uma cópia das ordens desse outro. */
  buyRoadVehicle(depotId: number, cargo: RoadCargo, twinOf?: string) {
    this.send({ type: 'buyRoad', depot: depotId, cargo, twin: twinOf }, (o) => {
      // cópia não abre nada nem avisa: ela aparece na lista da garagem, e quem compra vários em série não quer uma pilha de recados
      if (!twinOf) this.planRoute(o.key!);
    });
  }

  toggleStop(key: string) {
    const v = this.orderable(key);
    if (!v) return;
    if (v instanceof CompanyVehicle && v.inDepotId >= 0 && !v.orders.length) {
      this.planRoute(key);
      return;
    }
    if (v.stopped && this.selectedKey === key) this.orderPick = false;
    this.send({ type: 'stop', key, on: !v.stopped });
  }

  reverseTrain(key: string) {
    this.send({ type: 'reverse', key });
  }

  sendToDepot(key: string) {
    this.send({ type: 'service', key }, (o) => {
      if (key[0] === 't') this.toast('info', `${o.name} vai para a manutenção`, 'Ele procura o depósito alcançável mais próximo.', 2500);
      else this.toast('info', `${o.name} vai para a garagem`, 'Revisão na garagem alcançável mais próxima.', 2500);
    });
  }

  /** Vende um veículo guardado: trem, na oficina do depósito; ônibus e caminhão, na garagem. */
  sellVehicle(key: string) {
    this.send({ type: 'sell', key }, (o) => {
      this.toast('info', `${o.name} vendido`, `Reembolso: ${fmtMoney(-o.spent)}.`);
      if (this.shop?.key !== key) return;
      const { depotId } = this.shop;
      this.setDialog(null);
      this.openPanel('railDepot', depotId);
    });
  }

  /** Veículo deixou de existir: solta a câmera e fecha a janela dele. */
  private forget(key: string) {
    this.arrivals.forget(key);
    this.care.rail.forget(key);
    this.care.road.forget(key);
    if (this.followKey === key) this.followKey = null;
    if (this.rideKey === key) this.stopRide();
    if (this.selectedKey === key) this.clearSelection();
  }

  townAdCampaign(id: number) {
    this.send({ type: 'campaign', town: id }, (o) => this.toast('news', `Campanha em ${o.name}`, 'A avaliação da prefeitura subiu.'));
  }

  townFundBuildings(id: number) {
    this.send({ type: 'fund', town: id }, (o) => this.toast('news', `Obras financiadas em ${o.name}!`, 'A cidade cresce mais rápido por 3 meses.'));
  }

  // ------------------------------------------------------------ build UI snapshot

  /** Por que o trem está parado diante de um sinal. */
  private waitText(t: Train, path: string): string {
    const why = waitsFor(this.world, t);
    if (why === 'oncoming') return 'Esperando passar quem vem de frente';
    return why === 'platform' ? `Esperando plataforma livre em ${this.world.stations[t.goal!.id].name}` : path;
  }

  /** A situação do veículo. Se algo depende do jogador (ver `issuesOf`), é isso que aparece no lugar do "Indo para…". */
  private statusOf(v: Orderable): { status: string; tone: VehicleRowData['tone'] } {
    const now = v instanceof Train ? this.trainStatus(v) : this.roadStatus(v);
    const toShop = v instanceof Train ? v.inDepot || v.goal?.kind === 'depot' : v.inDepotId >= 0 || v.depotTarget >= 0;
    const issue = now.tone === 'ok' && !toShop ? this.issuesOf(v)[0] : null;
    return issue ? { status: issue.short, tone: 'warn' } : now;
  }

  /** O que atrapalha um veículo do jogador e só ele resolve: a rota que não tem como render ou a falta de onde fazer a revisão. */
  private issuesOf(v: Orderable): Pick<RouteIssue, 'short' | 'help'>[] {
    if (v.owner !== this.session.me) return [];
    return [v.orders.length > 1 ? this.routeIssueOf(v) : null, this.careIssueOf(v)].filter((i) => i !== null);
  }

  /** Passou da hora da revisão e não tem aonde ir. */
  private careIssueOf(v: Orderable): Pick<RouteIssue, 'short' | 'help'> | null {
    const train = v instanceof Train;
    if (!this.care[train ? 'rail' : 'road'].has(vehicleKey(v))) return null;
    return train
      ? { short: 'Sem depósito para a revisão', help: 'Passou da hora da revisão e não há depósito ao alcance: ele quebra cada vez mais. Ligue um depósito à linha por onde ele passa.' }
      : { short: 'Sem garagem para a revisão', help: 'Passou da hora da revisão e não há garagem sua ao alcance: ele quebra cada vez mais. Faça uma garagem numa rua ligada à rota.' };
  }

  /** O que impede a rota de render: não há o que carregar, ninguém recebe, ou a indústria está parada. */
  private routeIssueOf(v: Orderable): RouteIssue | null {
    return routeIssue(this.eco, { orders: v.orders, holds: v.holds, train: v instanceof Train }, (id, c) =>
      [...this.trains, ...this.fleet].some((o) => o.orders.some((q) => q.kind === 'station' && q.target === id && q.unload === 'unload') && o.holds.some((h) => h.cargo === c)),
    );
  }

  /** O que faz quem está parado para carregar: na fila, é outro que enche primeiro. */
  private loadText(v: Orderable) {
    const doing = !v.waitingFull ? 'Carregando' : this.eco.inLine(v) ? 'Na fila para carregar' : 'Esperando encher';
    return `${doing} em ${this.world.stations[v.berth]?.name ?? 'estação'}`;
  }

  private trainStatus(t: Train): { status: string; tone: VehicleRowData['tone'] } {
    const w = this.world;
    const depot = w.railDepots[t.inDepotId]?.name ?? 'depósito';
    if (t.state === 'crashed') return { status: 'Destruído num acidente', tone: 'bad' };
    if (t.state === 'service') return { status: `Em revisão · ${depot}`, tone: 'warn' };
    if (t.inDepot && t.stopped) return { status: `Parado · ${depot}`, tone: 'idle' };
    if (t.inDepot && !t.pbsWait) return { status: 'Saindo do depósito', tone: 'ok' };
    if (t.inDepot) {
      const gate = nextSegs(w, t.segs[t.segs.length - 1])[0];
      return { status: gate && !railNet(w, gate).guarded ? 'Há outro trem na linha, que não tem sinais' : this.waitText(t, 'Esperando a saída ficar livre'), tone: 'warn' };
    }
    if (t.state === 'broken') return { status: 'Quebrado, em conserto', tone: 'warn' };
    if (t.stopped) return { status: 'Parado', tone: 'idle' };
    if (t.state === 'load') return { status: this.loadText(t), tone: 'ok' };
    if (t.yielding === 'turn' || t.yielding === 'back') return { status: 'Sinal fechado, voltando', tone: 'warn' };
    if (t.state === 'turn') return { status: 'Invertendo o sentido', tone: 'ok' };
    if (t.waiting > 0.2 || (t.pbsWait && t.speed < 0.4)) return { status: this.waitText(t, 'Esperando o caminho ficar livre'), tone: 'warn' };
    const g = t.goal;
    if (!g) return { status: 'Em viagem (sem ordens)', tone: 'warn' };
    const dest = (g.kind === 'depot' ? w.railDepots : g.kind === 'waypoint' ? w.waypoints : w.stations)[g.id]?.name ?? '—';
    if (t.lost && t.tooLong >= 0) return { status: `Comprido demais para voltar em ${w.stations[t.tooLong]?.name ?? 'estação'}`, tone: 'bad' };
    if (t.lost) return { status: `Perdido: sem caminho até ${dest}`, tone: 'bad' };
    return { status: `${g.kind === 'depot' ? (t.toShop ? 'Indo à oficina em' : 'Indo à revisão em') : g.kind === 'waypoint' ? 'Passando por' : 'Indo para'} ${dest}`, tone: 'ok' };
  }

  private roadStatus(v: CompanyVehicle): { status: string; tone: VehicleRowData['tone'] } {
    const w = this.world;
    if (v.state === 'service') {
      const garage = w.depots[v.inDepotId]?.name ?? 'garagem';
      if (v.timer > 0) return { status: `Em revisão · ${garage}`, tone: 'warn' };
      if (!v.stopped) return { status: 'Saindo da garagem', tone: 'ok' };
      return v.orders.length ? { status: `Parado · ${garage}`, tone: 'idle' } : { status: `Esperando a rota · ${garage}`, tone: 'warn' };
    }
    if (v.state === 'broken') return { status: 'Quebrado, em conserto', tone: 'warn' };
    if (v.stopped) return { status: 'Parado', tone: 'idle' };
    if (v.state === 'load') return { status: this.loadText(v), tone: 'ok' };
    if (v.noRoute) return { status: v.orders.length ? 'Perdido: sem caminho até o destino' : 'Sem ordens e sem garagem por perto', tone: 'bad' };
    if (v.depotTarget >= 0) {
      const garage = w.depots[v.depotTarget]?.name ?? 'garagem';
      if (!v.orders.length) return { status: `Sem ordens, voltando para ${garage}`, tone: 'warn' };
      return { status: `${v.toGarage ? 'Indo para' : 'Indo à revisão em'} ${garage}`, tone: 'ok' };
    }
    if (v.target >= 0) return { status: `Indo para ${w.stations[v.target]?.name ?? '—'}`, tone: 'ok' };
    return { status: 'Em rota', tone: 'ok' };
  }

  private orderRow(o: Order, isTrain: boolean): OrderRowData {
    const w = this.world;
    const base = { kind: o.kind, target: o.target, load: o.load, unload: o.unload, via: !!o.via, wait: o.wait && this.shownDays(o.wait), travel: o.travel && this.shownDays(o.travel), cond: o.cond, cmp: o.cmp, value: o.value };
    if (o.kind === 'jump') return { ...base, name: '', missing: false };
    const list = o.kind === 'waypoint' ? w.waypoints : o.kind === 'depot' ? (isTrain ? w.railDepots : w.depots) : w.stations;
    const d = list[o.target];
    return { ...base, name: d?.name ?? '—', missing: !d || !!d.removed };
  }

  /** Por onde as ordens passam, resumido: "Boa Vista → Norte → Sul" (sem "Ponto", "Cargas" e a cidade repetida). */
  private routeText(orders: readonly Order[]) {
    const full = orders.filter((o) => o.kind === 'station').map((o) => (this.world.stations[o.target]?.name ?? '—').replace(/^(Ponto|Cargas) /, ''));
    const names = full.map((n) => (n.startsWith(`${full[0]} `) ? n.slice(full[0].length + 1) : n));
    return names.length > 3 ? `${names.slice(0, 2).join(' → ')} e mais ${names.length - 2}` : names.join(' → ');
  }

  /** Dá para cumprir estas ordens saindo de um lugar que alcança os pontos `near`? */
  private canFollow(orders: readonly Order[], near: readonly number[]) {
    return orders.every((o) => o.kind !== 'station' || near.includes(o.target));
  }

  /** De quem é, se não é de quem joga nesta tela. */
  private ownerTag(owner: number): OwnerTag | null {
    const c = owner === this.session.me ? undefined : this.game.company(owner);
    return c ? { name: c.name, color: hexColor(c.color) } : null;
  }

  /** Dias do calendário até o destino (null = ainda sem previsão). */
  private etaOf(v: Orderable) {
    const days = this.arrivals.daysLeft(vehicleKey(v), v, this.dayAcc);
    return days === null ? null : this.shownDays(days);
  }

  /** Velocidade mostrada de um veículo, já com o multiplicador do mundo. */
  private kmh(v: Orderable, tiles: number) {
    const { trainSpeed, roadSpeed } = this.world.settings;
    return Math.round(tiles * KMH_PER_TILE * (v instanceof Train ? trainSpeed : roadSpeed));
  }

  private buildVehicleData(rows: VehicleRowData[]): VehiclePanelData | null {
    const v = this.orderable(this.selectedKey);
    if (!v) return null;
    const row = rows.find((r) => r.key === this.selectedKey) ?? this.vehicleRow(v);
    const isTrain = v instanceof Train;
    const mates: Orderable[] = isTrain ? this.myTrains : this.myFleet.filter((f) => f.stopKind === v.stopKind);
    let all = mates.filter((o) => o !== v && o.orders.length > 0);
    if (!isTrain && !v.orders.length) {
      // sem rota ainda, a lista de quem copiar fica à vista: só quem anda por estas ruas, primeiro os do mesmo tipo
      const near = reachableStops(this.world, v.x, v.y, v.stopKind, v.owner);
      const alike = (f: Orderable) => Number(f instanceof CompanyVehicle && f.type === v.type);
      all = all.filter((f) => this.canFollow(f.orders, near)).sort((a, b) => alike(b) - alike(a));
    }
    // idem: de cada rota, basta um
    if (!v.orders.length) all = onePerRoute(all);
    return {
      row,
      owner: this.ownerTag(v.owner),
      running: runningCost(this.world, v) / this.pace,
      model: isTrain ? trainModel(v) : ROAD_VEHICLE_SPEC[v.type].label,
      cars: isTrain ? v.consist.length : 1,
      maxKmh: this.kmh(v, isTrain ? v.maxSpeed : ROAD_VEHICLE_SPEC[v.type].speed),
      breakdowns: v.breakdowns,
      serviceIn: this.shownDays(v.serviceInterval - (this.dayAcc - v.lastService)),
      lost: isTrain ? v.lost : v.noRoute,
      issues: this.issuesOf(v).map((i) => i.help),
      shop: isTrain ? (v.state === 'crashed' ? null : v.inDepot ? 'here' : v.toShop ? 'going' : 'away') : v.inDepotId >= 0 ? 'here' : v.toGarage ? 'going' : 'away',
      orders: v.orders.map((o) => this.orderRow(o, isTrain)),
      cur: v.cur,
      picking: this.orderPick,
      shared: v.orders.length ? sharers([...this.trains, ...this.fleet], v).length - 1 : 0,
      others: all.map((o) => ({ key: vehicleKey(o), name: o.name, route: this.routeText(o.orders), shared: o.orders === v.orders })),
      autofill: v.autofill,
      lateness: v.lateness * this.pace,
      cycle:
        v.orders.length && v.orders.every((o) => o.kind === 'jump' || o.travel !== undefined)
          ? this.shownDays(v.orders.reduce((a, o) => a + (o.travel ?? 0) + (o.wait ?? 0), 0))
          : null,
    };
  }

  /** Os pontos do serviço de uma carga nesta estação e o que fazer para ganhar os que faltam. Só é calculado para a janela aberta. */
  private serviceOf(st: Station, c: CargoId): ServiceData | null {
    const g = st.cargo?.[c];
    if (!g?.enabled) return null;
    const rail = this.stopKinds(st).has('rail');
    const { trainSpeed, roadSpeed } = this.world.settings;
    const kmh = (n: number) => Math.round(n * (rail ? trainSpeed : roadSpeed));
    const one = rail ? 'trem' : 'veículo';
    const came = g.lastVisit >= 0;
    const days = Math.max(1, this.shownDays(this.eco.day - g.lastVisit));
    const old = came ? 'Faz tempo que o último passou, e estes pontos vão sumindo.' : null;
    const points = serviceParts(g, this.eco.day);
    // ônibus e caminhão não têm como andar mais: isso se explica, mas não é um problema a resolver
    const top = !rail && g.lastSpeed < FULL_SPEED && points.speed >= (SERVICE.speed * g.lastSpeed) / FULL_SPEED - 0.01;
    const best = 100 - SERVICE.speed + Math.round(points.speed);
    const why: Record<ServicePart, [name: string, tip: string | null]> = {
      often: ['Frequência', came ? `O último passou há ${days} ${days === 1 ? 'dia' : 'dias'}. Ponha mais um ${one} ou deixe um sempre carregando.` : 'Ninguém veio buscar ainda.'],
      speed: [
        'Velocidade',
        came && top
          ? `É o normal de ${c === 'pax' ? 'um ônibus' : 'um caminhão'}: uns ${kmh(g.lastSpeed)} km/h. Com ele o serviço chega a ${best}%, e só um trem rápido passa disso.`
          : g.lastSpeed >= FULL_SPEED || !came || !rail
            ? old
            : `Quem passa aqui anda a uns ${kmh(g.lastSpeed)} km/h. Com ${kmh(FULL_SPEED)} km/h ou mais, a nota é cheia.`,
      ],
      stock: ['Carga parada', `Há ${fmtInt(Math.floor(g.waiting))} ${CARGO[c].unit} esperando${spoiled(g) ? '. Com o serviço abaixo de 50%, uns 30% disso se perdem por mês' : `, e até ${FREE_STOCK} não atrapalha`}. Ponha mais ${rail ? 'vagões ou mais um trem' : 'um veículo'}.`],
      care: ['Revisão em dia', g.lastCare >= FULL_CARE || !came ? old : `O último estava com ${Math.round(g.lastCare)}% de confiabilidade: passou da hora da revisão. Ligue ${rail ? 'um depósito à linha' : 'uma garagem à rua'} dele.`],
    };
    const parts = (Object.keys(SERVICE) as ServicePart[]).map((k) => {
      const [name, tip] = why[k];
      const got = Math.round(points[k]);
      return { name, got, max: SERVICE[k], tip: got < SERVICE[k] ? tip : null, top: k === 'speed' && came && top };
    });
    return { station: st.name, now: Math.round((g.rating / 255) * 100), goal: Math.max(0, parts.reduce((n, p) => n + p.got, 0)), parts };
  }

  /** O melhor serviço desta carga entre estas estações (`null` = ninguém a busca). */
  private bestService(stations: Station[], c: CargoId): ServiceData | null {
    const best = stations.filter((s) => s.cargo?.[c]?.enabled).sort((a, b) => b.cargo![c]!.rating - a.cargo![c]!.rating)[0];
    return best ? this.serviceOf(best, c) : null;
  }

  /** A produção desta carga: para onde vai e o que falta para crescer (`null` = não sai da terra, ou neste mundo ela não muda). */
  private growthOf(ind: Industry, c: CargoId): GrowthData | null {
    const rules = this.world.settings;
    const normal = (INDUSTRY[ind.kind].digs?.[c] ?? 0) * rules.production;
    const o = ind.out?.[c];
    const level = o?.level ?? 1;
    if (!normal || (level === 1 && (!rules.industryGrowth || rules.industryMax <= 1))) return null;
    const change = o ? nextLevel(rules, o) - level : 0;
    const stations = this.world.stations.filter((s) => !s.removed && s.tiles.length && this.eco.catchment(s).industries.includes(ind.id));
    const tip = () => {
      if (!stations.length) return `Leve ${GROW_AT}% ou mais no mês e ela cresce.`;
      const best = this.bestService(stations, c);
      if (!best) return `Nenhum trem ou caminhão buscou ${CARGO[c].name.toLowerCase()} ainda.`;
      if (best.now >= GROW_AT) return 'O atendimento está bom. Se continuar assim, ela cresce no mês que vem.';
      if (best.goal >= GROW_AT) return `O atendimento melhorou, e o serviço sobe aos poucos: ${best.now}% agora.`;
      // o que mais faz falta
      return best.parts.reduce((a, b) => (b.tip && !b.top && b.max - b.got > a.max - a.got ? b : a)).tip;
    };
    return {
      change: change * normal,
      now: level * normal,
      normal,
      max: rules.industryMax * normal,
      level,
      maxLevel: rules.industryMax,
      tip: change > 0 || level >= rules.industryMax ? null : tip(),
    };
  }

  /** Os trabalhadores que o jogador tem nesta indústria (`null` = ela não recebe). */
  private crewOf(ind: Industry): CrewData | null {
    const rules = this.world.settings;
    if (!hiresWorkers(ind.kind, rules)) return null;
    const people = ind.crew?.[this.session.me] ?? 0;
    return { people: Math.floor(people), goal: rules.workerGoal, passengers: Math.ceil(rules.workerGoal / rules.workers), bonus: crewBonus(rules, people) * 100, maxBonus: rules.workerBonus };
  }

  private buildIndustryData(): IndustryPanelData | null {
    if (this.openIndustryId === null) return null;
    const ind = this.world.industries[this.openIndustryId];
    if (!ind) return null;
    const { digs, recipes = [] } = INDUSTRY[ind.kind];
    const closed = Object.values(ind.out ?? {}).some((o) => o.lastMade > 0);
    const label = (c: CargoId) => ({ id: c, name: CARGO[c].name, color: CARGO[c].css, unit: CARGO[c].unit });
    const stock = (c: CargoId) => ind.stock?.[c] ?? 0;
    // receita parada: chegou uma parte dos ingredientes, mas não todos
    const short = recipes.flatMap((r) => {
      const needs = Object.keys(r.needs) as CargoId[];
      return needs.some((c) => stock(c) >= 1) ? needs.filter((c) => stock(c) < 1) : [];
    });
    const mine = this.world.stations.filter((s) => !s.removed && s.tiles.length && s.owner === this.session.me && this.eco.catchment(s).industries.includes(ind.id));
    return {
      id: ind.id,
      name: ind.name,
      kind: ind.kind,
      // no primeiro mês ainda não há histórico: mostra a capacidade nominal ou o que saiu até agora
      period: closed ? 'last' : digs ? 'expected' : 'now',
      makes: INDUSTRY_PRODUCES[ind.kind].map((c) => {
        const o = ind.out?.[c];
        const growth = this.growthOf(ind, c);
        const expected = digs?.[c] ? digs[c]! * this.world.settings.production * (o?.level ?? 1) : (o?.made ?? 0);
        return { ...label(c), amount: Math.round(closed ? (o?.lastMade ?? 0) : expected), pct: closed ? movedPct(o ? [o] : []) : null, growth, service: this.bestService(mine, c) };
      }),
      takes: INDUSTRY_ACCEPTS[ind.kind].map((c) => ({ ...label(c), stock: recipes.length ? Math.round(stock(c)) : null, got: Math.round(ind.got?.[c] ?? 0) })),
      recipes: recipes.map((r) => {
        const needs = Object.entries(r.needs) as [CargoId, number][];
        const part = (c: CargoId, n: number) => (needs.length > 1 ? `${n} ${CARGO[c].unit} de ${CARGO[c].name.toLowerCase()}` : CARGO[c].name);
        return `${needs.map(([c, n]) => part(c, n)).join(' + ')} → ${needs.length > 1 ? part(r.makes, r.gives) : CARGO[r.makes].name.toLowerCase()}`;
      }),
      crew: this.crewOf(ind),
      missing: short.length ? [...new Set(short)].map((c) => CARGO[c].name.toLowerCase()).join(' e ') : null,
      stations: mine.map((s) => ({ id: s.id, name: s.name })),
    };
  }

  private companyRow(c: Company): CompanyRowData {
    const { status } = this.session;
    return {
      id: c.id,
      name: c.name,
      color: hexColor(c.color),
      me: c.id === this.session.me,
      online: !!status?.online.includes(c.id),
      seen: status?.seen && (status.seen[c.id] ?? null),
      trains: this.trains.filter((t) => t.owner === c.id).length,
      road: this.fleet.filter((v) => v.owner === c.id).length,
    };
  }

  private buildRanking(): RankingRowData[] {
    if (this.dialog !== 'ranking') return [];
    return this.world.companies.map((c) => {
      const months = c.books.slice(-YEAR).map(profitOf);
      return {
        ...this.companyRow(c),
        stations: this.world.stations.filter((s) => !s.removed && s.tiles.length && s.owner === c.id).length,
        money: c.money,
        worth: this.game.worth(c.id),
        months,
        profit: months.reduce((sum, v) => sum + v, 0),
      };
    });
  }

  private buildFinances(): FinanceData | null {
    if (this.dialog !== 'finances') return null;
    const { me } = this.session;
    const c = this.game.company(me)!;
    const all = [...this.myTrains, ...this.myFleet];
    // meses fechados que as contas têm: num mundo que é de antes delas, menos que a idade dos veículos
    const closed = c.books.length - 1;
    return {
      books: c.books,
      fleet: this.game.worth(me) - c.money,
      fixed: all.reduce((n, v) => n + (v.inDepotId >= 0 || v.state === 'crashed' ? 0 : runningCost(this.world, v) * 30), 0),
      vehicles: Object.fromEntries(
        all.map((v) => {
          const price = v instanceof Train ? v.consist.reduce((n, car) => n + car.price, 0) : roadPrice(this.world.settings, v.type);
          return [vehicleKey(v), { paid: price ? v.profit / price : 1, fresh: Math.min(v.marks.length, closed) < 3, costs: expenses(v), old: v.before > 0 }];
        }),
      ),
    };
  }

  /** Só a aba aberta é montada; as outras informam apenas a quantidade. */
  private buildDirectory(): DirectoryData {
    const w = this.world;
    const stations = w.stations.filter((s) => !s.removed && s.tiles.length && s.owner === this.session.me);
    const { status } = this.session;
    return {
      counts: { stations: stations.length, towns: w.towns.length, industries: w.industries.length, companies: status ? w.companies.length : 0 },
      companies:
        this.list !== 'companies' || !status
          ? []
          : w.companies.map((c) => this.companyRow(c)),
      stations:
        this.list !== 'stations'
          ? []
          : stations.map((s) => {
              const on = CARGO_IDS.filter((c) => s.cargo?.[c]?.enabled);
              return {
                id: s.id,
                name: s.name,
                kind: s.kind,
                colors: on.map((c) => CARGO[c].css),
                waiting: Math.floor(on.reduce((n, c) => n + (s.cargo?.[c]?.waiting ?? 0), 0)),
                rating: on.length ? Math.round((on.reduce((n, c) => n + (s.cargo?.[c]?.rating ?? 0), 0) / on.length / 255) * 100) : null,
              };
            }),
      towns:
        this.list !== 'towns'
          ? []
          : w.towns.map((t0) => {
              const t = initTown(t0);
              const rating = ratingOf(t, this.session.me);
              return { id: t.id, name: t.name, population: t.population, rating, ratingLabel: ratingLabel(rating) };
            }),
      industries:
        this.list !== 'industries'
          ? []
          : w.industries.map((i) => ({ id: i.id, name: i.name, kind: i.kind, color: industryColor(i), transportedPct: movedPct(Object.values(i.out ?? {})), trend: Math.sign((Object.entries(i.out ?? {}) as [CargoId, IndustryOutput][]).reduce((n, [c, o]) => n + (INDUSTRY[i.kind].digs?.[c] ? nextLevel(w.settings, o) - o.level : 0), 0)) })),
    };
  }

  private vehicleRow(v: Orderable): VehicleRowData {
    const key = vehicleKey(v);
    const spec = CARGO[v instanceof Train ? v.mainCargo : v.hold.cargo];
    const common = {
      key,
      id: v.id,
      name: v.name,
      eta: this.etaOf(v),
      orders: v.orders.length,
      cargoName: spec.name,
      cargoColor: spec.css,
      unit: spec.unit,
      profit: v.profit,
      ...earnings(v),
      stopped: v.stopped,
      stuck: v.stuckFor >= STUCK_TIME,
      reliability: Math.round(v.reliability),
    };
    if (v instanceof Train) {
      const load = v.load;
      return {
        ...common,
        ...this.statusOf(v),
        type: 'train',
        subtitle: `${v.leadEngine?.name ?? 'Trem'} · ${v.consist.length} veíc.`,
        speedKmh: this.kmh(v, v.speed),
        load: Math.round(load.amount),
        capacity: load.capacity,
        inDepot: v.inDepot,
        mixed: cargoes(v),
        cars: carViews(v),
      };
    }
    return {
      ...common,
      ...this.statusOf(v),
      type: v.type === 'bus' ? 'bus' : 'truck',
      subtitle: this.world.depots[v.depotId]?.name ?? '',
      speedKmh: v.state === 'run' ? this.kmh(v, v.vel) : 0,
      load: Math.round(v.hold.amount),
      capacity: v.hold.capacity,
      inDepot: v.inDepotId >= 0,
      mixed: [],
      cars: [roadView(v)],
    };
  }

  private buildStationData(): StationPanelData | null {
    if (this.openStationId === null) return null;
    const st = this.world.stations[this.openStationId];
    if (!st || st.removed) return null;
    const c = this.eco.catchment(st);
    // só o que os veículos que param aqui podem trazer e levar: num ponto de ônibus não se entrega combustível
    const kinds = [...this.stopKinds(st)];
    const fits = (id: string) => kinds.some((k) => handles(k, id));
    const cargo = CARGO_IDS.filter((cid) => st.cargo?.[cid]?.enabled || (c.supplies.includes(cid) && fits(cid))).map((cid) => {
      const g = st.cargo?.[cid];
      const spec = CARGO[cid];
      return {
        id: cid,
        name: spec.name,
        color: spec.css,
        waiting: Math.floor(g?.waiting ?? 0),
        unit: spec.unit,
        rating: Math.round(((g?.rating ?? 175) / 255) * 100),
        service: this.serviceOf(st, cid),
      };
    });
    return {
      id: st.id,
      name: st.name,
      owner: this.ownerTag(st.owner),
      kind: st.kind,
      radius: c.radius,
      pop: c.pop,
      industries: c.industries.map((i) => ({ id: i, name: this.world.industries[i].name })),
      accepts: c.accepts.filter(fits).map((k) => CARGO[k as keyof typeof CARGO]?.name ?? k),
      vehicles: [...this.trains, ...this.fleet]
        .filter((v) => v.orders.some((o) => o.kind === 'station' && o.target === st.id))
        .map((v) => ({ key: vehicleKey(v), name: v.name })),
      cargo,
    };
  }

  private buildTownData(): TownPanelData | null {
    if (this.openTownId === null) return null;
    const t0 = this.world.towns[this.openTownId];
    if (!t0) return null;
    const t = initTown(t0);
    const rating = ratingOf(t, this.session.me);
    let houses = 0;
    const R = Math.ceil(t.radius + 6);
    for (let y = t.y - R; y <= t.y + R; y++)
      for (let x = t.x - R; x <= t.x + R; x++) if (this.world.inside(x, y) && this.world.obj[this.world.idx(x, y)] === Obj.House && this.world.townAt[this.world.idx(x, y)] === t.id) houses++;
    return {
      id: t.id,
      name: t.name,
      population: t.population,
      houses,
      rating,
      ratingLabel: ratingLabel(rating),
      served: t.served,
      growEvery: this.shownDays(growthInterval(this.world, t)),
      boost: supplyBoost(t),
      supplies: (Object.entries(GROWTH_CARGO) as [CargoId, number][]).map(([c, k]) => ({ id: c, name: CARGO[c].name, color: CARGO[c].css, level: supplyLevel(t, c), gain: k * supplyLevel(t, c) })),
      funded: t.funded,
      built: t.built,
      stations: this.world.stations.filter((s) => !s.removed && s.tiles.length && s.townId === t.id && s.owner === this.session.me).map((s) => ({ id: s.id, name: s.name })),
    };
  }

  private buildRailDepotData(): RailDepotPanelData | null {
    if (this.openRailDepotId === null) return null;
    const d = this.world.railDepots[this.openRailDepotId];
    if (!d || d.removed) return null;
    return {
      id: d.id,
      name: d.name,
      trains: this.trains
        .filter((t) => t.inDepot && t.inDepotId === d.id)
        .map((t) => ({
          key: `t${t.id}`,
          name: t.name,
          cars: carViews(t),
          maxKmh: this.kmh(t, t.maxSpeed),
          stopped: t.stopped,
        })),
    };
  }

  private buildWorkshopData(): WorkshopData | null {
    if (!this.shop) return null;
    const t = this.orderable(this.shop.key);
    return {
      train:
        t instanceof Train
          ? { key: `t${t.id}`, name: t.name, cars: t.consist.map((c) => ({ spec: c.spec, cargo: c.cargo, flip: c.flip, value: carValue(c, this.dayAcc) })) }
          : null,
    };
  }

  private buildDepotData(): DepotPanelData | null {
    if (this.openDepotId === null) return null;
    const d = this.world.depots[this.openDepotId];
    if (!d || d.removed) return null;
    const w = this.world;
    const near = { bus: reachableStops(w, d.x, d.y, 'bus', d.owner), truck: reachableStops(w, d.x, d.y, 'truck', d.owner) };
    const card = (v: CompanyVehicle) => ({ key: `r${v.id}`, name: v.name, type: v.type, route: this.routeText(v.orders), cost: roadPrice(w.settings, v.type) });
    return {
      id: d.id,
      name: d.name,
      busStops: near.bus.length,
      truckStops: near.truck.length,
      parked: this.fleet.filter((v) => v.inDepotId === d.id).map((v) => ({ ...card(v), cars: [roadView(v)], orders: v.orders.length, stopped: v.stopped, value: roadResale(w.settings, v.type) })),
      // os que estão aqui dentro têm o próprio botão de duplicar
      models: onePerRoute(this.myFleet.filter((v) => v.inDepotId !== d.id && v.orders.length > 0 && this.canFollow(v.orders, near[v.stopKind]))).map(card),
    };
  }

  private emitUI() {
    const { me, status } = this.session;
    const trains = this.myTrains;
    const fleet = this.myFleet;
    const vehicles = [...trains, ...fleet].map((v) => this.vehicleRow(v));
    const own = this.game.company(me)!;
    this.onUI({
      seed: this.seed,
      day: Math.floor(this.game.date),
      money: own.money,
      company: { id: own.id, name: own.name, color: own.color, taken: status ? this.world.companies.filter((c) => c !== own).map((c) => c.color) : [] },
      world: status,
      people: status ? this.world.companies.map((c) => ({ id: c.id, name: c.name, color: hexColor(c.color) })) : [],
      rules: this.world.settings,
      boss: !status || status.admin,
      speed: this.speed,
      light: this.daylight.mode,
      hour: this.daylight.hour,
      fps: this.currentFps,
      trainCount: trains.length,
      roadCount: fleet.length,
      tool: this.tool,
      signalKind: this.signalKind,
      signalGap: this.signalEvery,
      signalLanes: this.signalLanes,
      bridgeKind: this.bridgeKind,
      stationMode: this.stationMode,
      stationAxis: this.stationAxis,
      roadStopKind: this.roadStopKind,
      terraMode: this.terraMode,
      labels: this.showLabels,
      relief: this.relief,
      reliefScale: this.reliefScale(),
      orbit: this.autoOrbit,
      followKey: this.followKey,
      list: this.list,
      directory: this.buildDirectory(),
      vehicles,
      vehicle: this.buildVehicleData(vehicles),
      station: this.buildStationData(),
      industry: this.buildIndustryData(),
      town: this.buildTownData(),
      railDepot: this.buildRailDepotData(),
      depot: this.buildDepotData(),
      hover: this.hoverData,
      cursorTag: this.cursorTag,
      drawing: this.touch.drawing,
      pending: this.pending,
      toasts: this.toasts,
      photo: this.photo,
      ride: this.rideKey ? { key: this.rideKey, view: this.rider.view } : null,
      dialog: this.dialog,
      ranking: this.buildRanking(),
      monthly: monthlyProfit(own.books, this.game.monthElapsed),
      finances: this.buildFinances(),
      workshop: this.buildWorkshopData(),
      steps: {
        openedVehicle: this.openedVehicle,
        busStops: this.world.stations.filter((s) => s.kind === 'bus' && !s.removed && s.tiles.length && s.owner === me).length,
        garages: this.world.depots.filter((d) => !d.removed && d.owner === me).length,
        buses: fleet.length,
        running: fleet.some((v) => v.inDepotId < 0 && v.orders.length > 1),
        earned: fleet.some((v) => v.profit > 0),
      },
    });
  }

  // ------------------------------------------------------------ loop

  /** Anda sem esperar o relógio (testes). */
  private stepSim(dt?: number) {
    this.game.step(dt);
  }

  /** Anota onde tudo está neste passo do mundo; o desenho vai de um passo ao outro. */
  private look = () => {
    if (this.motion.last === this.game.tick && !this.moved) return;
    this.moved = false;
    this.motion.record(this.game.tick, (slot) => this.readBodies(slot));
  };

  private readBodies(slot: Slot) {
    const w = this.world;
    const put = (id: string, kind: string, x: number, y: number, z: number, yaw: number, hidden: boolean, scale = 1, roll = 0, owner = 0) => {
      const b = slot(id);
      b.kind = kind;
      b.x = x;
      b.y = y;
      b.z = z;
      b.yaw = yaw;
      b.hidden = hidden;
      b.scale = scale;
      b.roll = roll;
      b.owner = owner;
    };
    for (const t of this.trains) {
      const poses = t.poses(w);
      for (let k = 0; k < poses.length; k++) {
        const p = poses[k];
        const n = this.carId(t.consist[k]);
        // destroços: vagões tombados para os dois lados
        const roll = t.state === 'crashed' ? (n % 2 ? 1 : -1) * (0.35 + (n % 3) * 0.22) : 0;
        put(`t${t.id}_${n}`, p.kind, p.x, bridgeVisualY(w, p.x, p.y, p.z, p.layer === LAYER_BRIDGE) + TRAIN_LIFT, p.y, p.yaw, p.hidden, p.scale, roll);
      }
    }
    const road = (id: string, c: RoadVehicle, owner: number) => {
      const p = c.pose();
      put(id, c.look, p.x, bridgeVisualY(w, p.x, p.y, c.zAt(w, p.x, p.y), c.onBridge >= 0) + ROAD_LIFT, p.y, p.yaw, !!c.hidden, 1, 0, owner);
    };
    for (const c of this.cars) road(`c${c.id}`, c, 0);
    for (const v of this.fleet) road(`r${v.id}`, v, v.owner);
    // pontos que a câmera e a plaquinha acompanham: sem modelo
    const point = (id: string, at: Spot) => put(id, '', at.x, at.y, at.z, at.yaw, true);
    for (const key of new Set([this.followKey, this.selectedKey, this.rideKey])) {
      const p = key && this.placeOf(key);
      if (p) point(`@${key}`, { x: p.x, y: p.yWorld, z: p.y, yaw: 0 });
    }
    this.rideNow = this.rideKey ? this.ridePose(this.rideKey) : null;
    if (this.rideNow) {
      point('@front', this.rideNow.front);
      point('@mid', this.rideNow.mid);
    }
  }

  /** Põe o modelo no lugar. `heading` = rumo exato no mapa (radianos): vem da mesma curva em que a via é desenhada. */
  private syncVehicle(id: string, { kind, x, z: y, y: yWorld, yaw: heading, roll, scale, owner }: Readonly<Body>, hidden: boolean, dt: number) {
    let v = this.vehPoses.get(id);
    if (!v) this.vehPoses.set(id, (v = { x, y, z: yWorld, pitch: 0, run: 0, hidden }));
    const dx = x - v.x;
    const dz = y - v.y;
    const dist = Math.sqrt(dx * dx + dz * dz);
    if (dist > 0.0004 && dist < 0.8) {
      const way = dx * Math.cos(heading) + dz * Math.sin(heading) < 0 ? -1 : 1;
      v.run += dist * way;
      const pitch = Math.max(-0.56, Math.min(0.56, Math.atan2(yWorld - v.z, dist))) * way;
      v.pitch += (pitch - v.pitch) * Math.min(1, dt * 10);
    }
    v.x = x;
    v.y = y;
    v.z = yWorld;
    v.hidden = hidden;
    if (hidden || !this.vehicles.sees(x, yWorld, y)) return;
    this.vehMatrix.makeRotationFromEuler(this.vehEuler.set(roll, -heading, v.pitch, 'YXZ')).setPosition(x, yWorld, y);
    if (scale < 1) this.vehMatrix.scale(this.vehScale.setScalar(scale));
    this.vehicles.add(kind, this.vehMatrix, v.run, owner);
  }

  private carId(car: Car) {
    let n = this.carIds.get(car);
    if (!n) this.carIds.set(car, (n = this.nextCarId++));
    return n;
  }

  private explosion(x: number, yWorld: number, z: number) {
    this.audio.play('crash', this.nearness(x, z));
    for (let k = 0; k < 16; k++) {
      const fire = k < 7;
      const ox = (Math.random() - 0.5) * 0.5;
      const oz = (Math.random() - 0.5) * 0.5;
      this.smoke.emit(x + ox, yWorld + 0.12 + Math.random() * 0.2, z + oz, fire ? 0.5 : 0.8, fire ? 0xff8a2a : 0x2c2a29, fire ? 1.1 : 3.6, fire ? 0.9 : 0.5, fire);
    }
  }

  /** Redesenha o caminho do trem selecionado até o destino atual. */
  private refreshRoute() {
    const w = this.world;
    const t = this.orderable(this.selectedKey);
    if (!(t instanceof Train) || t.state === 'crashed' || t.inDepot || !t.goal) {
      this.routeOverlay.clear();
      return;
    }
    const segs = pathToGoal(w, t) ?? t.ahead;
    const hidden = (s?: Seg) => !s || s.layer === LAYER_TUNNEL || s.layer === LAYER_DEPOT;
    const pts: RoutePoint[] = [];
    segs.forEach((s) => {
      if (hidden(s)) {
        pts.push(null);
        return;
      }
      const curve = segCurve(w, s);
      const steps = curve.curved ? 8 : 2;
      for (let k = pts[pts.length - 1] ? 1 : 0; k <= steps; k++) {
        const u = k / steps;
        const q = curveAt(curve, u);
        // a borda do tile pertence ao vizinho: amostra a altura um pouco para dentro do trecho
        const [ix, iy] = segPoint(s, Math.min(0.98, Math.max(0.02, u)));
        pts.push({
          x: q.x,
          // logo acima do boleto (0,065): mais alto, a perspectiva joga a faixa para o lado do trilho
          y: bridgeVisualY(w, ix, iy, trackZ(w, s, u), s.layer === LAYER_BRIDGE) + 0.074,
          z: q.y,
        });
      }
    });
    this.routeOverlay.set(pts);
  }

  /**
   * Aponta o mapa de sombras para o que está na tela. Tamanho em degraus e centro preso à grade do mapa: andando com a câmera,
   * cada sombra cai sempre nos mesmos pontos e a borda não treme.
   */
  private aimShadow(dist: number) {
    const { shadow, target } = this.sun;
    shadow.intensity = 1 - THREE.MathUtils.smoothstep(dist, SHADOW_FADE[0], SHADOW_FADE[1]);
    // no instante entre o sol e a lua não há luz direta, nem sombra
    this.renderer.shadowMap.autoUpdate = shadow.intensity > 0 && this.sun.intensity > 0.01;
    if (!this.renderer.shadowMap.autoUpdate) return;
    const half = Math.min(82, 18 * 1.3 ** Math.ceil(Math.max(0, Math.log((dist * 1.15) / 18) / Math.log(1.3))));
    const cam = shadow.camera;
    if (cam.right !== half) {
      cam.left = cam.bottom = -half;
      cam.right = cam.top = half;
      cam.updateProjectionMatrix();
    }
    const dir = this.projTmp.set(...this.daylight.look.sunDir);
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().normalize().cross(right);
    const texel = (half * 2) / shadow.mapSize.x;
    const c = this.controls.target;
    target.position.copy(c);
    for (const axis of [right, up]) {
      const at = c.dot(axis);
      target.position.addScaledVector(axis, Math.round(at / texel) * texel - at);
    }
    this.sun.position.copy(target.position).add(dir);
  }

  /** Quão perto da câmera está um ponto do mapa, para o volume dos sons (1 = colado, 0 = longe demais). */
  private nearness(x: number, z: number) {
    return Math.max(0, 1 - this.earshot(x, z) / 58) ** 2;
  }

  /** Distância da câmera a um ponto do mapa. */
  private earshot(x: number, z: number) {
    const c = this.camera.position;
    return Math.hypot(x - c.x, c.y, z - c.z);
  }

  /** Conta ao som o que há por perto: o trem mais próximo, a cancela, a hora do dia. */
  private hear() {
    const w = this.world;
    const side = (x: number, z: number) => THREE.MathUtils.clamp(this.projTmp.set(x, 0, z).project(this.camera).x, -1, 1);
    let train: Parameters<GameAudio['update']>[0]['train'] = null;
    let horn: Parameters<GameAudio['whistle']>[0] | null = null;
    let loudest = 0;
    for (const t of this.trains) {
      let h = this.horns.get(t);
      if (!h) this.horns.set(t, (h = { leaving: false, crossing: -1 }));
      if (t.state === 'load') h.leaving = true;
      if (t.state === 'crashed' || t.state === 'broken' || t.inDepot) continue;
      const p = t.sampleAt(w, t.head - 0.12);
      // dentro do túnel chega abafado
      const aboard = this.rideKey === `t${t.id}`;
      const tunnel = p.layer === LAYER_TUNNEL;
      const near = aboard ? (this.rider.view === 'cab' ? 1 : 0.7) : this.nearness(p.x, p.y) * (tunnel ? 0.25 : 1);
      const kind = t.leadEngine?.smoke === 'steam' ? 'steam' : 'diesel';
      // buzina ao partir (só quando anda de fato: antes pode inverter ou esperar o sinal) e ao chegar numa passagem de nível
      if (t.speed > 0.05) {
        const crossing = crossingAhead(w, t);
        const call = h.leaving ? 'depart' : crossing >= 0 && crossing !== h.crossing ? 'crossing' : null;
        h.leaving = false;
        h.crossing = crossing;
        // ela se ouve de mais longe que o resto do trem
        const loud = aboard ? 0.8 : Math.max(0, 1 - this.earshot(p.x, p.y) / 85) ** 1.5 * (tunnel ? 0.35 : 1);
        if (call && loud > (horn?.near ?? 0)) horn = { call, kind, near: loud, pan: aboard ? 0 : side(p.x, p.y), voice: (t.id * 0.618) % 1 };
      }
      // a bordo só se ouve o próprio trem; de fora, o mais perto, e um parado só se não houver outro andando ali
      const heard = aboard ? Infinity : near * (t.speed > 0.05 ? 1 : 0.4);
      if (heard > loudest) {
        loudest = heard;
        train = { id: t.id, kind, near, speed: t.speed, work: t.work, pan: aboard ? 0 : side(p.x, p.y), aboard, tunnel };
      }
    }
    if (horn) this.audio.whistle(horn);
    let crossing = 0;
    for (const i of w.closedCrossings) crossing = Math.max(crossing, this.nearness((i % w.size) + 0.5, Math.floor(i / w.size) + 0.5));
    const paused = this.speed === 0;
    this.audio.update({
      night: this.daylight.look.night,
      hour: this.daylight.hour,
      dist: this.camera.position.distanceTo(this.controls.target),
      train: paused ? null : train,
      crossing: paused ? 0 : crossing,
    });
  }

  /** Põe cada modelo onde o veículo está e tira de cena os que não existem mais. */
  private syncVehicles(dt: number) {
    this.vehicles.begin(this.camera);
    const cam = this.camera.position;
    let n = 0;
    this.motion.each((id, b) => {
      if (!b.kind) return;
      n++;
      const far = id[0] === 'c' && (b.x - cam.x) ** 2 + cam.y ** 2 + (b.z - cam.z) ** 2 > CAR_VIEW_DIST ** 2;
      this.syncVehicle(id, b, b.hidden || far, dt);
    });
    this.vehicles.end();
    if (this.vehPoses.size !== n) for (const id of this.vehPoses.keys()) if (!this.motion.has(id)) this.vehPoses.delete(id);
  }

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);

    const real = (now - this.lastT) / 1000;
    const dt = Math.min(0.05, real);
    this.lastT = now;
    const simDt = dt * this.speed;
    this.elapsed += dt;

    // intervalo longo assim é aba escondida ou mapa novo, não lentidão
    if (real < 1) {
      this.fpsAcc += real;
      this.fpsFrames++;
    }
    if (this.fpsAcc >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAcc);
      if (this.graphicsPref === 'auto' && this.autoGraphics.sample(this.currentFps, this.fpsAcc)) this.applyGraphics();
      this.fpsAcc = 0;
      this.fpsFrames = 0;
    }

    const clock = this.session.advance(dt);
    this.look();
    this.motion.seek(clock);
    // só agora: o mundo pode ter sido trocado por uma cópia nova do servidor
    const w = this.world;

    this.drainRebuildQueue();
    if (this.labelsDue) {
      this.labelsDue = false;
      this.buildLabels();
    }

    this.syncVehicles(dt);
    const lifeDt = dt * Math.min(this.speed, 1.6);
    this.lifeClock += lifeDt;
    // manhã, tarde e noite duram um minuto de relógio cada, em qualquer velocidade; só a pausa segura o dia
    if (this.daylight.update(dt, !this.speed ? 0 : this.session.status ? this.daylight.untilShared : Math.min(real, 0.5))) this.applyLook();
    const { night } = this.daylight.look;
    this.cranes.update(w, this.trains, this.life, this.camera, dt * Math.min(this.speed, 2.5));
    this.life.update(w, this.camera, this.lifeClock, dt, night > 0.5);
    this.birds.update(this.speed ? dt : 0, this.camera, this.controls.target, night, this.terrain.sampleVisualY);
    for (const b of this.blocks.list) if (b.level! < 2) for (const s of b.scenery!.spinners) this.spinners.add(s, this.lifeClock);
    this.spinners.commit();

    this.signalTimer -= dt;
    if (this.signalTimer <= 0) {
      this.signalTimer = 0.2;
      const closed = closedSignals(w, this.trains);
      for (const b of this.blocks.list) b.network!.updateSignals(closed);
    }
    for (const b of this.blocks.list) b.network!.updateCrossings(w.closedCrossings, this.elapsed);

    const farFrom = (x: number, z: number) => Math.hypot(x - this.camera.position.x, this.camera.position.y, z - this.camera.position.z);
    this.smokeTimer -= simDt;
    if (this.smokeTimer <= 0 && simDt > 0) {
      this.smokeTimer = Math.max(0, this.smokeTimer + SMOKE_BEAT);
      const beat = this.smokeBeat++;
      for (const t of this.trains) {
        // o diesel solta uma nuvem por batida; o vapor e o resto, uma a cada duas
        const even = beat % 2 === 0;
        if (t.state === 'crashed') {
          if (!even) continue;
          const q = t.sampleAt(w, t.head - Math.random() * t.length);
          this.smoke.emit(q.x, bridgeVisualY(w, q.x, q.y, q.z, q.layer === LAYER_BRIDGE) + 0.25, q.y, 0.6, 0x2e2b2a, 3, 0.6);
          continue;
        }
        const swap = t.swapProgress;
        if (swap < 1) {
          // a locomotiva troca de ponta dentro de uma nuvem: primeiro onde some, depois onde aparece
          if (even && (swap < 0.3 || swap > 0.45)) {
            for (const p of t.poses(w).slice(0, t.swapped)) {
              if (p.layer === LAYER_TUNNEL || p.layer === LAYER_DEPOT) continue;
              const y = bridgeVisualY(w, p.x, p.y, p.z, p.layer === LAYER_BRIDGE);
              for (let k = 0; k < 5; k++) this.smoke.emit(p.x + (Math.random() - 0.5) * 0.4, y + 0.06 + Math.random() * 0.2, p.y + (Math.random() - 0.5) * 0.4, 0.5, 0xf4f4f0, 1.1, 0.3);
            }
          }
          continue;
        }
        const moving = t.state === 'run' && t.speed >= 0.05;
        const idle = !moving && !t.stopped && (t.state === 'run' || t.state === 'load');
        if (!moving && !idle) continue;
        for (const car of t.consist) {
          const { smoke } = CAR_SPECS[car.spec];
          if (!smoke) continue;
          // de onde o modelo está desenhado, e não de onde a simulação já o tem: num mundo compartilhado ela vai um pouco à frente
          const b = this.motion.at(`t${t.id}_${this.carId(car)}`);
          if (!b || b.hidden) continue;
          // de longe, menos nuvens e maiores
          const d = farFrom(b.x, b.z);
          const every = d < 70 ? 1 : d < 140 ? 2 : d < SMOKE_DIST ? 4 : 0;
          if (!every) continue;
          if (smoke === 'steam') {
            if (!moving || beat % Math.max(2, every)) continue;
            // puxando ela solta mais fumaça, e mais escura numa subida; no embalo, quase nada. A chaminé fica na ponta da frente
            const size = 0.44 * (0.7 + 0.4 * t.work + 0.35 * t.climb);
            this.smoke.emit(b.x + Math.cos(b.yaw) * 0.13, b.y - TRAIN_LIFT + 0.45, b.z + Math.sin(b.yaw) * 0.13, size, t.climb > 0.2 ? 0xc9c6bf : 0xf8f8f4, 2.3, 0.72);
          } else if (moving) {
            if ((beat + t.id) % every) continue;
            // saindo do lugar o motor engasga e solta a fumaça mais preta; freando, quase nada
            const kick = t.work === 1 ? Math.max(0, 1 - t.speed / t.maxSpeed) : 0;
            const effort = t.work < 0.2 ? 0.12 : Math.min(1, 0.34 + 0.44 * t.work + 0.3 * kick + 0.3 * t.climb);
            this.smoke.diesel(car.spec, b, effort, t.speed, every === 1 ? 1 : every === 2 ? 1.15 : 1.35);
            // depressa, uma nuvem por batida deixaria buracos no rastro
            if (every === 1 && t.speed > 1.4) this.smoke.diesel(car.spec, b, effort, t.speed, 1, (t.speed * SMOKE_BEAT) / 2);
          } else if ((beat + t.id) % (3 * every) === 0) this.smoke.diesel(car.spec, b, 0, 0);
        }
      }
    }
    // as fábricas não acompanham a velocidade do jogo: a 4× o céu viraria uma nuvem só
    this.chimneyTimer -= lifeDt;
    if (this.chimneyTimer <= 0 && lifeDt > 0) {
      this.chimneyTimer = 0.16;
      for (const b of this.blocks.list) {
        for (const ch of b.scenery!.chimneys) if (Math.random() < 0.65 && farFrom(ch.x, ch.z) < SMOKE_DIST) this.smoke.chimney(ch.x, ch.y, ch.z, ch.size, ch.color);
      }
    }

    const riding = !!this.rideKey || this.rideHome.leaving;
    if (riding) this.rideCamera(dt);

    // seguir veículo selecionado
    if (this.followKey) {
      const pos = this.vehiclePos(this.followKey);
      if (pos) {
        this.moveCameraTo(new THREE.Vector3(pos.x, pos.yWorld + 0.25, pos.y), Math.min(1, dt * 4));
        const offset = this.camera.position.clone().sub(this.controls.target);
        const d = offset.length();
        if (d > 19) {
          offset.setLength(d + (16 - d) * Math.min(1, dt * 3));
          this.camera.position.copy(this.controls.target).add(offset);
        }
      } else this.followKey = null;
    }

    if (!riding) this.touch.update(dt);
    if (this.touch.drawing && !riding) this.edgeScroll(dt);
    this.aimLens(riding ? 0 : dt, riding || this.photo);

    if (this.flyTarget) {
      this.moveCameraTo(this.flyTarget, 1 - Math.exp(-dt * 6));
      if (this.controls.target.distanceTo(this.flyTarget) < 0.05) this.flyTarget = null;
    }

    if (this.selectedKey) {
      this.routeTimer -= dt;
      if (this.routeTimer <= 0) {
        this.routeTimer = 0.5;
        this.refreshRoute();
      }
    }

    // teclado
    let fwd = 0;
    let right = 0;
    let turn = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) fwd += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) fwd -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) right += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) right -= 1;
    if (this.keys.has('q')) turn += 1;
    if (this.keys.has('e')) turn -= 1;
    const lean = Number(this.keys.has('down')) - Number(this.keys.has('up'));
    const zoom = Number(this.keys.has('out')) - Number(this.keys.has('in'));
    if (lean) this.touch.tilt(lean * 0.9 * dt);
    if (zoom) this.touch.zoom(Math.exp(zoom * 1.6 * dt));
    if (fwd || right || turn) {
      this.followKey = null;
      this.flyTarget = null;
      const distNow = this.camera.position.distanceTo(this.controls.target);
      const boost = this.keys.has('shift') ? 2.1 : 1;
      const moveSpeed = Math.max(10, distNow * 0.85) * boost * dt;
      if (fwd || right) {
        const dir = new THREE.Vector3();
        this.camera.getWorldDirection(dir);
        dir.y = 0;
        if (dir.lengthSq() > 1e-6) dir.normalize();
        const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
        const move = dir.multiplyScalar(fwd).addScaledVector(side, right);
        if (move.lengthSq() > 1e-6) {
          move.normalize().multiplyScalar(moveSpeed);
          this.controls.target.add(move);
          this.camera.position.add(move);
        }
      }
      if (turn) {
        const off = this.camera.position.clone().sub(this.controls.target);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * 1.45 * dt);
        this.camera.position.copy(this.controls.target).add(off);
      }
    }

    if (!riding) this.controls.update();

    const pad = 4;
    const cx = Math.max(-pad, Math.min(w.size + pad, this.controls.target.x));
    const cz = Math.max(-pad, Math.min(w.size + pad, this.controls.target.z));
    const cy = Math.max(-0.2, Math.min(8, this.controls.target.y));
    if (!riding && (cx !== this.controls.target.x || cz !== this.controls.target.z || cy !== this.controls.target.y)) {
      this.camera.position.x += cx - this.controls.target.x;
      this.camera.position.z += cz - this.controls.target.z;
      this.camera.position.y += cy - this.controls.target.y;
      this.controls.target.set(cx, cy, cz);
    }

    // de perto, um morro entre a câmera e o alvo não pode engolir a câmera
    const eye = this.camera.position;
    if (!riding && w.inside(Math.floor(eye.x), Math.floor(eye.z))) eye.y = Math.max(eye.y, w.surfaceZ(eye.x, eye.z) * ELEV + 0.32);

    // a câmera anda também com o mouse parado (teclado, giro que ainda desliza, veículo seguido): a marca acompanha
    if (this.pointerOver && !riding) {
      this.camera.updateMatrixWorld();
      if (!this.camera.matrixWorld.equals(this.aimedFrom)) this.aimCursor();
    }

    const p = this.daylight.look;
    const dist = this.camera.position.distanceTo(this.controls.target);
    const haze = p.fogDensity * Math.max(0.2, Math.min(1, FOG_REF_DIST / dist));
    this.fog.density = haze;
    WIND_TIME.value = this.elapsed;
    this.ground.update(w, this.terrain, this.camera, this.graphics.cover);
    this.terrain.water.update(this.elapsed, haze);
    this.smoke.update(dt, haze);
    this.sky.update(this.camera);
    const plain = riding || this.photo;
    this.clouds.update(dt, haze, this.relief && !plain ? 0 : this.tool !== 'pan' ? 0.3 : 1, this.controls.target, w.size);
    const heights = HEIGHT_TOOLS.includes(this.tool);
    const reach = heights ? THREE.MathUtils.clamp(dist * 0.55, 15, 50) : THREE.MathUtils.clamp(dist * 0.35, 8, 26);
    const at = this.tool === 'pan' ? null : this.hoverTile ?? (heights ? this.viewTile : null);
    updateRelief(dt, this.relief && !plain, at && { x: at.fx, y: at.fy, radius: reach, force: heights ? 1 : 0.5 }, (1 - p.night * 0.3) / p.exposure);
    this.routeOverlay.update(this.elapsed, dist);
    for (const b of this.blocks.list) this.updateDetail(b);
    this.far.update();
    for (const pool of Object.values(this.pools)) pool.flush();
    // em primeira pessoa se vê longe: a sombra cobre um pedaço maior do que a distância até o alvo pede
    this.aimShadow(riding ? Math.max(dist, 24) : dist);

    this.draw();
    this.hear();
    this.updateLabelsDOM(dt);

    this.uiTimer -= dt;
    if (this.uiTimer <= 0) {
      this.uiTimer = 0.2;
      if (this.speed > 0) this.arrivals.update(w, this.dayAcc, [...this.myTrains, ...this.myFleet].map((v) => ({ key: vehicleKey(v), v })));
      this.watchCare();
      const scout = this.tool === 'tunnel' && !this.hoverTile ? this.viewTile : null;
      if (scout && (scout.x !== this.scouted.x || scout.y !== this.scouted.y)) {
        this.scouted = { x: scout.x, y: scout.y };
        this.updatePreview();
      }
      this.refreshLoadTags();
      // o veículo passa e o estado dele muda com o mouse parado
      if (this.hoverTile && this.tool === 'pan' && !this.orderPick && !this.photo) this.cursorTag = this.inspectTag();
      this.emitUI();
    }
  };

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    const dom = this.renderer.domElement;
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    dom.removeEventListener('contextmenu', this.onContextMenu);
    dom.removeEventListener('pointermove', this.onPointerMove);
    dom.removeEventListener('pointerdown', this.onPointerDown);
    dom.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('pointercancel', this.onPointerCancel);
    dom.removeEventListener('pointerleave', this.onPointerLeave);
    this.touch.dispose();
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('dblclick', this.onDoubleClick);
    this.controls.dispose();
    this.unsubWorld?.();
    this.clearChunks();
    this.terrain?.dispose();
    this.far?.dispose();
    for (const p of Object.values(this.pools)) p.dispose();
    this.clouds.dispose();
    this.smoke.dispose();
    this.vehicles.dispose();
    this.audio.dispose();
    this.life.dispose();
    this.cranes.dispose();
    this.spinners.dispose();
    this.ground.dispose();
    this.tunnelInside.dispose();
    this.birds.dispose();
    this.sky.dispose();
    this.buildOverlay.dispose();
    this.routeOverlay.dispose();
    this.tex.dispose();
    this.pmrem.dispose();
    this.composer.dispose();
    this.clearLabelNodes();
    this.labelsLayer.remove();
    this.popupsLayer.remove();
    this.renderer.dispose();
    dom.remove();
  }
}
