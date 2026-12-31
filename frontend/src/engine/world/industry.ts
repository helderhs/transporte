import type { CargoCount, CargoId } from '../economy/cargo';
import type { WorldSettings } from '../game/settings';

export type IndustryKind =
  | 'coal'
  | 'power'
  | 'farm'
  | 'factory'
  | 'forest'
  | 'sawmill'
  | 'iron'
  | 'steel'
  | 'meat'
  | 'oil'
  | 'refinery'
  | 'cane'
  | 'distillery'
  | 'quarry'
  | 'cement'
  | 'coffee'
  | 'roastery';

/** O que saiu da indústria neste mês e no anterior, por carga: feito e levado embora. */
export interface IndustryOutput {
  made: number;
  moved: number;
  lastMade: number;
  lastMoved: number;
  /** quantas vezes o normal ela tira da terra (ver `nextLevel`) */
  level: number;
}

/** Parte levada no mês (%) a partir da qual a produção cresce, e abaixo da qual ela volta aos poucos ao normal. */
export const GROW_AT = 60;
export const SHRINK_BELOW = 40;
/** quanto do normal ela ganha ou perde num mês: umas 3 horas de jogo para dobrar (o mês tem 1 minuto) */
const LEVEL_STEP = 0.005;

/** Quanto foi levado no último mês fechado, de 0 a 100 (`null` = nada foi feito). */
export function movedPct(out: IndustryOutput[]) {
  const made = out.reduce((n, o) => n + o.lastMade, 0);
  return made > 0 ? Math.min(100, Math.round((out.reduce((n, o) => n + o.lastMoved, 0) / made) * 100)) : null;
}

/** O nível do mês seguinte, como no OpenTTD: a bem atendida cresce, a abandonada volta ao normal e as do meio ficam como estão. */
export function nextLevel({ industryGrowth, industryMax }: Pick<WorldSettings, 'industryGrowth' | 'industryMax'>, o: IndustryOutput) {
  const pct = movedPct([o]);
  if (pct === null) return o.level;
  // quem administra baixou o teto: a produção desce até ele, também aos poucos
  if (o.level > industryMax) return Math.max(industryMax, o.level - LEVEL_STEP);
  if (pct >= GROW_AT) return Math.min(industryMax, o.level + LEVEL_STEP * industryGrowth);
  return pct < SHRINK_BELOW ? Math.max(1, o.level - LEVEL_STEP) : o.level;
}

/** Parte dos trabalhadores que continua de uma rodada de produção (3 dias) para a outra: chegando N por mês, ficam N. */
export const CREW_STAYS = 0.9;

/** Esta indústria recebe trabalhadores? As que tiram algo da terra e as marcadas com `hires`, se o mundo dá bônus por eles. */
export const hiresWorkers = (kind: IndustryKind, s: Pick<WorldSettings, 'workerBonus' | 'workers'>) => !!(INDUSTRY[kind].digs || INDUSTRY[kind].hires) && s.workerBonus > 0 && s.workers > 0;

/** Quanto a mais sai para a companhia que tem `people` trabalhadores ali (0,5 = mais 50%). */
export const crewBonus = (s: Pick<WorldSettings, 'workerBonus' | 'workerGoal'>, people = 0) => (Math.min(1, people / s.workerGoal) * s.workerBonus) / 100;

export interface Industry {
  id: number;
  kind: IndustryKind;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  out?: Partial<Record<CargoId, IndustryOutput>>;
  /** ingredientes esperando para virar produto */
  stock?: CargoCount;
  /** tudo o que já recebeu */
  got?: CargoCount;
  /** os trabalhadores que cada companhia trouxe e ainda estão ali (ver `crewBonus`) */
  crew?: Record<number, number>;
}

/** Junta `needs` e entrega `gives` de `makes`. */
export interface Recipe {
  needs: CargoCount;
  makes: CargoId;
  gives: number;
}

export interface IndustrySpec {
  name: string;
  /** produz sozinha, por mês */
  digs?: CargoCount;
  /** transforma o que recebe. Uma receita com dois ingredientes precisa dos dois; duas receitas são alternativas */
  recipes?: Recipe[];
  /** só consome */
  burns?: CargoId[];
  /** transforma, mas também recebe trabalhadores: com eles, a mesma matéria-prima rende mais (quem tira da terra sempre recebe) */
  hires?: true;
  /** quantas num mapa de 416 × 416 */
  count: number;
  /** nasce a uma distância boa de alguma destas */
  near?: IndustryKind;
  /** tiles em linhas [dy][dx]; cada chave é desenhada em `scene/industries.ts` */
  layout: string[][];
  /** cor do pátio no terreno e no minimapa. `pad` = placa sólida sob os tiles (sem ela, fica no chão do mapa) */
  yard: number;
  map: number;
  pad?: number;
  /** chão padrão e os tiles que fogem dele */
  soil: 'grass' | 'dirt' | 'paved';
  dirt?: string[];
}

