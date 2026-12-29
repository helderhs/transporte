import * as THREE from 'three';
import { structureInward } from '@engine/rail/graph';
import { bit, PIECE_EDGES, pieceGeom, TRACK_X } from '@engine/rail/track';
import { EDGE_DX, EDGE_DY, EDGE_MID, Obj, opposite, type Bridge } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { disposeObject3D, markShared, type TileBounds } from './dispose';
import { ELEV } from './terrain';
import type { ProceduralTextures } from './textures';

/** Altura visual mínima da ponte acima de `br.base` quando há rampa dupla ou tráfego por baixo. */
export const BRIDGE_HEIGHT = 0.64;
export const BRIDGE_EXTRA = BRIDGE_HEIGHT - ELEV;

function bridgeHeadEntryLvl(w: World, br: Bridge, x: number, y: number): number {
  const inward = x === br.x0 && y === br.y0 ? br.dir : opposite(br.dir);
  const el = w.edgeLevel(x, y, opposite(inward));
  return el >= 0 ? el : w.tileBase(x, y);
}

/** Calcula a cota Y visual do tabuleiro da ponte (nivelada no alto quando possível, elevada quando há tráfego embaixo ou duas rampas). */
export function bridgeDeckVisualY(w: World, br: Bridge): number {
  const deck = br.base + 1;
  const e0 = bridgeHeadEntryLvl(w, br, br.x0, br.y0);
  const e1 = bridgeHeadEntryLvl(w, br, br.x1, br.y1);
  let hasTrafficUnder = false;
  const span = Math.abs(br.x1 - br.x0) + Math.abs(br.y1 - br.y0) - 1;
  for (let k = 1; k <= span; k++) {
    const ti = w.idx(br.x0 + EDGE_DX[br.dir] * k, br.y0 + EDGE_DY[br.dir] * k);
    if (w.track[ti] || w.road[ti]) {
      hasTrafficUnder = true;
      break;
    }
  }
  const highHead = e0 >= deck || e1 >= deck;
  if (highHead && !hasTrafficUnder) return deck * ELEV;
  return Math.max(deck * ELEV, br.base * ELEV + BRIDGE_HEIGHT);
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

export interface SignalMeshEntry {
  key: string;
  x: number;
  y: number;
  piece: number;
  from: number;
  to: number;
  redMesh: THREE.Mesh;
  greenMesh: THREE.Mesh;
}

export interface CrossingGateEntry {
  tileIdx: number;
  barA: THREE.Object3D;
  barB: THREE.Object3D;
  lampA: THREE.Mesh;
  lampB: THREE.Mesh;
}

export interface NetworkResult {
  group: THREE.Group;
  signals: SignalMeshEntry[];
  emissiveMaterials: THREE.MeshStandardMaterial[];
  lampGlowMaterial: THREE.MeshBasicMaterial;
  updateSignals: (redFn: (s: SignalMeshEntry) => boolean) => void;
  updateCrossings: (closed: Set<number>, time: number) => void;
  dispose: () => void;
}

function makeStripMatrix(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  width: number,
  height: number,
  yOffset = 0,
): THREE.Matrix4 {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz) || 1;
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5 + yOffset;
  const mz = (az + bz) * 0.5;

  const xAxis = new THREE.Vector3(dx / len, dy / len, dz / len);
  const up = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3().crossVectors(xAxis, up).normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();

  const mat = new THREE.Matrix4();
  mat.makeBasis(xAxis.multiplyScalar(len), yAxis.multiplyScalar(height), zAxis.multiplyScalar(width));
  mat.setPosition(mx, my, mz);
  return mat;
}

function addInstanced(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[],
  castShadow = true,
  receiveShadow = true,
) {
  if (!matrices.length) return null;
  const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
  mesh.instanceMatrix.needsUpdate = true;
  parent.add(mesh);
  return mesh;
}

const BOX = markShared(new THREE.BoxGeometry(1, 1, 1));

/** Seção trapezoidal do lastro: base larga (1.0) e topo chanfrado (0.62) ao longo de X (talude real!). */
function makeTrapezoidBallastGeo(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0) pos.setZ(i, pos.getZ(i) * 0.62);
  }
  g.computeVertexNormals();
  return g;
}

const BALLAST_TRAP_GEO = markShared(makeTrapezoidBallastGeo());
const BALLAST_HUB_GEO = markShared(new THREE.CylinderGeometry(0.31, 0.5, 1, 10));
const POLE_SHAFT_GEO = markShared(new THREE.CylinderGeometry(0.016, 0.024, 0.62, 6));
const POLE_INS_GEO = markShared(new THREE.CylinderGeometry(0.01, 0.012, 0.028, 6));
const BUFFER_PAD_GEO = markShared(new THREE.CylinderGeometry(0.024, 0.024, 0.024, 8));
BUFFER_PAD_GEO.rotateZ(Math.PI / 2);

/** Portal de túnel em arco real, alto e profundo (vão interno 0.56 > chaminé da locomotiva 0.46). */
function makeTunnelArchGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.5, 0);
  s.lineTo(0.5, 0);
  s.lineTo(0.5, 0.78);
  s.lineTo(-0.5, 0.78);
  s.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-0.27, 0);
  hole.lineTo(-0.27, 0.29);
  hole.absarc(0, 0.29, 0.27, Math.PI, 0, true);
  hole.lineTo(0.27, 0);
  hole.closePath();
  s.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.36, bevelEnabled: false });
  g.translate(0, 0, -0.18);
  g.rotateY(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/** Moldura saliente em arco de pedra (aduelas) ao redor da boca do túnel. */
function makeTunnelRimGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 0);
  s.lineTo(-0.34, 0.29);
  s.absarc(0, 0.29, 0.34, Math.PI, 0, true);
  s.lineTo(0.34, 0);
  s.lineTo(0.26, 0);
  s.lineTo(0.26, 0.29);
  s.absarc(0, 0.29, 0.26, 0, Math.PI, false);
  s.lineTo(-0.26, 0);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false });
  g.translate(0, 0, -0.03);
  g.rotateY(Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

/** Muro em ala chanfrado acompanhando a descida do portal até o chão. */
function makeTunnelWingGeo(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.42, 0);
  s.lineTo(0.22, 0);
  s.lineTo(0.22, 0.52);
  s.lineTo(-0.42, 0.14);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: false });
  g.translate(0, 0, -0.04);
  g.computeVertexNormals();
  return g;
}

const TUNNEL_ARCH_GEO = markShared(makeTunnelArchGeo());
const TUNNEL_RIM_GEO = markShared(makeTunnelRimGeo());
const TUNNEL_WING_GEO = markShared(makeTunnelWingGeo());

