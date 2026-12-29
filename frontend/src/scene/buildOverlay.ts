import * as THREE from 'three';
import { pieceGeom } from '@engine/rail/track';
import type { World } from '@engine/world/World';
import { ELEV } from './terrain';

export interface PreviewTile {
  x: number;
  y: number;
  color: number;
  alpha?: number;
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
}

export interface PreviewPiece {
  x: number;
  y: number;
  piece: number;
  ok: boolean;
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
  private matCache = new Map<string, THREE.MeshBasicMaterial>();

  constructor() {
    this.group.renderOrder = 8;
    this.group.add(this.tilesGroup, this.linesGroup, this.cornersGroup);
  }

  private getMat(color: number, opacity: number): THREE.MeshBasicMaterial {
    const key = `${color}_${opacity.toFixed(2)}`;
    let m = this.matCache.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.matCache.set(key, m);
    }
    return m;
  }

  clear() {
    this.tilesGroup.clear();
    this.linesGroup.clear();
    this.cornersGroup.clear();
  }

  render(w: World, tiles: PreviewTile[], pieces: PreviewPiece[], lines: PreviewLine[], corners: PreviewCorner[] = []) {
    this.clear();

    const zLocal = (tx: number, ty: number, u: number, v: number) => {
      if (!w.inside(tx, ty)) return 0;
      const [hN, hE, hS, hW] = w.tileCorners(tx, ty);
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

    for (const t of tiles) {
      if (!w.inside(t.x, t.y)) continue;
      const m = new THREE.Mesh(TILE_GEO, this.getMat(t.color, t.alpha ?? 0.36));
      const cy = zLocal(t.x, t.y, 0.5, 0.5);
      const yL = zLocal(t.x, t.y, 0.1, 0.5);
      const yR = zLocal(t.x, t.y, 0.9, 0.5);
      const yU = zLocal(t.x, t.y, 0.5, 0.1);
      const yD = zLocal(t.x, t.y, 0.5, 0.9);
      const n = new THREE.Vector3(-(yR - yL) / 0.8, 1, -(yD - yU) / 0.8).normalize();
      m.position.set(t.x + 0.5, cy + 0.08, t.y + 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n);
      this.tilesGroup.add(m);
    }

    const addSeg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, ok: boolean, width = 0.28) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dy, dz) || 0.01;
      const m = new THREE.Mesh(LINE_GEO, this.getMat(ok ? 0x6dffaa : 0xff5a52, 0.78));
      const xAxis = new THREE.Vector3(dx / len, dy / len, dz / len);
      const zAxis = new THREE.Vector3().crossVectors(xAxis, new THREE.Vector3(0, 1, 0)).normalize();
      const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
      const mat = new THREE.Matrix4().makeBasis(xAxis.multiplyScalar(len), yAxis, zAxis.multiplyScalar(width));
      mat.setPosition((ax + bx) * 0.5, (ay + by) * 0.5 + 0.12, (az + bz) * 0.5);
      m.matrixAutoUpdate = false;
      m.matrix.copy(mat);
      this.linesGroup.add(m);
    };

    for (const p of pieces) {
      const g = pieceGeom(p.piece);
      addSeg(
        p.x + g.a[0], zLocal(p.x, p.y, g.a[0], g.a[1]), p.y + g.a[1],
        p.x + g.b[0], zLocal(p.x, p.y, g.b[0], g.b[1]), p.y + g.b[1],
        p.ok,
        0.3,
      );
    }

    for (const l of lines) {
      const ay = l.z0 !== undefined ? l.z0 * ELEV : w.surfaceZ(l.x0, l.y0) * ELEV;
      const by = l.z1 !== undefined ? l.z1 * ELEV : w.surfaceZ(l.x1, l.y1) * ELEV;
      addSeg(l.x0, ay, l.y0, l.x1, by, l.y1, l.ok, l.width ?? 0.44);
    }

    for (const c of corners) {
      const m = new THREE.Mesh(CORNER_GEO, this.getMat(c.ok ? 0xffe08a : 0xff5a52, 0.9));
      m.position.set(c.cx, w.corner(c.cx, c.cy) * ELEV + 0.14, c.cy);
      this.cornersGroup.add(m);
    }
  }

  dispose() {
    for (const m of this.matCache.values()) m.dispose();
    this.matCache.clear();
  }
}