export const INDUSTRY: Record<IndustryKind, IndustrySpec> = {
  coal: {
    name: 'Mina de Carvão',
    digs: { coal: 180 },
    count: 7,
    layout: [
      ['coal_tower', 'coal_building', 'coal_heap'],
      ['coal_heap', 'coal_shed', 'coal_yard'],
      ['coal_yard', 'coal_heap', 'coal_yard'],
    ],
    yard: 0x7d7062,
    map: 0x38332f,
    pad: 0x5e564e,
    soil: 'dirt',
  },
  power: {
    name: 'Usina Elétrica',
    burns: ['coal'],
    count: 4,
    near: 'coal',
    layout: [
      ['power_chimney', 'power_hall', 'power_cooling'],
      ['power_transformer', 'power_hall', 'power_yard'],
    ],
    yard: 0x9f998a,
    map: 0xf0cf5c,
    pad: 0x8a847b,
    soil: 'paved',
  },
  farm: {
    name: 'Fazenda',
    digs: { grain: 110, cattle: 70 },
    count: 8,
    layout: [
      ['farm_house', 'farm_barn', 'farm_pasture'],
      ['farm_silo', 'farm_yard', 'farm_pasture'],
    ],
    yard: 0xa8946c,
    map: 0xb98448,
    pad: 0x9c8b68,
    soil: 'grass',
    dirt: ['farm_yard'],
  },
  factory: {
    name: 'Fábrica',
    recipes: [
      { needs: { grain: 1 }, makes: 'goods', gives: 0.9 },
      { needs: { steel: 1 }, makes: 'goods', gives: 1.3 },
    ],
    count: 3,
    near: 'farm',
    layout: [
      ['factory_hall', 'factory_chimney', 'factory_store'],
      ['factory_yard', 'factory_hall', 'factory_office'],
    ],
    yard: 0x9f998a,
    map: 0xb9584a,
    pad: 0x8a847b,
    soil: 'paved',
  },
  forest: {
    name: 'Floresta',
    digs: { wood: 140 },
    count: 6,
    layout: [
      ['forest_trees', 'forest_trees', 'forest_cut', 'forest_trees'],
      ['forest_trees', 'forest_camp', 'forest_logs', 'forest_cut'],
      ['forest_cut', 'forest_young', 'forest_young', 'forest_trees'],
      ['forest_trees', 'forest_trees', 'forest_young', 'forest_trees'],
    ],
    yard: 0x5f7d45,
    map: 0x24502f,
    soil: 'grass',
    dirt: ['forest_camp', 'forest_logs'],
  },
  sawmill: {
    name: 'Madeireira',
    recipes: [{ needs: { wood: 1 }, makes: 'goods', gives: 0.8 }],
    count: 3,
    near: 'forest',
    layout: [
      ['sawmill_logs', 'sawmill_hall', 'sawmill_boiler'],
      ['sawmill_yard', 'sawmill_planks', 'sawmill_office'],
    ],
    yard: 0xa98f66,
    map: 0xdcae6a,
    pad: 0xa8906a,
    soil: 'dirt',
  },
  iron: {
    name: 'Mina de Ferro',
    digs: { iron: 170 },
    count: 5,
    layout: [
      ['iron_face', 'iron_face', 'iron_digger'],
      ['iron_heap', 'iron_crusher', 'iron_heap'],
      ['iron_yard', 'iron_heap', 'iron_office'],
    ],
    yard: 0x9a6248,
    map: 0x9c4a2e,
    pad: 0x8f5a43,
    soil: 'dirt',
  },
  steel: {
    name: 'Siderúrgica',
    recipes: [{ needs: { iron: 2, coal: 1 }, makes: 'steel', gives: 2 }],
    count: 3,
    near: 'iron',
    layout: [
      ['steel_stoves', 'steel_furnace', 'steel_ore', 'steel_coal'],
      ['steel_chimney', 'steel_mill', 'steel_mill', 'steel_yard'],
    ],
    yard: 0x8a8078,
    map: 0x5b6f86,
    pad: 0x7c746c,
    soil: 'paved',
  },
  meat: {
    name: 'Frigorífico',
    recipes: [{ needs: { cattle: 1 }, makes: 'food', gives: 1 }],
    count: 3,
    near: 'farm',
    layout: [
      ['meat_pen', 'meat_hall', 'meat_tower'],
      ['meat_pen', 'meat_dock', 'meat_office'],
    ],
    yard: 0xa7a294,
    map: 0xe8e6e0,
    pad: 0xa09a8c,
    soil: 'paved',
    dirt: ['meat_pen'],
  },
  oil: {
    name: 'Poço de Petróleo',
    digs: { oil: 160 },
    count: 5,
    layout: [
      ['oil_pump', 'oil_derrick', 'oil_tank'],
      ['oil_tank', 'oil_pump', 'oil_pump'],
    ],
    yard: 0x8a7a62,
    map: 0x2a2530,
    pad: 0x7f7159,
    soil: 'dirt',
  },
  refinery: {
    name: 'Refinaria',
    recipes: [{ needs: { oil: 1 }, makes: 'fuel', gives: 0.85 }],
    hires: true,
    count: 3,
    near: 'oil',
    layout: [
      ['refinery_columns', 'refinery_pipes', 'refinery_columns', 'refinery_flare'],
      ['refinery_tanks', 'refinery_tanks', 'refinery_pipes', 'refinery_office'],
    ],
    yard: 0x9a948a,
    map: 0xc8ccd2,
    pad: 0x8d877d,
    soil: 'paved',
  },
  cane: {
    name: 'Canavial',
    digs: { cane: 170 },
    count: 5,
    layout: [
      ['cane_field', 'cane_field', 'cane_field', 'cane_field'],
      ['cane_field', 'cane_shed', 'cane_cut', 'cane_field'],
      ['cane_field', 'cane_field', 'cane_cut', 'cane_field'],
    ],
    yard: 0x93934c,
    map: 0xa9c653,
    soil: 'grass',
    dirt: ['cane_cut', 'cane_shed'],
  },
  distillery: {
    name: 'Usina de Álcool',
    recipes: [{ needs: { cane: 1 }, makes: 'fuel', gives: 0.7 }],
    count: 3,
    near: 'cane',
    layout: [
      ['distillery_cane', 'distillery_hall', 'distillery_chimney'],
      ['distillery_bagasse', 'distillery_still', 'distillery_tanks'],
    ],
    yard: 0xa89a76,
    map: 0x7fae4a,
    pad: 0x9d8f6e,
    soil: 'dirt',
  },
  quarry: {
    name: 'Pedreira',
    digs: { stone: 180 },
    count: 5,
    layout: [
      ['quarry_face', 'quarry_face', 'quarry_digger'],
      ['quarry_heap', 'quarry_crusher', 'quarry_heap'],
      ['quarry_blocks', 'quarry_heap', 'quarry_blocks'],
    ],
    yard: 0xaaa595,
    map: 0xb3aea2,
    pad: 0xa19b8c,
    soil: 'dirt',
  },
  cement: {
    name: 'Fábrica de Cimento',
    recipes: [{ needs: { stone: 1 }, makes: 'cement', gives: 0.9 }],
    count: 3,
    near: 'quarry',
    layout: [
      ['cement_silos', 'cement_tower', 'cement_heap'],
      ['cement_dock', 'cement_kiln', 'cement_kiln_end'],
    ],
    yard: 0xb4b0a6,
    map: 0x8fb6ba,
    pad: 0xa9a59b,
    soil: 'paved',
  },
  coffee: {
    name: 'Cafezal',
    digs: { coffee: 150 },
    count: 5,
    layout: [
      ['coffee_field', 'coffee_field', 'coffee_field', 'coffee_field'],
      ['coffee_field', 'coffee_house', 'coffee_patio', 'coffee_field'],
      ['coffee_field', 'coffee_store', 'coffee_field', 'coffee_field'],
    ],
    yard: 0x8f6a47,
    map: 0x3f6b35,
    soil: 'grass',
    dirt: ['coffee_patio', 'coffee_store'],
  },
  roastery: {
    name: 'Torrefação',
    recipes: [{ needs: { coffee: 1 }, makes: 'roast', gives: 0.85 }],
    count: 3,
    near: 'coffee',
    layout: [
      ['roastery_silos', 'roastery_hall', 'roastery_chimney'],
      ['roastery_sacks', 'roastery_store', 'roastery_office'],
    ],
    yard: 0xa39886,
    map: 0x8a5432,
    pad: 0x968b7a,
    soil: 'paved',
  },
};

