import { axisPiece, bit, PIECE_EDGES, pieceIsolated, type Placement, TRACK_X, TRACK_Y } from '../rail/track';
import { HOUSES } from './houses';
import { STATION_SUFFIX } from './names';
import { RATING_BUILD_MIN, RATING_DEMOLISH_MIN, ratingOf, townZone } from './towns';
import { EDGE_DX, EDGE_DY, NE, NW, Obj, opposite, SE, SW, Terrain, type Bridge, type StationKind } from './types';
import type { World } from './World';

export const COST = {
  track: 180,
  crossing: 260,
  clearTree: 45,
  clearField: 25,
  station: 1500,
  train: 42_000,
  signal: 400,
  road: 120,
  roadStop: 900,
  depot: 2_500,
  bus: 9_000,
  truck: 11_000,
  removeTrack: 40,
  removeTree: 30,
  removeHouse: 3_800,
  removeStation: 600,
  removeField: 20,
  removeRoad: 50,
  removeStop: 300,
  removeDepot: 600,
  tunnelPortal: 1_800,
  tunnelTile: 650,
  bridgeHead: 1_500,
  bridgeSpan: 900,
  removeTunnel: 1_200,
  removeBridge: 1_000,
  railDepot: 3_000,
  removeRailDepot: 800,
  service: 600,
  waypoint: 1_200,
  removeWaypoint: 300,
  /** fundação para construir em encosta */
  foundation: 450,
};

/** Até quantos quadros de lado tem a estação feita num arrasto só. Outro arrasto encostado nela a aumenta, sem limite. */
export const STATION_DRAG = 16;

export const MAX_TUNNEL = 40;

export interface Check {
  ok: boolean;
  cost: number;
  reason?: string;
  /** já existe — nada a fazer */
  noop?: boolean;
  /** a fundação que o trilho ou a rua ganha ali (`World.foundationFor`) */
  foundation?: number;
}

export const ROAD_ALONG_Y = (1 << NE) | (1 << SW);
export const ROAD_ALONG_X = (1 << SE) | (1 << NW);

const fail = (reason: string): Check => ({ ok: false, cost: 0, reason });

const NOT_YOURS = 'Isto é de outra companhia';
const THEIR_RAIL = 'Trilho de outra companhia: passe por cima, com uma ponte, ou por baixo, com um túnel';

/** A prefeitura daqui está brava demais com quem constrói? */
function townRefuses(w: World, x: number, y: number, limit: number) {
  const t = townZone(w, x, y);
  return t && ratingOf(t, w.player) < limit ? t : undefined;
}

export function clearCost(w: World, i: number) {
  let c = 0;
  if (w.obj[i] === Obj.Trees) c += (w.objData[i] & 7) * COST.clearTree;
  if (w.terrain[i] === Terrain.Field) c += COST.clearField;
  return c;
}

export function clearTile(w: World, x: number, y: number) {
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.Trees) {
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
  }
  if (w.terrain[i] === Terrain.Field) {
    w.terrain[i] = Terrain.Grass;
    w.fieldId[i] = 0;
    // cercas dos vizinhos mudam
    for (let e = 0; e < 4; e++) {
      const nx = x + EDGE_DX[e];
      const ny = y + EDGE_DY[e];
      if (w.inside(nx, ny)) w.touch(nx, ny);
    }
  }
}

function clearTrack(w: World, i: number) {
  w.track[i] = 0;
  w.railOwner[i] = 0;
}

function blockedByObject(o: number): string | null {
  switch (o) {
    case Obj.House:
      return 'Edifício no caminho';
    case Obj.Industry:
      return 'Indústria no caminho';
    case Obj.Station:
      return 'Estação no caminho';
    case Obj.Depot:
      return 'Garagem no caminho';
    case Obj.RoadStop:
      return 'Ponto de parada no caminho';
    case Obj.Tunnel:
      return 'Túnel no caminho';
    case Obj.BridgeHead:
      return 'Ponte no caminho';
    case Obj.RailDepot:
      return 'Depósito no caminho';
    case Obj.Waypoint:
      return 'Ponto de passagem no caminho';
  }
  return null;
}

/** Bordas por onde saem os trilhos e a rua que já estão no tile, mais as da obra nova. */
function usedEdges(w: World, i: number, more: readonly number[]) {
  const out = new Set(more);
  for (let p = 0; p < 6; p++) if (w.track[i] & bit(p)) PIECE_EDGES[p].forEach((e) => out.add(e));
  for (let e = 0; e < 4; e++) if (w.road[i] & (1 << e)) out.add(e);
  return [...out];
}

/** Preço da fundação `f` neste tile, se ele ainda não a tem. */
const foundationCost = (w: World, i: number, f: number) => (f && f !== w.foundation[i] ? COST.foundation : 0);

const SLOPE_RAIL = 'Nesta encosta só passa trilho reto, sem curva nem cruzamento';
const SLOPE_ROAD = 'Nesta encosta só passa estrada reta, sem esquina nem cruzamento';
const SLOPE_STATION = 'Encosta de frente para os trilhos: gire a estação (R) ou nivele o terreno (T)';
const SLOPE_GATE = 'O portão ficaria enterrado na encosta: escolha outro lado ou nivele o terreno (T)';
const NEED_FLAT = 'Precisa de terreno plano';

/** Precisa de fundação (tile inclinado ainda sem fundação)? */
const needsFoundation = (w: World, x: number, y: number) => !w.isFlat(x, y);

/** Põe fundação se o tile estiver inclinado. */
function ensureFoundation(w: World, x: number, y: number) {
  if (!w.isFlat(x, y)) w.foundation[w.idx(x, y)] = 1;
}

const BRIDGE_LOW = 'A ponte passa baixo demais aqui';

/** A ponte que passa por cima encosta neste barranco (só acontece colado à cabeceira)? */
function bridgeRests(w: World, x: number, y: number) {
  const b = w.bridges[w.bridgeAt[w.idx(x, y)]];
  return !!b && Math.max(...w.tileCorners(x, y)) > b.base;
}

function stationName(w: World, x: number, y: number, kind: StationKind) {
  const town = w.nearestTown(x, y);
  const used = w.stations.filter((s) => !s.removed && s.kind === kind && s.townId === (town?.id ?? -1)).length;
  const base = town?.name ?? 'Estação';
  const prefix = kind === 'bus' ? 'Ponto ' : kind === 'truck' ? 'Cargas ' : '';
  return `${prefix}${base}${STATION_SUFFIX[Math.min(used, STATION_SUFFIX.length - 1)]}`;
}