export function buildNetwork(w: World, tex: ProceduralTextures, bounds?: TileBounds): NetworkResult {
  const N = w.size;
  const bx0 = bounds ? Math.max(0, bounds.x0) : 0;
  const by0 = bounds ? Math.max(0, bounds.y0) : 0;
  const bx1 = bounds ? Math.min(N - 1, bounds.x1) : N - 1;
  const by1 = bounds ? Math.min(N - 1, bounds.y1) : N - 1;
  const group = new THREE.Group();
  const emissiveMaterials: THREE.MeshStandardMaterial[] = [];

  const roadMats: THREE.Matrix4[] = [];
  const roadHubMats: THREE.Matrix4[] = [];
  const sidewalkMats: THREE.Matrix4[] = [];
  const dashMats: THREE.Matrix4[] = [];
  const ballastMats: THREE.Matrix4[] = [];
  const ballastHubMats: THREE.Matrix4[] = [];
  const tieMats: THREE.Matrix4[] = [];
  const tieColors: THREE.Color[] = [];
  const railWebMats: THREE.Matrix4[] = [];
  const railMats: THREE.Matrix4[] = [];
  const poleMats: THREE.Matrix4[] = [];
  const lampMats: THREE.Matrix4[] = [];
  const glowMats: THREE.Matrix4[] = [];
  const teleShaftMats: THREE.Matrix4[] = [];
  const teleArmMats: THREE.Matrix4[] = [];
  const teleInsMats: THREE.Matrix4[] = [];
  const bufSteelMats: THREE.Matrix4[] = [];
  const bufPadMats: THREE.Matrix4[] = [];
  const bufRedMats: THREE.Matrix4[] = [];
  const bufWhiteMats: THREE.Matrix4[] = [];
  const gates: CrossingGateEntry[] = [];

  const stoneMat = new THREE.MeshStandardMaterial({
    map: tex.stoneMap,
    bumpMap: tex.stoneBump,
    bumpScale: 0.05,
    roughness: 0.9,
  });

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: tex.asphaltMap,
    bumpMap: tex.asphaltBump,
    bumpScale: 0.03,
    roughness: 0.86,
    metalness: 0.04,
  });
  const ballastSharedMat = new THREE.MeshStandardMaterial({ map: tex.ballastMap, roughness: 0.98, metalness: 0.0 });
  const tieSharedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 });
  const railWebSharedMat = new THREE.MeshStandardMaterial({ color: 0x4b3e33, roughness: 0.72, metalness: 0.48 });
  const railSharedMat = new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.2, metalness: 0.94 });
  const TIE_TONES = [new THREE.Color(0x4c3c2f), new THREE.Color(0x5b4838), new THREE.Color(0x64513f)];
  const dashSharedMat = new THREE.MeshStandardMaterial({ color: 0xcfcac0, roughness: 0.82 });
  const sidewalkSharedMat = new THREE.MeshStandardMaterial({ color: 0xc8c1b4, roughness: 0.9 });

  const bridgeMats: BridgeMaterials = {
    stone: stoneMat,
    concrete: new THREE.MeshStandardMaterial({ color: 0xbab4a7, roughness: 0.86 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x455a6e, roughness: 0.36, metalness: 0.66 }),
    steelDark: new THREE.MeshStandardMaterial({ color: 0x2c3b49, roughness: 0.42, metalness: 0.74 }),
    roadGuard: new THREE.MeshStandardMaterial({ color: 0x8a95a0, roughness: 0.46, metalness: 0.5 }),
    asphalt: asphaltMat,
    sidewalk: sidewalkSharedMat,
    dash: dashSharedMat,
    ballast: ballastSharedMat,
    tie: new THREE.MeshStandardMaterial({ color: 0x564536, roughness: 0.94 }),
    rail: railSharedMat,
  };

  /** Altura exata usando SOMENTE os cantos deste tile (evita vazar para o tile vizinho na borda!). */
  const zLocal = (tx: number, ty: number, u: number, v: number) => {
    const [hN, hE, hS, hW] = w.tileCorners(tx, ty);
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

  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const i = w.idx(x, y);
      const o = w.obj[i];
      const road = w.road[i];
      const track = w.track[i];

      if (road && o !== Obj.Depot && o !== Obj.BridgeHead) {
        const town = !!w.roadTown[i];
        const cx = x + 0.5;
        const cz = y + 0.5;
        const cy = zLocal(x, y, 0.5, 0.5);

        // junta circular suave alinhada à inclinação real do tile
        roadHubMats.push(makeSlopePadMatrix(x, y, town ? 0.21 : 0.17, 0.044, town ? 0.21 : 0.17, 0.022));

        if (town) {
          // calçada central alinhada à inclinação real do tile (sem degrau nem placa flutuando!)
          sidewalkMats.push(makeSlopePadMatrix(x, y, 0.68, 0.036, 0.68, 0.012));

          // postes de luz alternados nas ruas da cidade + halo quente alinhado à rampa
          if ((x + y) % 2 === 0 && o === Obj.None && !track) {
            const ou = x % 2 === 0 ? 0.79 : 0.21;
            const ov = y % 2 === 0 ? 0.79 : 0.21;
            const ox = x + ou;
            const oz = y + ov;
            const py = zLocal(x, y, ou, ov);
            const pm = new THREE.Matrix4().makeScale(0.025, 0.44, 0.025);
            pm.setPosition(ox, py + 0.22, oz);
            poleMats.push(pm);
            lampMats.push(new THREE.Matrix4().makeTranslation(ox, py + 0.45, oz));
            const gm = makeSlopePadMatrix(x, y, 1.05, 1.05, 1.05, 0.048);
            gm.setPosition(ox, py + 0.048, oz);
            gm.multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
            glowMats.push(gm);
          }
        }

        for (let e = 0; e < 4; e++) {
          if (!(road & (1 << e))) continue;
          const [eu, ev] = EDGE_MID[e];
          const ex = x + eu;
          const ez = y + ev;
          const ey = zLocal(x, y, eu, ev);
          // se o tile for inclinado em rampa, dá uma pequena folga de altura na calçada para cobrir o encontro
          roadMats.push(makeStripMatrix(cx, cy, cz, ex, ey, ez, town ? 0.38 : 0.32, 0.046, 0.024));
          if (town) sidewalkMats.push(makeStripMatrix(cx, cy, cz, ex, ey, ez, 0.66, 0.042, 0.012));
          if (!track) {
            const mx0 = cx + (ex - cx) * 0.36;
            const my0 = cy + (ey - cy) * 0.36;
            const mz0 = cz + (ez - cz) * 0.36;
            const mx1 = cx + (ex - cx) * 0.86;
            const my1 = cy + (ey - cy) * 0.86;
            const mz1 = cz + (ez - cz) * 0.86;
            dashMats.push(makeStripMatrix(mx0, my0, mz0, mx1, my1, mz1, 0.02, 0.007, 0.049));
          }

          const arms = ((road & 1) ? 1 : 0) + ((road & 2) ? 1 : 0) + ((road & 4) ? 1 : 0) + ((road & 8) ? 1 : 0);
          if (town && arms >= 3 && !track) {
            const zfx = cx + (ex - cx) * 0.46;
            const zfz = cz + (ez - cz) * 0.46;
            const zfy = cy + (ey - cy) * 0.46;
            const px = -(ez - cz) * 2;
            const pz = (ex - cx) * 2;
            for (const s of [-0.1, -0.035, 0.035, 0.1]) {
              dashMats.push(
                makeStripMatrix(
                  zfx + px * s - (ex - cx) * 0.1, zfy, zfz + pz * s - (ez - cz) * 0.1,
                  zfx + px * s + (ex - cx) * 0.1, zfy, zfz + pz * s + (ez - cz) * 0.1,
                  0.022, 0.007, 0.05,
                ),
              );
            }
          }
        }
      }

      if (track && o !== Obj.BridgeHead) {
        const tunY = o === Obj.Tunnel ? (w.tunnels[w.objData[i]]?.h ?? w.tileBase(x, y)) * ELEV : null;
        const straightOnly = o === Obj.Tunnel || o === Obj.Station || o === Obj.RailDepot || o === Obj.Waypoint || !!road;

        /** Procura a direção única conectada no tile vizinho através da borda `e`. */
        const neighborDir = (e: number): { dx: number; dz: number; hasLink: boolean; isStraightTile: boolean } => {
          const nx = x + EDGE_DX[e];
          const ny = y + EDGE_DY[e];
          if (!w.inside(nx, ny)) return { dx: 0, dz: 0, hasLink: true, isStraightTile: true };
          const ni = w.idx(nx, ny);
          const nObj = w.obj[ni];
          const opp = opposite(e);
          const nStraight =
            nObj === Obj.BridgeHead ||
            nObj === Obj.Tunnel ||
            nObj === Obj.Station ||
            nObj === Obj.RailDepot ||
            nObj === Obj.Waypoint ||
            !!w.road[ni];
          if (nObj === Obj.BridgeHead || nObj === Obj.Tunnel || nObj === Obj.RailDepot) {
            return { dx: EDGE_DX[e], dz: EDGE_DY[e], hasLink: !!w.track[ni], isStraightTile: true };
          }
          const nb = w.track[ni];
          if (!nb) return { dx: 0, dz: 0, hasLink: false, isStraightTile: false };
          const matches: [number, number][] = [];
          for (let np = 0; np < 6; np++) {
            if (!(nb & bit(np))) continue;
            const [a, b] = PIECE_EDGES[np];
            if (a !== opp && b !== opp) continue;
            const other = a === opp ? b : a;
            const p0 = EDGE_MID[opp];
            const p1 = EDGE_MID[other];
            const dl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
            matches.push([(p1[0] - p0[0]) / dl, (p1[1] - p0[1]) / dl]);
          }
          if (matches.length === 1) return { dx: matches[0][0], dz: matches[0][1], hasLink: true, isStraightTile: nStraight };
          return { dx: 0, dz: 0, hasLink: matches.length > 0, isStraightTile: nStraight };
        };

        for (let p = 0; p < 6; p++) {
          if (!(track & bit(p))) continue;
          const [e0, e1] = PIECE_EDGES[p];
          const g = pieceGeom(p);
          const ax = x + g.a[0];
          const az = y + g.a[1];
          const bx = x + g.b[0];
          const bz = y + g.b[1];
          // dentro da boca do túnel o trilho segue reto e plano na cota do túnel (sem escalar o morro!)
          const ay = tunY !== null ? tunY : zLocal(x, y, g.a[0], g.a[1]);
          const by = tunY !== null ? tunY : zLocal(x, y, g.b[0], g.b[1]);

          const endX = o === Obj.Tunnel ? ax + (bx - ax) * 0.78 : bx;
          const endY = o === Obj.Tunnel ? ay + (by - ay) * 0.78 : by;
          const endZ = o === Obj.Tunnel ? az + (bz - az) * 0.78 : bz;

          const baseLen = Math.hypot(endX - ax, endZ - az) || 1;
          const n0 = straightOnly ? { dx: g.d[0], dz: g.d[1], hasLink: true, isStraightTile: true } : neighborDir(e0);
          const n1 = straightOnly ? { dx: g.d[0], dz: g.d[1], hasLink: true, isStraightTile: true } : neighborDir(e1);

          // verifica se há exatamente 1 peça saindo desta borda aqui dentro (senão mantém tangente reta na bifurcação)
          const edgeSelfCount = (edge: number) => {
            let cnt = 0;
            for (let sp = 0; sp < 6; sp++) {
              if (!(track & bit(sp))) continue;
              const [sa, sb] = PIECE_EDGES[sp];
              if (sa === edge || sb === edge) cnt++;
            }
            return cnt;
          };

          // bissetriz suave compartilhada com o vizinho (continuidade C1 nas curvas de 45° — zero "V"!).
          // Se o vizinho for straightOnly (passagem de nível, estação, túnel, ponte, depósito), adota a tangente EXATA dele!
          let t0x = g.d[0];
          let t0z = g.d[1];
          if (!straightOnly && edgeSelfCount(e0) === 1 && n0.hasLink && (n0.dx || n0.dz)) {
            const inX = -n0.dx;
            const inZ = -n0.dz;
            const dot = inX * g.d[0] + inZ * g.d[1];
            if (dot > 0.25) {
              if (n0.isStraightTile) {
                t0x = inX;
                t0z = inZ;
              } else {
                const bxv = inX + g.d[0];
                const bzv = inZ + g.d[1];
                const bl = Math.hypot(bxv, bzv) || 1;
                t0x = bxv / bl;
                t0z = bzv / bl;
              }
            }
          }
          let t1x = g.d[0];
          let t1z = g.d[1];
          if (!straightOnly && edgeSelfCount(e1) === 1 && n1.hasLink && (n1.dx || n1.dz)) {
            const dot = n1.dx * g.d[0] + n1.dz * g.d[1];
            if (dot > 0.25) {
              if (n1.isStraightTile) {
                t1x = n1.dx;
                t1z = n1.dz;
              } else {
                const bxv = n1.dx + g.d[0];
                const bzv = n1.dz + g.d[1];
                const bl = Math.hypot(bxv, bzv) || 1;
                t1x = bxv / bl;
                t1z = bzv / bl;
              }
            }
          }

          const isCurved =
            !straightOnly &&
            (Math.abs(t0x * g.d[0] + t0z * g.d[1]) < 0.996 || Math.abs(t1x * g.d[0] + t1z * g.d[1]) < 0.996);
          const steps = isCurved ? 6 : 1;
          const tanScale = baseLen * 0.92;

          // amostra pontos e tangentes ao longo da peça (reta ou curva cúbica de Hermite)
          const pts: { x: number; y: number; z: number; nx: number; nz: number; tx: number; tz: number }[] = [];
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const t2 = t * t;
            const t3 = t2 * t;
            const h00 = 2 * t3 - 3 * t2 + 1;
            const h10 = t3 - 2 * t2 + t;
            const h01 = -2 * t3 + 3 * t2;
            const h11 = t3 - t2;
            const px = h00 * ax + h10 * t0x * tanScale + h01 * endX + h11 * t1x * tanScale;
            const pz = h00 * az + h10 * t0z * tanScale + h01 * endZ + h11 * t1z * tanScale;
            const py = ay + (endY - ay) * t;

            const d00 = 6 * t2 - 6 * t;
            const d10 = 3 * t2 - 4 * t + 1;
            const d01 = -6 * t2 + 6 * t;
            const d11 = 3 * t2 - 2 * t;
            let dx = d00 * ax + d10 * t0x * tanScale + d01 * endX + d11 * t1x * tanScale;
            let dz = d00 * az + d10 * t0z * tanScale + d01 * endZ + d11 * t1z * tanScale;
            const dl = Math.hypot(dx, dz) || 1;
            dx /= dl;
            dz /= dl;
            pts.push({ x: px, y: py, z: pz, nx: -dz, nz: dx, tx: dx, tz: dz });
          }

          // comprimento total do arco (para dormentes bem espaçados mesmo em curvas)
          let arcLen = 0;
          for (let s = 0; s < steps; s++) {
            arcLen += Math.hypot(pts[s + 1].x - pts[s].x, pts[s + 1].z - pts[s].z);
          }

          const isSloped = Math.abs(ay - endY) > 0.01;

          // segmentos contínuos de lastro trapezoidal + alma escura + boleto de aço polido
          for (let s = 0; s < steps; s++) {
            const A = pts[s];
            const B = pts[s + 1];
            const segLen = Math.hypot(B.x - A.x, B.z - A.z) || 1;
            const ov = isCurved && s > 0 ? 0.045 : 0;
            const ovEnd = isCurved && s < steps - 1 ? 0.045 : 0;
            const sdx = (B.x - A.x) / segLen;
            const sdz = (B.z - A.z) / segLen;
            const sdy = (B.y - A.y) / segLen;

            if (o !== Obj.Station) {
              // lastro trapezoidal rebaixado (topo <= 0.030) para nunca engolir dormentes em cristas de rampa!
              ballastMats.push(
                makeStripMatrix(
                  A.x - sdx * ov, A.y - sdy * ov, A.z - sdz * ov,
                  B.x + sdx * ovEnd, B.y + sdy * ovEnd, B.z + sdz * ovEnd,
                  0.58,
                  road ? 0.028 : 0.036,
                  road ? 0.012 : 0.012,
                ),
              );
              // junta cônica nas curvas internas (somente quando plano) para borda externa 100% lisa
              if (isCurved && s > 0 && !road && !isSloped) {
                const hm = new THREE.Matrix4().makeScale(0.57, 0.034, 0.57);
                hm.setPosition(A.x, A.y + 0.011, A.z);
                ballastHubMats.push(hm);
              }
            }

            // perfil duplo de trilho: alma/base escura + boleto fino de aço brilhante (sem cruzar na curva!)
            for (const side of [-0.088, 0.088]) {
              const rax = A.x + A.nx * side;
              const raz = A.z + A.nz * side;
              const rbx = B.x + B.nx * side;
              const rbz = B.z + B.nz * side;
              railWebMats.push(makeStripMatrix(rax, A.y, raz, rbx, B.y, rbz, 0.025, 0.014, 0.048));
              railMats.push(makeStripMatrix(rax, A.y, raz, rbx, B.y, rbz, 0.014, 0.012, 0.059));
            }
          }

          // Emendas retas entre tiles não usam cilindro horizontal — o talude já fecha reto com reto,
          // e um cilindro em borda de rampa avançava 0.28 para dentro da descida e "comia" os trilhos!

          // dormentes densos (~0.095 entre eixos) com variação sutil de madeira envelhecida
          const ties = Math.max(4, Math.round(arcLen / 0.095));
          for (let k = 0; k < ties; k++) {
            const u = (k + 0.5) / ties;
            const sf = u * steps;
            const si = Math.min(steps - 1, Math.floor(sf));
            const lf = sf - si;
            const A = pts[si];
            const B = pts[si + 1];
            const px = A.x + (B.x - A.x) * lf;
            const py = A.y + (B.y - A.y) * lf;
            const pz = A.z + (B.z - A.z) * lf;
            let nx = A.nx + (B.nx - A.nx) * lf;
            let nz = A.nz + (B.nz - A.nz) * lf;
            const nl = Math.hypot(nx, nz) || 1;
            nx /= nl;
            nz /= nl;
            tieMats.push(
              makeStripMatrix(
                px - nx * 0.145, py, pz - nz * 0.145,
                px + nx * 0.145, py, pz + nz * 0.145,
                0.04, 0.015, 0.035,
              ),
            );
            tieColors.push(TIE_TONES[(x * 7 + y * 13 + k * 3 + p) % TIE_TONES.length]);
          }

          // auxiliares locais para instancing de para-choques e postes (zero Mesh solto!)
          const tmpObj = new THREE.Object3D();
          const pushBuf = (ox: number, oy: number, oz: number, outDx: number, outDz: number) => {
            const ang = Math.atan2(-outDz, outDx);
            const rot = new THREE.Matrix4().makeRotationY(ang);
            const base = new THREE.Matrix4().makeTranslation(ox, oy, oz).multiply(rot);
            const add = (list: THREE.Matrix4[], px: number, py: number, pz: number, sx: number, sy: number, sz: number, rz = 0) => {
              tmpObj.position.set(px, py, pz);
              tmpObj.rotation.set(0, 0, rz);
              tmpObj.scale.set(sx, sy, sz);
              tmpObj.updateMatrix();
              list.push(base.clone().multiply(tmpObj.matrix));
            };
            for (const s of [-0.088, 0.088]) {
              add(bufSteelMats, -0.04, 0.1, s, 0.14, 0.022, 0.026, 0.65);
              add(bufSteelMats, 0.06, 0.1, s, 0.13, 0.022, 0.026, -0.65);
              add(bufPadMats, -0.032, 0.135, s, 1, 1, 1);
            }
            add(bufRedMats, -0.015, 0.135, 0, 0.032, 0.052, 0.25);
            add(bufWhiteMats, -0.016, 0.135, 0, 0.036, 0.016, 0.16);
          };
          const pushPole = (ox: number, oy: number, oz: number, ang: number) => {
            const rot = new THREE.Matrix4().makeRotationY(ang);
            const base = new THREE.Matrix4().makeTranslation(ox, oy, oz).multiply(rot);
            const add = (list: THREE.Matrix4[], px: number, py: number, pz: number, sx: number, sy: number, sz: number) => {
              tmpObj.position.set(px, py, pz);
              tmpObj.rotation.set(0, 0, 0);
              tmpObj.scale.set(sx, sy, sz);
              tmpObj.updateMatrix();
              list.push(base.clone().multiply(tmpObj.matrix));
            };
            add(teleShaftMats, 0, 0.31, 0, 1, 1, 1);
            add(teleArmMats, 0, 0.56, 0, 0.022, 0.024, 0.2);
            add(teleInsMats, 0, 0.585, -0.075, 1, 1, 1);
            add(teleInsMats, 0, 0.585, 0.075, 1, 1, 1);
          };

          // para-choques ferroviários em fins de linha (sem vizinho conectado!)
          if (!straightOnly && !n0.hasLink && edgeSelfCount(e0) === 1) {
            pushBuf(ax + t0x * 0.08, ay, az + t0z * 0.08, -t0x, -t0z);
          }
          if (!straightOnly && !n1.hasLink && edgeSelfCount(e1) === 1) {
            pushBuf(endX - t1x * 0.08, endY, endZ - t1z * 0.08, t1x, t1z);
          }

          // postes de telégrafo discretos em madeira com cruzeta em T (em retas, espaçados)
          if (o === Obj.None && !road && !isCurved && (x + y) % 5 === 0 && p < 2) {
            const tu = (g.a[0] + g.b[0]) * 0.5 + -g.d[1] * 0.36;
            const tv = (g.a[1] + g.b[1]) * 0.5 + g.d[0] * 0.36;
            const tx = x + tu;
            const tz = y + tv;
            const ty = zLocal(x, y, Math.max(0, Math.min(1, tu)), Math.max(0, Math.min(1, tv)));
            pushPole(tx, ty, tz, Math.atan2(-g.d[1], g.d[0]));
          }
        }
      }

      // cancelas animadas nas passagens de nível
      if (road && track) {
        gates.push(buildCrossingGate3D(group, i, x, y, track === 1 << TRACK_X, zOf(x + 0.5, y + 0.5)));
      }

      if (o === Obj.Station) {
        buildStation3D(group, w, x, y, w.objData[i], zOf(x + 0.5, y + 0.5), lampMats);
      } else if (o === Obj.RoadStop) {
        buildRoadStop3D(group, w.objData[i], x, y, zOf(x + 0.5, y + 0.5), lampMats);
      } else if (o === Obj.Depot) {
        const dep = w.depots[w.objData[i]];
        if (dep) buildDepot3D(group, x, y, dep.dir, zOf(x + 0.5, y + 0.5), false);
      } else if (o === Obj.RailDepot) {
        const dep = w.railDepots[w.objData[i]];
        if (dep) buildDepot3D(group, x, y, dep.dir, zOf(x + 0.5, y + 0.5), true);
      } else if (o === Obj.Tunnel) {
        buildTunnelPortal3D(group, x, y, structureInward(w, x, y), w.tileBase(x, y) * ELEV, stoneMat);
      } else if (o === Obj.BridgeHead) {
        const br = w.bridges[w.objData[i]];
        if (br && !br.removed) {
          const inward = structureInward(w, x, y);
          const entryY = bridgeHeadEntryLvl(w, br, x, y) * ELEV;
          const deckY = bridgeDeckVisualY(w, br);
          const groundBaseY = w.tileBase(x, y) * ELEV;
          buildBridgeHead3D(group, x, y, inward, entryY, deckY, groundBaseY, br.kind === 'road', bridgeMats);
        }
      } else if (o === Obj.Waypoint) {
        const wp = w.waypoints[w.objData[i]];
        if (wp) buildWaypoint3D(group, x, y, wp.axis, zOf(x + 0.5, y + 0.5));
      }

      const bid = w.bridgeAt[i];
      const br = bid >= 0 ? w.bridges[bid] : undefined;
      if (br && !br.removed) {
        const axis = br.dir === 1 || br.dir === 3 ? 0 : 1;
        const deckY = bridgeDeckVisualY(w, br);
        const groundY = Math.min(w.surfaceZ(x + 0.5, y + 0.5) * ELEV, w.isWater(x, y) ? -0.95 : 99);
        const obstructedBelow = !!(w.track[i] || w.road[i]);
        const spanPos = axis === 0 ? Math.abs(x - br.x0) : Math.abs(y - br.y0);
        const spanLen = axis === 0 ? Math.abs(br.x1 - br.x0) : Math.abs(br.y1 - br.y0);
        const wantPillar = !obstructedBelow && (w.isWater(x, y) ? spanPos % 2 === 1 : spanLen <= 2 || spanPos % 2 === 1 || spanPos === 1);
        buildBridgeDeck3D(group, x, y, axis, deckY, groundY, br.kind === 'road', bridgeMats, wantPillar);
      }
    }
  }

  addInstanced(group, BOX, sidewalkSharedMat, sidewalkMats, false, true);
  addInstanced(group, BOX, asphaltMat, roadMats, false, true);
  addInstanced(group, new THREE.CylinderGeometry(1, 1, 1, 12), asphaltMat, roadHubMats, false, true);
  addInstanced(group, BOX, dashSharedMat, dashMats, false, false);
  addInstanced(group, BALLAST_TRAP_GEO, ballastSharedMat, ballastMats, false, true);
  addInstanced(group, BALLAST_HUB_GEO, ballastSharedMat, ballastHubMats, false, true);
  const tieInst = addInstanced(group, BOX, tieSharedMat, tieMats, false, true);
  if (tieInst) {
    for (let k = 0; k < tieColors.length; k++) tieInst.setColorAt(k, tieColors[k]);
    if (tieInst.instanceColor) tieInst.instanceColor.needsUpdate = true;
  }
  addInstanced(group, BOX, railWebSharedMat, railWebMats, false, true);
  addInstanced(group, BOX, railSharedMat, railMats, true, true);
  addInstanced(group, POLE_SHAFT_GEO, new THREE.MeshStandardMaterial({ color: 0x524030, roughness: 0.9 }), teleShaftMats, true, false);
  addInstanced(group, BOX, new THREE.MeshStandardMaterial({ color: 0x524030, roughness: 0.9 }), teleArmMats, false, false);
  addInstanced(group, POLE_INS_GEO, new THREE.MeshStandardMaterial({ color: 0xd8e0e6, roughness: 0.3 }), teleInsMats, false, false);
  addInstanced(group, BOX, new THREE.MeshStandardMaterial({ color: 0x3b4149, roughness: 0.45, metalness: 0.68 }), bufSteelMats, true, false);
  addInstanced(group, BUFFER_PAD_GEO, new THREE.MeshStandardMaterial({ color: 0x3b4149, roughness: 0.45, metalness: 0.68 }), bufPadMats, false, false);
  addInstanced(group, BOX, new THREE.MeshStandardMaterial({ color: 0xc9352b, roughness: 0.44 }), bufRedMats, true, false);
  addInstanced(group, BOX, new THREE.MeshStandardMaterial({ color: 0xf2eee4, roughness: 0.5 }), bufWhiteMats, false, false);
  addInstanced(group, new THREE.CylinderGeometry(0.6, 1, 1, 6), new THREE.MeshStandardMaterial({ color: 0x333c48, roughness: 0.55, metalness: 0.55 }), poleMats, true, false);

  const lampGlowMaterial = new THREE.MeshBasicMaterial({
    map: tex.lampGlow,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  addInstanced(group, new THREE.PlaneGeometry(1.05, 1.05), lampGlowMaterial, glowMats, false, false);

  const lampMat = new THREE.MeshStandardMaterial({
    color: 0xfff4d4,
    emissive: new THREE.Color(0xffd27a),
    emissiveIntensity: 0.4,
    roughness: 0.2,
  });
  emissiveMaterials.push(lampMat);
  addInstanced(group, new THREE.SphereGeometry(0.045, 8, 8), lampMat, lampMats, false, false);

  // sinais ferroviários 3D com brilho emissivo forte (realçado pelo Bloom!)
  const signals: SignalMeshEntry[] = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a414c, roughness: 0.45, metalness: 0.65 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x16191e, roughness: 0.5 });
  const poleGeo = new THREE.CylinderGeometry(0.02, 0.026, 0.48, 6);
  const headGeo = new THREE.BoxGeometry(0.11, 0.2, 0.09);
  const lampGeo = new THREE.SphereGeometry(0.038, 8, 8);

  const redOnMat = new THREE.MeshStandardMaterial({ color: 0xff5a50, emissive: 0xff3b30, emissiveIntensity: 2.2 });
  const greenOnMat = new THREE.MeshStandardMaterial({ color: 0x45e06b, emissive: 0x30d158, emissiveIntensity: 2.0 });

  for (const i of w.signalTiles) {
    const x = i % N;
    const y = (i / N) | 0;
    if (x < bx0 || x > bx1 || y < by0 || y > by1) continue;
    for (let p = 0; p < 6; p++) {
      const mode = w.signalAt(i, p);
      if (!mode) continue;
      const [e0, e1] = PIECE_EDGES[p];
      const dirs: [number, number][] = mode === 1 ? [[e0, e1], [e1, e0]] : mode === 2 ? [[e0, e1]] : [[e1, e0]];
      for (const [from, to] of dirs) {
        const A = EDGE_MID[from];
        const B = EDGE_MID[to];
        const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
        const hu = (B[0] - A[0]) / L;
        const hv = (B[1] - A[1]) / L;
        const px = x + A[0] + hu * 0.18 - hv * 0.24;
        const pz = y + A[1] + hv * 0.18 + hu * 0.24;
        const py = zOf(px, pz);

        const sg = new THREE.Group();
        sg.position.set(px, py, pz);
        sg.rotation.y = Math.atan2(-hv, hu);

        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.y = 0.24;
        pole.castShadow = true;
        const head = new THREE.Mesh(headGeo, headMat);
        head.position.set(0, 0.46, 0);
        head.castShadow = true;
        const redM = new THREE.Mesh(lampGeo, redOnMat);
        redM.position.set(-0.048, 0.5, 0);
        const greenM = new THREE.Mesh(lampGeo, greenOnMat);
        greenM.position.set(-0.048, 0.41, 0);

        sg.add(pole, head, redM, greenM);
        group.add(sg);
        signals.push({ key: `${i}_${p}_${from}`, x, y, piece: p, from, to, redMesh: redM, greenMesh: greenM });
      }
    }
  }

  return {
    group,
    signals,
    emissiveMaterials,
    lampGlowMaterial,
    updateSignals: (redFn) => {
      for (const s of signals) {
        const red = redFn(s);
        s.redMesh.visible = red;
        s.greenMesh.visible = !red;
      }
    },
    updateCrossings: (closed, time) => {
      const blink = Math.floor(time * 3.5) % 2 === 0;
      for (const gt of gates) {
        const isClosed = closed.has(gt.tileIdx);
        // aberta: inclinada elegantemente (~70°) em vez de espetada reta pra cima
        const target = isClosed ? 0 : Math.PI * 0.39;
        gt.barA.rotation.x += (-target - gt.barA.rotation.x) * 0.18;
        gt.barB.rotation.x += (target - gt.barB.rotation.x) * 0.18;
        gt.lampA.visible = isClosed && blink;
        gt.lampB.visible = isClosed && !blink;
      }
    },
    dispose: () => disposeObject3D(group),
  };
}

