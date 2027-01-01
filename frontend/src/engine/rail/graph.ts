import { EDGE_DX, EDGE_DY, EDGE_MID, Obj, opposite } from '../world/types';
import type { World } from '../world/World';
import { axisPiece, bit, LAYER_BRIDGE, LAYER_DEPOT, LAYER_GROUND, LAYER_TUNNEL, makeSeg, PIECE_EDGES, reverseSeg, type Seg } from './track';

/**
 * Grafo da ferrovia: a partir de um trecho, quais trechos vêm a seguir.
 * Além dos trilhos comuns, entende túneis (camada 1) e pontes (camada 2): ao sair da boca do
 * túnel / cabeceira da ponte em direção à estrutura, o trem segue em linha reta por trechos
 * "virtuais" até a outra ponta.
 */

/** Borda que aponta para dentro da estrutura (túnel/ponte) num tile de boca/cabeceira; -1 se não for. */
export function structureInward(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.Tunnel) {
    const t = w.tunnels[w.objData[i]];
    if (!t || t.removed) return -1;
    return x === t.x0 && y === t.y0 ? t.dir : opposite(t.dir);
  }
  if (o === Obj.BridgeHead) {
    const b = w.bridges[w.objData[i]];
    if (!b || b.removed) return -1;
    return x === b.x0 && y === b.y0 ? b.dir : opposite(b.dir);
  }
  return -1;
}

function structureId(w: World, x: number, y: number, layer: number): number {
  const i = w.idx(x, y);
  if (layer === LAYER_TUNNEL) return w.obj[i] === Obj.Tunnel ? w.objData[i] : w.tunnelAt[i];
  return w.obj[i] === Obj.BridgeHead ? w.objData[i] : w.bridgeAt[i];
}

/** Por onde se sai de um tile com estas peças, entrando por uma borda: índice = peças × 4 + borda. */
const EXITS = Array.from({ length: 64 * 4 }, (_, k) =>
  PIECE_EDGES.flatMap(([a, b], piece) => {
    const entry = k & 3;
    return (k >> 2) & bit(piece) && (a === entry || b === entry) ? [{ piece, to: a === entry ? b : a }] : [];
  }),
);

/**
 * @param depotTarget id do depósito para onde o trem está indo: só então ele pode entrar no galpão.
 */
export function nextSegs(w: World, s: Seg, depotTarget = -1): Seg[] {
  // depósito: o trilho do tile termina na parede do fundo; "entrar" leva a trechos virtuais lá dentro
  const dep = w.railDepotAt(s.x, s.y);
  if (dep && s.to === opposite(dep.dir)) {
    if (s.layer === LAYER_DEPOT) return [makeSeg(s.x, s.y, s.piece, s.from, s.to, LAYER_DEPOT)];
    return depotTarget === dep.id ? [makeSeg(s.x, s.y, s.piece, s.from, s.to, LAYER_DEPOT)] : [];
  }
  const nx = s.x + EDGE_DX[s.to];
  const ny = s.y + EDGE_DY[s.to];
  if (!w.inside(nx, ny)) return [];
  const entry = opposite(s.to);
  // não entra no depósito pela parede do fundo
  const nd = w.railDepotAt(nx, ny);
  if (nd && entry === opposite(nd.dir)) return [];

  // entrando / dentro de túnel ou ponte (saindo do depósito conta como superfície)
  let layer = s.layer === LAYER_DEPOT ? LAYER_GROUND : s.layer;
  const i = w.idx(s.x, s.y);
  const ni = w.idx(nx, ny);
  if (layer === LAYER_GROUND && structureInward(w, s.x, s.y) === s.to) layer = w.obj[i] === Obj.Tunnel ? LAYER_TUNNEL : LAYER_BRIDGE;
  if (layer !== LAYER_GROUND) {
    const id = structureId(w, s.x, s.y, layer);
    const piece = axisPiece(s.to);
    const endObj = layer === LAYER_TUNNEL ? Obj.Tunnel : Obj.BridgeHead;
    if (w.obj[ni] === endObj && w.objData[ni] === id) return [makeSeg(nx, ny, piece, entry, s.to, LAYER_GROUND)];
    const midId = layer === LAYER_TUNNEL ? w.tunnelAt[ni] : w.bridgeAt[ni];
    return midId === id ? [makeSeg(nx, ny, piece, entry, s.to, layer)] : [];
  }

  // trilho comum: não entra numa boca/cabeceira "por trás"
  if (structureInward(w, nx, ny) === entry) return [];
  // cada companhia tem a própria malha: trilhos encostados de donos diferentes não se ligam
  if (w.railOwner[ni] !== w.railOwner[i]) return [];
  const out: Seg[] = [];
  for (const { piece, to } of EXITS[w.track[ni] * 4 + entry]) out.push(makeSeg(nx, ny, piece, entry, to));
  return out;
}

