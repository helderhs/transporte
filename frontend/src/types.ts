import type { CargoId } from '@engine/economy/cargo';
import type { TrainKind } from '@engine/sim/catalog';
import type { RoadCargo } from '@engine/sim/CompanyVehicle';
import type { CondCmp, CondVar, LoadMode, UnloadMode } from '@engine/sim/orders';
import type { IndustryKind } from '@engine/world/types';

export type Tool =
  | 'pan'
  | 'rail'
  | 'signal'
  | 'bridge'
  | 'tunnel'
  | 'station'
  | 'raildepot'
  | 'road'
  | 'roadstop'
  | 'depot'
  | 'terraform'
  | 'demolish';

export type LightingMode = 'day' | 'golden' | 'night';

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error' | 'news';
  title: string;
  text?: string;
}

export interface CursorTagData {
  text: string;
  sub?: string;
  kind: 'cost' | 'error' | 'info';
}

export interface VehicleRowData {
  key: string;
  id: number;
  type: 'train' | 'bus' | 'truck';
  name: string;
  subtitle: string;
  status: string;
  /** cor do estado: normal, atenção, problema ou parado pelo jogador */
  tone: 'ok' | 'warn' | 'bad' | 'idle';
  speedKmh: number;
  cargoName: string;
  cargoColor: string;
  load: number;
  capacity: number;
  unit: string;
  profit: number;
  stopped: boolean;
  inDepot?: boolean;
  reliability: number;
}

export interface OrderRowData {
  kind: 'station' | 'depot' | 'waypoint' | 'jump';
  name: string;
  /** destino demolido */
  missing: boolean;
  target: number;
  load: LoadMode;
  unload: UnloadMode;
  via: boolean;
  wait?: number;
  travel?: number;
  cond?: CondVar;
  cmp?: CondCmp;
  value?: number;
}

/** Janela do veículo selecionado: estado, desempenho e ordens. */
export interface VehiclePanelData {
  row: VehicleRowData;
  model: string;
  /** veículos na composição (1 para ônibus/caminhão) */
  cars: number;
  maxKmh: number;
  breakdowns: number;
  /** dias até a próxima revisão (negativo = vencida) */
  serviceIn: number;
  lost: boolean;
  orders: OrderRowData[];
  cur: number;
  /** esperando um clique no mapa para adicionar destino */
  picking: boolean;
  /** quantos outros veículos usam a mesma lista de ordens */
  shared: number;
  others: { key: string; name: string; shared: boolean }[];
  autofill: boolean;
  lateness: number;
  /** duração do ciclo em dias, quando o horário está completo */
  cycle: number | null;
}

export interface IndustryPanelData {
  id: number;
  name: string;
  kind: IndustryKind;
  produces: string | null;
  producesColor: string;
  accepts: string[];
  /** mês anterior */
  lastProduced: number;
  transportedPct: number;
  /** insumo aguardando processamento */
  stock: number;
  delivered: number;
  stations: string[];
}

export interface StationPanelData {
  id: number;
  name: string;
  kind: 'rail' | 'bus' | 'truck';
  radius: number;
  pop: number;
  industries: string[];
  accepts: string[];
  cargo: {
    id: CargoId;
    name: string;
    color: string;
    waiting: number;
    unit: string;
    rating: number;
    enabled: boolean;
  }[];
}

export interface TownPanelData {
  id: number;
  name: string;
  population: number;
  houses: number;
  rating: number;
  ratingLabel: string;
  served: number;
  growEvery: number;
  funded: number;
  built: number;
  stations: string[];
}

export interface RailDepotPanelData {
  id: number;
  name: string;
  trains: {
    key: string;
    name: string;
    cars: number;
    maxKmh: number;
    stopped: boolean;
    inDepot: boolean;
  }[];
}

export interface DepotPanelData {
  id: number;
  name: string;
  busStops: string[];
  truckStops: string[];
}

export interface HoverTileData {
  title: string;
  sub?: string;
  altitude: number;
  slope: boolean;
  coords: string;
}

export interface GameUIState {
  seed: number;
  day: number;
  money: number;
  speed: number;
  light: LightingMode;
  fps: number;
  trainCount: number;
  /** ônibus e caminhões da companhia (o trânsito das cidades não conta) */
  roadCount: number;
  tool: Tool;
  signalType: number;
  bridgeKind: 'rail' | 'road';
  stationMode: 'station' | 'waypoint';
  stationAxis: 0 | 1;
  roadStopKind: 'bus' | 'truck';
  terraMode: 'raise' | 'lower' | 'level';
  labels: boolean;
  orbit: boolean;
  followKey: string | null;
  vehiclesOpen: boolean;
  vehicles: VehicleRowData[];
  vehicle: VehiclePanelData | null;
  station: StationPanelData | null;
  industry: IndustryPanelData | null;
  town: TownPanelData | null;
  railDepot: RailDepotPanelData | null;
  depot: DepotPanelData | null;
  hover: HoverTileData | null;
  cursorTag: CursorTagData | null;
  toasts: ToastItem[];
  showHelp: boolean;
}

export type BuyTrainPresetFn = (depotId: number, kind: TrainKind) => void;
export type BuyRoadFn = (depotId: number, cargo: RoadCargo) => void;
