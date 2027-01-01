import { SOLO, type WorldSettings } from '../game/settings';
import { COMPANY_COLORS, newCompany, type Company } from './company';
import type { Industry } from './industry';
import {
  EDGE_DX,
  EDGE_DY,
  Obj,
  opposite,
  Terrain,
  type Bridge,
  type Depot,
  type RailDepot,
  type Station,
  type Town,
  type Tunnel,
  type Waypoint,
} from './types';

/** Pixels de tela por nível de altura (como o OpenTTD: 8 px num tile de 64x32). */
export const HEIGHT_PX = 8;

/**
 * Estado do mapa em arrays tipados (um valor por tile), como o OpenTTD faz.
 * Nada aqui sabe de renderização.
 */
export class World {
  readonly size: number;
  readonly seed: number;
  readonly terrain: Uint8Array;
  readonly variant: Uint8Array;
  /** bits de peças de trilho (ver rail/track.ts) */
  readonly track: Uint8Array;
  /** sinais: 2 bits por peça de trilho (o valor está explicado em sim/signals.ts) */
  readonly signal: Uint16Array;
  /** quantas vezes a ferrovia mudou: quem guarda algo calculado dela confere aqui */
  rev = 0;
  /** tiles que tinham trilho da última vez em que mudaram */
  private readonly railed: Uint8Array;
  /** o que cada trem ocupa ou reservou: chave do trecho (tile, peça, camada) → id do trem × 4 + borda por onde ele entra */
  readonly reservations = new Map<number, number>();
  /** bits das bordas conectadas por estrada */
  readonly road: Uint8Array;
  /** 1 = rua de cidade (com calçada) */
  readonly roadTown: Uint8Array;
  /** companhia que construiu a rua: todos andam nela, mas só quem fez a demole (0 = da cidade) */
  readonly roadOwner: Uint8Array;
  /** companhia dona do trilho deste tile (0 = nenhuma) */
  readonly railOwner: Uint8Array;
  readonly obj: Uint8Array;
  readonly objData: Uint16Array;
  readonly fieldId: Uint16Array;
  /** tipo de plantação (bits 0-2) + orientação (bit 3) */
  readonly crop: Uint8Array;
  readonly station: Int16Array;
  readonly industryAt: Int16Array;
  readonly townAt: Int16Array;
  /**
   * Altura de cada CANTO de tile, grade (size+1) x (size+1). Tile (x, y) tem cantos
   * N=(x,y), E=(x+1,y), S=(x+1,y+1), W=(x,y+1). Cantos vizinhos (inclusive diagonais)
   * diferem no máximo 1 nível, então cada tile tem cantos em {base, base+1}.
   */
  readonly heights: Uint8Array;
  /** túnel que passa por baixo do tile (-1 nenhum) */
  readonly tunnelAt: Int16Array;
  /** ponte que passa por cima do tile (-1 nenhuma) */
  readonly bridgeAt: Int16Array;
  /** fundação, para construir na encosta: 1 = tile nivelado no canto mais alto; 2 e 3 = rampa ao longo de x e de y (`foundationFor`) */
  readonly foundation: Uint8Array;
  maxHeight = 0;

  towns: Town[] = [];
  tunnels: Tunnel[] = [];
  bridges: Bridge[] = [];
  stations: Station[] = [];
  industries: Industry[] = [];
  depots: Depot[] = [];
  railDepots: RailDepot[] = [];
  waypoints: Waypoint[] = [];

  waypointAt(x: number, y: number): Waypoint | undefined {
    if (!this.inside(x, y)) return undefined;
    const i = this.idx(x, y);
    if (this.obj[i] !== Obj.Waypoint) return undefined;
    const p = this.waypoints[this.objData[i]];
    return p && !p.removed ? p : undefined;
  }

  /** Depósito ferroviário neste tile (ou undefined). */
  railDepotAt(x: number, y: number): RailDepot | undefined {
    if (!this.inside(x, y)) return undefined;
    const i = this.idx(x, y);
    if (this.obj[i] !== Obj.RailDepot) return undefined;
    const d = this.railDepots[this.objData[i]];
    return d && !d.removed ? d : undefined;
  }
  /** tiles que têm algum sinal (para iterar rápido) */
  readonly signalTiles = new Set<number>();
  /** passagens de nível fechadas neste instante (trem chegando ou passando) — atualizado pelo Game */
  closedCrossings = new Set<number>();
  /** quem joga neste mapa: a companhia `id` fica na posição `id - 1` */
  companies: Company[];
  /** id de quem está construindo: nesta tela, o jogador; no servidor, quem deu a ordem que está sendo cumprida */
  player = 1;

  /** Caixa de quem está construindo. Só muda por `book` (`company.ts`), que anota o motivo. */
  get money() {
    return this.companies[this.player - 1]?.money ?? 0;
  }

