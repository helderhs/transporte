import { Rng } from '../core/rng';
import { CompanyVehicle } from '../sim/CompanyVehicle';
import { setTrainOrder, trainOrder } from '../sim/pbs';
import { RoadVehicle } from '../sim/RoadVehicle';
import { Train } from '../sim/Train';
import { newBook, YEAR, type Company } from '../world/company';
import { World } from '../world/World';
import { Game } from './Game';
import { SOLO, type WorldSettings } from './settings';

/**
 * O mundo inteiro num bloco de bytes: um cabeçalho em JSON (tudo o que é lista ou objeto) e os arrays do mapa, crus. Quem carrega continua
 * exatamente de onde o outro estava. O servidor faz `sync` antes de tirar uma cópia: aí quem segue rodando e quem carrega ficam iguais.
 */

const MAGIC = 0x314b4c4b; // "KLK1"
export const SAVE_VERSION = 1;

// ------------------------------------------------------------ objetos que se apontam uns aos outros

/**
 * Listas e objetos viram nós numerados, e cada referência é o número do nó. Assim o que é compartilhado continua compartilhado: a mesma
 * lista de ordens em dois caminhões, o vagão e o compartimento de carga dele, o veículo que está sendo ultrapassado.
 */
interface Graph {
  /** campos de cada formato de objeto; o primeiro é a classe ('' = objeto simples, '[' lista, 'S' conjunto, 'M' mapa) */
  shapes: string[][];
  /** [formato, ...valores]; o nó 0 é a raiz */
  nodes: unknown[][];
}

/** Objetos com comportamento: ao carregar nascem pelo construtor, então campo criado depois da gravação já vem com o valor inicial. */
const CLASSES: Record<string, { is: new (...args: never[]) => object; blank: () => object }> = {
  Train: { is: Train, blank: () => new Train(0, '', [], [], 0) },
  CompanyVehicle: { is: CompanyVehicle, blank: () => new CompanyVehicle(0, '', 'bus', 1, 0, 0, 0, 0) },
  RoadVehicle: { is: RoadVehicle, blank: () => new RoadVehicle(0, 'car_0', 0, 0, 0, 0, 1) },
};
const classOf = (o: object) => Object.keys(CLASSES).find((k) => o.constructor === CLASSES[k].is) ?? '';

/** o que o JSON não sabe escrever */
const ODD: [string, unknown][] = [['u', undefined], ['i', Infinity], ['-i', -Infinity], ['n', NaN], ['-0', -0]];

export function pack(root: unknown): Graph {
  const shapes: string[][] = [];
  const shapeIds = new Map<string, number>();
  const ids = new Map<object, number>();
  const queue: object[] = [];
  const nodes: unknown[][] = [];
  const shape = (keys: string[]) => {
    const k = keys.join('\n');
    let id = shapeIds.get(k);
    if (id === undefined) {
      shapeIds.set(k, (id = shapes.length));
      shapes.push(keys);
    }
    return id;
  };
  const value = (v: unknown): unknown => {
    if (typeof v === 'object' && v !== null) {
      let id = ids.get(v);
      if (id === undefined) {
        ids.set(v, (id = queue.length));
        queue.push(v);
      }
      return [id];
    }
    const odd = ODD.find(([, x]) => Object.is(x, v));
    return odd ? [odd[0]] : v;
  };
  value(root);
  for (const o of queue) {
    if (Array.isArray(o)) nodes.push([shape(['[']), ...o.map(value)]);
    else if (o instanceof Set) nodes.push([shape(['S']), ...[...o].map(value)]);
    else if (o instanceof Map) nodes.push([shape(['M']), ...[...o].flat().map(value)]);
    else {
      const keys = Object.keys(o);
      nodes.push([shape([classOf(o), ...keys]), ...keys.map((k) => value((o as Record<string, unknown>)[k]))]);
    }
  }
  return { shapes, nodes };
}

export function unpack(g: Graph): unknown {
  const made = g.nodes.map(([s]) => {
    const [cls] = g.shapes[s as number];
    return cls === '[' ? [] : cls === 'S' ? new Set() : cls === 'M' ? new Map() : cls ? CLASSES[cls].blank() : {};
  });
  const value = (v: unknown) => {
    if (!Array.isArray(v)) return v;
    const [k] = v as [number | string];
    // nada no jogo vale NaN de propósito: é o que ficou de uma conta que dividia por zero (carga de estação largada), e volta a zero
    if (k === 'n') return 0;
    return typeof k === 'number' ? made[k] : ODD.find(([name]) => name === k)![1];
  };
  g.nodes.forEach(([s, ...vals], n) => {
    const [cls, ...keys] = g.shapes[s as number];
    const o = made[n];
    if (cls === '[') for (const v of vals) (o as unknown[]).push(value(v));
    else if (cls === 'S') for (const v of vals) (o as Set<unknown>).add(value(v));
    else if (cls === 'M') for (let i = 0; i < vals.length; i += 2) (o as Map<unknown, unknown>).set(value(vals[i]), value(vals[i + 1]));
    else keys.forEach((k, i) => ((o as Record<string, unknown>)[k] = value(vals[i])));
  });
  return made[0];
}

// ------------------------------------------------------------ o mundo

/** os arrays do mapa, na ordem em que são gravados (nome novo entra no fim) */
const grids = (w: World) =>
  ({
    terrain: w.terrain,
    variant: w.variant,
    track: w.track,
    signal: w.signal,
    railed: w['railed'],
    road: w.road,
    roadTown: w.roadTown,
    roadOwner: w.roadOwner,
    railOwner: w.railOwner,
    obj: w.obj,
    objData: w.objData,
    fieldId: w.fieldId,
    crop: w.crop,
    station: w.station,
    industryAt: w.industryAt,
    townAt: w.townAt,
    heights: w.heights,
    tunnelAt: w.tunnelAt,
    bridgeAt: w.bridgeAt,
    foundation: w.foundation,
  }) as Record<string, Uint8Array | Uint16Array | Int16Array>;