/** Trechos que levam até `s` (andando para trás). */
export function prevSegs(w: World, s: Seg): Seg[] {
  return nextSegs(w, reverseSeg(s)).map(reverseSeg);
}

/** Objetivo de rota: estação (qualquer trecho da plataforma), ponto de passagem ou depósito (entrando pelo portão). */
export type Goal = { kind: 'station' | 'depot' | 'waypoint'; id: number };

export function goalTest(w: World, g: Goal) {
  if (g.kind === 'station') return (s: Seg) => s.layer === LAYER_GROUND && w.station[w.idx(s.x, s.y)] === g.id && w.obj[w.idx(s.x, s.y)] === Obj.Station;
  if (g.kind === 'waypoint') {
    const p = w.waypoints[g.id];
    return (s: Seg) => !!p && !p.removed && s.layer === LAYER_GROUND && s.x === p.x && s.y === p.y;
  }
  const d = w.railDepots[g.id];
  return (s: Seg) => !!d && s.layer === LAYER_GROUND && s.x === d.x && s.y === d.y && s.from === d.dir;
}

/** Ponto (coordenadas de tile) a uma fração t do trecho. */
export function segPoint(s: Seg, t: number): [number, number] {
  const a = EDGE_MID[s.from];
  const b = EDGE_MID[s.to];
  return [s.x + a[0] + (b[0] - a[0]) * t, s.y + a[1] + (b[1] - a[1]) * t];
}

/** Altura do trilho (em níveis) a uma fração t do trecho. */
export function trackZ(w: World, s: Seg, t: number): number {
  const i = w.idx(s.x, s.y);
  if (s.layer === LAYER_DEPOT) return w.tileBase(s.x, s.y);
  if (s.layer === LAYER_TUNNEL) return w.tunnels[w.tunnelAt[i]]?.h ?? 0;
  if (s.layer === LAYER_BRIDGE) return (w.bridges[w.bridgeAt[i]]?.base ?? 0) + 1;
  const o = w.obj[i];
  if (o === Obj.BridgeHead) {
    const br = w.bridges[w.objData[i]];
    const deck = (br?.base ?? 0) + 1;
    const inward = structureInward(w, s.x, s.y);
    const entryH = inward >= 0 ? w.edgeLevel(s.x, s.y, opposite(inward)) : -1;
    const startH = entryH >= 0 ? Math.min(deck, entryH) : br?.base ?? 0;
    const k = s.to === inward ? t : 1 - t;
    return startH + (deck - startH) * k;
  }
  if (o === Obj.Tunnel) return w.tunnels[w.objData[i]]?.h ?? 0;
  const [px, py] = segPoint(s, t);
  return w.surfaceZ(px, py);
}

export const isHiddenLayer = (layer: number) => layer === LAYER_TUNNEL || layer === LAYER_DEPOT;
export { LAYER_BRIDGE, LAYER_DEPOT, LAYER_GROUND, LAYER_TUNNEL };

/** Trecho virtual entrando no galpão (sentido portão → fundo). */
export function isInwardDepotSeg(w: World, s: Seg) {
  if (s.layer !== LAYER_DEPOT) return false;
  const d = w.railDepotAt(s.x, s.y);
  return !!d && s.to === opposite(d.dir);
}

/** Trechos de um trem recém-comprado/revisado, dentro do galpão, virado para o portão. */
export function depotChain(w: World, depotId: number, count = 4): Seg[] {
  const d = w.railDepots[depotId];
  const piece = axisPiece(d.dir);
  return Array.from({ length: count }, () => makeSeg(d.x, d.y, piece, opposite(d.dir), d.dir, LAYER_DEPOT));
}