function buildCrossingGate3D(parent: THREE.Group, tileIdx: number, x: number, y: number, trackX: boolean, baseY: number): CrossingGateEntry {
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  if (!trackX) g.rotation.y = Math.PI / 2;

  const concMat = new THREE.MeshStandardMaterial({ color: 0x8d8d89, roughness: 0.9 });
  const padMat = new THREE.MeshStandardMaterial({ color: 0x565a60, roughness: 0.88 });
  const stripeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f2ea, roughness: 0.48 });
  const stripeRedMat = new THREE.MeshStandardMaterial({ color: 0xd9382e, roughness: 0.46 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x3b4450, roughness: 0.48, metalness: 0.55 });
  const darkHousingMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.55 });
  const lightMat = new THREE.MeshStandardMaterial({ color: 0xff5a50, emissive: 0xff3b30, emissiveIntensity: 2.6 });

  // placas niveladas de concreto/borracha exatamente na cota do asfalto (topo = 0.047, zero degrau!)
  const midPad = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.046, 0.15), padMat);
  midPad.position.set(0, 0.024, 0);
  midPad.receiveShadow = true;
  g.add(midPad);
  for (const s of [-0.145, 0.145]) {
    const outerPad = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.046, 0.085), padMat);
    outerPad.position.set(0, 0.024, s);
    outerPad.receiveShadow = true;
    g.add(outerPad);
  }
  // faixas de parada na estrada antes dos trilhos (sem cruzar o tracejado central!)
  for (const s of [-0.36, 0.36]) {
    const stopLine = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.004, 0.032), stripeWhiteMat);
    stopLine.position.set(0, 0.049, s);
    g.add(stopLine);
  }

  const baseGeo = new THREE.BoxGeometry(0.08, 0.06, 0.08);
  const postGeo = new THREE.CylinderGeometry(0.015, 0.019, 0.34, 8);
  const housingGeo = new THREE.BoxGeometry(0.085, 0.052, 0.038);
  const lampGeo = new THREE.SphereGeometry(0.02, 8, 8);

  const makeCrossbuck = () => {
    const cb = new THREE.Group();
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.016), stripeWhiteMat);
    b1.rotation.z = Math.PI / 4;
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.026, 0.016), stripeWhiteMat);
    b2.rotation.z = -Math.PI / 4;
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.02), stripeRedMat);
    c1.rotation.z = Math.PI / 4;
    cb.add(b1, b2, c1);
    return cb;
  };

  const makeSide = (px: number, pz: number, flip: number) => {
    const base = new THREE.Mesh(baseGeo, concMat);
    base.position.set(px, 0.03, pz);
    g.add(base);

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(px, 0.2, pz);
    post.castShadow = true;
    g.add(post);

    // Cruz de Santo André voltada de frente para a rua (eixo Z local quando trackX)
    const cb = makeCrossbuck();
    cb.position.set(px, 0.315, pz + (flip > 0 ? 0.015 : -0.015));
    g.add(cb);

    // caixa de sinalização com duas luzes voltadas para os veículos da rua
    const box = new THREE.Mesh(housingGeo, darkHousingMat);
    box.position.set(px, 0.24, pz + (flip > 0 ? 0.012 : -0.012));
    g.add(box);

    const lamp = new THREE.Mesh(lampGeo, lightMat);
    lamp.position.set(px + flip * 0.022, 0.24, pz + (flip > 0 ? 0.034 : -0.034));
    lamp.visible = false;
    g.add(lamp);

    // pivô da cancela listrada vermelho e branco com contrapeso
    const pivot = new THREE.Group();
    pivot.position.set(px, 0.165, pz);
    const weight = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.036, 0.07), darkHousingMat);
    weight.position.set(0, 0, flip * 0.04);
    pivot.add(weight);

    const segs = 5;
    const segLen = 0.088;
    for (let k = 0; k < segs; k++) {
      const seg = new THREE.Mesh(
        new THREE.BoxGeometry(0.018, 0.02, segLen),
        k % 2 === 0 ? stripeRedMat : stripeWhiteMat,
      );
      seg.position.set(0, 0, -flip * (k + 0.5) * segLen);
      pivot.add(seg);
    }
    g.add(pivot);
    return { pivot, lamp };
  };

  const a = makeSide(0.25, -0.34, -1);
  const b = makeSide(-0.25, 0.34, 1);
  parent.add(g);
  return { tileIdx, barA: a.pivot, barB: b.pivot, lampA: a.lamp, lampB: b.lamp };
}