export const INDUSTRY_KINDS = Object.keys(INDUSTRY) as IndustryKind[];

export const INDUSTRY_TILE_KEYS: string[] = Array.from(new Set(INDUSTRY_KINDS.flatMap((k) => INDUSTRY[k].layout.flat())));

const uniq = (ids: CargoId[]) => [...new Set(ids)];
const both = (f: (s: IndustrySpec) => CargoId[]) => Object.fromEntries(INDUSTRY_KINDS.map((k) => [k, uniq(f(INDUSTRY[k]))])) as Record<IndustryKind, CargoId[]>;

/** Cargas que cada indústria entrega e recebe. */
export const INDUSTRY_PRODUCES = both((s) => [...(Object.keys(s.digs ?? {}) as CargoId[]), ...(s.recipes ?? []).map((r) => r.makes)]);
export const INDUSTRY_ACCEPTS = both((s) => [...(s.burns ?? []), ...(s.recipes ?? []).flatMap((r) => Object.keys(r.needs) as CargoId[])]);

/** Tudo o que se pode deixar numa indústria deste mundo: os ingredientes e, nas que os recebem, os trabalhadores. */
export const takesOf = (kind: IndustryKind, s: WorldSettings): CargoId[] => [...INDUSTRY_ACCEPTS[kind], ...(hiresWorkers(kind, s) ? (['pax'] as const) : [])];