// ------------------------------------------------------------------ trilhos

export function checkTrack(w: World, x: number, y: number, piece: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.terrain[i] === Terrain.Water) return fail('Não é possível construir sobre a água');
  if (w.track[i] && !w.ownsRail(i)) return fail(THEIR_RAIL);
  const o = w.obj[i];
  if (o === Obj.Station || o === Obj.Tunnel || o === Obj.BridgeHead || o === Obj.RailDepot || o === Obj.Waypoint) {
    return w.track[i] & bit(piece) ? { ok: true, cost: 0, noop: true } : fail(blockedByObject(o)!);
  }
  const blocked = blockedByObject(o);
  if (blocked) return fail(blocked);
  if (w.track[i] & bit(piece)) return { ok: true, cost: 0, noop: true };
  if (bridgeRests(w, x, y)) return fail(BRIDGE_LOW);
  const foundation = w.foundationFor(x, y, usedEdges(w, i, PIECE_EDGES[piece]));
  if (foundation < 0) return fail(SLOPE_RAIL);
  const fcost = foundationCost(w, i, foundation);
  const road = w.road[i];
  if (road) {
    const crossingOk =
      w.track[i] === 0 &&
      ((road === ROAD_ALONG_Y && piece === TRACK_X) || (road === ROAD_ALONG_X && piece === TRACK_Y));
    if (!crossingOk) return fail('A estrada precisa ser reta e perpendicular');
    return { ok: true, cost: COST.crossing + fcost, foundation };
  }
  return { ok: true, cost: COST.track + clearCost(w, i) + fcost, foundation };
}

export function applyTrack(w: World, x: number, y: number, piece: number) {
  const i = w.idx(x, y);
  clearTile(w, x, y);
  w.foundation[i] = Math.max(0, w.foundationFor(x, y, usedEdges(w, i, PIECE_EDGES[piece])));
  w.track[i] |= bit(piece);
  w.railOwner[i] = w.player;
  // um sinal só pode existir em peça isolada; ao criar junção, remove sinais do tile
  if (w.signal[i] && !signalsStillValid(w, i)) w.clearSignals(i);
  w.touch(x, y);
}

// ------------------------------------------------------------------ sinais

function signalsStillValid(w: World, i: number) {
  for (let p = 0; p < 6; p++) if (w.signalAt(i, p) && !pieceIsolated(w.track[i], p)) return false;
  return true;
}

export function checkSignal(w: World, x: number, y: number, piece: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (!(w.track[i] & bit(piece))) return fail('Clique sobre um trilho');
  if (!w.ownsRail(i)) return fail(NOT_YOURS);
  if (w.obj[i] === Obj.Station) return fail('Não é possível colocar sinal na plataforma');
  if (w.obj[i] === Obj.Tunnel || w.obj[i] === Obj.BridgeHead) return fail('Não é possível colocar sinal na boca do túnel / cabeceira');
  if (w.obj[i] === Obj.RailDepot) return fail('Não é possível colocar sinal no depósito');
  if (w.obj[i] === Obj.Waypoint) return fail('Não é possível colocar sinal no ponto de passagem');
  if (w.road[i]) return fail('Não é possível colocar sinal na passagem de nível');
  if (!pieceIsolated(w.track[i], piece)) return fail('Sinais não podem ficar em junções');
  return { ok: true, cost: w.signalAt(i, piece) ? 0 : COST.signal };
}

// ------------------------------------------------------------------ estações ferroviárias

export function checkStationTile(w: World, x: number, y: number, axis: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.terrain[i] === Terrain.Water) return fail('Não é possível construir sobre a água');
  const o = w.obj[i];
  if (w.track[i] && !w.ownsRail(i)) return fail(THEIR_RAIL);
  if (o === Obj.Station) return { ok: true, cost: 0, noop: true };
  const blocked = blockedByObject(o);
  if (blocked) return fail(blocked);
  const angry = townRefuses(w, x, y, RATING_BUILD_MIN);
  if (angry) return fail(`A prefeitura de ${angry.name} não deixa você construir aqui`);
  if (w.road[i]) return fail('Estrada no caminho');
  if (w.bridgeAt[i] >= 0) return fail('Ponte no caminho');
  const t = w.track[i];
  if (t !== 0 && t !== bit(axis === 0 ? TRACK_X : TRACK_Y)) {
    return fail('O trilho precisa estar reto na direção da plataforma');
  }
  const fnd = needsFoundation(w, x, y);
  if (fnd && !w.edgesAtTop(x, y, axis === 0 ? [SE, NW] : [NE, SW])) return fail(SLOPE_STATION);
  return { ok: true, cost: COST.station + clearCost(w, i) + (fnd ? COST.foundation : 0) };
}

/** Há trilho seu (ou um portão de depósito) do tile vizinho encostando na borda `e` de (x, y)? */
export function railReaches(w: World, x: number, y: number, e: number): boolean {
  const nx = x + EDGE_DX[e];
  const ny = y + EDGE_DY[e];
  if (!w.inside(nx, ny)) return false;
  const n = w.idx(nx, ny);
  const back = opposite(e);
  if (!w.ownsRail(n)) return false;
  if (w.obj[n] === Obj.RailDepot && w.railDepots[w.objData[n]]?.dir !== back) return false;
  return PIECE_EDGES.some((edges, p) => (w.track[n] & bit(p)) !== 0 && (edges[0] === back || edges[1] === back));
}

/**
 * As curvas que ligam o portão de um depósito em (x, y), na borda `e`, ao trilho que já passa no tile da frente, uma para cada
 * lado em que ele vai, como no OpenTTD. Nenhuma se já há trilho chegando ali, ou se a frente tem sinal, rua ou construção.
 * Só o depósito faz isso: a estação nunca mexe nos trilhos (pedido do dono do projeto).
 */
export function railLinks(w: World, x: number, y: number, e: number): Placement[] {
  const nx = x + EDGE_DX[e];
  const ny = y + EDGE_DY[e];
  if (!w.inside(nx, ny)) return [];
  const n = w.idx(nx, ny);
  if (!w.track[n] || !w.ownsRail(n) || w.obj[n] !== Obj.None || w.road[n] || w.signal[n] || railReaches(w, x, y, e)) return [];
  const back = opposite(e);
  const sides = usedEdges(w, n, []);
  const out: Placement[] = [];
  PIECE_EDGES.forEach((edges, piece) => {
    if (!edges.includes(back) || !sides.some((s) => edges.includes(s))) return;
    if (checkTrack(w, nx, ny, piece).ok) out.push({ x: nx, y: ny, piece });
  });
  return out;
}

