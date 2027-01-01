import * as THREE from 'three';
import { structureInward } from '@engine/rail/graph';
import { leadsEdge, straightTrack, trackLinked } from '@engine/rail/curve';
import { bit, LAYER_GROUND, PIECE_EDGES, pieceGeom, TRACK_X } from '@engine/rail/track';
import { EDGE_DX, EDGE_DY, EDGE_MID, Obj, opposite, type Bridge } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { dirKey, SIG_BOTH, signalFroms } from '@engine/sim/signals';
import { bakeMeshes, mould } from './bake';
import { headModel, pierModel, type PierSite, railSpan, roadSpan, spanTile, SWELL } from './bridges';
import { CONTACT_STRIP, contactStrip, joinStrips } from './contact';
import { Copies } from './copies';
import { DEPOT_LAMPS, depotModel, STOP_LAMPS, stopModel } from './depots';
import { buildFences, type Fences } from './fence';
import { freightModel, freightTile, isFreightStation, stationTurned } from './freight';
import { disposeObject3D, markShared, type TileBounds } from './dispose';
import { InstancePool, instanceSphere } from './instances';
import { companyPaint } from './livery';
import { type Built, built, DECK_JOINT, DECK_SIDE, EDGE, type P3, pieceKit, solid, STONE, WOOD, WOOD_LIGHT } from './pieces';
import { RailBuilder } from './rails';
import { addDepotApron, addRoadTile, ROAD_TOP, WALK_TOP } from './roads';
import type { DetailLevel } from './scenery';
import { StripBuilder } from './strips';
import { ELEV } from './terrain';
import type { ProceduralTextures } from './textures';
import { portalModel } from './tunnels';
import { LEVEL as WATER_LEVEL } from './water';

/** Do chão ao tabuleiro para um trem passar por baixo (o mais alto tem 0,48 e a laje com as vigas, 0,11). Um nível só (`ELEV`) não basta. */
export const BRIDGE_HEIGHT = 0.64;
export const BRIDGE_EXTRA = BRIDGE_HEIGHT - ELEV;

function bridgeHeadEntryLvl(w: World, br: Bridge, x: number, y: number): number {
  const inward = x === br.x0 && y === br.y0 ? br.dir : opposite(br.dir);
  const el = w.edgeLevel(x, y, opposite(inward));
  return el >= 0 ? el : w.tileBase(x, y);
}

/** Cota do tabuleiro de cada ponte: ela pode ter centenas de tiles, e cada veículo em cima pergunta a cada quadro. */
const deckYs = new WeakMap<Bridge, number>();

/**
 * Cota Y do tabuleiro. Ele já nasce na altura que deixa passar um trem em toda terra onde caiba trilho ou rua, mesmo que ainda não
 * haja nada ali; só fica rente à cabeceira reta quando embaixo é tudo água ou o vale já é fundo.
 */
export function bridgeDeckVisualY(w: World, br: Bridge): number {
  let y = deckYs.get(br);
  if (y === undefined) deckYs.set(br, (y = measureDeckY(w, br)));
  return y;
}

/** Mudou algo embaixo da ponte: refaz a conta e diz se o tabuleiro inteiro mudou de altura. */
export function bridgeDeckMoved(w: World, br: Bridge): boolean {
  const before = deckYs.get(br);
  const now = measureDeckY(w, br);
  deckYs.set(br, now);
  return before !== undefined && before !== now;
}

function measureDeckY(w: World, br: Bridge): number {
  const deck = br.base + 1;
  const e0 = bridgeHeadEntryLvl(w, br, br.x0, br.y0);
  const e1 = bridgeHeadEntryLvl(w, br, br.x1, br.y1);
  // sobre a água, a ponte de duas rampas também sobe inteira
  let y = Math.max(deck * ELEV, e0 >= deck || e1 >= deck ? 0 : br.base * ELEV + BRIDGE_HEIGHT);
  const span = Math.abs(br.x1 - br.x0) + Math.abs(br.y1 - br.y0) - 1;
  for (let k = 1; k <= span; k++) {
    const tx = br.x0 + EDGE_DX[br.dir] * k;
    const ty = br.y0 + EDGE_DY[br.dir] * k;
    const top = Math.max(...w.tileCorners(tx, ty));
    // no barranco colado à cabeceira (acima da base) não se constrói
    if (!w.isWater(tx, ty) && top <= br.base) y = Math.max(y, top * ELEV + BRIDGE_HEIGHT);
  }
  return y;
}

/** Converte altura lógica `z` (em níveis) para Y visual 3D, elevando suavemente pontes e rampas de cabeceira. */
export function bridgeVisualY(w: World, x: number, y: number, z: number, onBridgeLayer: boolean): number {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (w.inside(tx, ty)) {
    const i = w.idx(tx, ty);
    if (onBridgeLayer) {
      const br = w.bridges[w.bridgeAt[i]];
      if (br) return bridgeDeckVisualY(w, br);
      return z * ELEV + BRIDGE_EXTRA;
    }
    if (w.obj[i] === Obj.BridgeHead) {
      const br = w.bridges[w.objData[i]];
      if (br) {
        const inward = tx === br.x0 && ty === br.y0 ? br.dir : opposite(br.dir);
        const entryY = bridgeHeadEntryLvl(w, br, tx, ty) * ELEV;
        const deckY = bridgeDeckVisualY(w, br);
        const u = x - tx;
        const v = y - ty;
        const k = Math.max(0, Math.min(1, inward === 0 ? 1 - v : inward === 1 ? u : inward === 2 ? v : 1 - u));
        return entryY + (deckY - entryY) * k;
      }
    }
  }
  return z * ELEV;
}

/** Um semáforo: vale para um sentido só; o sinal de mão dupla tem dois. */
interface SignalEntry {
  /** o trecho e o sentido (`dirKey`) */
  key: number;
  /** verde agora; `null` = ainda não pintado */
  open: boolean | null;
}