  private listeners = new Set<(x: number, y: number) => void>();

  constructor(
    size: number,
    seed: number,
    /** as regras deste mundo (multiplicadores e limites) */
    readonly settings: WorldSettings = { ...SOLO },
  ) {
    this.size = size;
    this.seed = seed;
    this.companies = [newCompany(1, 'Sua companhia', COMPANY_COLORS[0].hex, settings.money)];
    const n = size * size;
    this.terrain = new Uint8Array(n);
    this.variant = new Uint8Array(n);
    this.track = new Uint8Array(n);
    this.signal = new Uint16Array(n);
    this.railed = new Uint8Array(n);
    this.road = new Uint8Array(n);
    this.roadTown = new Uint8Array(n);
    this.roadOwner = new Uint8Array(n);
    this.railOwner = new Uint8Array(n);
    this.obj = new Uint8Array(n);
    this.objData = new Uint16Array(n);
    this.fieldId = new Uint16Array(n);
    this.crop = new Uint8Array(n);
    this.station = new Int16Array(n).fill(-1);
    this.industryAt = new Int16Array(n).fill(-1);
    this.townAt = new Int16Array(n).fill(-1);
    this.heights = new Uint8Array((size + 1) * (size + 1));
    this.tunnelAt = new Int16Array(n).fill(-1);
    this.bridgeAt = new Int16Array(n).fill(-1);
    this.foundation = new Uint8Array(n);
  }

  // ------------------------------------------------------------ relevo

  corner(cx: number, cy: number) {
    const s = this.size;
    cx = cx < 0 ? 0 : cx > s ? s : cx;
    cy = cy < 0 ? 0 : cy > s ? s : cy;
    return this.heights[cy * (s + 1) + cx];
  }

  /** Alturas reais do terreno nos cantos [N, E, S, W] (sem fundação). */
  terrainCorners(x: number, y: number): [number, number, number, number] {
    return [this.corner(x, y), this.corner(x + 1, y), this.corner(x + 1, y + 1), this.corner(x, y + 1)];
  }

  /** Alturas da superfície onde se constrói e se anda [N, E, S, W], com a fundação que houver no tile. */
  tileCorners(x: number, y: number): [number, number, number, number] {
    return this.cornersOn(x, y, this.inside(x, y) ? this.foundation[this.idx(x, y)] : 0);
  }

  /** As mesmas alturas, se o tile tivesse esta fundação. */
  cornersOn(x: number, y: number, foundation: number): [number, number, number, number] {
    const c = this.terrainCorners(x, y);
    if (!foundation) return c;
    if (foundation === 2) {
      const [nw, se] = [Math.max(c[3], c[0]), Math.max(c[1], c[2])];
      return [nw, se, se, nw];
    }
    if (foundation === 3) {
      const [ne, sw] = [Math.max(c[0], c[1]), Math.max(c[2], c[3])];
      return [ne, ne, sw, sw];
    }
    const m = Math.max(c[0], c[1], c[2], c[3]);
    return [m, m, m, m];
  }

  /**
   * Fundação de que precisa uma via que sai por estas bordas, como no OpenTTD: 0 = nenhuma, 1 = nivelada no alto, 2 e 3 = rampa
   * reta ao longo de x e de y, -1 = não dá. Toda borda usada fica na altura do canto mais alto dela, com ou sem fundação: é isso
   * que faz dois tiles vizinhos sempre se encontrarem, então nada pode sair por uma borda em outra altura.
   */
  foundationFor(x: number, y: number, edges: readonly number[]): number {
    const c = this.terrainCorners(x, y);
    const top = Math.max(c[0], c[1], c[2], c[3]);
    let uneven = false;
    let low = false;
    for (const e of edges) {
      if (c[e] !== c[(e + 1) & 3]) uneven = true;
      else if (c[e] < top) low = true;
    }
    if (!uneven) return 0;
    if (!low) return 1;
    return edges.every((e) => e & 1) ? 2 : edges.every((e) => !(e & 1)) ? 3 : -1;
  }

  /** Nivelado no alto, o tile é alcançado por estas bordas (cada uma tem um canto lá em cima)? */
  edgesAtTop(x: number, y: number, edges: readonly number[]) {
    const c = this.terrainCorners(x, y);
    const top = Math.max(c[0], c[1], c[2], c[3]);
    return edges.every((e) => c[e] === top || c[(e + 1) & 3] === top);
  }

  tileBase(x: number, y: number) {
    const c = this.tileCorners(x, y);
    return Math.min(c[0], c[1], c[2], c[3]);
  }