/**
 * Para que lado deitar uma estação nesses tiles, quando o jogador não escolheu: segue o trilho que já está embaixo, depois o que
 * chega de fora, depois o lado mais comprido, depois a linha ou plataforma paralela ao lado; sem pista nenhuma, repete a última.
 */
export function stationAxisFor(w: World, tiles: readonly { x: number; y: number }[], last: 0 | 1): 0 | 1 {
  const under = [0, 0];
  const joins = [0, 0];
  const beside = [0, 0];
  const mine = new Set(tiles.map((t) => w.idx(t.x, t.y)));
  for (const t of tiles) {
    const bits = w.track[w.idx(t.x, t.y)];
    if (bits === bit(TRACK_X)) under[0]++;
    else if (bits === bit(TRACK_Y)) under[1]++;
    for (let e = 0; e < 4; e++) {
      const nx = t.x + EDGE_DX[e];
      const ny = t.y + EDGE_DY[e];
      if (!w.inside(nx, ny) || mine.has(w.idx(nx, ny))) continue;
      const along = e === SE || e === NW ? 0 : 1;
      if (railReaches(w, t.x, t.y, e)) joins[along]++;
      else if (w.ownsRail(w.idx(nx, ny)) && w.track[w.idx(nx, ny)] === bit(along ? TRACK_X : TRACK_Y)) beside[1 - along]++;
    }
  }
  const xs = tiles.map((t) => t.x);
  const ys = tiles.map((t) => t.y);
  const shape = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  for (const [a, b] of [under, joins, shape, beside]) if (a !== b) return a > b ? 0 : 1;
  return last;
}

/** Estação sua, vizinha (encostada) a algum dos tiles — junta automaticamente, como no OpenTTD. */
export function adjacentStation(w: World, tiles: { x: number; y: number }[]): number {
  for (const t of tiles) {
    for (let e = 0; e < 4; e++) {
      const nx = t.x + EDGE_DX[e];
      const ny = t.y + EDGE_DY[e];
      if (!w.inside(nx, ny)) continue;
      const sid = w.station[w.idx(nx, ny)];
      const s = w.stations[sid];
      if (s && !s.removed && s.owner === w.player) return sid;
    }
  }
  return -1;
}

/** Estação sua mais próxima (até 8 tiles) para juntar à distância (Ctrl+clique). */
export function nearbyStation(w: World, tiles: { x: number; y: number }[], max = 8): number {
  let best = -1;
  let bd = Infinity;
  for (const st of w.stations) {
    if (st.removed || !st.tiles.length || st.owner !== w.player) continue;
    for (const a of st.tiles) {
      for (const b of tiles) {
        const d = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
        if (d <= max && d < bd) {
          bd = d;
          best = st.id;
        }
      }
    }
  }
  return best;
}

/**
 * Constrói tiles de plataforma. Junta com `joinId` (Ctrl+clique) ou com uma estação encostada;
 * senão cria uma nova. Plataformas lado a lado formam uma estação só.
 */
export function buildStation(w: World, tiles: { x: number; y: number }[], axis: number, joinId = -1): number {
  let id = joinId >= 0 && w.stations[joinId] && !w.stations[joinId].removed ? joinId : adjacentStation(w, tiles);
  if (id >= 0 && w.stations[id].kind !== 'rail') w.stations[id].kind = 'rail';
  if (id < 0) {
    const mid = tiles[Math.floor(tiles.length / 2)];
    const town = w.nearestTown(mid.x, mid.y);
    id = w.stations.length;
    w.stations.push({ id, owner: w.player, kind: 'rail', name: stationName(w, mid.x, mid.y, 'rail'), townId: town?.id ?? -1, axis, tiles: [] });
  }
  const st = w.stations[id];
  const piece = axis === 0 ? TRACK_X : TRACK_Y;
  for (const t of tiles) {
    const i = w.idx(t.x, t.y);
    if (w.obj[i] === Obj.Station) continue;
    clearTile(w, t.x, t.y);
    ensureFoundation(w, t.x, t.y);
    w.terrain[i] = Terrain.Grass;
    w.track[i] = bit(piece);
    w.railOwner[i] = w.player;
    w.clearSignals(i);
    w.obj[i] = Obj.Station;
    w.objData[i] = axis;
    w.station[i] = id;
    st.tiles.push({ x: t.x, y: t.y });
    w.touch(t.x, t.y);
  }
  return id;
}

// ------------------------------------------------------------------ estradas

const armEdges = (mask: number) => [0, 1, 2, 3].filter((e) => mask & (1 << e));

export function checkRoad(w: World, x: number, y: number, add: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.terrain[i] === Terrain.Water) return fail('Não é possível construir sobre a água');
  const cur = w.road[i];
  const res = cur | add;
  if (res === cur) return { ok: true, cost: 0, noop: true };
  const blocked = blockedByObject(w.obj[i]);
  if (blocked) return fail(blocked);
  if (bridgeRests(w, x, y)) return fail(BRIDGE_LOW);
  const foundation = w.foundationFor(x, y, usedEdges(w, i, armEdges(add)));
  if (foundation < 0) return fail(SLOPE_ROAD);
  const fcost = foundationCost(w, i, foundation);
  if (w.track[i]) {
    if (!w.ownsRail(i)) return fail(THEIR_RAIL);
    const tr = w.track[i];
    const ok = (tr === bit(TRACK_X) && res === ROAD_ALONG_Y) || (tr === bit(TRACK_Y) && res === ROAD_ALONG_X);
    if (!ok) return fail('A estrada precisa cruzar o trilho reto, em ângulo reto');
    if (w.signal[i]) return fail('Remova o sinal deste trilho primeiro');
    return { ok: true, cost: COST.crossing + fcost, foundation };
  }
  return { ok: true, cost: (cur ? COST.road * 0.5 : COST.road) + clearCost(w, i) + fcost, foundation };
}

export function applyRoad(w: World, x: number, y: number, add: number) {
  const i = w.idx(x, y);
  clearTile(w, x, y);
  w.foundation[i] = Math.max(0, w.foundationFor(x, y, usedEdges(w, i, armEdges(add))));
  if (!w.road[i]) {
    w.roadOwner[i] = w.player;
    w.roadTown[i] = 0;
  }
  w.road[i] |= add;
  w.touch(x, y);
}

export interface RoadPlacement {
  x: number;
  y: number;
  add: number;
}

/**
 * Arrasto da ferramenta de estrada: linha reta no eixo dominante.
 * As pontas se conectam automaticamente a estradas vizinhas na mesma direção.
 */
