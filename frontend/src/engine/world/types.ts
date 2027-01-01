import type { CargoCount } from '../economy/cargo';
export const Terrain = {
  Grass: 0,
  Rough: 1,
  Water: 2,
  Field: 3,
  Dirt: 4,
  Paved: 5,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

export const Obj = {
  None: 0,
  Trees: 1,
  House: 2,
  Industry: 3,
  Station: 4,
  /** ponto de ônibus / terminal de caminhão (sobre a rua, passagem direta) */
  RoadStop: 5,
  /** garagem de veículos rodoviários */
  Depot: 6,
  /** boca de túnel ferroviário (objData = id do túnel) */
  Tunnel: 7,
  /** cabeceira de ponte ferroviária (objData = id da ponte) */
  BridgeHead: 8,
  /** depósito ferroviário (objData = id em world.railDepots) */
  RailDepot: 9,
  /** ponto de passagem ferroviário — waypoint (objData = id em world.waypoints) */
  Waypoint: 10,
} as const;

/** Ponto de passagem: marco na linha usado nas ordens ("passar por"). */
export interface Waypoint {
  id: number;
  name: string;
  x: number;
  y: number;
  axis: number;
  removed?: boolean;
}

/** Depósito ferroviário: compra de trens e manutenção. `dir` = borda do portão. */
export interface RailDepot {
  id: number;
  name: string;
  x: number;
  y: number;
  dir: number;
  removed?: boolean;
}

/** Túnel: de (x0,y0) até (x1,y1) seguindo `dir`; trilho no nível `h`. */
export interface Tunnel {
  id: number;
  /** companhia dona */
  owner: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dir: number;
  h: number;
  removed?: boolean;
}

/** Ponte: o tabuleiro fica no nível base + 1; cada cabeceira sai reta nele ou sobe até ele do nível `base`. */
export interface Bridge {
  id: number;
  /** companhia dona */
  owner: number;
  /** ferroviária (padrão) ou rodoviária */
  kind?: 'rail' | 'road';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dir: number;
  base: number;
  removed?: boolean;
}
export type Obj = (typeof Obj)[keyof typeof Obj];

/**
 * Bordas de um tile. Tile (x, y) em tela é um losango com cantos N (topo), E, S, W.
 *  NE = borda superior-direita (vizinho y-1)
 *  SE = borda inferior-direita (vizinho x+1)
 *  SW = borda inferior-esquerda (vizinho y+1)
 *  NW = borda superior-esquerda (vizinho x-1)
 * Mover "pela borda e" é mover na direção e.
 */
export const NE = 0;
export const SE = 1;
export const SW = 2;
export const NW = 3;
export const EDGE_DX = [0, 1, 0, -1] as const;
export const EDGE_DY = [-1, 0, 1, 0] as const;
/** Ponto médio de cada borda em coordenadas locais (u, v) do tile. */
export const EDGE_MID: readonly (readonly [number, number])[] = [
  [0.5, 0],
  [1, 0.5],
  [0.5, 1],
  [0, 0.5],
];
export const opposite = (e: number) => (e + 2) & 3;

/** Cantos: 0 = N, 1 = E, 2 = S, 3 = W. Deslocamento do vizinho diagonal. */
export const CORNER_DX = [-1, 1, 1, -1] as const;
export const CORNER_DY = [-1, -1, 1, 1] as const;

export interface Town {
  id: number;
  name: string;
  x: number;
  y: number;
  radius: number;
  population: number;
  /** produtos entregues neste mês e no anterior (aceleram o crescimento) */
  got?: CargoCount;
  gotLast?: CargoCount;
}

export type StationKind = 'rail' | 'bus' | 'truck';

export interface Depot {
  id: number;
  name: string;
  x: number;
  y: number;
  /** borda por onde os veículos entram/saem */
  dir: number;
  /** companhia dona: a rua é de todos, a garagem não */
  owner: number;
  removed?: boolean;
}

/** Carga de um tipo numa estação (como os "goods entries" do OpenTTD). */
export interface StationCargo {
  waiting: number;
  /** 0..255 — quanto da produção próxima vai para esta estação */
  rating: number;
  /** dia da última vez que um veículo tentou carregar este tipo aqui */
  lastVisit: number;
  /** só recebe carga depois que um veículo capaz passou por aqui */
  enabled: boolean;
  /** maior velocidade (km/h) de um veículo que carregou aqui recentemente */
  lastSpeed: number;
  frac: number;
  /** confiabilidade (%) do último veículo que passou aqui */
  lastCare: number;
}

/** Área de captação de uma estação. */
export interface Catchment {
  radius: number;
  /** população das casas dentro da área */
  pop: number;
  industries: number[];
  accepts: string[];
  supplies: string[];
}

export interface Station {
  id: number;
  /** companhia dona: mesmo no meio da rua, que é de todos, o ponto é de quem construiu */
  owner: number;
  kind: StationKind;
  name: string;
  townId: number;
  axis: number;
  cargo?: Record<string, StationCargo>;
  catch?: Catchment;
  tiles: { x: number; y: number }[];
  removed?: boolean;
}

export const CROP_NAMES = ['Terra arada', 'Trigo', 'Hortaliças', 'Milho'];
