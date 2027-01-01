import type { Rng } from '../core/rng';
import type { VehicleKind } from './vehicleKinds';
import { EDGE_DX, EDGE_DY, EDGE_MID, Obj, opposite } from '../world/types';
import type { World } from '../world/World';

/** Meia largura do asfalto, em tiles. O desenho (scene/roads.ts) usa o mesmo valor: a pista e a faixa não podem divergir. */
export const ROAD_HALF = 0.22;
/** centro da faixa: metade da meia pista (cabe um caminhão em cada uma) */
const LANE = ROAD_HALF / 2;
/** nas curvas e esquinas, trecho reto entre a borda do tile e o começo do arco (igual no desenho) */
export const TURN_INSET = 0.1;
/** retorno: até onde vai reto antes de girar (com folga para um ônibus caber no fim da rua) */
const UTURN_AT = 0.45;
/** do meio à ponta do veículo (tiles): ônibus e caminhão, e carro. São as medidas dos modelos (scene/vehicles.ts) */
const HALF_LONG = 0.19;
const HALF_CAR = 0.12;
/** espaço livre que se deixa até o da frente, parado na fila */
const CLEARANCE = 0.14;
/** folga a mais para voltar à faixa depois de passar por alguém */
const REJOIN = 0.1;
const ACCEL = 1.6;
const BRAKE = 4;
/** travado há tanto tempo (s) atrás de quem não vai sair dali, dá a volta pela outra faixa (evita impasses) */
const DODGE_AFTER = 9;
/** e, se não para de vir gente na contramão, a partir daqui vai assim mesmo */
const DODGE_ANYWAY = 20;
/** até onde se segue uma fila para saber o que a segura */
const QUEUE_MAX = 40;

type V2 = [number, number];

/** Vizinhança para fila/ultrapassagem: veículos por tile (montado pelo Game a cada quadro). */
export interface RoadTraffic {
  at(key: number): RoadVehicle[] | undefined;
}

/** Chave de tráfego: tile + camada (em cima de ponte ou no chão). */
export const trafficKey = (w: World, x: number, y: number, bridge: boolean) => w.idx(x, y) + (bridge ? w.size * w.size : 0);

/** Borda "para dentro" de uma cabeceira de ponte rodoviária (-1 se não for). */
export function roadBridgeInward(w: World, x: number, y: number): number {
  if (!w.inside(x, y)) return -1;
  const i = w.idx(x, y);
  if (w.obj[i] !== Obj.BridgeHead) return -1;
  const b = w.bridges[w.objData[i]];
  if (!b || b.removed || b.kind !== 'road') return -1;
  return x === b.x0 && y === b.y0 ? b.dir : opposite(b.dir);
}

/**
 * Próximo tile (índice) pela borda e na malha de estradas — atravessa pontes rodoviárias (devolve a outra cabeceira).
 * Usado pelas buscas de caminho. -1 se não houver ligação.
 */
export function roadNeighbor(w: World, x: number, y: number, e: number): number {
  const i = w.idx(x, y);
  if (w.obj[i] === Obj.BridgeHead && roadBridgeInward(w, x, y) === e) {
    const b = w.bridges[w.objData[i]];
    return x === b.x0 && y === b.y0 ? w.idx(b.x1, b.y1) : w.idx(b.x0, b.y0);
  }
  return w.roadLink(x, y, e) ? i + EDGE_DX[e] + EDGE_DY[e] * w.size : -1;
}

/** Veículo rodoviário que passeia pelas ruas (mão direita). */
export class RoadVehicle {
  t = 0;
  /** velocidade atual (tiles/s); `speed` é a máxima */
  vel = 0;
  /** ponte rodoviária em que está (tiles do meio), -1 no chão */
  onBridge = -1;
  /** 0 = faixa da direita, 1 = faixa da esquerda (ultrapassando) */
  laneShift = 0;
  /** veículo sendo ultrapassado */
  passing: RoadVehicle | null = null;
  /** dando a volta em quem está parado, sem data para sair */
  dodging = false;
  /** segundos travado atrás de alguém */
  blocked = 0;
  hidden = false;
  protected len = 1;
  /** curva: centro do arco (no tile), raio e sentido (+1 vira à direita, -1 à esquerda, 0 reto) */
  private pivot: V2 = [0, 0];
  private radius = 0;
  private turn = 0;