/** Onde fica o semáforo de quem entra na peça pela borda `from`: à direita dele, logo na entrada. `yaw` = o rumo desse trem. */
export function signalPose(x: number, y: number, piece: number, from: number) {
  const [e0, e1] = PIECE_EDGES[piece];
  const a = EDGE_MID[from];
  const b = EDGE_MID[from === e0 ? e1 : e0];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const hu = (b[0] - a[0]) / len;
  const hv = (b[1] - a[1]) / len;
  return { x: x + a[0] + hu * 0.18 - hv * 0.24, z: y + a[1] + hv * 0.18 + hu * 0.24, yaw: Math.atan2(-hv, hu) };
}

interface CrossingGateEntry {
  group: THREE.Group;
  tileIdx: number;
  barA: THREE.Object3D;
  barB: THREE.Object3D;
  lampA: THREE.Mesh;
  lampB: THREE.Mesh;
}

export interface NetworkResult {
  group: THREE.Group;
  /** cópias deste bloco para as peças desenhadas de uma vez no mapa todo (`NetworkPools`) */
  props: Record<PropKind, Copies>;
  /** longe da câmera os dormentes somem */
  setDetail: (level: DetailLevel) => void;
  /** `closed` = os semáforos fechados (`closedSignals`); os outros ficam verdes */
  updateSignals: (closed: ReadonlySet<number>) => void;
  updateCrossings: (closed: Set<number>, time: number) => void;
  dispose: () => void;
}

/** Poste, lâmpada, clarão no chão, poste de telégrafo, para-choque e sinais: um desenho de cada para o mapa inteiro. */
const PROP_KINDS = ['post', 'lamp', 'glow', 'telegraph', 'buffer', 'oneWay', 'twoWay'] as const;
export type PropKind = (typeof PROP_KINDS)[number];
export type NetworkPools = Record<PropKind, InstancePool>;

export function createNetworkPools(tex: ProceduralTextures): NetworkPools {
  const m = networkMaterials(tex);
  const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
  return {
    post: new InstancePool(makePostGeo(), painted, true),
    lamp: new InstancePool(new THREE.IcosahedronGeometry(0.045, 1), m.lamp),
    glow: new InstancePool(new THREE.PlaneGeometry(1.05, 1.05), m.glow),
    telegraph: new InstancePool(makeTelegraphGeo(), painted, true),
    buffer: new InstancePool(makeBufferGeo(), painted, true),
    oneWay: new InstancePool(makeSignalGeo(false), painted, true),
    twoWay: new InstancePool(makeSignalGeo(true), painted, true),
  };
}

/** Peça feita de várias partes pintadas, numa geometria só. */
function paintedGeo(parts: [geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rz?: number][]) {
  const g = new THREE.Group();
  for (const [geo, color, x, y, z, rz] of parts) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
    m.position.set(x, y, z);
    m.rotation.z = rz ?? 0;
    g.add(m);
  }
  bakeMeshes(g);
  return (g.children[0] as THREE.Mesh).geometry;
}

function makePostGeo() {
  const dark = 0x333c48;
  return paintedGeo([
    [new THREE.CylinderGeometry(0.03, 0.038, 0.05, 6), dark, 0, 0.025, 0],
    [new THREE.CylinderGeometry(0.013, 0.021, 0.42, 6), dark, 0, 0.21, 0],
    [new THREE.ConeGeometry(0.052, 0.034, 8), dark, 0, 0.5, 0],
  ]);
}

function makeTelegraphGeo() {
  const wood = 0x524030;
  const glass = 0xd8e0e6;
  return paintedGeo([
    [new THREE.CylinderGeometry(0.016, 0.024, 0.62, 6), wood, 0, 0.31, 0],
    [new THREE.BoxGeometry(0.022, 0.024, 0.2), wood, 0, 0.56, 0],
    [new THREE.CylinderGeometry(0.01, 0.012, 0.028, 6), glass, 0, 0.585, -0.075],
    [new THREE.CylinderGeometry(0.01, 0.012, 0.028, 6), glass, 0, 0.585, 0.075],
  ]);
}

function makeBufferGeo() {
  const steel = 0x3b4149;
  const pad = new THREE.CylinderGeometry(0.024, 0.024, 0.024, 8).rotateZ(Math.PI / 2);
  return paintedGeo([
    ...[-0.088, 0.088].flatMap((s): Parameters<typeof paintedGeo>[0] => [
      [new THREE.BoxGeometry(0.14, 0.022, 0.026), steel, -0.04, 0.1, s, 0.65],
      [new THREE.BoxGeometry(0.13, 0.022, 0.026), steel, 0.06, 0.1, s, -0.65],
      [pad, steel, -0.032, 0.135, s],
    ]),
    [new THREE.BoxGeometry(0.032, 0.052, 0.25), 0xc9352b, -0.015, 0.135, 0],
    [new THREE.BoxGeometry(0.036, 0.016, 0.16), 0xf2eee4, -0.016, 0.135, 0],
  ]);
}

/** alturas das lentes, a vermelha em cima */
const LENS_Y = [0.565, 0.455];

/** Sinal virado para quem vem de -x. O de mão única tem nas costas a placa de sentido proibido. */
export function makeSignalGeo(both: boolean) {
  const steel = 0x5b656f;
  const black = 0x15181c;
  const disc = (r: number, h: number) => new THREE.CylinderGeometry(r, r, h, 20).rotateZ(Math.PI / 2);
  const back: Parameters<typeof paintedGeo>[0] = both
    ? [[new THREE.BoxGeometry(0.012, 0.232, 0.112), 0x39424d, 0.004, 0.51, 0]]
    : [
        [disc(0.082, 0.012), 0xf4f4f0, 0.008, 0.51, 0],
        [disc(0.073, 0.018), 0xd0271d, 0.01, 0.51, 0],
        [new THREE.BoxGeometry(0.024, 0.026, 0.1), 0xf4f4f0, 0.01, 0.51, 0],
      ];
  return paintedGeo([
    [new THREE.CylinderGeometry(0.034, 0.042, 0.04, 8), 0x9a958a, 0, 0.02, 0],
    [new THREE.CylinderGeometry(0.013, 0.017, 0.44, 6), steel, 0, 0.24, 0],
    [new THREE.BoxGeometry(0.012, 0.262, 0.142), 0xe8ecef, -0.004, 0.51, 0],
    [new THREE.BoxGeometry(0.03, 0.24, 0.12), black, -0.022, 0.51, 0],
    ...LENS_Y.map((y): Parameters<typeof paintedGeo>[0][number] => [new THREE.BoxGeometry(0.06, 0.01, 0.086), black, -0.06, y + 0.044, 0]),
    ...back,
  ]);
}

