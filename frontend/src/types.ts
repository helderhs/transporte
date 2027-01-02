import type { CargoId } from '@engine/economy/cargo';
import type { CarSpecId } from '@engine/sim/catalog';
import type { RoadCargo } from '@engine/sim/CompanyVehicle';
import type { CondCmp, CondVar, LoadMode, UnloadMode } from '@engine/sim/orders';
import type { SignalKind } from '@engine/rail/signalPlan';
import type { WorldSettings } from '@engine/game/settings';
import type { IndustryKind } from '@engine/world/industry';
import type { Book } from '@engine/world/company';
import type { WorldStatus } from './session/Session';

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

/** `auto` = o dia passa sozinho */
export type LightingMode = 'auto' | 'day' | 'golden' | 'night';

/** Abas da lista à direita. */
export type ListTab = 'fleet' | 'stations' | 'towns' | 'industries' | 'companies';

/** Diálogos no meio da tela; só o mapa, a oficina e as finanças deixam o jogo andando atrás. */
export type DialogId = 'menu' | 'help' | 'newmap' | 'map' | 'workshop' | 'ranking' | 'finances';

/** O que pode ser aberto e localizado no mapa. */
export type PlaceKind = 'station' | 'industry' | 'town' | 'railDepot' | 'depot';

/** Companhia dona de uma coisa que não é do jogador. */
export interface OwnerTag {
  name: string;
  color: string;
}

export interface PlaceRef {
  id: number;
  name: string;
}

export interface ToastItem {
  id: number;
  kind: 'info' | 'success' | 'error' | 'news';
  title: string;
  text?: string;
  /** onde aconteceu (o aviso ganha o botão "Ver") */
  at?: { x: number; y: number };
}

/** Um veículo da composição, para o desenho de perfil. */
export interface CarView {
  spec: CarSpecId | 'bus' | 'truck';
  cargo: CargoId | null;
  /** quanto da capacidade está ocupada (0–1) */
  fill: number;
  /** de costas (só aparece nas locomotivas) */
  flip?: boolean;
}

export interface CursorTagData {
  text: string;
  sub?: string;
  /** listas curtas de cargas, com a cor de cada uma */
  lines?: { label: string; items: { name: string; color: string }[] }[];
  kind: 'cost' | 'error' | 'info';
  /** a obra desenhada tem o que fazer: o botão Construir vale */
  go?: boolean;
  /** parte dela não dá: quanto custa o que ainda se consegue fazer */
  part?: number;
  /** o preço passa do que há em caixa */
  poor?: boolean;
  /** o que diz o botão que confirma a obra no toque, quando não é o de sempre da ferramenta */
  verb?: string;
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
  /** dias até o destino atual (0 = chegando); null = parado ou sem previsão */
  eta: number | null;
  /** quantas ordens tem */
  orders: number;
  cargoName: string;
  cargoColor: string;
  load: number;
  capacity: number;
  unit: string;
  /** o que rendeu, já sem o custo dele: desde a compra, nos últimos doze meses e neste */
  profit: number;
  year: number;
  month: number;
  stopped: boolean;
  /** há 20 minutos ou mais sem achar passagem (`STUCK_TIME`) */
  stuck: boolean;
  inDepot?: boolean;
  reliability: number;
  /** trem misto: quanto leva de cada carga (vazio = uma só, que já está nos campos acima) */
  mixed: { name: string; color: string; unit: string; load: number; capacity: number }[];
  /** da frente para trás */
  cars: CarView[];
}

export interface StationRowData {
  id: number;
  name: string;
  kind: 'rail' | 'bus' | 'truck';
  /** cores das cargas em movimento na estação */
  colors: string[];
  waiting: number;
  /** média das cargas (0–100) ou null se nenhum veículo passou ainda */
  rating: number | null;
}

export interface TownRowData {
  id: number;
  name: string;
  population: number;
  rating: number;
  ratingLabel: string;
}

export interface IndustryRowData {
  id: number;
  name: string;
  kind: IndustryKind;
  color: string;
  /** null = não produz, ou ainda sem um mês fechado */
  transportedPct: number | null;
  /** a produção está subindo (1), caindo (−1) ou parada */
  trend: number;
}

/** Uma companhia do mundo (a lista só existe quando ele é de vários jogadores). */
export interface CompanyRowData {
  id: number;
  name: string;
  color: string;
  me: boolean;
  /** tem alguém jogando com ela agora */
  online: boolean;
  /** a última vez que esteve no mundo (ms desde 1970); `null` = sem registro; sem o campo = quem olha não administra */
  seen?: number | null;
  trains: number;
  road: number;
}