  /** Bits dos cantos acima da base: 1=N, 2=E, 4=S, 8=W. 0 = plano. */
  slopeMask(x: number, y: number) {
    const c = this.tileCorners(x, y);
    const b = Math.min(c[0], c[1], c[2], c[3]);
    return (c[0] > b ? 1 : 0) | (c[1] > b ? 2 : 0) | (c[2] > b ? 4 : 0) | (c[3] > b ? 8 : 0);
  }

  isFlat(x: number, y: number) {
    return this.slopeMask(x, y) === 0;
  }

  /** Altura da borda e se ela estiver nivelada (dois cantos iguais); -1 se inclinada. */
  edgeLevel(x: number, y: number, e: number) {
    const c = this.tileCorners(x, y);
    const a = c[e];
    const b = c[(e + 1) & 3];
    return a === b ? a : -1;
  }

  /**
   * Altura do terreno (em níveis, fracionária) num ponto do mapa. O tile é dividido em dois
   * triângulos planos — a mesma divisão usada para desenhar o chão inclinado.
   */
  surfaceZ(fx: number, fy: number) {
    const s = this.size;
    let x = Math.floor(fx);
    let y = Math.floor(fy);
    x = x < 0 ? 0 : x >= s ? s - 1 : x;
    y = y < 0 ? 0 : y >= s ? s - 1 : y;
    // direto nas alturas, sem montar listas: isto é perguntado milhares de vezes por segundo
    const k = y * (s + 1) + x;
    const h = this.heights;
    let hN = h[k];
    let hE = h[k + 1];
    let hS = h[k + s + 2];
    let hW = h[k + s + 1];
    if (hN === hE && hE === hS && hS === hW) return hN;
    const foundation = this.foundation[y * s + x];
    if (foundation) [hN, hE, hS, hW] = this.cornersOn(x, y, foundation);
    const u = Math.min(1, Math.max(0, fx - x));
    const v = Math.min(1, Math.max(0, fy - y));
    if (hN === hS) {
      return u >= v ? hN + (hE - hN) * u + (hS - hE) * v : hN + (hS - hW) * u + (hW - hN) * v;
    }
    return u + v <= 1 ? hN + (hE - hN) * u + (hW - hN) * v : hE + hW - hS + (hS - hW) * u + (hS - hE) * v;
  }

  idx(x: number, y: number) {
    return y * this.size + x;
  }

  inside(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.size && y < this.size;
  }

  isWater(x: number, y: number) {
    return this.inside(x, y) && this.terrain[this.idx(x, y)] === Terrain.Water;
  }

  isRoad(x: number, y: number) {
    return this.inside(x, y) && this.road[this.idx(x, y)] !== 0;
  }

  /**
   * Existe ligação por estrada saindo do tile (x, y) pela borda e?
   * As duas pontas precisam ter o "braço" de estrada. Garagens só entram se `depots` for true.
   */
  roadLink(x: number, y: number, e: number, depots = false) {
    if (!this.inside(x, y) || !(this.road[this.idx(x, y)] & (1 << e))) return false;
    const nx = x + EDGE_DX[e];
    const ny = y + EDGE_DY[e];
    if (!this.inside(nx, ny)) return false;
    const ni = this.idx(nx, ny);
    if (!(this.road[ni] & (1 << opposite(e)))) return false;
    return depots || this.obj[ni] !== Obj.Depot;
  }

  /** O trilho deste tile é de quem está construindo? */
  ownsRail(i: number) {
    return this.railOwner[i] === this.player;
  }

  signalAt(i: number, piece: number) {
    return (this.signal[i] >> (piece * 2)) & 3;
  }

  setSignal(x: number, y: number, piece: number, v: number) {
    const i = this.idx(x, y);
    this.signal[i] = (this.signal[i] & ~(3 << (piece * 2))) | (v << (piece * 2));
    if (this.signal[i]) this.signalTiles.add(i);
    else this.signalTiles.delete(i);
  }

  clearSignals(i: number) {
    this.signal[i] = 0;
    this.signalTiles.delete(i);
  }

  isFree(x: number, y: number) {
    if (!this.inside(x, y)) return false;
    const i = this.idx(x, y);
    return (
      this.terrain[i] !== Terrain.Water &&
      (this.obj[i] === Obj.None || this.obj[i] === Obj.Trees) &&
      this.road[i] === 0 &&
      this.track[i] === 0
    );
  }

  nearestTown(x: number, y: number): Town | undefined {
    let best: Town | undefined;
    let bd = Infinity;
    for (const t of this.towns) {
      const d = (t.x - x) ** 2 + (t.y - y) ** 2;
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    return best;
  }

  onTileChange(fn: (x: number, y: number) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  touch(x: number, y: number) {
    const i = this.idx(x, y);
    if (this.track[i] || this.railed[i]) {
      this.rev++;
      this.railed[i] = this.track[i] ? 1 : 0;
    }
    for (const fn of this.listeners) fn(x, y);
  }
}