type NetworkMaterials = ReturnType<typeof makeMaterials>;
const materialCache = new WeakMap<ProceduralTextures, NetworkMaterials>();

/** Materiais das vias, um conjunto só para todos os blocos. Quem muda a luz do dia mexe aqui (`lamp`, `glow`). */
export function networkMaterials(tex: ProceduralTextures): NetworkMaterials {
  let m = materialCache.get(tex);
  if (!m) {
    m = makeMaterials(tex);
    Object.values(m).forEach(markShared);
    materialCache.set(tex, m);
  }
  return m;
}

function makeMaterials(tex: ProceduralTextures) {
  return {
    stone: new THREE.MeshStandardMaterial({ map: tex.stoneMap, bumpMap: tex.stoneBump, bumpScale: 0.05, roughness: 0.9 }),
    road: new THREE.MeshStandardMaterial({ map: tex.roadAtlas, roughness: 0.9, metalness: 0.02 }),
    bed: new THREE.MeshStandardMaterial({ map: tex.ballastMap, vertexColors: true, roughness: 0.98, metalness: 0 }),
    ballast: new THREE.MeshStandardMaterial({ map: tex.ballastMap, roughness: 0.98, metalness: 0 }),
    ties: new THREE.MeshStandardMaterial({ roughness: 0.94 }),
    web: new THREE.MeshStandardMaterial({ color: 0x4b3e33, roughness: 0.72, metalness: 0.48 }),
    rail: new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.2, metalness: 0.94 }),
    concrete: new THREE.MeshStandardMaterial({ color: 0xbab4a7, roughness: 0.86 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x455a6e, roughness: 0.36, metalness: 0.66 }),
    steelDark: new THREE.MeshStandardMaterial({ color: 0x2c3b49, roughness: 0.42, metalness: 0.74 }),
    roadGuard: new THREE.MeshStandardMaterial({ color: 0x8a95a0, roughness: 0.46, metalness: 0.5 }),
    tie: new THREE.MeshStandardMaterial({ color: 0x564536, roughness: 0.94 }),
    lamp: new THREE.MeshStandardMaterial({ color: 0xfff4d4, emissive: 0xffd27a, emissiveIntensity: 0.4, roughness: 0.2 }),
    glow: new THREE.MeshBasicMaterial({ map: tex.lampGlow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    /** luz de sinal: a cor de cada lente vem da cópia (acesa passa de 1 e brilha) */
    signal: new THREE.MeshBasicMaterial(),
  };
}

const SIGNAL_GEO = markShared(new THREE.SphereGeometry(0.038, 8, 8));
const SIGNAL_ON = { red: new THREE.Color(2.4, 0.09, 0.05), green: new THREE.Color(0.01, 1, 0.13) };
const SIGNAL_OFF = { red: new THREE.Color(0x3a1210), green: new THREE.Color(0x0f2e18) };

const BOX = markShared(new THREE.BoxGeometry(1, 1, 1));

/** Trilho ou rua do tile sai pela borda `e`? */
const passes = (w: World, x: number, y: number, e: number) => {
  const i = w.idx(x, y);
  return ((w.road[i] >> e) & 1) === 1 || PIECE_EDGES.some((edges, p) => (w.track[i] & bit(p)) !== 0 && (edges[0] === e || edges[1] === e));
};

/** Nada passa por baixo dos vãos que se encontram depois de `n` tiles: é água ou o vale é fundo. */
function clearBelow(w: World, br: Bridge, n: number, deckY: number) {
  const span = Math.abs(br.x1 - br.x0) + Math.abs(br.y1 - br.y0) - 1;
  for (const k of [n - 1, n]) {
    if (k < 0 || k >= span) continue;
    const { len, at } = spanTile(span, k);
    for (let t = k - at + 1; t <= k - at + len; t++) {
      const [x, y] = [br.x0 + EDGE_DX[br.dir] * t, br.y0 + EDGE_DY[br.dir] * t];
      if (!w.isWater(x, y) && deckY - Math.max(...w.tileCorners(x, y)) * ELEV < 0.85) return false;
    }
  }
  return true;
}

/** Onde fica o apoio depois de `n` tiles de vão: na borda entre dois tiles (0 e o último são as cabeceiras). */
export function pierSite(w: World, br: Bridge, n: number, deckY: number): PierSite {
  const [dx, dy] = [EDGE_DX[br.dir], EDGE_DY[br.dir]];
  const [x, y] = [br.x0 + dx * n, br.y0 + dy * n];
  const [nx, ny] = [x + dx, y + dy];
  const ex = x + 0.5 + dx * 0.5;
  const ey = y + 0.5 + dy * 0.5;
  // o ponto mais baixo embaixo dele, para não ficar no ar numa encosta
  let low = Infinity;
  for (const s of [-0.3, 0, 0.3]) for (const k of [-0.05, 0.05]) low = Math.min(low, w.surfaceZ(ex + dx * k + dy * s, ey + dy * k + dx * s) * ELEV);
  const wet = w.isWater(x, y) || w.isWater(nx, ny);
  const ends = w.obj[w.idx(x, y)] === Obj.BridgeHead || w.obj[w.idx(nx, ny)] === Obj.BridgeHead;
  const straddle = !ends && (passes(w, x, y, br.dir) || passes(w, nx, ny, opposite(br.dir)));
  const swell = straddle ? SWELL.none : clearBelow(w, br, n, deckY) ? SWELL.deep : SWELL.low;
  return { drop: deckY - (wet ? -0.95 : low), water: wet ? deckY - WATER_LEVEL : undefined, straddle, swell };
}

