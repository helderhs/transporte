import type { Rng } from '../core/rng';
import type { CargoCount, CargoId } from '../economy/cargo';
import { CHURCH_ID, HOUSES, PARK_ID, rankOf, ZONES, zoneAt } from './houses';
import { EDGE_DX, EDGE_DY, Obj, opposite, Terrain, type Town } from './types';
import type { World } from './World';

/**
 * Crescimento das cidades e avaliação da prefeitura (simplificação do OpenTTD).
 *
 * Crescimento: de tempos em tempos a cidade tenta construir — uma casa nova num terreno livre ao lado
 * de uma rua, um trecho novo de rua (prolongando uma ponta ou abrindo uma travessa) ou a troca de uma
 * construção por outra maior. O lugar decide o tamanho (`zoneAt`): arranha-céus no miolo, prédios em volta, sobrados e, na borda, casas. O intervalo encurta com estações atendidas na
 * cidade (veículo passou nos últimos 20 dias), com os produtos que chegam nela e com "financiar construções".
 *
 * Avaliação (−1000..1000, começa em 500), uma por companhia: cai ao demolir casas e derrubar árvores na área da cidade;
 * sobe todo mês se a companhia atende a cidade. Abaixo de −200 a prefeitura recusa novas estações.
 */

export const RATING_MIN = -1000;
export const RATING_MAX = 1000;
export const RATING_START = 500;
/** abaixo disto a prefeitura não deixa construir estações */
export const RATING_BUILD_MIN = -200;
/** abaixo disto a prefeitura não deixa demolir casas */
export const RATING_DEMOLISH_MIN = -400;

export const RATING_HOUSE_DOWN = -80;
export const RATING_TREE_DOWN = -18;

export const AD_CAMPAIGN_COST = 30_000;
export const FUND_BUILDINGS_COST = 60_000;

export function ratingLabel(r: number) {
  if (r < -400) return 'Péssima';
  if (r < -200) return 'Muito ruim';
  if (r < 0) return 'Ruim';
  if (r < 200) return 'Regular';
  if (r < 400) return 'Boa';
  if (r < 600) return 'Muito boa';
  if (r < 800) return 'Excelente';
  return 'Excepcional';
}

/** Estado extra de cada cidade (fica no próprio objeto Town). */
export interface TownState {
  /** avaliação de cada companhia (posição = id dela); quem ainda não aparece está em `RATING_START` */
  ratings: number[];
  /** dias até a próxima tentativa de crescer */
  growIn: number;
  /** dias restantes de "financiar construções" */
  funded: number;
  /** estações atendidas recentemente, de qualquer companhia */
  served: number;
  /** construções feitas pela cidade */
  built: number;
  /** raio inicial (o atual cresce com a cidade) */
  baseRadius: number;
}

export type TownX = Town & TownState;

export function initTown(t: Town): TownX {
  const x = t as TownX;
  x.ratings ??= [];
  x.growIn ??= 20;
  x.funded ??= 0;
  x.served ??= 0;
  x.built ??= 0;
  x.baseRadius ??= t.radius;
  return x;
}

/** Cidade dona da área deste tile (dentro do raio + 2), ou undefined. */
export function townZone(w: World, x: number, y: number): TownX | undefined {
  const t = w.nearestTown(x, y);
  if (!t || far(t.x - x, t.y - y) > t.radius + 2) return undefined;
  return initTown(t);
}

export const ratingOf = (t: TownX, company: number) => t.ratings[company] ?? RATING_START;

/** Muda o que a prefeitura acha da companhia, pesado pelos multiplicadores do mundo. */
export function adjustRating(w: World, t: TownX, company: number, delta: number) {
  const k = delta > 0 ? w.settings.ratingGain : w.settings.ratingLoss;
  for (let i = t.ratings.length; i <= company; i++) t.ratings[i] = RATING_START;
  t.ratings[company] = Math.max(RATING_MIN, Math.min(RATING_MAX, Math.round(t.ratings[company] + delta * k)));
}

/** Quanto cada produto entregue apressa a cidade (1 = dobra o ritmo). O cimento vira obra, então vale mais. */
export const GROWTH_CARGO: CargoCount = { cement: 1, goods: 0.25, food: 0.25, fuel: 0.25, roast: 0.25 };
/** unidades por mês para o produto fazer todo o efeito */
export const GROWTH_FULL = 60;

