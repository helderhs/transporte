import { nextSegs } from '../rail/graph';
import { LAYER_GROUND, PIECE_EDGES, reverseSeg, type Seg } from '../rail/track';
import type { World } from '../world/World';

/**
 * Sinais, como no OpenTTD:
 *  - Cada sinal fica numa peça de trilho isolada e marca o início de um bloco.
 *  - O bloco vai da peça do sinal até o próximo sinal (exclusive), seguindo
 *    todas as ligações (desvios, túneis, pontes) — qualquer trem nele o torna "ocupado".
 *  - Mão única: o trem não pode atravessar o sinal pela traseira.
 *
 * Tipos:
 *  - bloco: vermelho se o bloco à frente estiver ocupado;
 *  - entrada (pré-sinal): também fica vermelho se TODOS os sinais de saída do bloco estiverem vermelhos
 *    (o trem não entra num pátio/estação sem plataforma livre);
 *  - saída: sinal de bloco que as entradas consultam;
 *  - combo: entrada + saída (cadeias de pré-sinais);
 *  - caminho (PBS): o trem reserva só o caminho que vai usar até o próximo sinal; vários trens
 *    cruzam o mesmo bloco ao mesmo tempo se os caminhos não se cruzam (ver pbs.ts).
 *
 * Modo: 0 nenhum, 1 duas vias, 2 mão única no sentido e0→e1 da peça, 3 no sentido e1→e0.
 */

export const SIG_BLOCK = 0;
export const SIG_ENTRY = 1;
export const SIG_EXIT = 2;
export const SIG_COMBO = 3;
export const SIG_PATH = 4;
export const SIGNAL_TYPES = [SIG_BLOCK, SIG_ENTRY, SIG_EXIT, SIG_COMBO, SIG_PATH] as const;
export const SIGNAL_TYPE_NAMES = ['Bloco', 'Entrada', 'Saída', 'Combo', 'Caminho (PBS)'];
export const SIGNAL_TYPE_KEYS = ['block', 'entry', 'exit', 'combo', 'path'];

export interface HasSegs {
  id?: number;
  segs: Seg[];
}

/** Chave de um trecho sem sentido: (tile, peça, camada). */
export const segKey = (w: World, s: Seg) => (w.idx(s.x, s.y) * 8 + s.piece) * 4 + s.layer;

/** Peças paralelas que não se tocam no mesmo tile (diagonais opostas). */
const PARALLEL: Record<number, number> = { 2: 3, 3: 2, 4: 5, 5: 4 };

/** Chaves das peças do mesmo tile que se cruzam fisicamente com `s` (inclui a própria). */
export function overlapKeys(w: World, s: Seg): number[] {
  const base = w.idx(s.x, s.y) * 8;
  if (s.layer !== LAYER_GROUND) return [(base + s.piece) * 4 + s.layer];
  const bits = w.track[w.idx(s.x, s.y)];
  const out: number[] = [];
  for (let p = 0; p < 6; p++) {
    if (p !== s.piece && (!(bits & (1 << p)) || PARALLEL[s.piece] === p)) continue;
    out.push((base + p) * 4 + s.layer);
  }
  return out;
}

function modeOf(w: World, s: Seg) {
  return s.layer === LAYER_GROUND ? w.signalAt(w.idx(s.x, s.y), s.piece) : 0;
}

export function signalTypeOf(w: World, s: Seg) {
  return s.layer === LAYER_GROUND ? w.signalTypeAt(w.idx(s.x, s.y), s.piece) : 0;
}

/** Modo do sinal se ele vale para quem percorre o trecho `s` (0 = não há sinal para este sentido). */
export function signalFacing(w: World, s: Seg): number {
  const mode = modeOf(w, s);
  if (!mode) return 0;
  const e0 = PIECE_EDGES[s.piece][0];
  if (mode === 1) return 1;
  if (mode === 2) return s.from === e0 ? 2 : 0;
  return s.from !== e0 ? 3 : 0;
}

