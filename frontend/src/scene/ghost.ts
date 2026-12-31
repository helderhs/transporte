import * as THREE from 'three';
import { EDGE_DX, EDGE_DY } from '@engine/world/types';
import { markShared } from './dispose';
import { LiveBatch } from './instances';
import { companyPaint } from './livery';
import { type BridgeMaterials, headModel, pierModel, type PierSite, railSpan, roadSpan, type SpanTile, SWELL } from './bridges';
import { makeSignalGeo, stationModel } from './network';
import { buildDepot3D, buildRoadStop3D } from './depots';
import { freightModel } from './freight';
import { type Built, CUBE } from './pieces';
import { GAUGE } from './rails';
import { ELEV } from './terrain';
import { portalModel } from './tunnels';

/** Construções que aparecem como maquete antes de existir. */
export type GhostKind = 'station' | 'freight' | 'freightDeck' | 'raildepot' | 'garage' | 'bus' | 'truck' | 'portal' | 'head' | 'roadHead';

export interface PreviewModel {
  kind: GhostKind;
  x: number;
  y: number;
  /** Para onde aponta (borda 0–3): o rumo dos trilhos da estação ou o lado do portão. */
  dir: number;
  ok: boolean;
  /** nível do chão da construção, quando não é o canto mais alto do tile (portal de túnel) */
  level?: number;
  /** quantos níveis ela sobe na direção `dir` (cabeceira de ponte em rampa) */
  rise?: number;
}

/** Um tile do tabuleiro de uma ponte na prévia, com o pilar no fim dele, se houver. */
export interface PreviewSpan {
  x: number;
  y: number;
  dir: number;
  /** altura do tabuleiro, em níveis */
  level: number;
  road: boolean;
  tile: SpanTile;
  pier?: PierSite;
}

/** Seta logo depois da borda `dir` do tile: por ali entra o trem (ou saem os veículos). */
export interface PreviewArrow {
  x: number;
  y: number;
  dir: number;
  /** já há trilho (ou rua) chegando nessa borda */
  linked: boolean;
  ok: boolean;
}

/** Sinal na prévia: um que já existe e fica, um novo (ou virado), ou um que sai. */
export type SignState = 'stay' | 'new' | 'gone';

// sem luz de propósito: a prévia precisa ser legível também à noite
const GHOST_MAT = markShared(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88 }));
// o portal fica dentro da encosta, que só é escavada na obra: puxado para a câmera, aparece inteiro e continua com frente e fundo
const PORTAL_MAT = markShared(GHOST_MAT.clone());
PORTAL_MAT.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <project_vertex>',
    /* glsl */ `#include <project_vertex>
    vec4 front = projectionMatrix * vec4(mvPosition.xyz * (1.0 - min(0.5, 0.9 / length(mvPosition.xyz))), 1.0);
    gl_Position.z = front.z / front.w * gl_Position.w;`,
  );
};
PORTAL_MAT.customProgramCacheKey = () => 'portal';
const ARROW_MAT = markShared(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false }));

const STRIP_MAT = markShared(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false }));

const FREE = new THREE.Color(0.8, 0.95, 1.12);
const BLOCKED = new THREE.Color(1.15, 0.36, 0.32);
const WHITE = new THREE.Color(0xffffff);
const LINKED = new THREE.Color(0x6dffaa);

const COMPANY_TINT = new THREE.Color(0xeaf3ff);