function buildStation3D(parent: THREE.Group, w: World, x: number, y: number, axis: number, baseY: number, lampMats: THREE.Matrix4[]) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  if (axis !== 0 && w.track[w.idx(x, y)] !== 1 << TRACK_X) g.rotation.y = -Math.PI / 2;

  // estação próxima a indústria (longe de cidade) ganha visual industrial de carga!
  const nearInd = w.industries.some((ind) => Math.hypot(ind.x + ind.w * 0.5 - x, ind.y + ind.h * 0.5 - y) < 6.5);
  const nearTown = w.towns.some((t) => Math.hypot(t.x - x, t.y - y) < 7);
  const isFreight = nearInd && !nearTown;

  const platMat = new THREE.MeshStandardMaterial({ color: isFreight ? 0xaba396 : 0xcfcac0, roughness: 0.85 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: isFreight ? 0xd97d38 : 0xf5c04e, roughness: 0.48 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x263342, roughness: 0.42, metalness: 0.68 });
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x8f6642, roughness: 0.85 });

  for (const s of [-0.34, 0.34]) {
    const plat = new THREE.Mesh(new THREE.BoxGeometry(0.995, 0.14, 0.32), platMat);
    plat.position.set(0, 0.07, s);
    plat.receiveShadow = true;
    plat.castShadow = true;
    g.add(plat);

    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.995, 0.015, 0.036), stripeMat);
    stripe.position.set(0, 0.146, s > 0 ? s - 0.13 : s + 0.13);
    g.add(stripe);

    if (!isFreight) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.05, 0.07), benchMat);
      bench.position.set(0, 0.165, s > 0 ? s + 0.05 : s - 0.05);
      g.add(bench);
    }
  }

  if (isFreight) {
    // estação de carga industrial coberta: plataforma de concreto, estrutura metálica em pórtico,
    // galpão lateral de carga (variado por posição) e guindaste apoiado em colunas reais!
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x36414f, roughness: 0.45, metalness: 0.62 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x56606b, roughness: 0.68, metalness: 0.35 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8f6b47, roughness: 0.9 });
    const brickMat = new THREE.MeshStandardMaterial({ color: 0x9c5742, roughness: 0.86 });
    const cargoMatA = new THREE.MeshStandardMaterial({ color: 0x292826, roughness: 0.96, flatShading: true });
    const cargoMatB = new THREE.MeshStandardMaterial({ color: 0xb88b4a, roughness: 0.85 });
    const cargoMatC = new THREE.MeshStandardMaterial({ color: 0x3a6a9c, roughness: 0.65 });

    const variant = Math.abs(x + y) % 3;
    const isEnd = Math.abs(x * 3 + y) % 4 === 0;

    // colunas de aço do pórtico apoiadas na plataforma (nada flutuando!)
    const colGeo = new THREE.BoxGeometry(0.055, 0.56, 0.055);
    for (const cx of [-0.42, 0.42]) {
      for (const cz of [-0.4, 0.4]) {
        const col = new THREE.Mesh(colGeo, steelMat);
        col.position.set(cx, 0.42, cz);
        col.castShadow = true;
        g.add(col);
      }
    }

    // cobertura inclinada metálica elegante de um lado da plataforma (deixa o meio aberto pro guindaste!)
    const canopyShape = new THREE.Shape();
    canopyShape.moveTo(-0.22, 0);
    canopyShape.lineTo(0.22, 0);
    canopyShape.lineTo(0.22, 0.04);
    canopyShape.lineTo(-0.22, 0.11);
    canopyShape.closePath();
    const canopyGeo = new THREE.ExtrudeGeometry(canopyShape, { depth: 1.0, bevelEnabled: false });
    canopyGeo.translate(0, 0, -0.5);
    canopyGeo.rotateY(Math.PI / 2);
    const canopy = new THREE.Mesh(canopyGeo, roofMat);
    canopy.position.set(0, 0.61, -0.34);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    g.add(canopy);

    // parede de fundo do galpão de expedição com doca (não tampa a linha do trem!)
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.42, 0.12), brickMat);
    backWall.position.set(0, 0.35, -0.41);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    g.add(backWall);

    // porta de doca escura no fundo
    const dockDoor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.28, 0.04), new THREE.MeshStandardMaterial({ color: 0x22262d, roughness: 0.9 }));
    dockDoor.position.set(0, 0.28, -0.34);
    g.add(dockDoor);

    // pórtico de guindaste amarelo-industrial (só 1 a cada 3 tiles, com vigas laterais e cabo!)
    if (variant === 1 || isEnd) {
      const craneTop = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.075, 0.88), stripeMat);
      craneTop.position.set(0, 0.68, 0);
      craneTop.castShadow = true;
      g.add(craneTop);
      // pernas diagonais do pórtico
      for (const cz of [-0.4, 0.4]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.56, 0.06), steelMat);
        leg.position.set(0, 0.42, cz);
        leg.castShadow = true;
        g.add(leg);
      }
      // carro do guindaste no meio
      const trolley = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.18), steelMat);
      trolley.position.set(0, 0.61, 0.18);
      g.add(trolley);
    }

    // carga variada na plataforma aberta (pilhas de carvão, engradados, contêiner!)
    if (variant === 0) {
      const pile = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18, 0), cargoMatA);
      pile.scale.set(1.6, 0.6, 0.72);
      pile.position.set(0, 0.2, 0.34);
      pile.castShadow = true;
      g.add(pile);
    } else if (variant === 1) {
      for (const [cx, cz, h, mat] of [[-0.2, 0.34, 0.14, cargoMatB], [0.06, 0.34, 0.18, woodMat], [0.28, 0.35, 0.12, cargoMatB]] as const) {
        const crate = new THREE.Mesh(new THREE.BoxGeometry(0.18, h, 0.16), mat);
        crate.position.set(cx, 0.14 + h * 0.5, cz);
        crate.castShadow = true;
        g.add(crate);
      }
    } else {
      const cont = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.2, 0.2), cargoMatC);
      cont.position.set(0.06, 0.24, 0.34);
      cont.castShadow = true;
      g.add(cont);
    }

    // luminária quente sob a marquise
    lampMats.push(new THREE.Matrix4().makeTranslation(x + 0.5, baseY + 0.58, y + 0.5 + (g.rotation.y === 0 ? -0.26 : 0)));
    parent.add(g);
    return;
  }

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xa6dced,
    transparent: true,
    opacity: 0.46,
    roughness: 0.08,
    metalness: 0.2,
    side: THREE.DoubleSide,
  });

  const colGeo = new THREE.CylinderGeometry(0.025, 0.028, 0.54, 6);
  for (const cx of [-0.34, 0.34]) {
    for (const cz of [-0.39, 0.39]) {
      const col = new THREE.Mesh(colGeo, frameMat);
      col.position.set(cx, 0.34, cz);
      col.castShadow = true;
      g.add(col);
    }
  }

  const roofGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.995, 16, 1, true, 0, Math.PI);
  roofGeo.rotateZ(Math.PI / 2);
  const roof = new THREE.Mesh(roofGeo, glassMat);
  roof.scale.set(1, 0.48, 1);
  roof.position.set(0, 0.56, 0);
  g.add(roof);

  const archGeo = new THREE.TorusGeometry(0.49, 0.024, 6, 18, Math.PI);
  archGeo.rotateY(Math.PI / 2);
  for (const ax of [-0.47, 0, 0.47]) {
    const arch = new THREE.Mesh(archGeo, frameMat);
    arch.scale.set(1, 0.48, 1);
    arch.position.set(ax, 0.56, 0);
    g.add(arch);
  }

  // frisos laterais dourados
  for (const s of [-0.49, 0.49]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1, 0.025, 0.025), stripeMat);
    trim.position.set(0, 0.55, s);
    g.add(trim);
  }

  for (const lx of [-0.26, 0.26]) {
    lampMats.push(
      new THREE.Matrix4().makeTranslation(
        x + 0.5 + (g.rotation.y === 0 ? lx : 0),
        baseY + 0.72,
        y + 0.5 + (g.rotation.y === 0 ? 0 : lx),
      ),
    );
  }

  parent.add(g);
}