/** Ponto do poste na calçada: numa esquina ou curva, no canto de dentro (o de fora cairia na grama). */
function lampSpot(road: number, x: number, y: number): [number, number] {
  const pick = [x % 2 === 0 ? 1 : 0, y % 2 === 0 ? 1 : 0];
  const has = (e: number) => (road >> e) & 1;
  const alongX = has(1) || has(3);
  const alongY = has(0) || has(2);
  // com braço nos dois eixos, só vale um canto entre dois braços
  if (alongX && alongY) return [has(pick[0] ? 1 : 3) ? (pick[0] ? 0.79 : 0.21) : pick[0] ? 0.21 : 0.79, has(pick[1] ? 2 : 0) ? (pick[1] ? 0.79 : 0.21) : pick[1] ? 0.21 : 0.79];
  // fim de rua: do lado de onde a rua vem
  if (alongX) pick[0] = has(1) && has(3) ? pick[0] : has(1);
  else pick[1] = has(0) && has(2) ? pick[1] : has(2);
  return [pick[0] ? 0.79 : 0.21, pick[1] ? 0.79 : 0.21];
}

export function buildNetwork(w: World, tex: ProceduralTextures, bounds?: TileBounds): NetworkResult {
  const N = w.size;
  const bx0 = bounds ? Math.max(0, bounds.x0) : 0;
  const by0 = bounds ? Math.max(0, bounds.y0) : 0;
  const bx1 = bounds ? Math.min(N - 1, bounds.x1) : N - 1;
  const by1 = bounds ? Math.min(N - 1, bounds.y1) : N - 1;
  const group = new THREE.Group();
  const mats = networkMaterials(tex);

  const rails = new RailBuilder();
  /** tile em construção: a pista acompanha só os cantos dele */
  let cur: [number, number] = [0, 0];
  const roads = new StripBuilder((px, pz) => zLocal(cur[0], cur[1], px - cur[0], pz - cur[1]));
  const props = Object.fromEntries(PROP_KINDS.map((k) => [k, new Copies()])) as NetworkResult['props'];
  const gates: CrossingGateEntry[] = [];
  /** o que se mexe ou pisca fica fora da malha única do bloco */
  const live = new Set<THREE.Object3D>();
  /** miudezas das estações, depósitos e terminais: malha à parte, que some de longe */
  const fine = new THREE.Group();

  /** os cantos do último tile perguntado: cada um é perguntado dezenas de vezes seguidas */
  let known = -1;
  let [hN, hE, hS, hW] = [0, 0, 0, 0];
  /** Altura exata usando SOMENTE os cantos deste tile (evita vazar para o tile vizinho na borda!). */
  const zLocal = (tx: number, ty: number, u: number, v: number) => {
    const i = w.idx(tx, ty);
    if (i !== known) [known, [hN, hE, hS, hW]] = [i, w.tileCorners(tx, ty)];
    let h: number;
    if (hN === hS) {
      h = u >= v ? hN + (hE - hN) * u + (hS - hE) * v : hN + (hW - hN) * v + (hS - hW) * u;
    } else {
      h = u + v <= 1 ? hN + (hE - hN) * u + (hW - hN) * v : hS + (hW - hS) * (1 - u) + (hE - hS) * (1 - v);
    }
    return h * ELEV;
  };

  /** Matriz alinhada ao plano inclinado do tile (evita placa horizontal flutuando na rampa!). */
  const makeSlopePadMatrix = (tx: number, ty: number, sx: number, sy: number, sz: number, yOff: number) => {
    const yL = zLocal(tx, ty, 0.25, 0.5);
    const yR = zLocal(tx, ty, 0.75, 0.5);
    const yU = zLocal(tx, ty, 0.5, 0.25);
    const yD = zLocal(tx, ty, 0.5, 0.75);
    const cy = zLocal(tx, ty, 0.5, 0.5);
    const vx = new THREE.Vector3(0.5, yR - yL, 0).normalize();
    const vz = new THREE.Vector3(0, yD - yU, 0.5).normalize();
    const vy = new THREE.Vector3().crossVectors(vz, vx).normalize();
    const m = new THREE.Matrix4();
    m.makeBasis(vx.multiplyScalar(sx), vy.multiplyScalar(sy), vz.multiplyScalar(sz));
    m.setPosition(tx + 0.5, cy + yOff, ty + 0.5);
    return m;
  };

  const zOf = (fx: number, fy: number) => w.surfaceZ(fx, fy) * ELEV;

  /** para que lado vira o que tem a frente em +x */
  const facing = (dir: number) => Math.atan2(-EDGE_DY[dir], EDGE_DX[dir]);
  const spot = new THREE.Matrix4();

  /** Põe no mapa uma construção montada na origem, girada de `turn`. Devolve o lugar dela. */
  const place = (b: Built, x: number, y: number, z: number, turn: number) => {
    for (const g of [b.group, b.fine]) {
      g.position.set(x, y, z);
      g.rotation.y = turn;
    }
    b.group.updateMatrix();
    const at = b.group.matrix;
    group.add(b.group);
    if (b.fine.children.length) fine.add(b.fine);
    b.ties.forEach((m, k) => rails.tie(spot.multiplyMatrices(at, m), ((x * 7 + z * 13) | 0) + k * 5));
    for (const [kind, list] of Object.entries(b.props)) for (const m of list) props[kind as keyof Built['props']].push(spot.multiplyMatrices(at, m));
    return at;
  };
  /** lâmpadas de uma construção que está em `at` */
  const lights = (at: THREE.Matrix4, list: P3[], wide: number, high = wide) => {
    for (const p of list) props.lamp.push(spot.makeScale(wide, high, wide).setPosition(new THREE.Vector3(...p).applyMatrix4(at)));
  };

  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const i = w.idx(x, y);
      const o = w.obj[i];
      const road = w.road[i];
      const track = w.track[i];

      if (road && o !== Obj.Depot && o !== Obj.BridgeHead) {
        cur = [x, y];
        addRoadTile(roads, w, x, y);

        // postes de luz alternados nas ruas da cidade + halo quente alinhado à rampa
        if (w.roadTown[i] && (x + y) % 2 === 0 && o === Obj.None && !track) {
          const [ou, ov] = lampSpot(road, x, y);
          const ox = x + ou;
          const oz = y + ov;
          const py = zLocal(x, y, ou, ov);
          props.post.push(new THREE.Matrix4().makeTranslation(ox, py, oz));
          props.lamp.push(new THREE.Matrix4().makeTranslation(ox, py + 0.45, oz));
          const gm = makeSlopePadMatrix(x, y, 1.05, 1.05, 1.05, 0.066);
          gm.setPosition(ox, py + 0.066, oz);
          gm.multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
          props.glow.push(gm);
        }
      }

      if (track && o !== Obj.BridgeHead) {
        const tunY = o === Obj.Tunnel ? (w.tunnels[w.objData[i]]?.h ?? w.tileBase(x, y)) * ELEV : null;
        for (let p = 0; p < 6; p++) {
          if (!(track & bit(p))) continue;
          const [e0, e1] = PIECE_EDGES[p];
          const g = pieceGeom(p);
          // dentro da boca do túnel o trilho segue reto e plano na cota do túnel (sem escalar o morro!)
          const ay = tunY !== null ? tunY : zLocal(x, y, g.a[0], g.a[1]);
          const by = tunY !== null ? tunY : zLocal(x, y, g.b[0], g.b[1]);
          // na boca do túnel o trilho acaba no fundo escuro: corta a ponta de dentro
          const inward = o === Obj.Tunnel ? structureInward(w, x, y) : -1;
          // no depósito, dentro do galpão, antes da parede do fundo
          const back = o === Obj.RailDepot ? opposite(w.railDepots[w.objData[i]]?.dir ?? 0) : -1;
          const cut = (e: number) => (e === inward ? 0.1 : e === back ? 0.08 : 0);
          const path = rails.piece(w, x, y, p, ay, by, cut(e0), 1 - cut(e1));

          const stand = (list: Copies, ox: number, oy: number, oz: number, ang: number) =>
            list.push(new THREE.Matrix4().makeRotationY(ang).setPosition(ox, oy, oz));

          // para-choques ferroviários em fins de linha (sem vizinho conectado!)
          if (!straightTrack(w, i)) {
            const head = path[0];
            const tail = path[path.length - 1];
            if (!trackLinked(w, x, y, e0) && leadsEdge(track, p, e0)) stand(props.buffer, head.x + head.nz * 0.08, ay, head.z - head.nx * 0.08, Math.atan2(-head.nx, -head.nz));
            if (!trackLinked(w, x, y, e1) && leadsEdge(track, p, e1)) stand(props.buffer, tail.x - tail.nz * 0.08, by, tail.z + tail.nx * 0.08, Math.atan2(tail.nx, tail.nz));
          }

          // postes de telégrafo discretos em madeira com cruzeta em T (em retas, espaçados)
          if (o === Obj.None && !road && track === bit(p) && (x + y) % 5 === 0 && p < 2) {
            const tu = (g.a[0] + g.b[0]) * 0.5 + -g.d[1] * 0.36;
            const tv = (g.a[1] + g.b[1]) * 0.5 + g.d[0] * 0.36;
            const tx = x + tu;
            const tz = y + tv;
            const ty = zLocal(x, y, Math.max(0, Math.min(1, tu)), Math.max(0, Math.min(1, tv)));
            stand(props.telegraph, tx, ty, tz, Math.atan2(-g.d[1], g.d[0]));
          }
        }
      }

      // cancelas animadas nas passagens de nível
      if (road && track) {
        const at = place(mould(tex, 'passagem de nível', () => built(crossingModel)), x + 0.5, zOf(x + 0.5, y + 0.5), y + 0.5, track === 1 << TRACK_X ? 0 : Math.PI / 2);
        const gate = crossingGate(tex, i);
        at.decompose(gate.group.position, gate.group.quaternion, gate.group.scale);
        group.add(gate.group);
        live.add(gate.group);
        gates.push(gate);
      }

      if (o === Obj.Station) station(x, y);
      else if (o === Obj.RoadStop) {
        const kind = w.objData[i] & 1;
        const { owner } = w.stations[w.station[i]];
        const at = place(mould(tex, `parada ${kind} ${owner}`, () => built((f) => stopModel(kind === 1, companyPaint(owner), f))), x + 0.5, zOf(x + 0.5, y + 0.5), y + 0.5, (w.objData[i] >> 1) & 1 ? -Math.PI / 2 : 0);
        lights(at, STOP_LAMPS[kind], kind ? 0.5 : 0.7, 0.5);
      } else if (o === Obj.Depot) {
        const dep = w.depots[w.objData[i]];
        if (dep) {
          depot('road', x, y, dep.dir, dep.owner);
          cur = [x, y];
          addDepotApron(roads, x, y, dep.dir);
        }
      } else if (o === Obj.RailDepot) {
        const dep = w.railDepots[w.objData[i]];
        if (dep) depot('rail', x, y, dep.dir, w.railOwner[i]);
      } else if (o === Obj.Tunnel) {
        const owner = w.railOwner[i];
        place(mould(tex, `túnel ${owner}`, () => portalModel(mats.stone, companyPaint(owner))), x + 0.5, w.tileBase(x, y) * ELEV, y + 0.5, facing(structureInward(w, x, y)));
      } else if (o === Obj.BridgeHead) {
        const br = w.bridges[w.objData[i]];
        if (br && !br.removed) {
          const inward = structureInward(w, x, y);
          const entryY = bridgeHeadEntryLvl(w, br, x, y) * ELEV;
          const deckY = bridgeDeckVisualY(w, br);
          const groundBaseY = w.tileBase(x, y) * ELEV;
          const [up, drop, road, owner] = [deckY - entryY, entryY - groundBaseY, br.kind === 'road', w.railOwner[i]];
          place(mould(tex, `cabeceira ${up} ${drop} ${road} ${owner}`, () => headModel(up, drop, road, mats, companyPaint(owner))), x + 0.5, entryY, y + 0.5, facing(inward));
        }
      } else if (o === Obj.Waypoint) {
        const wp = w.waypoints[w.objData[i]];
        const owner = w.railOwner[i];
        if (wp) place(mould(tex, `ponto de passagem ${owner}`, () => built(() => waypointModel(companyPaint(owner)))), x + 0.5, zOf(x + 0.5, y + 0.5), y + 0.5, wp.axis === 1 ? -Math.PI / 2 : 0);
      }

      const bid = w.bridgeAt[i];
      const br = bid >= 0 ? w.bridges[bid] : undefined;
      if (br && !br.removed) {
        const deckY = bridgeDeckVisualY(w, br);
        const span = Math.abs(br.x1 - br.x0) + Math.abs(br.y1 - br.y0) - 1;
        const k = Math.abs(x - br.x0) + Math.abs(y - br.y0) - 1;
        const t = spanTile(span, k);
        const road = br.kind === 'road';
        const turn = facing(br.dir);
        const part = `${t.len} ${t.at}`;
        if (road) {
          const swell = [k - t.at, k - t.at + t.len].map((n) => pierSite(w, br, n, deckY).swell!) as [number, number];
          // o desenho só olha o passo de quatro em quatro (o lado do poste de luz)
          const step = k % 4;
          place(mould(tex, `vão de rua ${part} ${swell} ${step}`, () => roadSpan(t, { swell, step }, mats)), x + 0.5, deckY, y + 0.5, turn);
        } else {
          const owner = w.railOwner[w.idx(br.x0, br.y0)];
          place(mould(tex, `vão de trem ${part} ${owner}`, () => railSpan(t, mats, companyPaint(owner))), x + 0.5, deckY, y + 0.5, turn);
        }
        if (t.pier) {
          const site = pierSite(w, br, k + 1, deckY);
          const key = `pilar ${road} ${site.drop} ${site.water} ${site.straddle} ${site.swell}`;
          place(mould(tex, key, () => pierModel(site, road, mats)), x + 0.5 + EDGE_DX[br.dir] * 0.5, deckY, y + 0.5 + EDGE_DY[br.dir] * 0.5, turn);
        }
      }
    }
  }

  // sinais ferroviários
  const signals: SignalEntry[] = [];
  const lenses = new Copies();

  for (const i of w.signalTiles) {
    const x = i % N;
    const y = (i / N) | 0;
    if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
    for (let p = 0; p < 6; p++) {
      const v = w.signalAt(i, p);
      if (!v) continue;
      for (const from of signalFroms(p, v)) {
        const at = signalPose(x, y, p, from);
        const m = new THREE.Matrix4().makeRotationY(at.yaw).setPosition(at.x, zOf(at.x, at.z), at.z);
        props[v === SIG_BOTH ? 'twoWay' : 'oneWay'].push(m);
        LENS_Y.forEach((ly, k) => lenses.push(spot.makeTranslation(-0.05, ly, 0).premultiply(m), k ? SIGNAL_OFF.green : SIGNAL_OFF.red));
        signals.push({ key: dirKey(w, { x, y, piece: p, layer: LAYER_GROUND, from }), open: null });
      }
    }
  }

  bakeMeshes(group, live);
  if (fine.children.length) {
    bakeMeshes(fine);
    group.add(fine);
  }

  const fences = buildFences(w, { x0: bx0, y0: by0, x1: bx1, y1: by1 });
  for (const m of [...fences.near, ...fences.far]) group.add(m);
  for (const m of fences.far) m.visible = false;

  if (!roads.empty) group.add(roads.build(mats.road));
  if (!rails.bed.empty) group.add(rails.bed.build(mats.bed));
  if (!rails.web.empty) group.add(rails.web.build(mats.web));
  if (!rails.steel.empty) group.add(rails.steel.build(mats.rail, true));
  let ties: THREE.InstancedMesh | null = null;
  if (rails.ties.length) {
    ties = rails.ties.mesh(BOX, mats.ties);
    ties.receiveShadow = true;
    ties.boundingSphere = instanceSphere([ties]);
    group.add(ties);
  }
  let lamps: THREE.InstancedMesh | null = null;
  if (lenses.length) {
    lamps = lenses.mesh(SIGNAL_GEO, mats.signal);
    lamps.boundingSphere = instanceSphere([lamps]);
    group.add(lamps);
  }
  return drawn(group, props, { ties, fine, fences, signals, lamps, gates });

  function depot(kind: 'rail' | 'road', x: number, y: number, dir: number, owner: number) {
    const at = place(mould(tex, `depósito ${kind} ${owner}`, () => built((f) => depotModel(kind, companyPaint(owner), f))), x + 0.5, zOf(x + 0.5, y + 0.5), y + 0.5, facing(dir));
    lights(at, DEPOT_LAMPS[kind], 0.42);
  }

  function station(x: number, y: number) {
    const i = w.idx(x, y);
    const owner = w.railOwner[i];
    const paint = companyPaint(owner);
    const turned = stationTurned(w, x, y, w.objData[i]);
    const t = isFreightStation(w, x, y) ? freightTile(w, x, y) : null;
    // só o quadro do armazém muda com a ponta e com o passo (a claraboia alterna)
    const look = t && [t.shed, t.more, t.crane, ...(t.shed ? [...t.ends, t.step & 1] : [])].join();
    const b = mould(tex, t ? `estação de carga ${owner} ${look}` : `estação ${owner}`, () => built((f) => (t ? freightModel(t, paint, f) : stationModel(paint, f))));
    // a de carga vira para o outro lado: o armazém tem de ficar no fundo
    const base = place(b, x + 0.5, zOf(x + 0.5, y + 0.5), y + 0.5, turned ? (t ? Math.PI / 2 : -Math.PI / 2) : 0);
    const at = (u: number, h: number, v: number) => new THREE.Matrix4().setPosition(new THREE.Vector3(u, h, v).applyMatrix4(base));
    if (!t) {
      for (const u of [-0.26, 0.26]) props.lamp.push(at(u, 0.72, 0));
      return;
    }
    // luz embaixo do beiral do armazém e postes nas plataformas abertas
    if (t.shed) props.lamp.push(at(-0.25, 0.505, -0.225).scale(new THREE.Vector3(0.5, 0.5, 0.5)));
    if (t.step % 2) return;
    if (t.more) {
      props.post.push(at(0, 0.14, 0.5));
      props.lamp.push(at(0, 0.59, 0.5));
    } else {
      // na borda da frente o guindaste passa rente: a luz fica baixa, em cima do parapeito
      props.post.push(at(0, 0.14, 0.488).scale(new THREE.Vector3(0.45, 0.4, 0.45)));
      props.lamp.push(at(0, 0.325, 0.488).scale(new THREE.Vector3(0.5, 0.5, 0.5)));
    }
    // o clarão no chão não passa da beirada da plataforma
    const wide = t.more ? 0.6 : 0.3;
    props.glow.push(at(0, 0.143, t.more ? 0.5 : 0.34).multiply(new THREE.Matrix4().makeRotationFromQuaternion(b.group.quaternion)).scale(new THREE.Vector3(1, 1, wide)).multiply(FLAT));
  }
}