  constructor(
    readonly id: number,
    readonly kind: VehicleKind,
    public x: number,
    public y: number,
    public from: number,
    public to: number,
    readonly speed: number,
  ) {
    this.build();
  }

  /** Modelo a desenhar agora (caminhão aberto muda conforme a carga). */
  get look(): VehicleKind {
    return this.kind;
  }

  protected build() {
    if (opposite(this.from) === this.to) {
      this.turn = 0;
      this.len = 1;
    } else if (this.from === this.to) {
      // retorno (beco sem saída): vai até o meio, dá a volta pela esquerda e retorna na outra faixa
      this.turn = -1;
      this.pivot = [0.5 + EDGE_DX[this.from] * (0.5 - UTURN_AT), 0.5 + EDGE_DY[this.from] * (0.5 - UTURN_AT)];
      this.radius = LANE;
      this.len = 2 * UTURN_AT + Math.PI * LANE;
    } else {
      // rumo de entrada × rumo de saída: positivo = direita
      const right = EDGE_DY[this.from] * EDGE_DX[this.to] - EDGE_DX[this.from] * EDGE_DY[this.to] > 0;
      const k = 0.5 - TURN_INSET;
      this.turn = right ? 1 : -1;
      this.pivot = [0.5 + (EDGE_DX[this.from] + EDGE_DX[this.to]) * k, 0.5 + (EDGE_DY[this.from] + EDGE_DY[this.to]) * k];
      this.radius = k - LANE * this.turn;
      this.len = 2 * TURN_INSET + (Math.PI / 2) * this.radius;
    }
  }

  /** Ponto e rumo a uma distância s da entrada do tile, já na faixa da direita. */
  private along(s: number): { x: number; y: number; hx: number; hy: number } {
    const hx = -EDGE_DX[this.from];
    const hy = -EDGE_DY[this.from];
    const m = EDGE_MID[this.from];
    const straight = this.turn === 0 ? 1 : this.from === this.to ? UTURN_AT : TURN_INSET;
    // a faixa fica à direita de quem vai no rumo (hx, hy)
    if (s <= straight) return { x: m[0] - hy * LANE + hx * s, y: m[1] + hx * LANE + hy * s, hx, hy };
    const total = this.from === this.to ? Math.PI : Math.PI / 2;
    const a = Math.min(total, (s - straight) / this.radius);
    const rest = s - straight - a * this.radius;
    const c = Math.cos(a);
    const q = Math.sin(a) * this.turn;
    // rumo girado de a; o centro do arco fica do lado para onde se vira
    const gx = hx * c - hy * q;
    const gy = hy * c + hx * q;
    return {
      x: this.pivot[0] + gy * this.radius * this.turn + gx * rest,
      y: this.pivot[1] - gx * this.radius * this.turn + gy * rest,
      hx: gx,
      hy: gy,
    };
  }

  get isUTurn() {
    return this.from === this.to;
  }

  /** Pode sair do tile atual pela borda e? */
  protected canExit(w: World, e: number) {
    if (this.onBridge >= 0) return e === opposite(this.from);
    return this.linkTo(w, e) || roadBridgeInward(w, this.x, this.y) === e;
  }

  /** Escolhe por qual borda sair do tile atual (já com `from` atualizado). */
  protected pickExit(w: World, rng: Rng): number {
    if (this.onBridge >= 0) return opposite(this.from);
    const opts: number[] = [];
    for (let e = 0; e < 4; e++) if (e !== this.from && this.canExit(w, e)) opts.push(e);
    if (!opts.length) return this.from;
    const straight = opposite(this.from);
    return opts.includes(straight) && rng.chance(0.6) ? straight : rng.pick(opts);
  }

  /** Próximo tile pela borda `to` (null = não dá para seguir: retorno). Diz se fica em cima da ponte. */
  private stepTile(w: World): { x: number; y: number; bridge: number } | null {
    const e = this.to;
    const nx = this.x + EDGE_DX[e];
    const ny = this.y + EDGE_DY[e];
    if (!w.inside(nx, ny)) return null;
    const ni = w.idx(nx, ny);
    if (this.onBridge >= 0) {
      if (w.bridgeAt[ni] === this.onBridge) return { x: nx, y: ny, bridge: this.onBridge };
      return { x: nx, y: ny, bridge: -1 }; // chegou à outra cabeceira
    }
    if (roadBridgeInward(w, this.x, this.y) === e) {
      const id = w.objData[w.idx(this.x, this.y)];
      return { x: nx, y: ny, bridge: w.bridgeAt[ni] === id ? id : -1 };
    }
    if (!this.linkTo(w, e)) return null;
    return { x: nx, y: ny, bridge: -1 };
  }

