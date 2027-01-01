import { nextSegs } from '../rail/graph';
import { LAYER_DEPOT, LAYER_GROUND, makeSeg, PIECE_EDGES, reverseSeg, type Seg } from '../rail/track';
import { EDGE_DX, EDGE_DY, Obj } from '../world/types';
import type { World } from '../world/World';

/**
 * Sinais, como os de caminho do OpenTTD (o único tipo que ele mostra por padrão):
 *  - o sinal fica aberto, e só fecha enquanto há um trem no pedaço de via que ele guarda, até o próximo sinal
 *    (`closedSignals`);
 *  - o trem só passa por um sinal depois de reservar esse pedaço (ver pbs.ts): numa via vão em fila, um a cada sinal, e vários
 *    cruzam o mesmo pátio ao mesmo tempo se os caminhos não se tocam;
 *  - mão única: um semáforo só; ninguém passa ao contrário;
 *  - mão dupla: um semáforo para cada lado. A via serve aos dois sentidos: se dois trens param de frente no mesmo sinal, um
 *    deles dá meia-volta.
 *
 * Basta um sinal na linha para ela toda ficar protegida: dali em diante nenhum trem anda sem reservar. Sem nenhum, os
 * trens andam livres e podem bater.
 *
 * O valor guardado por peça: 0 nenhum; 1 vale no sentido e0→e1 da peça, 2 no sentido e1→e0, 3 (`SIG_BOTH`) nos dois.
 */
export const SIG_BOTH = 3;

/** O semáforo de quem entra na peça pela borda `from`. */
export const signalBit = (piece: number, from: number) => (PIECE_EDGES[piece][0] === from ? 1 : 2);

/** Sinal que vale para quem percorre a peça de `from` para a outra borda, ou nos dois sentidos. */
export const signalFor = (piece: number, from: number, both: boolean) => (both ? SIG_BOTH : signalBit(piece, from));

/** Por quais bordas chega quem precisa obedecer ao sinal `v`: uma para cada semáforo. */
export const signalFroms = (piece: number, v: number) => PIECE_EDGES[piece].filter((e) => v & signalBit(piece, e));

/** Chave de um trecho sem sentido: (tile, peça, camada). */
export const segKey = (w: World, s: Pick<Seg, 'x' | 'y' | 'piece' | 'layer'>) => (w.idx(s.x, s.y) * 8 + s.piece) * 4 + s.layer;

/** Chave de um trecho com sentido (a de cima + a borda de entrada). */
export const dirKey = (w: World, s: Omit<Seg, 'to' | 'len'>) => segKey(w, s) * 4 + s.from;

/** Peças paralelas que não se tocam no mesmo tile (diagonais opostas). */
const PARALLEL: Record<number, number> = { 2: 3, 3: 2, 4: 5, 5: 4 };

/** O que se cruza com cada peça (ela inclusive) num tile com estas: índice = peças × 6 + peça. */
const CROSSES = Array.from({ length: 64 * 6 }, (_, k) => {
  const piece = k % 6;
  return [0, 1, 2, 3, 4, 5].filter((p) => p === piece || (((k / 6) | 0) & (1 << p) && PARALLEL[piece] !== p));
});

/** Peças do mesmo tile que se cruzam fisicamente com `s` (inclui a própria). */
export const overlaps = (w: World, s: Seg): readonly number[] => CROSSES[(s.layer === LAYER_GROUND ? w.track[w.idx(s.x, s.y)] : 0) * 6 + s.piece];

export function overlapKeys(w: World, s: Seg): number[] {
  const base = w.idx(s.x, s.y) * 8;
  return overlaps(w, s).map((p) => (base + p) * 4 + s.layer);
}

/** O sinal que está no trecho (0 = nenhum). */
export const signalOn = (w: World, s: Seg) => (s.layer === LAYER_GROUND ? w.signalAt(w.idx(s.x, s.y), s.piece) : 0);

/** Há um sinal valendo para quem percorre o trecho `s`? */
export function signalFacing(w: World, s: Seg): boolean {
  return (signalOn(w, s) & signalBit(s.piece, s.from)) !== 0;
}

/** O trecho entra na contramão de um sinal de mão única? */
export function signalAgainst(w: World, s: Seg): boolean {
  const v = signalOn(w, s);
  return v !== 0 && !(v & signalBit(s.piece, s.from));
}

/** Uma malha ferroviária: todos os trilhos ligados entre si. */
export interface RailNet {
  /** tem pelo menos um sinal */
  guarded: boolean;
}

const nets = new WeakMap<World, { rev: number; of: Map<number, RailNet> }>();