interface Moving {
  ties: THREE.InstancedMesh | null;
  fine: THREE.Group;
  fences: Fences;
  signals: SignalEntry[];
  /** as lentes, duas por semáforo: a vermelha e a verde */
  lamps: THREE.InstancedMesh | null;
  gates: CrossingGateEntry[];
}

/** Leva a haste mais um pouco para o lugar; parada, não mexe nela. */
function swing(bar: THREE.Object3D, to: number) {
  const left = to - bar.rotation.z;
  if (!left) return;
  bar.rotation.z = Math.abs(left) < 1e-4 ? to : bar.rotation.z + left * 0.18;
  // o bloco está parado (`settle`): quem se mexe cuida do próprio lugar
  bar.updateMatrix();
  bar.updateMatrixWorld(true);
}

/** O que se faz com um bloco pronto. Fora de `buildNetwork` de propósito: lá dentro, estas funções segurariam na memória tudo o que foi usado para montá-lo. */
function drawn(group: THREE.Group, props: NetworkResult['props'], { ties, fine, fences, signals, lamps, gates }: Moving): NetworkResult {
  return {
    group,
    props,
    setDetail: (level) => {
      if (ties) ties.visible = level < 2;
      fine.visible = level === 0;
      for (const m of fences.near) m.visible = level === 0;
      for (const m of fences.far) m.visible = level > 0;
    },
    updateSignals: (closed) => {
      signals.forEach((s, k) => {
        const open = !closed.has(s.key);
        if (open === s.open) return;
        s.open = open;
        lamps!.setColorAt(k * 2, open ? SIGNAL_OFF.red : SIGNAL_ON.red);
        lamps!.setColorAt(k * 2 + 1, open ? SIGNAL_ON.green : SIGNAL_OFF.green);
        lamps!.instanceColor!.needsUpdate = true;
      });
    },
    updateCrossings: (closed, time) => {
      const blink = Math.floor(time * 3.5) % 2 === 0;
      for (const gt of gates) {
        const isClosed = closed.has(gt.tileIdx);
        // aberta: inclinada elegantemente (~70°) em vez de espetada reta pra cima
        const target = isClosed ? 0 : Math.PI * 0.39;
        swing(gt.barA, target);
        swing(gt.barB, -target);
        gt.lampA.visible = isClosed && blink;
        gt.lampB.visible = isClosed && !blink;
      }
    },
    dispose: () => disposeObject3D(group),
  };
}