/** As contas da companhia de quem joga nesta tela. */
export interface FinanceData {
  /** do mês mais antigo ao que corre */
  books: readonly Book[];
  /** quanto a frota renderia se fosse vendida hoje */
  fleet: number;
  /** o que custa por mês manter rodando os veículos que estão na rua agora */
  fixed: number;
  /**
   * por veículo: quanto do preço já devolveu (1 = se pagou), se ainda é cedo para julgar, o que gastou e se é de antes de o gasto ser
   * anotado (do que veio antes só se sabe o saldo)
   */
  vehicles: Record<string, { paid: number; fresh: boolean; costs: { month: number; year: number; total: number }; old: boolean }>;
}

/** Uma companhia no ranking do mundo. */
export interface RankingRowData extends CompanyRowData {
  stations: number;
  money: number;
  /** o caixa mais o valor de revenda da frota */
  worth: number;
  /** lucro de cada mês do último ano, do mais antigo ao que ainda corre */
  months: number[];
  /** a soma deles */
  profit: number;
}

/** Listas da aba aberta (as outras vêm vazias) e quantos itens cada aba tem. */
export interface DirectoryData {
  counts: Record<Exclude<ListTab, 'fleet'>, number>;
  stations: StationRowData[];
  towns: TownRowData[];
  industries: IndustryRowData[];
  companies: CompanyRowData[];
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
  /** de outra companhia: só para olhar */
  owner: OwnerTag | null;
  /** custo de cada dia rodando */
  running: number;
  model: string;
  /** veículos na composição (1 para ônibus/caminhão) */
  cars: number;
  maxKmh: number;
  breakdowns: number;
  /** dias até a próxima revisão (negativo = vencida) */
  serviceIn: number;
  lost: boolean;
  /** o que só o jogador resolve (a rota que não rende, a falta de onde fazer a revisão) e o que fazer */
  issues: string[];
  /** a oficina (trem) ou a garagem: já está lá, a caminho ou longe (null = não se aplica: trem acidentado) */
  shop: 'here' | 'going' | 'away' | null;
  orders: OrderRowData[];
  cur: number;
  /** esperando um clique no mapa para adicionar destino */
  picking: boolean;
  /** quantos outros veículos usam a mesma lista de ordens */
  shared: number;
  /** de quem dá para copiar as ordens; `route` = por onde elas passam */
  others: { key: string; name: string; route: string; shared: boolean }[];
  autofill: boolean;
  lateness: number;
  /** duração do ciclo em dias, quando o horário está completo */
  cycle: number | null;
}

/** Como vai a produção do que a indústria tira da terra (quantidades por mês). */
export interface GrowthData {
  /** o que muda no mês que vem se o atendimento continuar igual ao do último */
  change: number;
  now: number;
  normal: number;
  max: number;
  /** quantas vezes o normal: agora e no máximo */
  level: number;
  maxLevel: number;
  /** o que falta para crescer */
  tip: string | null;
}

/** De onde vem o serviço de uma carga numa estação: os pontos de cada parte e o que fazer para ganhar os que faltam. */
export interface ServiceData {
  station: string;
  /** agora e para onde está indo (%) */
  now: number;
  goal: number;
  /** `top` = não está cheio, mas é o máximo para o veículo que para aqui: nada a fazer */
  parts: { name: string; got: number; max: number; tip: string | null; top: boolean }[];
}

/** Os trabalhadores que o jogador levou a uma indústria e o que ganha com isso. */
export interface CrewData {
  people: number;
  /** quantos dão o bônus inteiro, e quantos passageiros por mês são precisos para isso */
  goal: number;
  passengers: number;
  /** quanto a mais (%) sai para ele: agora e no máximo */
  bonus: number;
  maxBonus: number;
}

export interface IndustryPanelData {
  id: number;
  name: string;
  kind: IndustryKind;
  /** o que sai daqui; `pct` = quanto foi levado embora (null enquanto nenhum mês fechou); `service` = o da melhor estação do jogador, se ele busca esta carga */
  makes: { id: CargoId; name: string; color: string; unit: string; amount: number; pct: number | null; growth: GrowthData | null; service: ServiceData | null }[];
  /** a que se refere `makes`: mês que fechou, previsão ou o mês em curso */
  period: 'last' | 'expected' | 'now';
  /** o que entra; `stock` = esperando para ser usado (null em quem só consome) */
  takes: { id: CargoId; name: string; color: string; unit: string; stock: number | null; got: number }[];
  /** "2 t de minério + 1 t de carvão → 2 t de aço" */
  recipes: string[];
  /** ingrediente que falta para usar o que já chegou */
  missing: string | null;
  /** `null` = esta indústria não recebe trabalhadores */
  crew: CrewData | null;
  stations: PlaceRef[];
}