function buildRoadStop3D(parent: THREE.Group, data: number, x: number, y: number, baseY: number, lampMats: THREE.Matrix4[]) {
  const isTruck = (data & 1) === 1;
  const axis = (data >> 1) & 1;
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  if (axis === 1) g.rotation.y = -Math.PI / 2;

  const accentMat = new THREE.MeshStandardMaterial({ color: isTruck ? 0xd97338 : 0xf5c04e, roughness: 0.42 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2c3644, roughness: 0.55, metalness: 0.48 });
  if (isTruck) {
    for (const s of [-0.36, 0.36]) {
      const shed = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.34, 0.2), new THREE.MeshStandardMaterial({ color: 0xc2bbb0, roughness: 0.85 }));
      shed.position.set(0, 0.17, s);
      shed.castShadow = true;
      shed.receiveShadow = true;
      g.add(shed);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.86), accentMat);
    bar.position.set(0, 0.54, 0);
    g.add(bar);
  } else {
    for (const s of [-0.34, 0.34]) {
      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.045, 0.18), accentMat);
      roof.position.set(0, 0.3, s);
      roof.castShadow = true;
      g.add(roof);
      for (const px of [-0.16, 0.16]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6), darkMat);
        post.position.set(px, 0.15, s);
        g.add(post);
      }
    }
    lampMats.push(new THREE.Matrix4().makeTranslation(x + 0.5, baseY + 0.27, y + 0.5));
  }
  parent.add(g);
}