const CONCRETE = solid(0x8d8d89);
const RUBBER = solid(0x565a60);
const STRIPE = [solid(0xd9382e), solid(0xf4f2ea)];
const GATE_POST = solid(0x3b4450, true);
const HOUSING = solid(0x1e242b);
const WARNING = markShared(new THREE.MeshStandardMaterial({ color: 0xff5a50, emissive: 0xff3b30, emissiveIntensity: 2.6 }));
const WARNING_GEO = markShared(new THREE.SphereGeometry(0.02, 8, 8));

/** cada poste fica à direita de quem chega: x, z e para que lado está a rua */
const GATE_SIDES = [[-0.28, -0.35, -1], [0.28, 0.35, 1]] as const;

/** O que não se mexe numa passagem de nível, com os trilhos ao longo de x. */
function crossingModel() {
  const g = new THREE.Group();
  const { box, drum } = pieceKit(g);
  // placas de borracha entre os trilhos e ao lado deles, um pouco acima do asfalto: o boleto quase some na pista
  box(RUBBER, [0.46, 0.05, 0.14], [0, 0.034, 0]);
  for (const s of [-0.135, 0.135]) box(RUBBER, [0.46, 0.05, 0.07], [0, 0.034, s]);
  // linha de parada, só na faixa de quem chega (mão direita)
  for (const s of [-1, 1]) box(STRIPE[1], [0.18, 0.004, 0.03], [s * 0.105, ROAD_TOP + 0.001, s * 0.42]);
  for (const [x, z, s] of GATE_SIDES) {
    box(CONCRETE, [0.08, 0.06, 0.08], [x, 0.03, z]);
    drum(GATE_POST, 0.019, 0.34, [x, 0.2, z], 8, undefined, 0.015);
    // cruz de Santo André voltada para a rua, e embaixo dela a caixa das duas luzes
    for (const turn of [1, -1]) box(STRIPE[1], [0.12, 0.026, 0.016], [x, 0.315, z + s * 0.015], false, [0, 0, (turn * Math.PI) / 4]);
    box(STRIPE[0], [0.032, 0.032, 0.02], [x, 0.315, z + s * 0.015], false, [0, 0, Math.PI / 4]);
    box(HOUSING, [0.085, 0.052, 0.038], [x, 0.24, z + s * 0.012]);
  }
  return g;
}