export interface StationPanelData {
  id: number;
  name: string;
  owner: OwnerTag | null;
  kind: 'rail' | 'bus' | 'truck';
  radius: number;
  pop: number;
  industries: PlaceRef[];
  accepts: string[];
  /** veículos com ordem de parar aqui */
  vehicles: { key: string; name: string }[];
  cargo: {
    id: CargoId;
    name: string;
    color: string;
    waiting: number;
    unit: string;
    rating: number;
    /** `null` = nenhum veículo buscou esta carga ainda */
    service: ServiceData | null;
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
  /** quantas vezes mais rápido cresce pelo que recebe, e o que cada produto está somando (0 a 1 de `level`) */
  boost: number;
  supplies: { id: CargoId; name: string; color: string; level: number; gain: number }[];
  funded: number;
  built: number;
  stations: PlaceRef[];
}

export interface RailDepotPanelData {
  id: number;
  name: string;
  trains: {
    key: string;
    name: string;
    cars: CarView[];
    maxKmh: number;
    stopped: boolean;
  }[];
}

/** Oficina aberta: montando um trem novo ou mudando as peças de um que está no depósito. */
export interface WorkshopData {
  train: {
    key: string;
    name: string;
    cars: { spec: CarSpecId; cargo: CargoId | null; flip: boolean; /** quanto rende se for vendida agora */ value: number }[];
  } | null;
}

export interface DepotPanelData {
  id: number;
  name: string;
  busStops: number;
  truckStops: number;
  /** guardados aqui dentro; `value` = quanto se recebe vendendo, `cost` = quanto custa outro igual */
  parked: { key: string; name: string; type: RoadCargo; cars: CarView[]; orders: number; route: string; stopped: boolean; value: number; cost: number }[];
  /** um de cada rota que está na rua e dá para cumprir saindo daqui: serve de modelo para comprar outro igual */
  models: { key: string; name: string; type: RoadCargo; route: string; cost: number }[];
}

/** Legenda das alturas: até que nível vai e em qual está o mouse (dois, numa encosta). */
export interface ReliefScaleData {
  top: number;
  at: [number, number] | null;
}

export interface HoverTileData {
  title: string;
  sub?: string;
  altitude: number;
  slope: boolean;
  coords: string;
}

/** Andamento dos primeiros passos (a primeira linha de ônibus do jogador). */
export interface FirstSteps {
  openedVehicle: boolean;
  busStops: number;
  garages: number;
  buses: number;
  /** algum já saiu da garagem com a rota dele */
  running: boolean;
  earned: boolean;
}

export interface GameUIState {
  seed: number;
  day: number;
  money: number;
  /** `taken` = cores que as outras companhias já usam */
  company: { id: number; name: string; color: number; taken: readonly number[] };
  /** o mundo de vários jogadores (null = jogando sozinho) */
  world: WorldStatus | null;
  /** quem joga neste mundo (vazio = jogando sozinho) */
  people: { id: number; name: string; color: string }[];
  /** multiplicadores e limites deste mundo */
  rules: WorldSettings;
  /** pode pausar e mudar a velocidade */
  boss: boolean;
  speed: number;
  light: LightingMode;
  /** hora do dia (0 a 24), só da luz: não acompanha o calendário */
  hour: number;
  fps: number;
  trainCount: number;
  /** ônibus e caminhões da companhia (o trânsito das cidades não conta) */
  roadCount: number;
  tool: Tool;
  signalKind: SignalKind;
  /** de quantos em quantos quadros o arrasto põe um sinal */
  signalGap: number;
  /** o arrasto vale também para as vias ao lado */
  signalLanes: boolean;
  bridgeKind: 'rail' | 'road';
  stationMode: 'station' | 'waypoint';
  stationAxis: 0 | 1;
  roadStopKind: 'bus' | 'truck';
  terraMode: 'raise' | 'lower' | 'level';
  labels: boolean;
  /** vista das alturas no mapa inteiro */
  relief: boolean;
  reliefScale: ReliefScaleData | null;
  orbit: boolean;
  followKey: string | null;
  /** aba aberta na lista à direita */
  list: ListTab | null;
  directory: DirectoryData;
  vehicles: VehicleRowData[];
  vehicle: VehiclePanelData | null;
  station: StationPanelData | null;
  industry: IndustryPanelData | null;
  town: TownPanelData | null;
  railDepot: RailDepotPanelData | null;
  depot: DepotPanelData | null;
  hover: HoverTileData | null;
  cursorTag: CursorTagData | null;
  /** no toque: o dedo está desenhando uma obra */
  drawing: boolean;
  /** no toque: a obra desenhada espera a confirmação */
  pending: boolean;
  toasts: ToastItem[];
  photo: boolean;
  /** viajando com um veículo: na cabine ou por trás dele */
  ride: { key: string; view: 'cab' | 'chase' } | null;
  dialog: DialogId | null;
  /** só com o ranking aberto; fechado, vem vazio */
  ranking: RankingRowData[];
  /** lucro por mês, em média, no último ano (null = nada rodou ainda) */
  monthly: number | null;
  /** só com as finanças abertas */
  finances: FinanceData | null;
  workshop: WorkshopData | null;
  steps: FirstSteps;
}