export function roadDragPlan(w: World, sx: number, sy: number, ex: number, ey: number): RoadPlacement[] {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.floor(ex);
  const y1 = Math.floor(ey);
  const out: RoadPlacement[] = [];
  const link = (a: RoadPlacement, e: number) => {
    const nx = a.x + EDGE_DX[e];
    const ny = a.y + EDGE_DY[e];
    if (!w.isRoad(nx, ny)) return;
    if (!checkRoad(w, nx, ny, 1 << opposite(e)).ok) return;
    a.add |= 1 << e;
    out.push({ x: nx, y: ny, add: 1 << opposite(e) });
  };

  if (x0 === x1 && y0 === y1) {
    const p: RoadPlacement = { x: x0, y: y0, add: 0 };
    out.push(p);
    for (let e = 0; e < 4; e++) link(p, e);
    if (!p.add) {
      const fu = sx - x0;
      const fv = sy - y0;
      p.add = Math.abs(fv - 0.5) < Math.abs(fu - 0.5) ? ROAD_ALONG_X : ROAD_ALONG_Y;
    }
    return out;
  }

  const alongX = Math.abs(x1 - x0) >= Math.abs(y1 - y0);
  const n = (alongX ? Math.abs(x1 - x0) : Math.abs(y1 - y0)) + 1;
  const step = alongX ? Math.sign(x1 - x0) : Math.sign(y1 - y0);
  const next = alongX ? (step > 0 ? SE : NW) : step > 0 ? SW : NE;
  const prev = opposite(next);
  const line: RoadPlacement[] = [];
  for (let k = 0; k < Math.min(n, 64); k++) {
    const p: RoadPlacement = {
      x: alongX ? x0 + k * step : x0,
      y: alongX ? y0 : y0 + k * step,
      add: 0,
    };
    if (k > 0) p.add |= 1 << prev;
    if (k < n - 1) p.add |= 1 << next;
    line.push(p);
  }
  out.push(...line);
  link(line[0], prev);
  link(line[line.length - 1], next);
  return out;
}

// ------------------------------------------------------------------ pontos de ônibus / caminhão

export function checkRoadStop(w: World, x: number, y: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.RoadStop) return w.stations[w.station[i]]?.owner === w.player ? { ok: true, cost: 0, noop: true } : fail(NOT_YOURS);
  if (!w.road[i]) return fail('Construa sobre uma estrada');
  if (w.track[i]) return fail('Não é possível na passagem de nível');
  if (w.obj[i] !== Obj.None) return fail(blockedByObject(w.obj[i]) ?? 'Local ocupado');
  if (w.road[i] !== ROAD_ALONG_X && w.road[i] !== ROAD_ALONG_Y) return fail('A estrada precisa ser reta (sem cruzamento)');
  if (!w.isFlat(x, y)) return fail(NEED_FLAT);
  if (w.bridgeAt[i] >= 0) return fail('Ponte no caminho');
  const angry = townRefuses(w, x, y, RATING_BUILD_MIN);
  if (angry) return fail(`A prefeitura de ${angry.name} não deixa você construir aqui`);
  return { ok: true, cost: COST.roadStop };
}

export function buildRoadStop(w: World, x: number, y: number, kind: 'bus' | 'truck', joinId = -1): number {
  const i = w.idx(x, y);
  const axis = w.road[i] === ROAD_ALONG_X ? 0 : 1;
  let id = joinId >= 0 && w.stations[joinId] && !w.stations[joinId].removed ? joinId : adjacentStation(w, [{ x, y }]);
  if (id < 0) {
    const town = w.nearestTown(x, y);
    id = w.stations.length;
    w.stations.push({ id, owner: w.player, kind, name: stationName(w, x, y, kind), townId: town?.id ?? -1, axis, tiles: [] });
  }
  w.obj[i] = Obj.RoadStop;
  w.objData[i] = (kind === 'truck' ? 1 : 0) | (axis << 1);
  w.station[i] = id;
  w.stations[id].tiles.push({ x, y });
  w.touch(x, y);
  return id;
}

// ------------------------------------------------------------------ garagens

function depotNeighborOk(w: World, x: number, y: number) {
  if (!w.inside(x, y)) return false;
  const i = w.idx(x, y);
  return w.road[i] !== 0 && !w.track[i] && w.obj[i] === Obj.None;
}

/** Escolhe a borda da garagem: a estrada vizinha mais próxima do mouse. -1 se não houver. */
export function depotDirFor(w: World, x: number, y: number, fu: number, fv: number) {
  let best = -1;
  let bd = Infinity;
  for (let e = 0; e < 4; e++) {
    if (!depotNeighborOk(w, x + EDGE_DX[e], y + EDGE_DY[e])) continue;
    const m = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]][e];
    const d = (m[0] - fu) ** 2 + (m[1] - fv) ** 2;
    if (d < bd) {
      bd = d;
      best = e;
    }
  }
  return best;
}

export function checkDepot(w: World, x: number, y: number, dir: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.Depot) return w.depots[w.objData[i]]?.owner === w.player ? { ok: true, cost: 0, noop: true } : fail(NOT_YOURS);
  if (w.terrain[i] === Terrain.Water) return fail('Não é possível construir sobre a água');
  const blocked = blockedByObject(w.obj[i]);
  if (blocked) return fail(blocked);
  if (w.road[i] || w.track[i]) return fail('O terreno precisa estar livre');
  if (w.bridgeAt[i] >= 0) return fail('Ponte no caminho');
  if (dir < 0 || !depotNeighborOk(w, x + EDGE_DX[dir], y + EDGE_DY[dir])) return fail('A garagem precisa ficar ao lado de uma estrada');
  // a rua da frente ganha uma esquina, que também pode pedir fundação
  const [nx, ny] = [x + EDGE_DX[dir], y + EDGE_DY[dir]];
  const n = w.idx(nx, ny);
  const front = w.foundationFor(nx, ny, usedEdges(w, n, [opposite(dir)]));
  if (front < 0) return fail('A rua ao lado está inclinada demais');
  const fnd = needsFoundation(w, x, y);
  if (fnd && !w.edgesAtTop(x, y, [dir])) return fail(SLOPE_GATE);
  return { ok: true, cost: COST.depot + clearCost(w, i) + (fnd ? COST.foundation : 0) + foundationCost(w, n, front) };
}

