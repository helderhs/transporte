import * as THREE from 'three';
import { signalFroms, SIG_BOTH } from '@engine/sim/signals';
import { curveAt } from '@engine/rail/curve';
import { LAYER_GROUND, PIECE_EDGES, pieceGeom, type Seg } from '@engine/rail/track';
import { EDGE_DX, EDGE_DY, EDGE_MID } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { GhostModels, type PreviewArrow, type PreviewModel, type PreviewSpan, type SignState } from './ghost';
import { signalPose } from './network';
import { GAUGE } from './rails';
import { StripBuilder, type PathPoint } from './strips';
import { ELEV } from './terrain';

export interface PreviewTile {
  x: number;
  y: number;
  color: number;
  alpha?: number;
  /** a fundação que a obra vai pôr ali: a marca já fica na altura dela */
  foundation?: number;
}

export interface PreviewLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  z0?: number;
  z1?: number;
  ok: boolean;
  width?: number;
  /** aparece através do morro, tracejada (o caminho de um túnel) */
  buried?: boolean;
}

export interface PreviewPiece {
  x: number;
  y: number;
  piece: number;
  ok: boolean;
  foundation?: number;
  /** curva que o depósito faz sozinho: aparece como trilho, e não como a faixa do arrasto */
  link?: boolean;
}

/** Rampa com seta: ali cabe a boca de um túnel. */
export interface PreviewSpot {
  x: number;
  y: number;
  dir: number;
  level: number;
}

/** Sinal `v` (ver sim/signals.ts) numa peça de trilho. */
export interface PreviewSign {
  x: number;
  y: number;
  piece: number;
  v: number;
  state: SignState;
}

export interface PreviewCorner {
  cx: number;
  cy: number;
  ok: boolean;
}

const TILE_GEO = new THREE.PlaneGeometry(0.96, 0.96);
TILE_GEO.rotateX(-Math.PI / 2);
const LINE_GEO = new THREE.BoxGeometry(1, 0.08, 1);
const CORNER_GEO = new THREE.SphereGeometry(0.14, 10, 8);

/**
 * Ghost preview 3D tátil sobre o relevo para todas as ferramentas de construção.
 */
export class BuildOverlay {
  readonly group = new THREE.Group();
  private tilesGroup = new THREE.Group();
  private linesGroup = new THREE.Group();
  private cornersGroup = new THREE.Group();
  private linksGroup = new THREE.Group();
  private ghosts = new GhostModels();
  private area: THREE.Mesh | null = null;
  private areaKey = '';
  private areaMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  private matCache = new Map<string, THREE.MeshBasicMaterial>();

  constructor() {
    // cada grupo tem a própria ordem (a do pai não vale para os de dentro): depois da água, senão ela cobre as marcas
    for (const g of [this.tilesGroup, this.linesGroup, this.cornersGroup, this.linksGroup]) g.renderOrder = 8;
    this.group.renderOrder = 8;
    this.group.add(this.tilesGroup, this.linesGroup, this.cornersGroup, this.linksGroup, this.ghosts.group);
  }

  /** O material de toda marca e linha: a cena o compila no carregamento, para a primeira ferramenta não dar um tranco. */
  get mark() {
    return this.getMat(0x6dffaa, 0.78);
  }