/** De 0 a 1: o quanto a cidade está abastecida deste produto (vale o melhor entre este mês e o anterior). */
export const supplyLevel = (t: Town, c: CargoId) => Math.min(1, Math.max(t.got?.[c] ?? 0, t.gotLast?.[c] ?? 0) / GROWTH_FULL);

/** Quantas vezes mais rápido a cidade cresce pelo que recebe. */
export const supplyBoost = (t: Town) => 1 + Object.entries(GROWTH_CARGO).reduce((n, [c, k]) => n + k * supplyLevel(t, c as CargoId), 0);

/** Intervalo de crescimento (dias) conforme o atendimento e os produtos entregues. */
export function growthInterval(w: World, t: TownX) {
  let days = (t.served > 0 ? 24 / (1 + t.served * 0.8) : 90) / supplyBoost(t);
  // financiar construções: obras quase sem parar
  if (t.funded > 0) days = Math.min(days / 4, 5);
  return Math.max(1.5, days) / Math.max(1e-3, w.settings.townGrowth);
}

/** Distância em linha reta. Sem `Math.hypot`, que arredonda diferente em cada navegador: servidor e jogadores fazem a mesma conta. */
const far = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy);

function isTownRoad(w: World, i: number, t: Town) {
  return w.road[i] !== 0 && w.townAt[i] === t.id;
}

/** Terreno livre para a cidade construir. */
function buildable(w: World, x: number, y: number) {
  if (!w.inside(x, y)) return false;
  const i = w.idx(x, y);
  const tr = w.terrain[i];
  return (tr === Terrain.Grass || tr === Terrain.Rough) && (w.obj[i] === Obj.None || w.obj[i] === Obj.Trees) && !w.road[i] && !w.track[i] && w.bridgeAt[i] < 0;
}

const townZoneAt = (t: TownX, x: number, y: number) => zoneAt(far(x - t.x, y - t.y) / Math.max(4, t.radius), t.population, x, y);

function placeHouse(w: World, t: TownX, x: number, y: number, rng: Rng): number {
  const i = w.idx(x, y);
  const zone = townZoneAt(t, x, y);
  let def = rng.pick(ZONES[zone]);
  if (zone >= 1 && rng.chance(0.04)) def = HOUSES[PARK_ID];
  if (!w.isFlat(x, y)) w.foundation[i] = 1;
  w.obj[i] = Obj.House;
  w.objData[i] = def.id;
  w.townAt[i] = t.id;
  w.terrain[i] = zone >= 2 ? Terrain.Paved : Terrain.Grass;
  w.touch(x, y);
  // praça não tem moradores, mas a cidade cresceu: 0 é "não achou lugar"
  return def.pop || 0.001;
}

/** Prolonga uma rua da cidade de (x, y) pela borda e, se der. */
function extendRoad(w: World, t: TownX, x: number, y: number, e: number): boolean {
  const nx = x + EDGE_DX[e];
  const ny = y + EDGE_DY[e];
  if (!buildable(w, nx, ny)) return false;
  if (far(nx - t.x, ny - t.y) > t.radius + 5) return false;
  // rampas só em linha reta: as duas bordas do novo trecho precisam estar niveladas, e a rua que já existe, na mesma altura
  const from = w.edgeLevel(nx, ny, opposite(e));
  if (from < 0 || w.edgeLevel(x, y, e) !== from || w.edgeLevel(nx, ny, e) < 0) return false;
  const i = w.idx(x, y);
  const ni = w.idx(nx, ny);
  if (w.obj[ni] === Obj.Trees) w.obj[ni] = Obj.None;
  w.road[i] |= 1 << e;
  w.road[ni] |= 1 << opposite(e);
  w.roadTown[ni] = 1;
  w.roadOwner[ni] = 0;
  w.townAt[ni] = t.id;
  w.touch(x, y);
  w.touch(nx, ny);
  return true;
}