export function buildDepot(w: World, x: number, y: number, dir: number): number {
  const i = w.idx(x, y);
  clearTile(w, x, y);
  ensureFoundation(w, x, y);
  const id = w.depots.length;
  const town = w.nearestTown(x, y);
  const same = w.depots.filter((d) => !d.removed && w.nearestTown(d.x, d.y) === town).length;
  w.depots.push({ id, name: `Garagem ${town?.name ?? ''}${same ? ` ${same + 1}` : ''}`.trim(), x, y, dir, owner: w.player });
  w.terrain[i] = Terrain.Paved;
  w.obj[i] = Obj.Depot;
  w.objData[i] = id;
  w.road[i] = 1 << dir;
  w.roadOwner[i] = w.player;
  w.roadTown[i] = 0;
  const nx = x + EDGE_DX[dir];
  const ny = y + EDGE_DY[dir];
  const n = w.idx(nx, ny);
  w.foundation[n] = Math.max(0, w.foundationFor(nx, ny, usedEdges(w, n, [opposite(dir)])));
  w.road[n] |= 1 << opposite(dir);
  w.touch(x, y);
  w.touch(nx, ny);
  return id;
}

// ------------------------------------------------------------------ túneis e pontes (só ferrovia)

/** Máscara de inclinação de uma rampa que sobe em direção à borda e (cantos e e e+1 levantados). */
export const rampMask = (e: number) => (1 << e) | (1 << ((e + 1) & 3));

/** Pode receber a boca do túnel / cabeceira da ponte? (livre ou já com o trilho/estrada reta no eixo) */
function canHostEnd(w: World, x: number, y: number, dir: number, kind: 'rail' | 'road' = 'rail'): string | null {
  if (!w.inside(x, y)) return 'Fora do mapa';
  const i = w.idx(x, y);
  if (w.terrain[i] === Terrain.Water) return 'Não é possível construir sobre a água';
  const blocked = blockedByObject(w.obj[i]);
  if (blocked) return blocked;
  if (kind === 'road') {
    if (w.track[i]) return 'Trilho no caminho';
    if (w.bridgeAt[i] >= 0) return 'Ponte no caminho';
    const axis = dir === SE || dir === NW ? ROAD_ALONG_X : ROAD_ALONG_Y;
    if (w.road[i] & ~axis) return 'A estrada na cabeceira precisa ser reta, no sentido da ponte';
    if (w.road[i] && w.roadOwner[i] && w.roadOwner[i] !== w.player) return 'A estrada é de outra companhia';
    return null;
  }
  if (w.road[i]) return 'Estrada no caminho';
  if (w.bridgeAt[i] >= 0) return 'Ponte no caminho';
  const t = w.track[i];
  if (t && !w.ownsRail(i)) return 'Trilho de outra companhia no caminho';
  if (t && t !== bit(axisPiece(dir))) return 'Trilho no caminho (só pode haver o trilho reto na direção da obra)';
  if (w.signal[i]) return 'Remova o sinal primeiro';
  return null;
}

export interface StructurePlan {
  ok: boolean;
  reason?: string;
  cost: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dir: number;
  /** nível do trilho (túnel) ou das cabeceiras (ponte) */
  h: number;
  /** tiles entre as pontas */
  span: number;
}

/**
 * Túnel: clique na base de uma encosta (tile em rampa subindo para o morro). O túnel segue reto
 * até achar a rampa oposta na mesma altura, do outro lado do morro.
 */
export function planTunnel(w: World, x: number, y: number): StructurePlan {
  const bad = (reason: string, extra: Partial<StructurePlan> = {}): StructurePlan => ({
    ok: false,
    reason,
    cost: 0,
    x0: x,
    y0: y,
    x1: x,
    y1: y,
    dir: 0,
    h: 0,
    span: 0,
    ...extra,
  });
  if (!w.inside(x, y)) return bad('Fora do mapa');
  const m = w.slopeMask(x, y);
  let dir = -1;
  for (let e = 0; e < 4; e++) if (m === rampMask(e)) dir = e;
  if (dir < 0) return bad('O túnel começa numa encosta reta, subindo para o morro');
  const h = w.tileBase(x, y);
  const err = canHostEnd(w, x, y, dir);
  if (err) return bad(err, { dir });
  let cost = 2 * COST.tunnelPortal + clearCost(w, w.idx(x, y));
  for (let k = 1; k <= MAX_TUNNEL + 1; k++) {
    const tx = x + EDGE_DX[dir] * k;
    const ty = y + EDGE_DY[dir] * k;
    if (!w.inside(tx, ty)) return bad('O túnel sairia do mapa', { dir });
    const ti = w.idx(tx, ty);
    if (w.slopeMask(tx, ty) === rampMask(opposite(dir)) && w.tileBase(tx, ty) === h) {
      const e2 = canHostEnd(w, tx, ty, dir);
      if (e2) return bad(`Saída do túnel: ${e2}`, { dir, x1: tx, y1: ty });
      cost += clearCost(w, ti);
      return { ok: true, cost, x0: x, y0: y, x1: tx, y1: ty, dir, h, span: k - 1 };
    }
    if (k > MAX_TUNNEL) break;
    const c = w.tileCorners(tx, ty);
    if (Math.min(c[0], c[1], c[2], c[3]) < h + 1) return bad('O terreno fica baixo demais antes do outro lado (use uma ponte)', { dir, x1: tx, y1: ty });
    if (w.tunnelAt[ti] >= 0 || w.obj[ti] === Obj.Tunnel) return bad('Outro túnel no caminho', { dir, x1: tx, y1: ty });
    cost += COST.tunnelTile;
  }
  return bad(`Túnel longo demais (máx. ${MAX_TUNNEL} tiles)`, { dir });
}

/** Túneis possíveis com a entrada a até `reach` tiles daquele ponto, do mais perto para o mais longe. */
export function tunnelsNear(w: World, fx: number, fy: number, reach: number): (StructurePlan & { away: number })[] {
  const out: (StructurePlan & { away: number })[] = [];
  for (let y = Math.floor(fy - reach); y <= fy + reach; y++) {
    for (let x = Math.floor(fx - reach); x <= fx + reach; x++) {
      const away = Math.hypot(x + 0.5 - fx, y + 0.5 - fy);
      if (away > reach || !w.inside(x, y)) continue;
      const p = planTunnel(w, x, y);
      if (p.ok) out.push({ ...p, away });
    }
  }
  return out.sort((a, b) => a.away - b.away);
}