  private getMat(color: number, opacity: number, buried = false): THREE.MeshBasicMaterial {
    const key = `${color}_${opacity.toFixed(2)}_${buried}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        depthTest: !buried,
        side: THREE.DoubleSide,
      });
      this.matCache.set(key, m);
    }
    return m;
  }

  /**
   * Trilhos em maquete, já com a curva que vão ter. As camadas são cheias, uma por cima da outra: onde duas curvas se cruzam
   * elas viram um desenho só, sem mancha.
   */
  private drawLinks(links: readonly PreviewPiece[], height: (p: PreviewPiece, u: number, v: number) => number) {
    if (!links.length) return;
    const layers = [0x3ccf83, 0x12573a, 0xffffff].map((color) => ({ color, strips: new StripBuilder(() => 0) }));
    const [bed, ties, steel] = layers.map((l) => l.strips);
    const paths: PathPoint[][] = [];
    for (const p of links) {
      const [e0, e1] = PIECE_EDGES[p.piece];
      const [a, b] = [EDGE_MID[e0], EDGE_MID[e1]];
      // as duas pontas chegam de frente para a borda, como num desvio
      const c = { a: [p.x + a[0], p.y + a[1]] as [number, number], b: [p.x + b[0], p.y + b[1]] as [number, number], t0: [-EDGE_DX[e0], -EDGE_DY[e0]] as [number, number], t1: [EDGE_DX[e1], EDGE_DY[e1]] as [number, number], len: Math.hypot(b[0] - a[0], b[1] - a[1]), curved: true };
      const [ya, yb] = [height(p, a[0], a[1]), height(p, b[0], b[1])];
      const at = (t: number): PathPoint => {
        const q = curveAt(c, t);
        return { x: q.x, z: q.y, nx: -q.dy, nz: q.dx, s: t, y: ya + (yb - ya) * t };
      };
      const path = Array.from({ length: 13 }, (_, k) => at(k / 12));
      bed.band(path, { from: [-0.17, 0.072, 0], to: [0.17, 0.072, 1] });
      for (const s of [-GAUGE, GAUGE]) steel.band(path, { from: [s - 0.014, 0.076, 0], to: [s + 0.014, 0.076, 1] });
      const n = Math.max(4, Math.round(c.len / 0.1));
      for (let k = 0; k < n; k++) {
        const mid = at((k + 0.5) / n);
        // perto de outra curva os dormentes das duas se embolariam
        if (paths.some((o) => o.some((q) => Math.hypot(q.x - mid.x, q.z - mid.z) < 0.13))) continue;
        ties.band([at((k + 0.32) / n), at((k + 0.68) / n)], { from: [-0.135, 0.074, 0], to: [0.135, 0.074, 1] });
      }
      paths.push(path);
    }
    layers.forEach(({ color, strips }, k) => {
      const mesh = strips.build(this.getMat(color, 1));
      mesh.renderOrder = k;
      this.linksGroup.add(mesh);
    });
  }

  clear() {
    for (const m of this.linksGroup.children) (m as THREE.Mesh).geometry.dispose();
    this.linksGroup.clear();
    this.tilesGroup.clear();
    this.linesGroup.clear();
    this.cornersGroup.clear();
    this.ghosts.commit();
  }

  render(
    w: World,
    tiles: PreviewTile[],
    pieces: PreviewPiece[],
    lines: PreviewLine[],
    corners: PreviewCorner[] = [],
    models: PreviewModel[] = [],
    arrows: PreviewArrow[] = [],
    spots: PreviewSpot[] = [],
    signs: PreviewSign[] = [],
    lanes: Seg[][] = [],
    erase = false,
    spans: PreviewSpan[] = [],
  ) {
    this.clear();

    // as construções ficam no canto mais alto do tile, onde a fundação vai chegar
    const top = (x: number, y: number) => Math.max(...w.tileCorners(x, y)) * ELEV;
    for (const p of spans) this.ghosts.addSpan(p);
    for (const p of models) this.ghosts.add(p, p.level === undefined ? top(p.x, p.y) : p.level * ELEV);
    for (const s of spots) this.ghosts.addSpot(s.x, s.y, s.dir, s.level);
    for (const a of arrows) this.ghosts.addArrow(a, top(a.x, a.y));

    const zLocal = (tx: number, ty: number, u: number, v: number, foundation?: number) => {
      if (!w.inside(tx, ty)) return 0;
      const [hN, hE, hS, hW] = foundation === undefined ? w.tileCorners(tx, ty) : w.cornersOn(tx, ty, foundation);
      const h =
        hN === hS
          ? u >= v
            ? hN + (hE - hN) * u + (hS - hE) * v
            : hN + (hW - hN) * v + (hS - hW) * u
          : u + v <= 1
            ? hN + (hE - hN) * u + (hW - hN) * v
            : hS + (hW - hS) * (1 - u) + (hE - hS) * (1 - v);
      return h * ELEV;
    };

    // deitado sobre a peça, do lado `from` para o outro, acompanhando a rampa
    const onTrack = (s: { x: number; y: number; piece: number }, from: number, lift: number, stretch = 1) => {
      const g = pieceGeom(s.piece);
      const a = EDGE_MID[from];
      const b = a === g.a ? g.b : g.a;
      const ay = zLocal(s.x, s.y, a[0], a[1]);
      const by = zLocal(s.x, s.y, b[0], b[1]);
      const ux = (b[0] - a[0]) / g.len;
      const uz = (b[1] - a[1]) / g.len;
      const rise = (by - ay) / g.len;
      const mid = [s.x + (a[0] + b[0]) / 2, (ay + by) / 2 + lift, s.y + (a[1] + b[1]) / 2];
      return new THREE.Matrix4().set(ux * stretch, 0, -uz, mid[0], rise * stretch, 1, 0, mid[1], uz * stretch, 0, ux, mid[2], 0, 0, 0, 1);
    };
    for (const lane of lanes) for (const s of lane) if (s.layer === LAYER_GROUND) this.ghosts.addStrip(onTrack(s, s.from, 0.075, s.len), erase);
    for (const s of signs) {
      const froms = signalFroms(s.piece, s.v);
      const posts = froms.map((from) => {
        const at = signalPose(s.x, s.y, s.piece, from);
        return new THREE.Matrix4().makeRotationY(at.yaw).setPosition(at.x, zLocal(s.x, s.y, at.x - s.x, at.z - s.y), at.z);
      });
      this.ghosts.addSign(s.v === SIG_BOTH, s.state, onTrack(s, froms[0], 0.1), posts);
    }
    this.ghosts.commit();

    for (const t of tiles) {
      if (!w.inside(t.x, t.y)) continue;
      const m = new THREE.Mesh(TILE_GEO, this.getMat(t.color, t.alpha ?? 0.36));
      const at = (u: number, v: number) => zLocal(t.x, t.y, u, v, t.foundation);
      const cy = at(0.5, 0.5);
      const yL = at(0.1, 0.5);
      const yR = at(0.9, 0.5);
      const yU = at(0.5, 0.1);
      const yD = at(0.5, 0.9);
      const n = new THREE.Vector3(-(yR - yL) / 0.8, 1, -(yD - yU) / 0.8).normalize();
      m.position.set(t.x + 0.5, cy + 0.08, t.y + 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      this.tilesGroup.add(m);
    }

    const addSeg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, ok: boolean, width = 0.28, buried = false) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dy, dz) || 0.01;
      const m = new THREE.Mesh(LINE_GEO, this.getMat(ok ? 0x6dffaa : 0xff5a52, buried ? 0.62 : 0.78, buried));
      const xAxis = new THREE.Vector3(dx / len, dy / len, dz / len);
      const zAxis = new THREE.Vector3().crossVectors(xAxis, new THREE.Vector3(0, 1, 0)).normalize();
      const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
      const mat = new THREE.Matrix4().makeBasis(xAxis.multiplyScalar(len), yAxis, zAxis.multiplyScalar(width));
      mat.setPosition((ax + bx) * 0.5, (ay + by) * 0.5 + 0.12, (az + bz) * 0.5);
      m.matrixAutoUpdate = false;
      m.matrix.copy(mat);
      this.linesGroup.add(m);
    };

    this.drawLinks(pieces.filter((p) => p.link), (p, u, v) => zLocal(p.x, p.y, u, v, p.foundation));
    for (const p of pieces) {
      if (p.link) continue;
      const g = pieceGeom(p.piece);
      addSeg(
        p.x + g.a[0], zLocal(p.x, p.y, g.a[0], g.a[1], p.foundation), p.y + g.a[1],
        p.x + g.b[0], zLocal(p.x, p.y, g.b[0], g.b[1], p.foundation), p.y + g.b[1],
        p.ok,
        0.3,
      );
    }

    for (const l of lines) {
      const ay = l.z0 !== undefined ? l.z0 * ELEV : w.surfaceZ(l.x0, l.y0) * ELEV;
      const by = l.z1 !== undefined ? l.z1 * ELEV : w.surfaceZ(l.x1, l.y1) * ELEV;
      if (!l.buried) {
        addSeg(l.x0, ay, l.y0, l.x1, by, l.y1, l.ok, l.width ?? 0.44);
        continue;
      }
      const n = Math.max(1, Math.round(Math.hypot(l.x1 - l.x0, l.y1 - l.y0)));
      const at = (t: number): [number, number, number] => [l.x0 + (l.x1 - l.x0) * t, ay + (by - ay) * t, l.y0 + (l.y1 - l.y0) * t];
      for (let k = 0; k < n; k++) addSeg(...at((k + 0.18) / n), ...at((k + 0.82) / n), l.ok, l.width, true);
    }

    for (const c of corners) {
      const m = new THREE.Mesh(CORNER_GEO, this.getMat(c.ok ? 0xffe08a : 0xff5a52, 0.9));
      m.position.set(c.cx, w.corner(c.cx, c.cy) * ELEV + 0.14, c.cy);
      this.cornersGroup.add(m);
    }
  }

  /** Mancha com contorno sobre um conjunto de tiles (a área atendida por uma estação); null apaga. */
  setArea(w: World, tiles: readonly number[] | null, color = 0x7cc4ff) {
    const key = tiles?.length ? `${color}|${tiles.length}|${tiles[0]}|${tiles[tiles.length - 1]}|${tiles.reduce((a, i) => (a * 31 + i) | 0, 7)}` : '';
    if (key === this.areaKey) return;
    this.areaKey = key;
    if (this.area) {
      this.group.remove(this.area);
      this.area.geometry.dispose();
      this.area = null;
    }
    if (!tiles?.length) return;
    const N = w.size;
    const has = new Set(tiles);
    const pos: number[] = [];
    const alpha: number[] = [];
    const quad = (x0: number, z0: number, x1: number, z1: number, a: number, lift: number) => {
      const at = (x: number, z: number) => pos.push(x, w.surfaceZ(Math.min(N - 0.001, x), Math.min(N - 0.001, z)) * ELEV + lift, z);
      for (const [x, z] of [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]]) at(x, z);
      for (let k = 0; k < 6; k++) alpha.push(a);
    };
    const T = 0.05;
    for (const i of tiles) {
      const x = i % N;
      const y = (i / N) | 0;
      quad(x, y, x + 1, y + 1, 0.15, 0.09);
      if (!has.has(i - N)) quad(x, y - T, x + 1, y + T, 0.95, 0.1);
      if (!has.has(i + N)) quad(x, y + 1 - T, x + 1, y + 1 + T, 0.95, 0.1);
      if (x === 0 || !has.has(i - 1)) quad(x - T, y, x + T, y + 1, 0.95, 0.1);
      if (x === N - 1 || !has.has(i + 1)) quad(x + 1 - T, y, x + 1 + T, y + 1, 0.95, 0.1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const c = new THREE.Color(color);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(alpha.flatMap((a) => [c.r, c.g, c.b, a]), 4));
    this.area = new THREE.Mesh(geo, this.areaMat);
    this.area.renderOrder = 7;
    this.group.add(this.area);
  }

  dispose() {
    this.ghosts.dispose();
    this.area?.geometry.dispose();
    this.areaMat.dispose();
    for (const m of this.matCache.values()) m.dispose();
    this.matCache.clear();
  }
}