function buildDepot3D(parent: THREE.Group, x: number, y: number, dir: number, baseY: number, isRail: boolean) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  g.rotation.y = Math.atan2(-EDGE_DY[dir], EDGE_DX[dir]);

  const wallMat = new THREE.MeshStandardMaterial({ color: isRail ? 0xa65842 : 0xd8cbb0, roughness: 0.84 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x414b57, roughness: 0.72 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf5c04e, roughness: 0.42 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.9 });

  const bw = isRail ? 0.88 : 0.62;
  const bh = isRail ? 0.54 : 0.44;
  const bd = 0.74;
  const ox = isRail ? 0 : -0.1;

  const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), wallMat);
  body.position.set(ox, bh * 0.5, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const stripe = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.02, 0.06, bd + 0.02), stripeMat);
  stripe.position.set(ox, bh - 0.06, 0);
  g.add(stripe);

  // telhado inclinado real
  const shape = new THREE.Shape();
  shape.moveTo(-bd * 0.54, 0);
  shape.lineTo(bd * 0.54, 0);
  shape.lineTo(0, 0.24);
  shape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: bw + 0.08, bevelEnabled: false });
  roofGeo.translate(0, 0, -(bw + 0.08) * 0.5);
  roofGeo.rotateY(Math.PI / 2);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.set(ox, bh, 0);
  roof.castShadow = true;
  g.add(roof);

  const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, isRail ? 0.38 : 0.3, 0.42), doorMat);
  door.position.set(ox + bw * 0.5 - 0.01, isRail ? 0.19 : 0.15, 0);
  g.add(door);

  parent.add(g);
}