export function buildTunnel(w: World, p: StructurePlan): number {
  const id = w.tunnels.length;
  w.tunnels.push({ id, owner: w.player, x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, dir: p.dir, h: p.h });
  for (const [x, y] of [
    [p.x0, p.y0],
    [p.x1, p.y1],
  ]) {
    const i = w.idx(x, y);
    clearTile(w, x, y);
    w.obj[i] = Obj.Tunnel;
    w.objData[i] = id;
    w.track[i] = bit(axisPiece(p.dir));
    w.railOwner[i] = w.player;
    w.touch(x, y);
  }
  for (let k = 1; k <= p.span; k++) w.tunnelAt[w.idx(p.x0 + EDGE_DX[p.dir] * k, p.y0 + EDGE_DY[p.dir] * k)] = id;
  return id;
}

/**
 * Níveis em que o tabuleiro pode ficar para esta margem, como no OpenTTD: reto, na altura da borda por onde se entra, ou um
 * acima, com a cabeceira em rampa. A margem que desce para o vão é nivelada por uma fundação. Vazio = não serve.
 */
function bridgeHeadDecks(w: World, x: number, y: number, inward: number): number[] {
  const entry = w.edgeLevel(x, y, opposite(inward));
  return entry < 0 || Math.max(...w.tileCorners(x, y)) > entry ? [] : [entry, entry + 1];
}

/** Por que uma ponte não pode começar aqui, em direção nenhuma (null = pode). */
export function bridgeHeadIssue(w: World, x: number, y: number, kind: 'rail' | 'road'): string | null {
  if (!w.inside(x, y)) return 'Fora do mapa';
  let why: string | null = null;
  for (let dir = 0; dir < 4; dir++) {
    const issue = bridgeHeadDecks(w, x, y, dir).length ? canHostEnd(w, x, y, dir, kind) : BRIDGE_BANK;
    if (!issue) return null;
    if (issue !== BRIDGE_BANK) why = issue;
  }
  return why ?? BRIDGE_BANK;
}

const BRIDGE_BANK = 'A margem precisa ser plana ou descer para o vão';

function planBridgeAt(w: World, x0: number, y0: number, x1: number, y1: number, dir: number, kind: 'rail' | 'road'): StructurePlan {
  const len = Math.abs(x1 - x0) + Math.abs(y1 - y0);
  const base = { cost: 0, x0, y0, x1, y1, dir, h: 0, span: Math.max(0, len - 1) };
  const bad = (reason: string): StructurePlan => ({ ...base, ok: false, reason });
  if (len < 2) return bad('Arraste até a outra margem');
  if (!w.inside(x0, y0) || !w.inside(x1, y1)) return bad('Fora do mapa');

  const heads = [[x0, y0, dir], [x1, y1, opposite(dir)]];
  let cost = 2 * COST.bridgeHead * (kind === 'road' ? 0.8 : 1);
  for (const [x, y] of heads) {
    const err = canHostEnd(w, x, y, dir, kind);
    if (err) return bad(`Na margem: ${err.charAt(0).toLowerCase()}${err.slice(1)}`);
    cost += clearCost(w, w.idx(x, y)) + (w.isFlat(x, y) ? 0 : COST.foundation);
  }
  const [decks0, decks1] = heads.map(([x, y, inward]) => bridgeHeadDecks(w, x, y, inward));
  if (!decks0.length || !decks1.length) return bad(BRIDGE_BANK);
  const common = decks0.filter((d) => decks1.includes(d));
  if (!common.length) return bad(`Uma margem está ${Math.abs(decks0[0] - decks1[0])} níveis acima da outra: a ponte vence só 1`);

  // o tabuleiro mais baixo que o terreno do vão permite
  let lowest = 0;
  for (let k = 1; k < len; k++) {
    const x = x0 + EDGE_DX[dir] * k;
    const y = y0 + EDGE_DY[dir] * k;
    const i = w.idx(x, y);
    if (w.bridgeAt[i] >= 0) return bad('Outra ponte no caminho');
    const o = w.obj[i];
    if (o !== Obj.None && o !== Obj.Trees) return bad(`Sob a ponte: ${blockedByObject(o) ?? 'local ocupado'}`);
    cost += COST.bridgeSpan + (o === Obj.Trees ? (w.objData[i] & 7) * COST.clearTree : 0);
    const c = w.tileCorners(x, y);
    const top = Math.max(...c);
    // colado à cabeceira, o barranco pode começar na altura do tabuleiro, se já descer ali e não houver nada para passar por baixo
    const away = k === 1 ? dir : k === len - 1 ? opposite(dir) : -1;
    const falls = away >= 0 && len > 2 && Math.max(c[away], c[(away + 1) & 3]) < top && !w.track[i] && !w.road[i];
    lowest = Math.max(lowest, falls ? top : top + 1);
  }
  const deck = common.find((d) => d >= lowest);
  if (deck === undefined) return bad('O terreno no meio é alto demais (use um túnel)');
  return { ...base, ok: true, cost, h: deck - 1 };
}

/** até quantos tiles a ferramenta anda com cada ponta, na linha da ponte, para achar uma margem que sirva */
const BRIDGE_SNAP = 2;

/**
 * Ponte em linha reta, de qualquer tamanho. As margens podem ter um nível de diferença: a mais baixa ganha a rampa e a outra
 * sai reta. Se as pontas pedidas não servirem, usa as mais próximas delas que sirvam. O tabuleiro fica no nível `h + 1`.
 */
export function planBridge(w: World, sx: number, sy: number, ex: number, ey: number, kind: 'rail' | 'road' = 'rail'): StructurePlan {
  const alongX = Math.abs(ex - sx) >= Math.abs(ey - sy);
  const dir = alongX ? (ex >= sx ? SE : NW) : ey >= sy ? SW : NE;
  const len = alongX ? Math.abs(ex - sx) : Math.abs(ey - sy);
  const [dx, dy] = [EDGE_DX[dir], EDGE_DY[dir]];
  const at = (a: number, b: number) => planBridgeAt(w, sx + dx * a, sy + dy * a, sx + dx * b, sy + dy * b, dir, kind);
  const asked = at(0, len);
  if (asked.ok || len < 2) return asked;
  let best: StructurePlan | null = null;
  let moved = Infinity;
  for (let a = -BRIDGE_SNAP; a <= BRIDGE_SNAP; a++) {
    for (let b = -BRIDGE_SNAP; b <= BRIDGE_SNAP; b++) {
      const by = Math.abs(a) + Math.abs(b);
      if (by >= moved || len + b - a < 2) continue;
      const p = at(a, len + b);
      if (!p.ok) continue;
      best = p;
      moved = by;
    }
  }
  return best ?? asked;
}