  /** Ligação comum por estrada (garagens só para quem vai entrar nelas). */
  protected linkTo(w: World, e: number) {
    return w.roadLink(this.x, this.y, e);
  }

  /** Entrou num tile novo (gancho para as subclasses). */
  protected entered(_w: World) {}

  /** Avança ao longo do trajeto; `advance` em frações do trecho atual. */
  protected move(w: World, advance: number, rng: Rng) {
    this.t += advance;
    let guard = 0;
    while (this.t >= 1 && guard++ < 4) {
      this.t -= 1;
      const next = this.stepTile(w);
      if (!next) {
        // a rua em frente sumiu: volta e escolhe outra saída
        this.from = this.to;
        this.to = this.pickExit(w, rng);
        this.build();
        continue;
      }
      this.x = next.x;
      this.y = next.y;
      this.onBridge = next.bridge;
      this.from = opposite(this.to);
      this.to = this.pickExit(w, rng);
      this.build();
      this.entered(w);
    }
  }

  /** Distância entre os meios dos dois quando este para atrás de `o`. */
  private room(o: RoadVehicle) {
    const half = (v: RoadVehicle) => (v.kind.startsWith('car_') ? HALF_CAR : HALF_LONG);
    return half(this) + half(o) + CLEARANCE;
  }

  /** Neste tile: quanto `o` está à frente pelo caminho (negativo = atrás; infinito = os dois não se encontram). */
  private lead(o: RoadVehicle): number {
    if (o.x !== this.x || o.y !== this.y || o.onBridge !== this.onBridge) return Infinity;
    if (o.from === this.from) return (o.t - this.t) * this.len;
    // vêm de ruas diferentes e saem pela mesma: quem está mais perto da saída vai na frente
    return o.to === this.to ? (1 - this.t) * this.len - (1 - o.t) * o.len : Infinity;
  }

  /** Distância até ele, se estiver à frente neste tile. */
  private gapTo(o: RoadVehicle): number {
    const d = this.lead(o);
    return d > 0 || (d === 0 && o.id < this.id) ? d : Infinity;
  }

  /** Quem está no tile vizinho pela borda e, no chão ou na mesma ponte. */
  private beyond(w: World, traffic: RoadTraffic, e: number): RoadVehicle[] {
    const x = this.x + EDGE_DX[e];
    const y = this.y + EDGE_DY[e];
    if (!w.inside(x, y)) return [];
    const bridge = this.onBridge >= 0 ? w.bridgeAt[w.idx(x, y)] === this.onBridge : roadBridgeInward(w, this.x, this.y) === e;
    return traffic.at(trafficKey(w, x, y, bridge)) ?? [];
  }

  private sameLane(o: RoadVehicle) {
    return this.laneShift > 0.5 === o.laneShift > 0.5;
  }

  /**
   * Veículo à frente na mesma faixa (neste tile ou no próximo) e a distância até ele.
   * Ignora quem está sendo ultrapassado.
   */
  protected ahead(w: World, traffic: RoadTraffic): { v: RoadVehicle | null; gap: number } {
    let best: RoadVehicle | null = null;
    let gap = Infinity;
    for (const o of traffic.at(trafficKey(w, this.x, this.y, this.onBridge >= 0)) ?? []) {
      if (o === this || o === this.passing || o.hidden || !this.sameLane(o)) continue;
      const g = this.gapTo(o);
      if (g < gap) {
        gap = g;
        best = o;
      }
    }
    for (const o of this.beyond(w, traffic, this.to)) {
      if (o === this || o === this.passing || o.hidden || o.from !== opposite(this.to) || !this.sameLane(o)) continue;
      const g = (1 - this.t) * this.len + o.t * o.len;
      if (g < gap) {
        gap = g;
        best = o;
      }
    }
    return { v: best, gap };
  }