/** A haste listrada da cancela com o contrapeso, a partir do eixo em que gira. */
function gateBar(s: number) {
  const g = new THREE.Group();
  const { box } = pieceKit(g);
  box(HOUSING, [0.07, 0.036, 0.034], [s * 0.04, 0, 0]);
  const long = 0.094;
  for (let k = 0; k < 5; k++) box(STRIPE[k % 2], [long, 0.02, 0.018], [-s * (k + 0.5) * long, 0, 0]);
  return g;
}

/** O que se mexe ou pisca numa passagem de nível. */
function crossingGate(tex: ProceduralTextures, tileIdx: number): CrossingGateEntry {
  const group = new THREE.Group();
  const [a, b] = GATE_SIDES.map(([x, z, s]) => {
    const lamp = new THREE.Mesh(WARNING_GEO, WARNING);
    lamp.position.set(x + s * 0.022, 0.24, z + s * 0.034);
    lamp.visible = false;
    const bar = mould(tex, `cancela ${s}`, () => built(() => gateBar(s))).group;
    bar.position.set(x, 0.165, z);
    group.add(lamp, bar);
    return { lamp, bar };
  });
  return { group, tileIdx, barA: a.bar, barB: b.bar, lampA: a.lamp, lampB: b.lamp };
}

const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** Um quadro de estação de passageiros centrado na origem, com os trilhos ao longo de x. A prévia de construção (`ghost.ts`) usa o mesmo desenho. */
export function stationModel(paint: THREE.Material, fine?: THREE.Group) {
  const g = new THREE.Group();
  const { box, small, shape, drum } = pieceKit(g, fine);
  // por cima da plataforma e da coluna até o arco
  const arch = (a: number, r = 0.5): [number, number] => [0.56 + Math.sin(a) * r * 0.48, Math.cos(a) * r];

  for (const s of [-1, 1]) {
    box(DECK_SIDE, [0.998, 0.122, 0.31], [0, 0.061, s * 0.345], true);
    box(PLATFORM, [0.998, 0.018, 0.29], [0, 0.131, s * 0.355]);
    box(STONE, [0.998, 0.022, 0.04], [0, 0.131, s * 0.195], true);
    box(EDGE, [0.998, 0.004, 0.026], [0, 0.1412, s * 0.234]);
    for (const x of [-0.34, 0.34]) {
      drum(FRAME, 0.017, 0.42, [x, 0.35, s * 0.4], 8).castShadow = true;
      drum(FRAME, 0.03, 0.05, [x, 0.165, s * 0.4], 8);
      small(() => {
        drum(FRAME, 0.026, 0.018, [x, 0.5, s * 0.4], 8);
        for (const e of [-1, 1]) box(FRAME, [0.085, 0.011, 0.011], [x + e * 0.03, 0.515, s * 0.4], false, [0, 0, e * 0.8]);
      });
    }
    // viga que recebe o arco, com o friso na cor da companhia
    box(FRAME, [1, 0.024, 0.03], [0, 0.548, s * 0.47]);
    box(paint, [1, 0.036, 0.016], [0, 0.552, s * 0.494]);
    small(() => {
      for (const x of [-0.25, 0, 0.25]) box(DECK_JOINT, [0.008, 0.002, 0.25], [x, 0.1405, s * 0.372]);
      // banco de ripas com encosto
      for (const d of [0, 0.022]) box(WOOD, [0.24, 0.008, 0.018], [0, 0.183, s * (0.384 + d)]);
      for (const y of [0.206, 0.226]) box(WOOD, [0.24, 0.014, 0.007], [0, y, s * 0.418]);
      for (const x of [-0.1, 0.1]) box(FRAME, [0.01, 0.09, 0.034], [x, 0.185, s * 0.402]);
      // placa com o nome, pendurada da viga
      box(paint, [0.24, 0.05, 0.01], [0, 0.462, s * 0.4]);
      box(WOOD_LIGHT, [0.19, 0.016, 0.013], [0, 0.462, s * 0.4]);
      for (const x of [-0.1, 0.1]) box(FRAME, [0.005, 0.05, 0.005], [x, 0.51, s * 0.4]);
    });
  }
  for (const mat of GLASS_ROOF) shape(PLATFORM_ROOF, mat).castShadow = false;
  for (const x of [-0.47, 0, 0.47]) shape(PLATFORM_ARCH, FRAME, x);
  small(() => {
    // terças ao longo da abóbada
    for (const k of [0.17, 0.34, 0.5, 0.66, 0.83]) {
      const [y, z] = arch(k * Math.PI);
      box(FRAME, [1, 0.01, 0.01], [0, y, z], false, [(0.5 - k) * 2, 0, 0]);
    }
    shape(PLATFORM_SHADE, CONTACT_STRIP);
  });
  return g;
}