export function buildBridge(w: World, p: StructurePlan, kind: 'rail' | 'road' = 'rail'): number {
  const id = w.bridges.length;
  w.bridges.push({ id, owner: w.player, kind, x0: p.x0, y0: p.y0, x1: p.x1, y1: p.y1, dir: p.dir, base: p.h });
  for (const [x, y] of [
    [p.x0, p.y0],
    [p.x1, p.y1],
  ]) {
    const i = w.idx(x, y);
    clearTile(w, x, y);
    ensureFoundation(w, x, y);
    w.obj[i] = Obj.BridgeHead;
    w.objData[i] = id;
    if (kind === 'road') {
      if (!w.road[i]) {
        w.roadOwner[i] = w.player;
        w.roadTown[i] = 0;
      }
      w.road[i] = p.dir === SE || p.dir === NW ? ROAD_ALONG_X : ROAD_ALONG_Y;
    } else {
      w.track[i] = bit(axisPiece(p.dir));
      w.railOwner[i] = w.player;
    }
    w.touch(x, y);
  }
  for (let k = 1; k <= p.span; k++) {
    const x = p.x0 + EDGE_DX[p.dir] * k;
    const y = p.y0 + EDGE_DY[p.dir] * k;
    const i = w.idx(x, y);
    if (w.obj[i] === Obj.Trees) {
      w.obj[i] = Obj.None;
      w.objData[i] = 0;
    }
    w.bridgeAt[i] = id;
    w.touch(x, y);
  }
  return id;
}

/** Tiles (pontas + meio) de um túnel ou ponte. */
export function structureTiles(s: { x0: number; y0: number; dir: number }, span: number) {
  const out: { x: number; y: number }[] = [];
  for (let k = 0; k <= span + 1; k++) out.push({ x: s.x0 + EDGE_DX[s.dir] * k, y: s.y0 + EDGE_DY[s.dir] * k });
  return out;
}

export function structureSpan(s: { x0: number; y0: number; x1: number; y1: number }) {
  return Math.abs(s.x1 - s.x0) + Math.abs(s.y1 - s.y0) - 1;
}

function removeStructure(w: World, kind: 'tunnel' | 'bridge', id: number) {
  const s = kind === 'tunnel' ? w.tunnels[id] : w.bridges[id];
  if (!s || s.removed) return;
  s.removed = true;
  const tiles = structureTiles(s, structureSpan(s));
  tiles.forEach((t, k) => {
    const i = w.idx(t.x, t.y);
    if (k === 0 || k === tiles.length - 1) {
      w.obj[i] = Obj.None;
      w.objData[i] = 0;
      clearTrack(w, i);
      w.clearSignals(i);
      if (kind === 'bridge' && (s as Bridge).kind === 'road') {
        w.road[i] = 0;
        w.roadOwner[i] = 0;
      }
      if (kind === 'bridge') w.foundation[i] = 0;
    } else if (kind === 'tunnel') w.tunnelAt[i] = -1;
    else w.bridgeAt[i] = -1;
    w.touch(t.x, t.y);
  });
}

// ------------------------------------------------------------------ depósito ferroviário

/** Portão do depósito: virado para um trilho seu que chega nesta borda ou que dá para ligar a ela (`railLinks`); senão, para o mouse. */
export function railDepotDirFor(w: World, x: number, y: number, fu: number, fv: number) {
  const mids = [
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0, 0.5],
  ];
  let best = -1;
  let bd = Infinity;
  for (let e = 0; e < 4; e++) {
    const nx = x + EDGE_DX[e];
    const ny = y + EDGE_DY[e];
    let score = (mids[e][0] - fu) ** 2 + (mids[e][1] - fv) ** 2;
    if (w.inside(nx, ny) && w.ownsRail(w.idx(nx, ny))) {
      const bits = w.track[w.idx(nx, ny)];
      const oe = opposite(e);
      for (let p = 0; p < 6; p++) {
        if (bits & bit(p) && (PIECE_EDGES[p][0] === oe || PIECE_EDGES[p][1] === oe)) score -= 10;
      }
      if (railLinks(w, x, y, e).length) score -= 5;
    }
    if (score < bd) {
      bd = score;
      best = e;
    }
  }
  return best;
}

export function checkRailDepot(w: World, x: number, y: number, dir: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.RailDepot) return w.ownsRail(i) ? { ok: true, cost: 0, noop: true } : fail(NOT_YOURS);
  if (w.terrain[i] === Terrain.Water) return fail('Não é possível construir sobre a água');
  const blocked = blockedByObject(w.obj[i]);
  if (blocked) return fail(blocked);
  if (w.road[i] || w.track[i]) return fail('O terreno precisa estar livre');
  if (w.bridgeAt[i] >= 0) return fail('Ponte no caminho');
  if (dir < 0) return fail('Escolha o lado do portão');
  const fnd = needsFoundation(w, x, y);
  if (fnd && !w.edgesAtTop(x, y, [dir])) return fail(SLOPE_GATE);
  return { ok: true, cost: COST.railDepot + clearCost(w, i) + (fnd ? COST.foundation : 0) };
}

export function buildRailDepot(w: World, x: number, y: number, dir: number): number {
  const i = w.idx(x, y);
  clearTile(w, x, y);
  ensureFoundation(w, x, y);
  const id = w.railDepots.length;
  const town = w.nearestTown(x, y);
  const same = w.railDepots.filter((d) => !d.removed && w.nearestTown(d.x, d.y) === town).length;
  w.railDepots.push({ id, name: `Depósito ${town?.name ?? ''}${same ? ` ${same + 1}` : ''}`.trim(), x, y, dir });
  w.obj[i] = Obj.RailDepot;
  w.objData[i] = id;
  w.track[i] = bit(axisPiece(dir));
  w.railOwner[i] = w.player;
  w.touch(x, y);
  return id;
}

// ------------------------------------------------------------------ pontos de passagem

export function checkWaypoint(w: World, x: number, y: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  if (w.track[i] && !w.ownsRail(i)) return fail(NOT_YOURS);
  if (w.obj[i] === Obj.Waypoint) return { ok: true, cost: 0, noop: true };
  const t = w.track[i];
  if (t !== bit(TRACK_X) && t !== bit(TRACK_Y)) return fail('Precisa de um trilho reto, sem desvios');
  const blocked = blockedByObject(w.obj[i]);
  if (blocked) return fail(blocked);
  if (w.road[i]) return fail('Não é possível na passagem de nível');
  if (w.signal[i]) return fail('Remova o sinal primeiro');
  if (!w.isFlat(x, y)) return fail(NEED_FLAT);
  return { ok: true, cost: COST.waypoint + clearCost(w, i) };
}