  /** Cabe na faixa da direita, sem encostar em quem está à frente nem em quem vem atrás? */
  private laneFree(w: World, traffic: RoadTraffic) {
    const near = (o: RoadVehicle, d: number) => o !== this && !o.hidden && o.laneShift <= 0.5 && Math.abs(d) < this.room(o) + REJOIN;
    return !(
      traffic.at(trafficKey(w, this.x, this.y, this.onBridge >= 0))?.some((o) => near(o, this.lead(o))) ||
      this.beyond(w, traffic, this.to).some((o) => o.from === opposite(this.to) && near(o, (1 - this.t) * this.len + o.t * o.len)) ||
      this.beyond(w, traffic, this.from).some((o) => o.to === opposite(this.from) && near(o, this.t * this.len + (1 - o.t) * o.len))
    );
  }

  /** Vem alguém na contramão, daqui até dois tiles à frente? */
  private oncoming(w: World, traffic: RoadTraffic) {
    for (let k = 0; k <= 2; k++) {
      const x = this.x + EDGE_DX[this.to] * k;
      const y = this.y + EDGE_DY[this.to] * k;
      if (!w.inside(x, y)) break;
      if (traffic.at(trafficKey(w, x, y, this.onBridge >= 0))?.some((o) => o !== this && !o.hidden && o.from === this.to)) return true;
    }
    return false;
  }

  /** Ponto para onde vai (-1 = nenhum). */
  protected get goal() {
    return -1;
  }

  /** Parado por conta própria: o ponto em que está carregando, -1 se foi desligado pelo jogador, `null` se está andando ou na fila. */
  protected get parkedAt(): number | null {
    return null;
  }

  /**
   * Vale esperar na fila? Ela é seguida até quem a segura. Sim se ele já vai sair (cancela, quebrado, trânsito) ou se está carregando no
   * ponto para onde este também vai; não se está parado em outro ponto, desligado, ou se a fila deu a volta e ninguém mais anda.
   */
  private worthWaiting(w: World, traffic: RoadTraffic): boolean {
    let v: RoadVehicle = this;
    for (let n = 0; n < QUEUE_MAX; n++) {
      const { v: next, gap } = v.ahead(w, traffic);
      if (!next || gap > v.room(next) + 0.05) return true;
      if (next === this) return false;
      const at = next.parkedAt;
      if (at !== null) return at >= 0 && at === this.goal;
      v = next;
    }
    return false;
  }

  /** Estrada reta (sem cruzamentos) por `n` tiles à frente e sem ninguém vindo na contramão? */
  private clearToOvertake(w: World, traffic: RoadTraffic, n: number) {
    if (this.onBridge >= 0 || this.isUTurn || this.to !== opposite(this.from)) return false;
    const e = this.to;
    const axis = (1 << e) | (1 << opposite(e));
    for (let k = 0; k <= n; k++) {
      const x = this.x + EDGE_DX[e] * k;
      const y = this.y + EDGE_DY[e] * k;
      if (!w.inside(x, y)) return false;
      const i = w.idx(x, y);
      if (w.road[i] !== axis || w.obj[i] !== Obj.None || w.track[i] || w.bridgeAt[i] >= 0) return false;
      for (const o of traffic.at(trafficKey(w, x, y, false)) ?? []) {
        if (o !== this && !o.hidden && o.from === e) return false; // vindo na contramão
      }
    }
    return true;
  }