/** Troca uma construção por outra maior, um passo de cada vez, até o que cabe no anel onde ela está. */
function upgradeHouse(w: World, t: TownX, rng: Rng): number {
  const reach = Math.ceil(t.radius * 0.9);
  for (let k = 0; k < 24; k++) {
    const x = t.x + rng.int(-reach, reach);
    const y = t.y + rng.int(-reach, reach);
    if (!w.inside(x, y)) continue;
    const i = w.idx(x, y);
    if (w.obj[i] !== Obj.House || w.townAt[i] !== t.id) continue;
    const old = HOUSES[w.objData[i]];
    if (!old || old.id === CHURCH_ID || old.id === PARK_ID) continue;
    const zone = Math.min(townZoneAt(t, x, y), rankOf(old) + 1);
    if (zone <= rankOf(old)) continue;
    const def = rng.pick(ZONES[zone]);
    if (def.pop <= old.pop) continue;
    w.objData[i] = def.id;
    if (zone >= 2) w.terrain[i] = Terrain.Paved;
    w.touch(x, y);
    return def.pop - old.pop;
  }
  return 0;
}

/** Uma tentativa de crescimento. Retorna a população acrescentada (0 = nada construído). */
export function growTown(w: World, t: TownX, rng: Rng): number {
  // ruas da cidade
  const roads: number[] = [];
  const R = Math.ceil(t.radius + 4);
  for (let y = t.y - R; y <= t.y + R; y++) {
    for (let x = t.x - R; x <= t.x + R; x++) {
      if (!w.inside(x, y)) continue;
      const i = w.idx(x, y);
      if (isTownRoad(w, i, t)) roads.push(i);
    }
  }
  if (!roads.length) return 0;
  // o centro sobe enquanto a cidade se espalha, e não só quando acaba o lugar
  if (rng.chance(0.3)) {
    const more = upgradeHouse(w, t, rng);
    if (more) return more;
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    const i = rng.pick(roads);
    const x = i % w.size;
    const y = (i / w.size) | 0;
    const mask = w.road[i];
    const order = rng.shuffle([0, 1, 2, 3]);
    // 1) casa num terreno livre ao lado da rua
    if (rng.chance(0.7)) {
      for (const e of order) {
        const nx = x + EDGE_DX[e];
        const ny = y + EDGE_DY[e];
        if (mask & (1 << e) || !buildable(w, nx, ny)) continue;
        if (far(nx - t.x, ny - t.y) > t.radius + 2.5) continue;
        return placeHouse(w, t, nx, ny, rng);
      }
    }
    // 2) prolonga uma ponta de rua, ou abre uma travessa a cada 4 tiles (traçado em grade)
    const arms = order.filter((e) => mask & (1 << e));
    if (arms.length === 1) {
      const e = opposite(arms[0]);
      if (extendRoad(w, t, x, y, e)) return 0.001;
    } else {
      const dx = x - t.x;
      const dy = y - t.y;
      const grid = ((dx % 4) + 4) % 4 === 0 || ((dy % 4) + 4) % 4 === 0;
      if (grid) {
        for (const e of order) {
          if (mask & (1 << e)) continue;
          if (extendRoad(w, t, x, y, e)) return 0.001;
        }
      }
    }
  }
  // 3) sem espaço: cresce para cima
  return upgradeHouse(w, t, rng);
}

/** Recalcula o raio da cidade pelas casas mais distantes. */
export function updateRadius(w: World, t: TownX) {
  let reach = t.baseRadius;
  const R = Math.ceil(t.radius + 6);
  for (let y = t.y - R; y <= t.y + R; y++) {
    for (let x = t.x - R; x <= t.x + R; x++) {
      if (!w.inside(x, y)) continue;
      const i = w.idx(x, y);
      if (w.obj[i] === Obj.House && w.townAt[i] === t.id) reach = Math.max(reach, far(x - t.x, y - t.y));
    }
  }
  t.radius = Math.min(24, Math.max(t.baseRadius, Math.round(reach)));
}

/** População recontada (depois de construir/demolir). */
export function recountPopulation(w: World, t: Town) {
  let pop = 0;
  const R = Math.ceil(t.radius + 6);
  for (let y = t.y - R; y <= t.y + R; y++) {
    for (let x = t.x - R; x <= t.x + R; x++) {
      if (!w.inside(x, y)) continue;
      const i = w.idx(x, y);
      if (w.obj[i] === Obj.House && w.townAt[i] === t.id) pop += HOUSES[w.objData[i]]?.pop ?? 0;
    }
  }
  t.population = pop;
}
