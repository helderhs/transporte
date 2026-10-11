import { create } from 'zustand';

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
export type GameSpeed = 0 | 1 | 2 | 4;
export type TrainKindUI = 'passenger' | 'mail' | 'coal' | 'grain' | 'goods';
export type RoadCargoUI = 'bus' | 'truck';
export type RoadVehicleUI = 'bus' | 'coal' | 'grain' | 'goods';

export interface StationCargoInfo {
  id: string;
  name: string;
  color: string;
  waiting: number;
  unit: string;
  rating: number;
  enabled: boolean;
}

export interface StationInfo {
  id: number;
  name: string;
  kind: 'rail' | 'bus' | 'truck';
  cargo: StationCargoInfo[];
  accepts: string[];
  supplies: string[];
  pop: number;
  industries: string[];
  radius: number;
}

export interface HoverInfo {
  x: number;
  y: number;
  title: string;
  subtitle?: string;
  lines: { label: string; value: string }[];
}

export interface VehicleInfo {
  id: number;
  type: 'train' | 'bus' | 'truck';
  name: string;
  subtitle: string;
  speedKmh: number;
  status: string;
  profit: number;
  depotId?: number;
  cargoName: string;
  cargoColor: string;
  load: number;
  capacity: number;
  unit: string;
  fullLoad?: boolean;
  orders?: number;
  stopped?: boolean;
  inDepot?: boolean;
  /** confiabilidade 0–100 (trens) */
  reliability?: number;
  breakdowns?: number;
  /** dias até a próxima revisão */
  serviceIn?: number;
  crashed?: boolean;
}

export type LoadModeUI = 'normal' | 'full' | 'none';
export type UnloadModeUI = 'normal' | 'unload' | 'none';

export type CondVarUI = 'always' | 'load' | 'reliability' | 'service';

export interface OrderInfo {
  kind: 'station' | 'depot' | 'waypoint' | 'jump';
  target: number;
  name: string;
  load: LoadModeUI;
  unload: UnloadModeUI;
  /** o destino foi demolido */
  missing: boolean;
  via: boolean;
  /** horário (dias) */
  wait?: number;
  travel?: number;
  cond?: CondVarUI;
  cmp?: 'lt' | 'ge';
  value?: number;
}

/** Janela de ordens de um veículo (trem ou rodoviário). */
export interface OrdersInfo {
  /** "t3" (trem) ou "r5" (rodoviário) */
  key: string;
  vehicle: 'train' | 'bus' | 'truck';
  name: string;
  cargoName: string;
  cargoColor: string;
  cur: number;
  items: OrderInfo[];
  picking: boolean;
  status: string;
  lost: boolean;
  /** quantos outros veículos compartilham estas ordens */
  shared: number;
  /** veículos do mesmo tipo (para copiar/compartilhar) */
  others: { key: string; name: string; shared: boolean }[];
  autofill: boolean;
  /** dias de atraso (negativo = adiantado) */
  lateness: number;
  /** duração do ciclo pelo horário (dias), se todas as viagens têm tempo */
  cycle: number | null;
}

export interface CarInfo {
  spec: string;
  name: string;
  type: 'engine' | 'wagon';
  sprite: string;
  cargo: string | null;
  cargoName: string | null;
  cargoColor: string | null;
  capacity: number;
  /** cargas possíveis para reforma */
  refits: { cargo: string; name: string; capacity: number }[];
  value: number;
}

/** Composição de um trem (janela do depósito). */
export interface ConsistInfo {
  key: string;
  id: number;
  name: string;
  stopped: boolean;
  cars: CarInfo[];
  maxSpeedKmh: number;
  power: number;
  weight: number;
  capacity: { cargo: string; name: string; color: string; amount: number; unit: string }[];
  value: number;
}

export interface RailDepotInfo {
  id: number;
  name: string;
  /** trens parados lá dentro */
  inside: number[];
  trains: ConsistInfo[];
}

/** Janela da cidade. */
export interface TownInfo {
  id: number;
  name: string;
  population: number;
  houses: number;
  radius: number;
  rating: number;
  ratingLabel: string;
  served: number;
  /** dias entre construções */
  growEvery: number;
  funded: number;
  built: number;
  stations: string[];
  canAct: boolean;
}

export interface DepotInfo {
  id: number;
  name: string;
  bus: string[];
  truck: string[];
}
export interface Toast {
  id: number;
  kind: 'error' | 'info' | 'success' | 'news';
  title: string;
  text?: string;
}

export interface CursorTag {
  x: number;
  y: number;
  text: string;
  sub?: string;
  kind: 'cost' | 'error' | 'info';
}

export interface UIState {
  loading: string | null;
  tool: Tool;
  speed: GameSpeed;
  money: number;
  day: number;
  hover: HoverInfo | null;
  vehicles: VehicleInfo[];
  toasts: Toast[];
  cursorTag: CursorTag | null;
  stationAxis: 0 | 1;
  /** ferramenta de terreno */
  terraMode: 'raise' | 'lower' | 'level';
  /** ferramenta de ponte: ferroviária ou rodoviária */
  bridgeKind: 'rail' | 'road';
  /** ferramenta de estação: plataforma ou ponto de passagem */
  stationMode: 'station' | 'waypoint';
  /** tipo de sinal da ferramenta (0 bloco, 1 entrada, 2 saída, 3 combo, 4 caminho) */
  signalType: number;
  roadStopKind: RoadCargoUI;
  depot: DepotInfo | null;
  station: StationInfo | null;
  orders: OrdersInfo | null;
  railDepot: RailDepotInfo | null;
  town: TownInfo | null;
  /** trem selecionado na janela do depósito */
  depotSel: string | null;
  followId: string | null;
  /** janela de veículos aberta */
  vehiclesOpen: boolean;
  /** veículo em destaque na janela de veículos (clicado no mapa) */
  selectedVehicle: string | null;
  zoom: number;
  minimapRev: number;
  showHelp: boolean;
}

export const useGame = create<UIState>(() => ({
  loading: 'Iniciando…',
  tool: 'pan',
  speed: 1,
  money: 0,
  day: 0,
  hover: null,
  vehicles: [],
  toasts: [],
  cursorTag: null,
  stationAxis: 0,
  stationMode: 'station',
  bridgeKind: 'rail',
  terraMode: 'raise',
  signalType: 0,
  roadStopKind: 'bus',
  depot: null,
  station: null,
  orders: null,
  railDepot: null,
  town: null,
  depotSel: null,
  followId: null,
  vehiclesOpen: true,
  selectedVehicle: null,
  zoom: 1,
  minimapRev: 0,
  showHelp: false,
}));

let toastId = 1;
export function pushToast(t: Omit<Toast, 'id'>, ms = 4200) {
  const id = toastId++;
  useGame.setState((s) => ({ toasts: [...s.toasts.slice(-3), { ...t, id }] }));
  setTimeout(() => useGame.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), ms);
}