/** O trecho atravessa um sinal de mão única pela traseira? (proibido) */
export function signalAgainst(w: World, s: Seg): boolean {
  const mode = modeOf(w, s);
  if (mode < 2) return false;
  const e0 = PIECE_EDGES[s.piece][0];
  return mode === 2 ? s.from !== e0 : s.from === e0;
}

/** Há um sinal de caminho (PBS) valendo para quem percorre `s`? */
export function isPathSignal(w: World, s: Seg) {
  return signalFacing(w, s) !== 0 && signalTypeOf(w, s) === SIG_PATH;
}

/** Sentidos que a peça permite para efeito visual: 'both', 'fwd' (e0→e1) ou 'back' (e1→e0). */
export function signalDirection(mode: number): 'both' | 'fwd' | 'back' | null {
  return mode === 1 ? 'both' : mode === 2 ? 'fwd' : mode === 3 ? 'back' : null;
}

/** Trechos ocupados por outros trens + reservados por outros trens (chaves sem sentido). */
export function busyKeys(w: World, trains: readonly HasSegs[], self: HasSegs | null): Set<number> {
  const occ = new Set<number>();
  for (const t of trains) {
    if (t === self) continue;
    for (const s of t.segs) occ.add(segKey(w, s));
  }
  if (w.reservations.size) {
    const me = self?.id;
    for (const [k, id] of w.reservations) if (id !== me) occ.add(k);
  }
  return occ;
}

interface BlockInfo {
  occupied: boolean;
  /** sinais de saída/combo na fronteira do bloco, virados para fora */
  exits: Seg[];
}

/** Percorre o bloco que começa na peça do sinal `start` (percorrida em start.from → start.to). */
function blockInfo(w: World, busy: Set<number>, start: Seg, wantExits: boolean): BlockInfo {
  const info: BlockInfo = { occupied: false, exits: [] };
  const k0 = segKey(w, start);
  if (busy.has(k0)) {
    info.occupied = true;
    return info;
  }
  const seen = new Set<number>([k0 * 4 + start.from]);
  // expande para a frente a partir do sinal; depois em ambos os sentidos
  const queue: Seg[] = [start];
  let guard = 0;
  while (queue.length && guard++ < 20000) {
    const s = queue.pop()!;
    for (const n of nextSegs(w, s)) {
      const k = segKey(w, n);
      const dk = k * 4 + n.from;
      if (seen.has(dk)) continue;
      seen.add(dk);
      if (modeOf(w, n)) {
        // outro sinal: fronteira do bloco
        if (wantExits && signalFacing(w, n)) {
          const ty = signalTypeOf(w, n);
          if (ty === SIG_EXIT || ty === SIG_COMBO) info.exits.push(n);
        }
        continue;
      }
      if (busy.has(k)) {
        info.occupied = true;
        if (!wantExits) return info;
      }
      queue.push(n, reverseSeg(n));
    }
  }
  return info;
}

/** O bloco que começa na peça do sinal `start` está ocupado? */
export function blockOccupied(w: World, trains: readonly HasSegs[], self: HasSegs | null, start: Seg): boolean {
  const busy = busyKeys(w, trains, self);
  if (!busy.size) return false;
  return blockInfo(w, busy, start, false).occupied;
}

/**
 * Aspecto do sinal (vermelho?) para quem percorre `seg`. Sinais de caminho ficam vermelhos até um trem
 * reservar o caminho por eles.
 */
export function signalRed(w: World, trains: readonly HasSegs[], self: HasSegs | null, seg: Seg, busy?: Set<number>, depth = 0): boolean {
  const type = signalTypeOf(w, seg);
  if (type === SIG_PATH) return !w.reservations.has(segKey(w, seg));
  const b = busy ?? busyKeys(w, trains, self);
  const pre = type === SIG_ENTRY || type === SIG_COMBO;
  const info = blockInfo(w, b, seg, pre);
  if (info.occupied) return true;
  if (pre && info.exits.length && depth < 5) return info.exits.every((e) => signalRed(w, trains, self, e, b, depth + 1));
  return false;
}
