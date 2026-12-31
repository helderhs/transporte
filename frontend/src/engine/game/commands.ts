import { CARGO_IDS, type CargoId } from '../economy/cargo';
import { GAP_MAX, GAP_MIN, type SignalKind } from '../rail/signalPlan';
import type { Placement } from '../rail/track';
import { CAR_SPECS, type CarSpecId, type Piece } from '../sim/catalog';
import { ROAD_VEHICLE_SPEC, type RoadCargo } from '../sim/CompanyVehicle';
import type { OrderAction, OrderPatch } from '../sim/orderEdit';
import { type RoadPlacement, STATION_DRAG } from '../world/construction';
import type { TerraMode } from '../world/terraform';
import type { WorldSettings } from './settings';

/**
 * Tudo o que um jogador pode fazer num mundo. A tela só pede; quem cumpre é `Game.apply`, igual no servidor e em cada jogador.
 * Por isso um comando leva só números e textos, nunca objetos do jogo, e `readCommand` confere cada campo do que chega de fora.
 */
export type OrderCommand =
  | Exclude<OrderAction, { from: unknown } | { type: 'set' }>
  | { type: 'share'; from: string }
  | { type: 'copy'; from: string }
  /** `wait: null` tira a espera mínima (o que não vem no comando fica como está) */
  | { type: 'set'; i: number; patch: Omit<OrderPatch, 'wait'> & { wait?: number | null } };

export type Command =
  | { type: 'track'; pieces: Placement[] }
  | { type: 'signal'; sx: number; sy: number; ex: number; ey: number; kind: SignalKind; every: number; lanes: boolean }
  | { type: 'bridge'; x0: number; y0: number; x1: number; y1: number; kind: 'rail' | 'road' }
  | { type: 'tunnel'; x: number; y: number }
  | { type: 'waypoint'; x: number; y: number }
  | { type: 'station'; tiles: { x: number; y: number }[]; axis: 0 | 1 }
  | { type: 'railDepot'; x: number; y: number; dir: number }
  | { type: 'road'; pieces: RoadPlacement[] }
  | { type: 'roadStop'; x: number; y: number; kind: 'bus' | 'truck' }
  | { type: 'garage'; x: number; y: number; dir: number }
  | { type: 'terra'; mode: TerraMode; sx: number; sy: number; ex: number; ey: number }
  | { type: 'demolish'; x0: number; y0: number; x1: number; y1: number }
  | { type: 'rename'; key: string; name: string }
  | { type: 'orders'; key: string; action: OrderCommand }
  /** `call`: trem vai para a oficina, ônibus e caminhão para a garagem; de novo, desistem. Já guardados, ficam lá. */
  | { type: 'call'; key: string }
  | { type: 'assemble'; depot: number; pieces: Piece[]; train?: string; twin?: string; orders?: boolean }
  | { type: 'buyRoad'; depot: number; cargo: RoadCargo; twin?: string }
  | { type: 'stop'; key: string; on: boolean }
  | { type: 'reverse'; key: string }
  | { type: 'service'; key: string }
  | { type: 'sell'; key: string }
  | { type: 'campaign'; town: number }
  | { type: 'fund'; town: number }
  | { type: 'company'; name?: string; color?: number };

/** O que só o servidor manda. `sync` = todos esquecem o que guardavam calculado, para a gravação do mundo sair igual ao que roda. */
export type SystemCommand = { type: 'join'; name: string; color: number } | { type: 'settings'; patch: Partial<WorldSettings> } | { type: 'sync' };

export type CommandType = Command['type'];

export const NAME_MAX = 28;
/** quadros de um arrasto só, e peças de um trem */
export const MAX_PIECES = 1024;
export const MAX_ORDERS = 100;

/** Nome digitado por alguém: sem espaços sobrando nem caracteres de controle. */
export const cleanName = (s: string) => s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);

type Raw = Record<string, unknown>;

class Bad extends Error {}

const bad = (): never => {
  throw new Bad();
};
const obj = (v: unknown): Raw => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Raw) : bad());
const int = (v: unknown, min = 0, max = 4096): number => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : bad());
const num = (v: unknown, min = -4096, max = 4096): number => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : bad());
const bool = (v: unknown): boolean => (typeof v === 'boolean' ? v : bad());
const text = (v: unknown): string => (typeof v === 'string' && v.length <= 200 ? cleanName(v) : bad());
const key = (v: unknown): string => (typeof v === 'string' && /^[tr]\d{1,9}$/.test(v) ? v : bad());
const one = <const T extends string>(v: unknown, list: readonly T[]): T => (list.includes(v as T) ? (v as T) : bad());
const list = <T>(v: unknown, max: number, read: (r: Raw) => T): T[] => (Array.isArray(v) && v.length > 0 && v.length <= max ? v.map((r) => read(obj(r))) : bad());
const maybe = <T>(v: unknown, read: (v: unknown) => T): T | undefined => (v === undefined ? undefined : read(v));

const ID = [0, 1e6] as const;
const spot = (r: Raw) => ({ x: int(r.x), y: int(r.y) });