/** Funde um modelo numa malha só, com a luz já na cor de cada vértice; vidro fica de fora, para se ver o que está embaixo. */
function ghostGeometry(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const pos: number[] = [];
  const col: number[] = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshStandardMaterial;
    if (!mat.transparent) {
      const color = mat.color.r < 0 ? COMPANY_TINT : mat.color;
      const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
      const own = mat.vertexColors ? geo.attributes.color : null;
      nm.getNormalMatrix(mesh.matrixWorld);
      for (let k = 0; k < geo.attributes.position.count; k++) {
        v.fromBufferAttribute(geo.attributes.position, k).applyMatrix4(mesh.matrixWorld);
        n.fromBufferAttribute(geo.attributes.normal, k).applyMatrix3(nm).normalize();
        const light = 0.66 + 0.34 * Math.max(0, n.y) + 0.1 * n.x + 0.05 * n.z;
        pos.push(v.x, v.y, v.z);
        if (own) color.fromBufferAttribute(own, k);
        col.push(color.r * light, color.g * light, color.b * light);
      }
      if (geo !== mesh.geometry) geo.dispose();
    }
    if (!mesh.geometry.userData.shared) mesh.geometry.dispose();
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

/** Trilho reto do tile, ao longo de x. */
function trackModel() {
  const g = new THREE.Group();
  const box = (l: number, h: number, w: number, x: number, y: number, z: number, color: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), new THREE.MeshBasicMaterial({ color }));
    m.position.set(x, y, z);
    g.add(m);
  };
  box(1, 0.024, 0.36, 0, 0.012, 0, 0x8d857a);
  for (let k = 0; k < 10; k++) box(0.045, 0.024, 0.29, (k + 0.5) / 10 - 0.5, 0.034, 0, 0x5b4636);
  for (const s of [-GAUGE, GAUGE]) box(1, 0.026, 0.026, 0, 0.058, s, 0xf2f6fa);
  return g;
}

const plain = (color: number) => new THREE.MeshStandardMaterial({ color });
const BRIDGE_PAINT: BridgeMaterials = {
  stone: plain(0xa9a396),
  concrete: plain(0xbab4a7),
  steelDark: plain(0x4a5c6c),
  ballast: plain(0x8d857a),
  tie: plain(0x5b4636),
  rail: plain(0xf2f6fa),
  road: plain(0x5a5f66),
  roadGuard: plain(0xa9b4bf),
};
/** a construção inteira num grupo só, com os dormentes, que no mapa são desenhados à parte */
function whole(b: Built, fine = true) {
  for (const m of b.ties) {
    const tie = new THREE.Mesh(CUBE, BRIDGE_PAINT.tie);
    m.decompose(tie.position, tie.quaternion, tie.scale);
    b.group.add(tie);
  }
  if (fine) b.group.add(b.fine);
  return b.group;
}
const bridgeHead = (road: boolean) => () => whole(headModel(0, 0, road, BRIDGE_PAINT, companyPaint(1)));

const freight = (shed: boolean) => () => new THREE.Group().add(freightModel({ shed, ends: [false, false], more: !shed, crane: false, step: 0 }, companyPaint(1)), trackModel());

const MODELS: Record<GhostKind, () => THREE.Object3D> = {
  station: () => new THREE.Group().add(stationModel(companyPaint(1)), trackModel()),
  freight: freight(true),
  freightDeck: freight(false),
  raildepot: () => at0((g) => buildDepot3D(g, -0.5, -0.5, 1, 0, 'rail', 1)),
  garage: () => at0((g) => buildDepot3D(g, -0.5, -0.5, 1, 0, 'road', 1)),
  bus: () => at0((g) => buildRoadStop3D(g, 0, -0.5, -0.5, 0, [], 1)),
  truck: () => at0((g) => buildRoadStop3D(g, 1, -0.5, -0.5, 0, [], 1)),
  portal: () => new THREE.Group().add(trackModel(), whole(portalModel(plain(0xcdc5b6), companyPaint(1)))),
  head: bridgeHead(false),
  roadHead: bridgeHead(true),
};

function at0(draw: (g: THREE.Group) => void) {
  const g = new THREE.Group();
  draw(g);
  return g;
}