  /**
   * Dirige: velocidade com aceleração, fila atrás do veículo da frente, ultrapassagem em reta livre
   * e espera na cancela. `stopAt` (0..1) limita até onde ir neste tile (ex.: o meio do ponto de parada).
   * Retorna true se chegou exatamente em `stopAt`.
   */
  protected drive(w: World, dt: number, rng: Rng, traffic: RoadTraffic, stopAt = Infinity): boolean {
    let target = this.speed;
    const { v: front, gap } = this.ahead(w, traffic);
    let limit = Infinity; // distância máxima (tiles) que pode andar
    // dando a volta, só respeita quem está na outra faixa com ele
    if (front && (!this.dodging || (this.laneShift > 0.5 && this.blocked <= DODGE_AFTER))) {
      const room = this.room(front);
      // ultrapassa um veículo mais lento numa reta livre (mais lento de modelo: o da frente pode só estar arrancando, numa fila que andou)
      if (!this.passing && !this.dodging && gap < room + 0.3 && front.vel > 0.15 && front.speed < this.speed * 0.85 && this.clearToOvertake(w, traffic, 3)) {
        this.passing = front;
      } else {
        limit = Math.max(0, gap - room);
        if (gap < room + 0.9) target = Math.min(target, Math.max(front.vel, limit * 3));
      }
    }
    // cancela fechada: espera antes da passagem de nível (quem já está nela termina de atravessar)
    if (w.closedCrossings.size && this.onBridge < 0) {
      const nx = this.x + EDGE_DX[this.to];
      const ny = this.y + EDGE_DY[this.to];
      if (w.inside(nx, ny) && w.closedCrossings.has(w.idx(nx, ny)) && !w.closedCrossings.has(w.idx(this.x, this.y)) && this.canExit(w, this.to)) {
        const d = Math.max(0, (0.97 - this.t) * this.len);
        limit = Math.min(limit, d);
        target = Math.min(target, Math.max(0.2, d * 3));
      }
    }
    if (stopAt < Infinity && this.t <= stopAt) {
      const d = (stopAt - this.t) * this.len;
      target = Math.min(target, Math.max(0.25, Math.sqrt(BRAKE * d)));
    }
    // fim da ultrapassagem: já passou (ou a reta acabou)
    if (this.passing) {
      const p = this.passing;
      const passed = p.x === this.x && p.y === this.y ? p.t < this.t : p.from === this.from || p.hidden;
      if ((passed && this.laneFree(w, traffic)) || this.to !== opposite(this.from) || this.blocked > 2) this.passing = null;
    }
    if (this.dodging && this.laneFree(w, traffic)) this.dodging = false;
    this.laneShift += ((this.passing || (this.dodging && !this.isUTurn) ? 1 : 0) - this.laneShift) * Math.min(1, dt * 4);
    if (this.laneShift < 0.01) this.laneShift = 0;

    if (this.vel < target) this.vel = Math.min(target, this.vel + ACCEL * dt);
    else this.vel = Math.max(target, this.vel - BRAKE * dt);
    let dist = Math.min(this.vel * dt, limit);
    if (dist <= 1e-4 && limit < 0.01) this.blocked += dt;
    else this.blocked = 0;
    if (this.blocked > DODGE_AFTER) {
      if (!front || this.worthWaiting(w, traffic)) this.blocked = DODGE_AFTER - 1;
      else if (!this.dodging && (this.blocked > DODGE_ANYWAY || !this.oncoming(w, traffic))) {
        this.dodging = true;
        this.passing = null;
        this.blocked = 0;
      }
    }
    let reached = false;
    if (stopAt < Infinity && this.t <= stopAt && this.t + dist / this.len >= stopAt - 1e-4) {
      dist = (stopAt - this.t) * this.len;
      reached = true;
    }
    this.move(w, Math.max(0, dist) / this.len, rng);
    return reached;
  }

  update(w: World, dt: number, rng: Rng, traffic: RoadTraffic): unknown {
    this.drive(w, dt * w.settings.roadSpeed, rng, traffic);
    return null;
  }

  pose(): { x: number; y: number; dir: number; yaw: number } {
    const p = this.along(this.t * this.len);
    // ultrapassando: desloca para a faixa da esquerda
    const side = 2 * LANE * this.laneShift;
    const yaw = Math.atan2(p.hy, p.hx);
    const dir = ((Math.round(yaw / (Math.PI / 4)) % 8) + 8) % 8;
    return { x: this.x + p.x + p.hy * side, y: this.y + p.y - p.hx * side, dir, yaw };
  }

  /** Altura (níveis) para desenhar: terreno, rampa da cabeceira ou tabuleiro da ponte. */
  zAt(w: World, px: number, py: number): number {
    if (this.onBridge >= 0) return (w.bridges[this.onBridge]?.base ?? 0) + 1;
    const inward = roadBridgeInward(w, this.x, this.y);
    if (inward >= 0) {
      const b = w.bridges[w.objData[w.idx(this.x, this.y)]];
      const deck = (b?.base ?? 0) + 1;
      const entryH = w.edgeLevel(this.x, this.y, opposite(inward));
      const startH = entryH >= 0 ? Math.min(deck, entryH) : b?.base ?? 0;
      const u = px - this.x;
      const v = py - this.y;
      const k = inward === 0 ? 1 - v : inward === 1 ? u : inward === 2 ? v : 1 - u;
      return startH + (deck - startH) * Math.max(0, Math.min(1, k));
    }
    return w.surfaceZ(px, py);
  }
}