function buildTunnelPortal3D(parent: THREE.Group, x: number, y: number, dir: number, baseY: number, stoneMat: THREE.Material) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  g.rotation.y = Math.atan2(-EDGE_DY[dir], EDGE_DX[dir]);

  const trimMat = new THREE.MeshStandardMaterial({ color: 0xb5aea0, roughness: 0.84 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x07090d, roughness: 1 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x5d5a53, roughness: 0.96 });

  // piso plano escavado dentro do recorte da boca (impede o gramado de engolir o trilho!)
  const floor = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 1.02), floorMat);
  floor.position.set(0, -0.03, 0);
  floor.receiveShadow = true;
  g.add(floor);

  // parede principal do portal, mais alta e embutida na encosta
  const portal = new THREE.Mesh(TUNNEL_ARCH_GEO, stoneMat);
  portal.position.set(0.32, 0, 0);
  portal.castShadow = true;
  portal.receiveShadow = true;
  g.add(portal);

  // moldura saliente em arco de pedra (aduelas)
  const rim = new THREE.Mesh(TUNNEL_RIM_GEO, trimMat);
  rim.position.set(0.135, 0, 0);
  rim.castShadow = true;
  g.add(rim);

  // cornija superior de pedra
  const coping = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 1.06), trimMat);
  coping.position.set(0.32, 0.8, 0);
  coping.castShadow = true;
  coping.receiveShadow = true;
  g.add(coping);

  // fundo escuro profundo da galeria (totalmente contido dentro do portal — nada vaza pela frente nem por trás!)
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.56, 0.54), darkMat);
  back.position.set(0.45, 0.28, 0);
  g.add(back);
  for (const s of [-0.268, 0.268]) {
    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.29, 0.03), darkMat);
    sideWall.position.set(0.32, 0.145, s);
    g.add(sideWall);
  }
  // teto escuro atrás do arco
  const ceil = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.04, 0.52), darkMat);
  ceil.position.set(0.33, 0.55, 0);
  g.add(ceil);
  // fechamento traseiro de pedra (olhando de trás do morro aparece pedra limpa, sem furo preto!)
  const rearStone = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.78, 1.0), stoneMat);
  rearStone.position.set(0.49, 0.39, 0);
  rearStone.castShadow = true;
  rearStone.receiveShadow = true;
  g.add(rearStone);

  // muros laterais em ala chanfrados, colados no portal e descendo até o chão
  for (const s of [-0.45, 0.45]) {
    const wing = new THREE.Mesh(TUNNEL_WING_GEO, stoneMat);
    wing.position.set(0.0, 0, s);
    wing.castShadow = true;
    wing.receiveShadow = true;
    g.add(wing);
  }
  // fechamento lateral baixo (talude de pedra) para não deixar fresta em ângulos bem laterais
  for (const s of [-0.48, 0.48]) {
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.32, 0.05), stoneMat);
    cheek.position.set(0.32, 0.16, s);
    cheek.receiveShadow = true;
    g.add(cheek);
  }
  parent.add(g);
}

interface BridgeMaterials {
  stone: THREE.Material;
  concrete: THREE.Material;
  steel: THREE.Material;
  steelDark: THREE.Material;
  roadGuard: THREE.Material;
  asphalt: THREE.Material;
  sidewalk: THREE.Material;
  dash: THREE.Material;
  ballast: THREE.Material;
  tie: THREE.Material;
  rail: THREE.Material;
}

/** Cunha triangular exata para o aterro da cabeceira (sem atravessar a rampa!). */
function makeBridgeWedgeGeo(rise: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.52, -0.06);
  s.lineTo(0.5, -0.06);
  s.lineTo(0.5, Math.max(0.02, rise - 0.05));
  s.lineTo(-0.52, -0.01);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.62, bevelEnabled: false });
  g.translate(0, 0, -0.31);
  g.computeVertexNormals();
  return g;
}

const wedgeCache = new Map<string, THREE.BufferGeometry>();
function getBridgeWedgeGeo(rise: number): THREE.BufferGeometry {
  const key = rise.toFixed(3);
  let g = wedgeCache.get(key);
  if (!g) {
    g = markShared(makeBridgeWedgeGeo(rise));
    wedgeCache.set(key, g);
  }
  return g;
}

/** Adiciona superfície ferroviária (lastro, dormentes e trilhos) ou rodoviária (asfalto, calçadas e faixas). */
function addBridgeSurface(parent: THREE.Group, len: number, isRoad: boolean, m: BridgeMaterials) {
  if (isRoad) {
    const road = new THREE.Mesh(new THREE.BoxGeometry(len, 0.02, 0.46), m.asphalt);
    road.position.y = 0.01;
    road.receiveShadow = true;
    parent.add(road);
    for (const s of [-0.275, 0.275]) {
      const sw = new THREE.Mesh(new THREE.BoxGeometry(len, 0.032, 0.09), m.sidewalk);
      sw.position.set(0, 0.016, s);
      sw.receiveShadow = true;
      parent.add(sw);
    }
    const dashes = Math.max(2, Math.round(len / 0.34));
    for (let k = 0; k < dashes; k++) {
      const dx = -len * 0.5 + ((k + 0.5) / dashes) * len;
      const d = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.008, 0.024), m.dash);
      d.position.set(dx, 0.022, 0);
      parent.add(d);
    }
    return;
  }

  // Ferrovia na ponte: lastro + dormentes densos + perfil duplo de trilho (alma escura + boleto fino de aço)
  const ballast = new THREE.Mesh(new THREE.BoxGeometry(len, 0.036, 0.44), m.ballast);
  ballast.position.y = 0.018;
  ballast.receiveShadow = true;
  parent.add(ballast);

  const ties = Math.max(6, Math.round(len / 0.095));
  for (let k = 0; k < ties; k++) {
    const tx = -len * 0.5 + ((k + 0.5) / ties) * len;
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.015, 0.29), m.tie);
    tie.position.set(tx, 0.038, 0);
    tie.receiveShadow = true;
    parent.add(tie);
  }

  for (const s of [-0.088, 0.088]) {
    const web = new THREE.Mesh(new THREE.BoxGeometry(len + 0.04, 0.014, 0.025), m.steelDark);
    web.position.set(0, 0.049, s);
    parent.add(web);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(len + 0.04, 0.012, 0.014), m.rail);
    rail.position.set(0, 0.06, s);
    rail.castShadow = true;
    rail.receiveShadow = true;
    parent.add(rail);
  }
}