/** Duas pontas de seta deitadas, apontando para +x a partir da borda do tile, com contorno escuro para ler em qualquer chão. */
function arrowGeometry() {
  const pos: number[] = [];
  const col: number[] = [];
  const chevron = (x: number, half: number, thick: number, y: number, c: number) => {
    const tip = half * 0.8;
    for (const s of [-1, 1]) {
      const a = [x, half * s];
      const b = [x + thick, half * s];
      const d = [x + tip, 0];
      const e = [x + tip + thick, 0];
      const tri = [a, b, e, a, e, d];
      for (const [px, pz] of s > 0 ? tri : tri.reverse()) {
        pos.push(px, y, pz);
        col.push(c, c, c);
      }
    }
  };
  for (const x of [0.62, 0.86]) chevron(x - 0.035, 0.27, 0.2, 0, 0.05);
  for (const x of [0.62, 0.86]) chevron(x, 0.235, 0.125, 0.001, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Seta deitada na rampa, apontando para o morro: ali cabe a boca de um túnel. */
function spotGeometry() {
  const pos: number[] = [];
  const col: number[] = [];
  const shape = (grow: number, lift: number, c: number) => {
    const pts = [[0.3 + grow * 1.5, 0], [-0.06 - grow * 0.4, 0.27 + grow * 1.6], [-0.06 - grow * 0.4, 0.11 + grow], [-0.3 - grow, 0.11 + grow], [-0.3 - grow, -0.11 - grow], [-0.06 - grow * 0.4, -0.11 - grow], [-0.06 - grow * 0.4, -0.27 - grow * 1.6]];
    for (const t of [[0, 6, 1], [2, 5, 4], [2, 4, 3]]) {
      for (const k of t) {
        const [x, z] = pts[k];
        pos.push(x, (x + 0.5) * ELEV + lift, z);
        col.push(c, c, c);
      }
    }
  };
  shape(0.035, 0, 0.05);
  shape(0, 0.002, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** Seta deitada sobre o trilho, no sentido dos trens que obedecem ao sinal; o de mão dupla tem ponta também atrás. */
function signArrowGeometry(both: boolean) {
  const pos: number[] = [];
  const col: number[] = [];
  const shape = (g: number, lift: number, c: number) => {
    const tri = (...pts: [number, number][]) => {
      for (const [x, z] of pts) {
        pos.push(x, lift, z);
        col.push(c, c, c);
      }
    };
    // a ponta; na de mão dupla, uma igual para cada lado
    const [tip, neck, half] = both ? [0.4, 0.15, 0.19] : [0.33, 0.04, 0.215];
    const tail = both ? -neck : -0.31 - g;
    for (const e of both ? [1, -1] : [1]) tri([e * (tip + g * 1.7), 0], [e * (neck - g * 0.5), e * (-half - g * 1.6)], [e * (neck - g * 0.5), e * (half + g * 1.6)]);
    tri([neck, 0.075 + g], [neck, -0.075 - g], [tail, -0.075 - g]);
    tri([neck, 0.075 + g], [tail, -0.075 - g], [tail, 0.075 + g]);
  };
  shape(0.035, 0, 0.05);
  shape(0, 0.002, 1);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

/** As maquetes e as setas da prévia de construção, num desenho por tipo. */
export class GhostModels {
  readonly group = new THREE.Group();
  private models = new Map<GhostKind, LiveBatch>();
  private arrows: LiveBatch;
  private spots: LiveBatch;
  /** sinais, [mão única, mão dupla]: a maquete e a seta */
  private signs: LiveBatch[];
  private signArrows: LiveBatch[];
  private strips: LiveBatch;
  /** tabuleiros e pilares de ponte: um desenho por forma, feito na primeira vez que ela aparece */
  private bridges = new Map<string, LiveBatch>();
  private geos: THREE.BufferGeometry[] = [];
  private m = new THREE.Matrix4();
  private tilt = new THREE.Matrix4();

  constructor() {
    // as setas vêm por último: o portão virado para trás continua indicado por cima do telhado
    this.arrows = this.batch(arrowGeometry(), ARROW_MAT, 11);
    this.spots = this.batch(spotGeometry(), ARROW_MAT, 9);
    for (const kind of Object.keys(MODELS) as GhostKind[]) this.models.set(kind, this.batch(ghostGeometry(MODELS[kind]()), kind === 'portal' ? PORTAL_MAT : GHOST_MAT, 10));
    this.signArrows = [false, true].map((both) => this.batch(signArrowGeometry(both), ARROW_MAT, 11));
    this.signs = [false, true].map((both) => this.batch(ghostGeometry(new THREE.Mesh(makeSignalGeo(both), new THREE.MeshStandardMaterial({ vertexColors: true }))), GHOST_MAT, 10));
    this.strips = this.batch(new THREE.PlaneGeometry(1, 0.34).rotateX(-Math.PI / 2), STRIP_MAT, 9);
    this.commit();
  }

  private batch(geo: THREE.BufferGeometry, mat: THREE.Material, order: number) {
    this.geos.push(geo);
    const b = new LiveBatch([{ geo, mat, castShadow: false, tint: true }]);
    b.group.renderOrder = order;
    this.group.add(b.group);
    return b;
  }

  private place(x: number, y: number, z: number, dir: number) {
    return this.m.makeRotationY(Math.atan2(-EDGE_DY[dir], EDGE_DX[dir])).setPosition(x + 0.5, z, y + 0.5);
  }

  add(p: PreviewModel, z: number) {
    this.place(p.x, p.y, z + 0.012, p.dir);
    // a cabeceira em rampa é a reta inclinada: cada ponto sobe conforme anda na direção dela
    if (p.rise) this.m.multiply(this.tilt.set(1, 0, 0, 0, p.rise * ELEV, 1, 0, p.rise * ELEV * 0.5, 0, 0, 1, 0, 0, 0, 0, 1));
    this.models.get(p.kind)!.add(this.m, p.ok ? FREE : BLOCKED);
  }

  addSpan(p: PreviewSpan) {
    const shape = (key: string, draw: () => Built) => {
      let b = this.bridges.get(key);
      if (!b) this.bridges.set(key, (b = this.batch(ghostGeometry(whole(draw())), GHOST_MAT, 10)));
      return b;
    };
    const z = p.level * ELEV + 0.012;
    const { len, at } = p.tile;
    const deck = () => (p.road ? roadSpan(p.tile, { swell: [SWELL.low, SWELL.low], step: 1 }, BRIDGE_PAINT) : railSpan(p.tile, BRIDGE_PAINT, companyPaint(1)));
    shape(`${p.road} ${len} ${at}`, deck).add(this.place(p.x, p.y, z, p.dir), FREE);
    if (!p.pier) return;
    const pierAt = { ...p.pier, swell: SWELL.low };
    const { drop, water, straddle } = pierAt;
    const pier = shape(`${p.road} ${drop.toFixed(2)} ${water?.toFixed(2)} ${straddle}`, () => pierModel(pierAt, p.road, BRIDGE_PAINT));
    pier.add(this.place(p.x + EDGE_DX[p.dir] * 0.5, p.y + EDGE_DY[p.dir] * 0.5, z, p.dir), FREE);
  }

  /** Rampa onde cabe túnel: `level` é o nível do pé dela. */
  addSpot(x: number, y: number, dir: number, level: number) {
    this.spots.add(this.place(x, y, level * ELEV + 0.07, dir), LINKED);
  }

  addArrow(a: PreviewArrow, z: number) {
    this.arrows.add(this.place(a.x, a.y, z + 0.1, a.dir), !a.ok ? BLOCKED : a.linked ? LINKED : WHITE);
  }

  /** Seta de um sinal (`on` = deitada no trilho) e, se ele ainda não existe, a maquete (`posts` = o pé de cada poste). */
  addSign(both: boolean, state: SignState, on: THREE.Matrix4, posts: THREE.Matrix4[]) {
    const k = both ? 1 : 0;
    this.signArrows[k].add(on, state === 'new' ? LINKED : state === 'gone' ? BLOCKED : WHITE);
    if (state === 'new') for (const post of posts) this.signs[k].add(post, FREE);
  }

  /** Pedaço de via que faz parte do arrasto (`gone` = o que há nela sai). */
  addStrip(on: THREE.Matrix4, gone: boolean) {
    this.strips.add(on, gone ? BLOCKED : LINKED);
  }

  private get batches() {
    return [this.arrows, this.spots, this.strips, ...this.signArrows, ...this.signs, ...this.models.values(), ...this.bridges.values()];
  }

  /** Mostra o que entrou desde a última vez (nada = apaga). */
  commit() {
    for (const b of this.batches) b.commit();
  }

  dispose() {
    for (const b of this.batches) b.dispose();
    for (const g of this.geos) g.dispose();
  }
}
