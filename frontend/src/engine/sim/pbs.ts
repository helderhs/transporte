import { goalTest, nextSegs, type Goal } from '../rail/graph';
import { findRoute } from '../rail/route';
import { LAYER_GROUND, type Seg } from '../rail/track';
import { EDGE_DX, EDGE_DY } from '../world/types';
import type { World } from '../world/World';
import { busyKeys, overlapKeys, segKey, signalAgainst, signalFacing, type HasSegs } from './signals';

/**
 * Sinais de caminho (PBS — path based signalling), como no OpenTTD:
 * ao chegar num sinal de caminho o trem tenta reservar um caminho livre até o próximo ponto seguro
 * (o próximo sinal virado para ele, o fim da plataforma de destino, o portão do depósito ou um fim de linha).
 * Se conseguir, o sinal abre só para ele; trens com caminhos que não se cruzam passam ao mesmo tempo.
 * Na estação com várias plataformas, o caminho escolhido é o de uma plataforma livre.
 */

export interface PbsTrain extends HasSegs {
  id: number;
  goal: Goal | null;
  /** chaves reservadas por este trem */
  resv: Set<number>;
}

const MAX_FREE_PATH = 80;

function freeFn(w: World, busy: Set<number>) {
  return (s: Seg) => {
    for (const k of overlapKeys(w, s)) if (busy.has(k)) return false;
    return true;
  };
}

/** Qualquer caminho livre a partir de `sig` até um ponto seguro (para trens sem destino ou perdidos). */
function anyFreePath(w: World, sig: Seg, free: (s: Seg) => boolean): Seg[] | null {
  const path: Seg[] = [sig];
  const seen = new Set<string>();
  const dfs = (s: Seg, depth: number): boolean => {
    if (depth > MAX_FREE_PATH) return false;
    const opts = nextSegs(w, s).filter((o) => !signalAgainst(w, o));
    if (!opts.length) return true; // fim de linha
    // prefere seguir reto
    opts.sort((a, b) => Number(b.piece === s.piece) - Number(a.piece === s.piece));
    for (const o of opts) {
      if (signalFacing(w, o)) return true; // para antes do próximo sinal
      const k = `${o.x},${o.y},${o.piece},${o.from},${o.layer}`;
      if (seen.has(k) || !free(o)) continue;
      seen.add(k);
      path.push(o);
      if (dfs(o, depth + 1)) return true;
      path.pop();
    }
    return false;
  };
  return dfs(sig, 0) ? path : null;
}

/** Depois de chegar à plataforma de destino, segue até o fim dela (onde o trem para). */
function extendPlatform(w: World, path: Seg[], free: (s: Seg) => boolean): Seg[] | null {
  let last = path[path.length - 1];
  const sid = w.station[w.idx(last.x, last.y)];
  for (let guard = 0; guard < 64; guard++) {
    const nx = last.x + EDGE_DX[last.to];
    const ny = last.y + EDGE_DY[last.to];
    if (!w.inside(nx, ny) || w.station[w.idx(nx, ny)] !== sid) return path;
    const n = nextSegs(w, last).find((o) => o.layer === LAYER_GROUND && o.x === nx && o.y === ny);
    if (!n) return path;
    if (!free(n)) return null;
    path.push(n);
    last = n;
  }
  return path;
}

function commit(w: World, t: PbsTrain, path: Seg[]) {
  for (const s of path) {
    const k = segKey(w, s);
    w.reservations.set(k, t.id);
    t.resv.add(k);
  }
  return path;
}

/**
 * Tenta reservar um caminho começando no trecho do sinal `sig`. Retorna os trechos reservados
 * (o primeiro é o próprio `sig`) ou null se não há caminho livre agora (o trem espera no vermelho).
 */
export function reservePath(w: World, t: PbsTrain, trains: readonly HasSegs[], sig: Seg): Seg[] | null {
  const busy = busyKeys(w, trains, t);
  const free = freeFn(w, busy);
  if (!free(sig)) return null;
  const goal = t.goal;
  let path: Seg[] | null = null;
  let reachedGoal = false;
  if (goal) {
    const test = goalTest(w, goal);
    // plataforma de destino só serve se estiver livre até o fim (onde o trem vai parar)
    const okGoal = goal.kind === 'station' ? (s: Seg) => test(s) && extendPlatform(w, [s], free) !== null : test;
    const r = findRoute(w, sig, okGoal, 20000, (n) => !free(n));
    if (r) {
      path = [sig, ...r];
      reachedGoal = true;
    } else if (findRoute(w, sig, test, 20000)) return null; // existe caminho, mas está ocupado: espera
  }
  if (!path) {
    const any = anyFreePath(w, sig, free);
    return any ? commit(w, t, any) : null;
  }
  // corta no primeiro ponto seguro: o próximo sinal virado para o trem
  for (let k = 1; k < path.length; k++) {
    if (signalFacing(w, path[k])) return commit(w, t, path.slice(0, k));
  }
  if (reachedGoal && goal!.kind === 'station') {
    const ext = extendPlatform(w, path, free);
    return ext ? commit(w, t, ext) : null;
  }
  // depósito: termina no portão (lá dentro os trechos são virtuais e não conflitam)
  return commit(w, t, path);
}

/** Libera uma reserva deste trem. */
export function releaseSeg(w: World, t: PbsTrain, s: Seg) {
  const k = segKey(w, s);
  if (w.reservations.get(k) === t.id) w.reservations.delete(k);
  t.resv.delete(k);
}

/** Libera tudo o que o trem reservou, menos os trechos onde ele está agora. */
export function releaseAhead(w: World, t: PbsTrain) {
  if (!t.resv.size) return;
  const keep = new Set(t.segs.map((s) => segKey(w, s)));
  for (const k of [...t.resv]) {
    if (keep.has(k)) continue;
    if (w.reservations.get(k) === t.id) w.reservations.delete(k);
    t.resv.delete(k);
  }
}

/** Libera todas as reservas (trem vendido ou destruído). */
export function releaseAll(w: World, t: PbsTrain) {
  for (const k of t.resv) if (w.reservations.get(k) === t.id) w.reservations.delete(k);
  t.resv.clear();
}