function buildBridgeHead3D(
  parent: THREE.Group,
  x: number,
  y: number,
  dir: number,
  entryY: number,
  deckY: number,
  groundBaseY: number,
  isRoad: boolean,
  m: BridgeMaterials,
) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, entryY, y + 0.5);
  g.rotation.y = Math.atan2(-EDGE_DY[dir], EDGE_DX[dir]);

  const rise = deckY - entryY;
  const abutDrop = Math.max(0.22, deckY - groundBaseY + 0.04);

  if (rise > 0.02) {
    // aterro de pedra em cunha exata (acompanha qualquer altura de rampa!)
    const wedge = new THREE.Mesh(getBridgeWedgeGeo(rise), m.stone);
    wedge.castShadow = true;
    wedge.receiveShadow = true;
    g.add(wedge);
  } else {
    // cabeceira nivelada saindo de um morro/platô: base de pedra sólida sob a borda do vão
    const under = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.14, 0.64), m.stone);
    under.position.set(0, -0.1, 0);
    under.castShadow = true;
    under.receiveShadow = true;
    g.add(under);
  }

  // encontro / pilar de pedra no topo da cabeceira (onde apoia a treliça)
  const abut = new THREE.Mesh(new THREE.BoxGeometry(0.18, abutDrop, 0.72), m.concrete);
  abut.position.set(0.45, rise - abutDrop * 0.5, 0);
  abut.castShadow = true;
  abut.receiveShadow = true;
  g.add(abut);

  // pequenos pilares quadrados nos cantos da entrada do encontro
  for (const s of [-0.34, 0.34]) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.14), m.concrete);
    cap.position.set(0.47, rise + 0.02, s);
    g.add(cap);
  }

  // rampa inclinada ou deck nivelado: topo exatamente em entryY (-0.5) e deckY (+0.5)
  const slopeAng = Math.atan2(rise, 1);
  const slopeLen = Math.hypot(1, rise);
  const deckGroup = new THREE.Group();
  deckGroup.position.set(0, rise * 0.5, 0);
  deckGroup.rotation.z = slopeAng;
  g.add(deckGroup);

  const slab = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.04, 0.075, 0.68), m.concrete);
  slab.position.y = -0.038;
  slab.castShadow = true;
  slab.receiveShadow = true;
  deckGroup.add(slab);

  // trilho ou asfalto completo seguindo a rampa/nível!
  addBridgeSurface(deckGroup, slopeLen + 0.03, isRoad, m);

  // guarda-corpo metálico leve e elegante nas duas laterais
  const guardMat = isRoad ? m.roadGuard : m.steel;
  for (const s of [-0.32, 0.32]) {
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.02, 0.024, 0.024), guardMat);
    topBar.position.set(0, 0.17, s);
    deckGroup.add(topBar);
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.02, 0.014, 0.016), guardMat);
    midBar.position.set(0, 0.095, s);
    deckGroup.add(midBar);
    for (const px of [-slopeLen * 0.44, -slopeLen * 0.15, slopeLen * 0.15, slopeLen * 0.44]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.19, 0.026), guardMat);
      post.position.set(px, 0.09, s);
      deckGroup.add(post);
    }
  }

  parent.add(g);
}

function buildBridgeDeck3D(
  parent: THREE.Group,
  x: number,
  y: number,
  axis: number,
  deckY: number,
  groundY: number,
  isRoad: boolean,
  m: BridgeMaterials,
  wantPillar: boolean,
) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, deckY, y + 0.5);
  if (axis === 1) g.rotation.y = -Math.PI / 2;

  // laje limpa (topo exatamente em y = 0 para alinhar perfeitamente com a rampa e com o trem!)
  const deck = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.072, 0.7), m.concrete);
  deck.position.y = -0.036;
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // duas vigas I longitudinais de aço sob o tabuleiro (mantêm vão livre enorme por baixo!)
  for (const s of [-0.29, 0.29]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.055, 0.045), m.steelDark);
    beam.position.set(0, -0.078, s);
    beam.castShadow = true;
    g.add(beam);
  }

  // trilhos completos ou asfalto com faixa tracejada!
  addBridgeSurface(g, 1.0, isRoad, m);

  if (isRoad) {
    // ponte rodoviária moderna: guarda-corpo limpo sem treliça fechando a visão dos veículos
    for (const s of [-0.33, 0.33]) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.06, 0.045), m.concrete);
      curb.position.set(0, 0.03, s);
      g.add(curb);
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.025, 0.025), m.roadGuard);
      topBar.position.set(0, 0.19, s);
      g.add(topBar);
      const midBar = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.014, 0.018), m.roadGuard);
      midBar.position.set(0, 0.11, s);
      g.add(midBar);
      for (const px of [-0.46, 0, 0.46]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.2, 0.028), m.roadGuard);
        post.position.set(px, 0.1, s);
        g.add(post);
      }
    }
  } else {
    // ponte ferroviária em treliça de aço azul-grafite com travessas superiores e contraventamento!
    const trussH = 0.56;
    const diagLen = Math.hypot(0.5, trussH);
    const diagAng = Math.atan2(trussH, 0.5);
    const xBraceLen = Math.hypot(0.5, 0.68);
    const xBraceAng = Math.atan2(0.68, 0.5);

    for (const s of [-0.34, 0.34]) {
      // banzo inferior e superior
      const bot = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.038, 0.044), m.steelDark);
      bot.position.set(0, 0.02, s);
      g.add(bot);
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.042, 0.048), m.steel);
      top.position.set(0, trussH, s);
      top.castShadow = true;
      g.add(top);

      // montantes verticais
      for (const px of [-0.49, 0, 0.49]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, trussH, 0.038), m.steel);
        post.position.set(px, trussH * 0.5, s);
        post.castShadow = true;
        g.add(post);
      }

      // diagonais em V invertido (mais limpas e legíveis!)
      for (const [cx, sign] of [[-0.245, 1], [0.245, -1]] as [number, number][]) {
        const diag = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.024, 0.026), m.steel);
        diag.position.set(cx, trussH * 0.5, s);
        diag.rotation.z = sign * diagAng;
        diag.castShadow = true;
        g.add(diag);
      }
    }

    // portais e travessas superiores
    for (const px of [-0.49, 0, 0.49]) {
      const tie = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.032, 0.7), m.steelDark);
      tie.position.set(px, trussH, 0);
      tie.castShadow = true;
      g.add(tie);
    }

    // contraventamento em X no topo
    for (const [cx, ang] of [[-0.245, xBraceAng], [-0.245, -xBraceAng], [0.245, xBraceAng], [0.245, -xBraceAng]] as [number, number][]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(xBraceLen, 0.016, 0.018), m.steelDark);
      brace.position.set(cx, trussH, 0);
      brace.rotation.y = ang;
      g.add(brace);
    }
  }

  // pilar duplo de concreto elegante — só onde NÃO passa trilho ou estrada por baixo!
  if (wantPillar) {
    const h = Math.max(0.26, deckY - groundY + 0.12);
    // travessa sob as vigas
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.68), m.concrete);
    cap.position.set(0, -0.14, 0);
    cap.castShadow = true;
    g.add(cap);
    // colunas gêmeas
    for (const s of [-0.21, 0.21]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, h, 0.14), m.concrete);
      col.position.set(0, -h * 0.5 - 0.12, s);
      col.castShadow = true;
      col.receiveShadow = true;
      g.add(col);
    }
    // sapata
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.66), m.stone);
    foot.position.set(0, -h - 0.08, 0);
    foot.receiveShadow = true;
    g.add(foot);
  }

  parent.add(g);
}

function buildWaypoint3D(parent: THREE.Group, x: number, y: number, axis: number, baseY: number) {
  const g = new THREE.Group();
  g.position.set(x + 0.5, baseY, y + 0.5);
  if (axis === 1) g.rotation.y = -Math.PI / 2;

  const mat = new THREE.MeshStandardMaterial({ color: 0x36414f, roughness: 0.42, metalness: 0.65 });
  const signMat = new THREE.MeshStandardMaterial({ color: 0xf5c04e, roughness: 0.35, emissive: 0x705010, emissiveIntensity: 0.25 });
  for (const s of [-0.38, 0.38]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.68, 0.06), mat);
    p.position.set(0, 0.34, s);
    p.castShadow = true;
    g.add(p);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.08, 0.84), mat);
  beam.position.set(0, 0.66, 0);
  g.add(beam);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.34), signMat);
  sign.position.set(0, 0.72, 0);
  g.add(sign);
  parent.add(g);
}
