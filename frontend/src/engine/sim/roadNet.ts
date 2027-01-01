import { EDGE_DX, EDGE_DY, Obj, opposite } from '../world/types';
import type { World } from '../world/World';
import { roadNeighbor } from './RoadVehicle';

/**
 * A malha de ruas já percorrida: que pontos e garagens há em cada pedaço ligado. Quem sai de um ponto só precisa saber se ainda chega ao
 * próximo; sem isso cada ônibus e caminhão percorria a cidade inteira para responder. Fica guardada até uma rua mudar, e cada pedaço só
 * é percorrido quando alguém pergunta.
 */
export interface RoadNet {
  /** muda toda vez que uma rua, um ponto ou uma garagem muda */
  version: number;
  /** tiles que tinham rua da última vez em que mudaram */
  readonly paved: Uint8Array;
  /** pedaço de cada tile (0 = ainda não visto) */
  readonly part: Int32Array;
  readonly parts: Part[];
}

interface Part {
  /** os pontos: estação × 2 + 1 se for de caminhão */
  stops: Set<number>;
  garages: Set<number>;
  /** de qualquer tile dele se chega a todos os outros. Falso onde uma rua embaixo da ponte aponta para a cabeceira: ali só se vai */
  even: boolean;
}

const nets = new WeakMap<World, RoadNet>();
let version = 0;

export function roadNet(w: World): RoadNet {
  const known = nets.get(w);
  if (known) return known;
  const net: RoadNet = { version: ++version, paved: w.road.map((r) => (r ? 1 : 0)), part: new Int32Array(w.size * w.size), parts: [] };
  nets.set(w, net);
  // toda obra avisa depois de mexer no tile (`World.touch`)
  w.onTileChange((x, y) => {
    const i = w.idx(x, y);
    const now = w.road[i] ? 1 : 0;
    if (!now && !net.paved[i]) return;
    net.paved[i] = now;
    net.version = ++version;
    if (!net.parts.length) return;
    net.parts.length = 0;
    net.part.fill(0);
  });
  return net;
}

/** O pedaço de que o tile faz parte. Da garagem só se sai: o dela é o da rua em frente. */
function partOf(w: World, x: number, y: number): Part | null {
  const net = roadNet(w);
  let start = w.idx(x, y);
  if (w.obj[start] === Obj.Depot) {
    let out = -1;
    for (let e = 0; e < 4 && out < 0; e++) out = roadNeighbor(w, x, y, e);
    if (out < 0) return null;
    start = out;
  }
  if (net.part[start]) return net.parts[net.part[start] - 1];
  const N = w.size;
  const part: Part = { stops: new Set(), garages: new Set(), even: true };
  net.parts.push(part);
  const id = net.parts.length;
  const queue = [start];
  net.part[start] = id;
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k];
    const ix = i % N;
    const iy = (i / N) | 0;
    if (w.obj[i] === Obj.RoadStop && w.station[i] >= 0) part.stops.add(w.station[i] * 2 + (w.objData[i] & 1));
    for (let e = 0; e < 4; e++) {
      const n = roadNeighbor(w, ix, iy, e);
      if (n < 0) {
        if (w.roadLink(ix, iy, e, true)) part.garages.add(w.objData[w.idx(ix + EDGE_DX[e], iy + EDGE_DY[e])]);
        continue;
      }
      if (roadNeighbor(w, n % N, (n / N) | 0, opposite(e)) !== i) part.even = false;
      if (net.part[n]) continue;
      net.part[n] = id;
      queue.push(n);
    }
  }
  return part;
}

/** Dá para chegar de (x, y) a este ponto de ônibus ou de carga? `null` = só percorrendo as ruas para saber. */
export function stopInReach(w: World, x: number, y: number, kind: 'bus' | 'truck', station: number): boolean | null {
  const part = partOf(w, x, y);
  return !part ? false : part.even ? part.stops.has(station * 2 + (kind === 'truck' ? 1 : 0)) : null;
}

/** As garagens a que se chega de (x, y), em qualquer ordem. `null` = só percorrendo as ruas para saber. */
export function garagesInReach(w: World, x: number, y: number): ReadonlySet<number> | null {
  const part = partOf(w, x, y);
  return !part ? NONE : part.even ? part.garages : null;
}

const NONE: ReadonlySet<number> = new Set();
