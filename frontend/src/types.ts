import type { CargoId } from '@engine/economy/cargo';
import type { TrainKind } from '@engine/sim/catalog';
import type { RoadCargo } from '@engine/sim/CompanyVehicle';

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
  x: number;
  y: number;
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
  carCount: number;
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
  station: StationPanelData | null;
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