function piece(r: Raw): Piece {
  const spec = one(r.spec, Object.keys(CAR_SPECS) as CarSpecId[]);
  const cargo = r.cargo === null ? null : one(r.cargo, CARGO_IDS as readonly CargoId[]);
  // um vagão leva uma das cargas dele; a locomotiva, nenhuma
  if (cargo ? !CAR_SPECS[spec].capacity[cargo] : Object.keys(CAR_SPECS[spec].capacity).length > 0) bad();
  return { spec, cargo, flip: bool(r.flip), own: r.own === null ? null : int(r.own) };
}

function patch(r: Raw) {
  const out: Extract<OrderCommand, { type: 'set' }>['patch'] = {};
  if (r.load !== undefined) out.load = one(r.load, ['normal', 'full', 'none']);
  if (r.unload !== undefined) out.unload = one(r.unload, ['normal', 'unload', 'none']);
  if (r.via !== undefined) out.via = bool(r.via);
  if (r.wait !== undefined) out.wait = r.wait === null ? null : num(r.wait, 0, 10_000);
  if (r.cond !== undefined) out.cond = one(r.cond, ['always', 'load', 'reliability', 'service']);
  if (r.cmp !== undefined) out.cmp = one(r.cmp, ['lt', 'ge']);
  if (r.value !== undefined) out.value = num(r.value, 0, 100);
  if (r.target !== undefined) out.target = int(r.target, 0, MAX_ORDERS);
  return out;
}

function orderAction(r: Raw): OrderCommand {
  const i = () => int(r.i, 0, MAX_ORDERS);
  switch (r.type) {
    case 'add':
      return { type: 'add', kind: one(r.kind, ['station', 'depot', 'waypoint']), target: int(r.target, ...ID) };
    case 'set':
      return { type: 'set', i: i(), patch: patch(obj(r.patch)) };
    case 'remove':
    case 'skipTo':
      return { type: r.type, i: i() };
    case 'move':
      return { type: 'move', i: i(), d: r.d === 1 ? 1 : r.d === -1 ? -1 : bad() };
    case 'share':
    case 'copy':
      return { type: r.type, from: key(r.from) };
    case 'autofill':
      return { type: 'autofill', on: bool(r.on) };
    case 'addJump':
    case 'clear':
    case 'unshare':
    case 'resetLateness':
      return { type: r.type };
  }
  return bad();
}

function read(r: Raw): Command {
  const drag = () => ({ sx: num(r.sx), sy: num(r.sy), ex: num(r.ex), ey: num(r.ey) });
  const box = () => ({ x0: int(r.x0), y0: int(r.y0), x1: int(r.x1), y1: int(r.y1) });
  const dir = () => int(r.dir, 0, 3);
  switch (r.type) {
    case 'track':
      return { type: 'track', pieces: list(r.pieces, MAX_PIECES, (p) => ({ x: int(p.x, -4096), y: int(p.y, -4096), piece: int(p.piece, 0, 5) })) };
    case 'signal':
      return { type: 'signal', ...drag(), kind: one(r.kind, ['oneway', 'twoway', 'erase']), every: int(r.every, GAP_MIN, GAP_MAX), lanes: bool(r.lanes) };
    case 'bridge':
      return { type: 'bridge', ...box(), kind: one(r.kind, ['rail', 'road']) };
    case 'tunnel':
    case 'waypoint':
      return { type: r.type, ...spot(r) };
    case 'station':
      return { type: 'station', tiles: list(r.tiles, STATION_DRAG ** 2, spot), axis: r.axis === 0 ? 0 : r.axis === 1 ? 1 : bad() };
    case 'railDepot':
    case 'garage':
      return { type: r.type, ...spot(r), dir: dir() };
    case 'road':
      return { type: 'road', pieces: list(r.pieces, MAX_PIECES, (p) => ({ ...spot(p), add: int(p.add, 1, 15) })) };
    case 'roadStop':
      return { type: 'roadStop', ...spot(r), kind: one(r.kind, ['bus', 'truck']) };
    case 'terra':
      return { type: 'terra', mode: one(r.mode, ['raise', 'lower', 'level']), ...drag() };
    case 'demolish':
      return { type: 'demolish', ...box() };
    case 'rename':
      return { type: 'rename', key: key(r.key), name: text(r.name) };
    case 'orders':
      return { type: 'orders', key: key(r.key), action: orderAction(obj(r.action)) };
    case 'call':
    case 'reverse':
    case 'service':
    case 'sell':
      return { type: r.type, key: key(r.key) };
    case 'stop':
      return { type: 'stop', key: key(r.key), on: bool(r.on) };
    case 'assemble':
      return { type: 'assemble', depot: int(r.depot, ...ID), pieces: list(r.pieces, MAX_PIECES, piece), train: maybe(r.train, key), twin: maybe(r.twin, key), orders: maybe(r.orders, bool) };
    case 'buyRoad':
      return { type: 'buyRoad', depot: int(r.depot, ...ID), cargo: one(r.cargo, Object.keys(ROAD_VEHICLE_SPEC) as RoadCargo[]), twin: maybe(r.twin, key) };
    case 'campaign':
    case 'fund':
      return { type: r.type, town: int(r.town, ...ID) };
    case 'company':
      return { type: 'company', name: maybe(r.name, text), color: maybe(r.color, (v) => int(v, 0, 0xffffff)) };
  }
  return bad();
}

/** Confere um comando que veio de fora (null = não é um comando). */
export function readCommand(raw: unknown): Command | null {
  try {
    return read(obj(raw));
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}