const LISTS = ['towns', 'tunnels', 'bridges', 'stations', 'industries', 'depots', 'railDepots', 'waypoints'] as const;
const CLOCKS = ['tick', 'day', 'date', 'townDay', 'townMonth', 'nextTrainId', 'nextRoadId'] as const;

interface Saved {
  settings: WorldSettings;
  companies: Company[];
  lists: Record<(typeof LISTS)[number], never[]>;
  signalTiles: Set<number>;
  reservations: Map<number, number>;
  closedCrossings: Set<number>;
  clocks: Record<(typeof CLOCKS)[number], number>;
  eco: number[];
  rng: number;
  rev: number;
  maxHeight: number;
  trains: Train[];
  fleet: CompanyVehicle[];
  cars: RoadVehicle[];
  /** ordem em que as reservas percorrem os trens */
  order: number[];
}

interface Header {
  version: number;
  size: number;
  seed: number;
  /** nome e bytes de cada array, na ordem em que vêm */
  grids: [string, number][];
  state: Graph;
}

export function saveGame(g: Game): Uint8Array {
  const w = g.world;
  const saved: Saved = {
    settings: w.settings,
    companies: w.companies,
    lists: Object.fromEntries(LISTS.map((k) => [k, w[k]])) as unknown as Saved['lists'],
    signalTiles: w.signalTiles,
    reservations: w.reservations,
    closedCrossings: w.closedCrossings,
    clocks: Object.fromEntries(CLOCKS.map((k) => [k, g[k]])) as Saved['clocks'],
    eco: g.eco.clocks,
    rng: g.rng.state,
    rev: w.rev,
    maxHeight: w.maxHeight,
    trains: g.trains,
    fleet: g.fleet,
    cars: g.cars,
    order: trainOrder(w),
  };
  const arrays = Object.entries(grids(w));
  const header: Header = { version: SAVE_VERSION, size: w.size, seed: w.seed, grids: arrays.map(([k, a]) => [k, a.byteLength]), state: pack(saved) };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + json.length + arrays.reduce((n, [, a]) => n + a.byteLength, 0));
  new DataView(out.buffer).setUint32(0, MAGIC, true);
  new DataView(out.buffer).setUint32(4, json.length, true);
  out.set(json, 8);
  let at = 8 + json.length;
  for (const [, a] of arrays) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at);
    at += a.byteLength;
  }
  return out;
}

export function loadGame(bytes: Uint8Array): Game {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('Isto não é um mundo gravado');
  const length = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + length))) as Header;
  if (header.version > SAVE_VERSION) throw new Error('Mundo gravado por uma versão mais nova do jogo');
  const s = unpack(header.state) as Saved;
  // multiplicador criado depois da gravação vale o de sempre
  const w = new World(header.size, header.seed, { ...SOLO, ...s.settings });
  const into = grids(w);
  let at = 8 + length;
  for (const [name, size] of header.grids) {
    const a = into[name];
    if (a) new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(bytes.subarray(at, at + size));
    at += size;
  }
  w.companies = s.companies;
  // mundo gravado antes das finanças: as contas começam agora, e o que os veículos já renderam fica fora do ano que se mostra
  if (w.companies.some((c) => !c.books)) {
    w.companies = w.companies.map(({ id, name, color, money }) => ({ id, name, color, money, books: [newBook()] }));
    for (const v of [...s.trains, ...s.fleet]) v.marks = Array(YEAR).fill(v.profit);
  }
  // gravado antes de o gasto ser anotado à parte: do que passou só se sabe o saldo. O mês que fechou no vermelho conta como gasto
  // e o outro como recebido
  for (const v of [...s.trains, ...s.fleet]) {
    if (v.costMarks.length === v.marks.length && (v.costs || v.profit >= 0)) continue;
    let was = 0;
    let costs = 0;
    const until = (now: number) => {
      costs += Math.max(0, was - now);
      was = now;
      return costs;
    };
    v.costMarks = v.marks.map(until);
    v.costs = until(v.profit);
    v.before = v.profit;
  }
  // gravado antes de o trem preferir o depósito que está no trajeto
  for (const t of s.trains) t.dueStops ??= 0;
  for (const k of LISTS) (w as unknown as Saved['lists'])[k] = s.lists[k] ?? [];
  for (const i of s.signalTiles) w.signalTiles.add(i);
  for (const [k, v] of s.reservations) w.reservations.set(k, v);
  // gravado antes de as indústrias crescerem
  for (const i of w.industries) for (const o of Object.values(i.out ?? {})) o.level ??= 1;
  // gravado antes de o cuidado com o veículo contar no serviço
  for (const st of w.stations) for (const g of Object.values(st.cargo ?? {})) g.lastCare ??= 100;
  w.closedCrossings = s.closedCrossings;
  w.rev = s.rev;
  w.maxHeight = s.maxHeight;
  const g = new Game(w, new Rng(s.rng));
  for (const k of CLOCKS) g[k] = s.clocks[k];
  g.eco.clocks = s.eco;
  g.trains = s.trains;
  g.fleet = s.fleet;
  g.cars = s.cars;
  const byId = new Map(g.trains.map((t) => [t.id, t]));
  setTrainOrder(w, s.order.flatMap((id) => byId.get(id) ?? []));
  // um mundo aberto em pausa já mostra quem está na fila
  g.lineUp();
  return g;
}