const PLATFORM = solid(0xc9c2b4);
const FRAME = solid(0x2b3a49, true);
/**
 * O vidro da cobertura, por dentro e depois por fora. Com um material só, de dois lados, o Three.js desenha do mesmo jeito em duas
 * passadas, mas refazendo o material a cada uma, todo quadro.
 */
const GLASS_ROOF = [THREE.BackSide, THREE.FrontSide].map((side) => markShared(new THREE.MeshStandardMaterial({ color: 0xa6dced, transparent: true, opacity: 0.4, roughness: 0.08, metalness: 0.2, side })));
const PLATFORM_ROOF = markShared(new THREE.CylinderGeometry(0.5, 0.5, 0.998, 18, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.48, 1).translate(0, 0.56, 0));
const PLATFORM_ARCH = markShared(new THREE.TorusGeometry(0.49, 0.02, 6, 18, Math.PI).rotateY(Math.PI / 2).scale(1, 0.48, 1).translate(0, 0.56, 0));
const PLATFORM_SHADE = joinStrips(
  [-1, 1].flatMap((s) => [
    // embaixo da beirada, no chão da via e no pé da mureta de fora
    contactStrip([-0.5, 0.121, s * 0.1885], [0.5, 0.121, s * 0.1885], [0, -0.09, 0]),
    contactStrip([-0.5, 0.007, s * 0.1885], [0.5, 0.007, s * 0.1885], [0, 0, -s * 0.1]),
    contactStrip([-0.5, 0, s * 0.5012], [0.5, 0, s * 0.5012], [0, 0.07, 0]),
    // embaixo dos bancos
    contactStrip([-0.13, 0.1425, s * 0.425], [0.13, 0.1425, s * 0.425], [0, 0, -s * 0.07]),
  ]),
);

function waypointModel(paint: THREE.Material) {
  const g = new THREE.Group();
  const { box } = pieceKit(g);
  for (const s of [-0.38, 0.38]) box(WAY_STEEL, [0.06, 0.68, 0.06], [0, 0.34, s], true);
  box(WAY_STEEL, [0.07, 0.08, 0.84], [0, 0.66, 0]);
  box(paint, [0.08, 0.14, 0.34], [0, 0.72, 0]);
  return g;
}
const WAY_STEEL = solid(0x36414f, true);