export function buildWaypoint(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  clearTile(w, x, y);
  const id = w.waypoints.length;
  const town = w.nearestTown(x, y);
  const same = w.waypoints.filter((p) => !p.removed && w.nearestTown(p.x, p.y) === town).length;
  w.waypoints.push({ id, name: `Passagem ${town?.name ?? ''}${same ? ` ${same + 1}` : ''}`.trim(), x, y, axis: w.track[i] === bit(TRACK_X) ? 0 : 1 });
  w.obj[i] = Obj.Waypoint;
  w.objData[i] = id;
  w.touch(x, y);
  return id;
}

// ------------------------------------------------------------------ demolição

/** De quem é o que se demoliria neste tile (0 = de ninguém, ou da cidade). */
export function ownerAt(w: World, i: number): number {
  const o = w.obj[i];
  if (o === Obj.Station || o === Obj.RoadStop) return w.stations[w.station[i]]?.owner ?? 0;
  if (o === Obj.Depot) return w.depots[w.objData[i]]?.owner ?? 0;
  if (o === Obj.BridgeHead) return w.bridges[w.objData[i]]?.owner ?? 0;
  if (o === Obj.Tunnel) return w.tunnels[w.objData[i]]?.owner ?? 0;
  if (w.track[i]) return w.railOwner[i];
  return w.road[i] ? w.roadOwner[i] : 0;
}

export function checkDemolish(w: World, x: number, y: number): Check {
  if (!w.inside(x, y)) return fail('Fora do mapa');
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.Industry) return fail('Indústrias não podem ser demolidas');
  const owner = ownerAt(w, i);
  if (owner && owner !== w.player) return fail(NOT_YOURS);
  if (o === Obj.House) {
    const angry = townRefuses(w, x, y, RATING_DEMOLISH_MIN);
    if (angry) return fail(`A prefeitura de ${angry.name} não deixa você demolir casas`);
  }
  if (o === Obj.Tunnel) return { ok: true, cost: COST.removeTunnel };
  if (o === Obj.RailDepot) return { ok: true, cost: COST.removeRailDepot };
  if (o === Obj.Waypoint) return { ok: true, cost: COST.removeWaypoint };
  if (o === Obj.BridgeHead) return { ok: true, cost: COST.removeBridge };
  if (o === Obj.Station) return { ok: true, cost: COST.removeStation };
  if (o === Obj.House) return { ok: true, cost: COST.removeHouse };
  if (o === Obj.Depot) return { ok: true, cost: COST.removeDepot };
  if (o === Obj.RoadStop) return { ok: true, cost: COST.removeStop };
  if (w.track[i]) {
    let n = 0;
    for (let p = 0; p < 6; p++) if (w.track[i] & bit(p)) n++;
    return { ok: true, cost: n * COST.removeTrack };
  }
  if (w.road[i]) return w.roadOwner[i] ? { ok: true, cost: COST.removeRoad } : fail('A estrada pertence à cidade');
  if (o === Obj.Trees) return { ok: true, cost: (w.objData[i] & 7) * COST.removeTree };
  if (w.terrain[i] === Terrain.Field) return { ok: true, cost: COST.removeField };
  return { ok: true, cost: 0, noop: true };
}

function removeStationTile(w: World, i: number, x: number, y: number) {
  const st = w.stations[w.station[i]];
  if (st) {
    st.tiles = st.tiles.filter((t) => t.x !== x || t.y !== y);
    if (!st.tiles.length) st.removed = true;
  }
  w.station[i] = -1;
}

export function demolish(w: World, x: number, y: number) {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.Tunnel || o === Obj.BridgeHead) {
    removeStructure(w, o === Obj.Tunnel ? 'tunnel' : 'bridge', w.objData[i]);
    return;
  }
  if (o === Obj.Waypoint) {
    const p = w.waypoints[w.objData[i]];
    if (p) p.removed = true;
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
    w.touch(x, y);
    return;
  }
  if (o === Obj.RailDepot) {
    const d = w.railDepots[w.objData[i]];
    if (d) d.removed = true;
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
    clearTrack(w, i);
    w.foundation[i] = 0;
    w.touch(x, y);
    return;
  }
  if (o === Obj.Station) {
    removeStationTile(w, i, x, y);
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
    clearTrack(w, i);
    w.clearSignals(i);
  } else if (o === Obj.RoadStop) {
    removeStationTile(w, i, x, y);
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
  } else if (o === Obj.Depot) {
    const d = w.depots[w.objData[i]];
    if (d) {
      d.removed = true;
      const nx = x + EDGE_DX[d.dir];
      const ny = y + EDGE_DY[d.dir];
      if (w.inside(nx, ny)) {
        w.road[w.idx(nx, ny)] &= ~(1 << opposite(d.dir));
        w.touch(nx, ny);
      }
    }
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
    w.road[i] = 0;
    w.roadOwner[i] = 0;
    w.terrain[i] = Terrain.Grass;
  } else if (o === Obj.House) {
    const def = HOUSES[w.objData[i]];
    const town = w.towns[w.townAt[i]];
    if (town && def) town.population = Math.max(0, town.population - def.pop);
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
    w.terrain[i] = Terrain.Grass;
  } else if (w.track[i]) {
    clearTrack(w, i);
    w.clearSignals(i);
  } else if (w.road[i] && w.roadOwner[i]) {
    w.road[i] = 0;
    w.roadOwner[i] = 0;
  } else if (o === Obj.Trees) {
    w.obj[i] = Obj.None;
    w.objData[i] = 0;
  } else if (w.terrain[i] === Terrain.Field) {
    clearTile(w, x, y);
  }
  if (!w.track[i] && !w.road[i] && (w.obj[i] === Obj.None || w.obj[i] === Obj.Trees)) w.foundation[i] = 0;
  w.touch(x, y);
}

/** Converte uma sequência de tiles (com direção de chegada) em peças de trilho. */
export function piecesForPath(
  nodes: { x: number; y: number; dir: number }[],
  exitDir: number,
): { x: number; y: number; piece: number }[] {
  const out: { x: number; y: number; piece: number }[] = [];
  for (let k = 0; k < nodes.length; k++) {
    const entry = (nodes[k].dir + 2) & 3;
    const exit = k < nodes.length - 1 ? nodes[k + 1].dir : exitDir;
    for (let p = 0; p < 6; p++) {
      const [a, b] = PIECE_EDGES[p];
      if ((a === entry && b === exit) || (a === exit && b === entry)) {
        out.push({ x: nodes[k].x, y: nodes[k].y, piece: p });
        break;
      }
    }
  }
  return out;
}

export { axisPiece };