/** A malha a que o trecho pertence. Fica guardada até o mapa mudar. */
export function railNet(w: World, at: Seg): RailNet {
  // por dentro do galpão não se chega ao portão pelos trilhos de fora
  const start = at.layer === LAYER_DEPOT ? { ...at, layer: LAYER_GROUND } : at;
  let cache = nets.get(w);
  if (!cache || cache.rev !== w.rev) nets.set(w, (cache = { rev: w.rev, of: new Map() }));
  const { of } = cache;
  const known = of.get(segKey(w, start));
  if (known) return known;
  const net: RailNet = { guarded: false };
  const stack = [start];
  of.set(segKey(w, start), net);
  while (stack.length) {
    const s = stack.pop()!;
    if (signalOn(w, s)) net.guarded = true;
    const near = [...nextSegs(w, s), ...nextSegs(w, reverseSeg(s))];
    // trilhos que só se cruzam contam como ligados: é ali que os trens batem
    if (s.layer === LAYER_GROUND) for (const p of overlaps(w, s)) near.push(makeSeg(s.x, s.y, p, PIECE_EDGES[p][0], PIECE_EDGES[p][1]));
    for (const n of near) {
      const k = segKey(w, n);
      if (of.has(k)) continue;
      of.set(k, net);
      stack.push(n);
    }
  }
  return net;
}

/** A plataforma acaba neste trecho? É onde um trem para. */
function platformEnd(w: World, s: Seg): boolean {
  const i = w.idx(s.x, s.y);
  if (s.layer !== LAYER_GROUND || w.obj[i] !== Obj.Station) return false;
  const x = s.x + EDGE_DX[s.to];
  const y = s.y + EDGE_DY[s.to];
  return !w.inside(x, y) || w.station[w.idx(x, y)] !== w.station[i];
}

/**
 * Percorre o pedaço de via que o semáforo da entrada de `start` guarda: até os próximos sinais, os fins de plataforma e os fins
 * de linha. Para no primeiro deles a que se chega sem passar por onde `visit` devolve false; devolve se chegou a algum.
 */
function crossBlock(w: World, start: Seg, visit: (s: Seg) => boolean, whole: boolean): boolean {
  const seen = new Set<number>();
  const stack = [start];
  let out = false;
  while (stack.length && (whole || !out)) {
    const s = stack.pop()!;
    const k = dirKey(w, s);
    if (seen.has(k)) continue;
    seen.add(k);
    if (!visit(s)) continue;
    const next = platformEnd(w, s) ? [] : nextSegs(w, s).filter((o) => !signalAgainst(w, o));
    if (!next.length) out = true;
    for (const o of next) {
      if (signalFacing(w, o)) out = true;
      else stack.push(o);
    }
  }
  return out;
}

/** Os semáforos que guardam cada trecho, por `segKey`. Fica guardado até a ferrovia mudar. */
const guards = new WeakMap<World, { rev: number; of: Map<number, Seg[]> }>();

function guardsOf(w: World): Map<number, Seg[]> {
  const known = guards.get(w);
  if (known?.rev === w.rev) return known.of;
  const of = new Map<number, Seg[]>();
  for (const i of w.signalTiles) {
    for (let p = 0; p < 6; p++) {
      const v = w.signalAt(i, p);
      if (!v) continue;
      for (const from of signalFroms(p, v)) {
        const [a, b] = PIECE_EDGES[p];
        const light = makeSeg(i % w.size, (i / w.size) | 0, p, from, from === a ? b : a);
        crossBlock(w, light, (s) => {
          const k = segKey(w, s);
          const at = of.get(k);
          if (!at) of.set(k, [light]);
          else if (at[at.length - 1] !== light) at.push(light);
          return true;
        }, true);
      }
    }
  }
  guards.set(w, { rev: w.rev, of });
  return of;
}

/**
 * Semáforos fechados agora (chave = `dirKey`); os outros estão abertos. Fecha o sinal que não tem por onde deixar passar, porque
 * há um trem em cima do pedaço de via que ele guarda, e o que está segurando um trem. O que um trem só reservou, sem ter entrado
 * ainda, não fecha nada: quem vier contra ele fecha o sinal ao ter de esperar.
 */
export function closedSignals(w: World, trains: readonly { segs: Seg[]; ahead: Seg[]; pbsWait: boolean }[]): Set<number> {
  const out = new Set<number>();
  if (!w.signalTiles.size) return out;
  const busy = new Set<number>();
  for (const t of trains) for (const s of t.segs) if (s.layer !== LAYER_DEPOT) for (const k of overlapKeys(w, s)) busy.add(k);
  const near = new Set<Seg>();
  const of = guardsOf(w);
  for (const k of busy) for (const light of of.get(k) ?? []) near.add(light);
  for (const light of near) if (!crossBlock(w, light, (s) => !busy.has(segKey(w, s)), false)) out.add(dirKey(w, light));
  for (const t of trains) {
    if (t.pbsWait) for (const s of nextSegs(w, t.ahead[t.ahead.length - 1] ?? t.segs[t.segs.length - 1])) if (signalFacing(w, s)) out.add(dirKey(w, s));
  }
  for (const t of trains) for (const s of t.ahead) if (signalFacing(w, s)) out.delete(dirKey(w, s));
  return out;
}
