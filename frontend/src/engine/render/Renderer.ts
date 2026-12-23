import { Application, Container, Graphics, Sprite, Text } from 'pixi.js';
import { CHUNK, HALF_H, HALF_W, tileToWorld, worldToTile } from '../core/constants';
import { WATER_FRAMES } from '../gfx/buildSprites';
import type { SpriteEntry, SpriteRegistry } from '../gfx/registry';
import { SlopeSprites } from '../gfx/slopes';
import { pieceGeom } from '../rail/track';
import type { Station } from '../world/types';
import { HEIGHT_PX, type World } from '../world/World';
import { groundLayers, objectLayers, underlayColor } from './tileVisuals';

export interface VehicleView {
  id: string;
  kind: string;
  dir: number;
  x: number;
  y: number;
  /** altura em níveis */
  z: number;
  hidden?: boolean;
  /** ajuste de ordem de desenho (ex.: sobre a ponte) */
  bias?: number;
  tint?: number;
}

export interface OverlayTile {
  x: number;
  y: number;
  color: number;
  alpha: number;
}

export interface OverlayPiece {
  x: number;
  y: number;
  piece: number;
  ok: boolean;
}

export interface OverlayArrow {
  x: number;
  y: number;
  piece: number;
  dir: 'both' | 'fwd' | 'back';
}

export interface OverlaySegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** alturas fixas (níveis); sem elas, segue o terreno */
  z0?: number;
  z1?: number;
  ok: boolean;
  /** cor própria (ex.: rota do trem); sem ela, branco/vermelho conforme ok */
  color?: number;
}

export interface OverlayState {
  hover: { x: number; y: number } | null;
  hoverColor: number;
  tiles: OverlayTile[];
  pieces: OverlayPiece[];
  arrows?: OverlayArrow[];
  segments?: OverlaySegment[];
}

export interface SignalView {
  id: string;
  x: number;
  y: number;
  z: number;
  red: boolean;
  /** sprite (tipo + aspecto) */
  key: string;
}

interface Particle {
  s: Sprite;
  vx: number;
  vy: number;
  age: number;
  life: number;
  s0: number;
  s1: number;
  a0: number;
}

interface Popup {
  c: Container;
  wx: number;
  wy: number;
  age: number;
  life: number;
}

interface Cloud {
  g: Graphics;
  x: number;
  y: number;
  speed: number;
}

interface Sparkle {
  s: Sprite;
  wx: number;
  wy: number;
  age: number;
  life: number;
}

const LABEL_FONT = 'Inter, "Segoe UI", system-ui, sans-serif';

export class Renderer {
  readonly app = new Application();
  private root = new Container({ isRenderGroup: true });
  private base = new Graphics();
  private groundLayer = new Container({ isRenderGroup: true });
  private overlay = new Graphics();
  private objectLayer = new Container({ isRenderGroup: true });
  private fxLayer = new Container();
  private cloudLayer = new Container();
  private labelLayer = new Container();
  private chunks: Container[] = [];
  /** por chunk: [terreno base, camadas por cima (estrada, trilho, costa...)] */
  private chunkLayers: [Container, Container][] = [];
  private underlays: Graphics[] = [];
  private chunksPerSide = 0;
  private ground: (Sprite[] | undefined)[] = [];
  private objects: (Sprite[] | undefined)[] = [];
  private water = new Map<number, { s: Sprite; v: number }>();
  private waterTiles: number[] = [];
  private sparkles: Sparkle[] = [];
  private sparkleTimer = 0;
  private clouds: Cloud[] = [];
  private vehicles = new Map<string, Sprite>();
  private signals = new Map<string, Sprite>();
  private particles: Particle[] = [];
  private pool: Sprite[] = [];
  private popups: Popup[] = [];
  private townLabels: Container[] = [];
  private stationLabels = new Map<number, Container>();
  private stationSubs = new Map<number, string>();
  private waterFrame = 0;
  private waterTimer = 0;
  private lastZoom = -1;
  private time = 0;
  private slopes: SlopeSprites;

  cam = { x: 0, y: 0, zoom: 1 };

  constructor(
    readonly reg: SpriteRegistry,
    readonly world: World,
  ) {
    this.slopes = new SlopeSprites(reg);
  }

  /** Posição de mundo de um ponto do mapa já na altura do terreno. */
  private groundPoint(fx: number, fy: number) {
    return tileToWorld(fx, fy, this.world.surfaceZ(fx, fy) * HEIGHT_PX);
  }

  private cornerPoint(cx: number, cy: number) {
    return tileToWorld(cx, cy, this.world.corner(cx, cy) * HEIGHT_PX);
  }

  async init(host: HTMLElement) {
    await this.app.init({
      resizeTo: host,
      backgroundAlpha: 0,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    host.appendChild(this.app.canvas);
    this.objectLayer.sortableChildren = true;
    this.root.addChild(this.base, this.groundLayer, this.overlay, this.objectLayer, this.fxLayer, this.cloudLayer, this.labelLayer);
    this.app.stage.addChild(this.root);
  }

  destroy() {
    this.app.destroy(true, { children: true });
  }

  get canvas() {
    return this.app.canvas;
  }

  // ------------------------------------------------------------ construção da cena

  buildAll() {
    const N = this.world.size;
    this.chunksPerSide = Math.ceil(N / CHUNK);
    for (let k = 0; k < this.chunksPerSide * this.chunksPerSide; k++) {
      const c = new Container();
      const u = new Graphics();
      const base = new Container();
      const over = new Container();
      c.addChild(u, base, over);
      this.chunks.push(c);
      this.chunkLayers.push([base, over]);
      this.underlays.push(u);
      this.groundLayer.addChild(c);
    }
    this.drawBase();
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        this.buildGround(x, y);
        this.buildObjects(x, y);
      }
    }
    for (let k = 0; k < this.chunks.length; k++) this.drawUnderlay(k);
    this.rebuildWaterIndex();
    this.buildClouds();
    this.slopes.flush();
    this.buildTownLabels();
    this.syncStationLabels();
  }

  private rebuildWaterIndex() {
    this.waterTiles = [...this.water.keys()];
  }

  /** Sombras macias de nuvens deslizando lentamente sobre o mapa. */
  private buildClouds() {
    for (const cl of this.clouds) cl.g.destroy();
    this.clouds = [];
    const N = this.world.size;
    const count = 9;
    for (let k = 0; k < count; k++) {
      const g = new Graphics();
      const s = 110 + ((k * 37) % 120);
      const puffs = 4 + (k % 3);
      for (let p = 0; p < puffs; p++) {
        const ox = (p - puffs / 2) * s * 0.48 + ((k * 19 + p * 31) % 30) - 15;
        const oy = (((p * 23 + k * 11) % 28) - 14) * 1.1;
        const rx = s * (0.55 + ((p * 17 + k) % 10) * 0.03);
        const ry = rx * 0.42;
        g.ellipse(ox, oy, rx, ry).fill({ color: 0x0b1624, alpha: 0.032 });
        g.ellipse(ox, oy, rx * 0.72, ry * 0.72).fill({ color: 0x0b1624, alpha: 0.025 });
      }
      const x = -N * 28 + (k / count) * N * 56;
      const y = (k * 410 + 260) % (N * 28);
      g.position.set(x, y);
      this.cloudLayer.addChild(g);
      this.clouds.push({ g, x, y, speed: 9 + (k % 4) * 3.5 });
    }
  }

  private makeSprite(e: SpriteEntry) {
    const s = new Sprite(e.texture);
    s.anchor.set(e.ax / e.texture.width, e.ay / e.texture.height);
    s.scale.set(e.scale);
    return s;
  }

  /** Base da "maquete": corte geológico (turfa, terra, rocha) ou corte de água nas bordas de mar/rio. */
  drawBase() {
    const N = this.world.size;
    const w = this.world;
    const W = tileToWorld(0, N);
    const S = tileToWorld(N, N);
    const E = tileToWorld(N, 0);
    const d = 28;
    const g = this.base;
    g.clear();
    // sombra projetada suave em duas camadas
    g.poly([W.x - 14, W.y + 12, S.x, S.y + d + 34, E.x + 14, E.y + 12, S.x, S.y + 6]).fill({ color: 0x000000, alpha: 0.16 });
    g.poly([W.x - 5, W.y + 10, S.x, S.y + d + 18, E.x + 5, E.y + 10, S.x, S.y + 6]).fill({ color: 0x000000, alpha: 0.24 });

    const drawSegment = (
      p0: { x: number; y: number },
      p1: { x: number; y: number },
      f0: { x: number; y: number },
      f1: { x: number; y: number },
      isWater: boolean,
      rightFace: boolean,
    ) => {
      if (isWater) {
        // corte lateral de água turquesa/petróleo translúcida
        const deep = rightFace ? 0x16425e : 0x1f5678;
        const mid = rightFace ? 0x24678a : 0x2f7ca3;
        const foam = rightFace ? 0x67b8c9 : 0x8ad7e0;
        const bottom = 0x0d293b;
        g.poly([p0.x, p0.y, p1.x, p1.y, f1.x, f1.y + d, f0.x, f0.y + d]).fill({ color: deep, alpha: 0.96 });
        g.poly([p0.x, p0.y, p1.x, p1.y, f1.x, f1.y + 11, f0.x, f0.y + 11]).fill({ color: mid, alpha: 0.84 });
        g.poly([p0.x, p0.y, p1.x, p1.y, p1.x, p1.y + 2.6, p0.x, p0.y + 2.6]).fill({ color: foam, alpha: 0.78 });
        g.poly([f0.x, f0.y + d - 6, f1.x, f1.y + d - 6, f1.x, f1.y + d, f0.x, f0.y + d]).fill({ color: bottom, alpha: 0.75 });
      } else {
        // corte geológico: grama/turfa, terra quente e base rochosa
        const soil = rightFace ? 0x614c39 : 0x80664d;
        const sub = rightFace ? 0x47392e : 0x5f4d3d;
        const rock = rightFace ? 0x2f2822 : 0x3e352e;
        const turf = rightFace ? 0x426f3c : 0x578c49;
        g.poly([p0.x, p0.y, p1.x, p1.y, f1.x, f1.y + d, f0.x, f0.y + d]).fill(soil);
        g.poly([p0.x, p0.y + 10, p1.x, p1.y + 10, f1.x, f1.y + d, f0.x, f0.y + d]).fill({ color: sub, alpha: 0.72 });
        g.poly([f0.x, f0.y + d - 8, f1.x, f1.y + d - 8, f1.x, f1.y + d, f0.x, f0.y + d]).fill({ color: rock, alpha: 0.86 });
        g.poly([p0.x, p0.y, p1.x, p1.y, p1.x, p1.y + 3.4, p0.x, p0.y + 3.4]).fill({ color: turf, alpha: 0.96 });
      }
    };

    // lateral esquerda (borda SW: tiles (x, N - 1))
    for (let x = 0; x < N; x++) {
      const p0 = this.cornerPoint(x, N);
      const p1 = this.cornerPoint(x + 1, N);
      const f0 = tileToWorld(x, N);
      const f1 = tileToWorld(x + 1, N);
      drawSegment(p0, p1, f0, f1, w.isWater(x, N - 1), false);
    }
    // lateral direita (borda SE: tiles (N - 1, y))
    for (let y = N - 1; y >= 0; y--) {
      const p0 = this.cornerPoint(N, y + 1);
      const p1 = this.cornerPoint(N, y);
      const f0 = tileToWorld(N, y + 1);
      const f1 = tileToWorld(N, y);
      drawSegment(p0, p1, f0, f1, w.isWater(N - 1, y), true);
    }
    // friso de base sutil
    g.moveTo(W.x, W.y + d).lineTo(S.x, S.y + d).lineTo(E.x, E.y + d).stroke({ width: 1, color: 0x0b0e14, alpha: 0.5 });
  }

  private chunkIndex(x: number, y: number) {
    return ((y / CHUNK) | 0) * this.chunksPerSide + ((x / CHUNK) | 0);
  }

  private drawUnderlay(k: number) {
    const w = this.world;
    const g = this.underlays[k];
    const cx = (k % this.chunksPerSide) * CHUNK;
    const cy = ((k / this.chunksPerSide) | 0) * CHUNK;
    g.clear();
    for (let y = cy; y < Math.min(cy + CHUNK, w.size); y++) {
      for (let x = cx; x < Math.min(cx + CHUNK, w.size); x++) {
        const n = this.cornerPoint(x, y);
        const e = this.cornerPoint(x + 1, y);
        const s = this.cornerPoint(x + 1, y + 1);
        const wp = this.cornerPoint(x, y + 1);
        g.poly([n.x, n.y - 0.5, e.x + 1, e.y, s.x, s.y + 0.5, wp.x - 1, wp.y]).fill(underlayColor(w, x, y));
      }
    }
  }

  private buildGround(x: number, y: number) {
    const w = this.world;
    const i = w.idx(x, y);
    const old = this.ground[i];
    if (old) for (const s of old) s.destroy();
    this.water.delete(i);
    const [base, over] = this.chunkLayers[this.chunkIndex(x, y)];
    const corners = w.tileCorners(x, y);
    const h0 = Math.min(corners[0], corners[1], corners[2], corners[3]);
    const rel = corners.map((c) => c - h0);
    const pos = tileToWorld(x, y, h0 * HEIGHT_PX);
    const list: Sprite[] = [];
    const layers = groundLayers(w, x, y, this.waterFrame);
    for (let k = 0; k < layers.length; k++) {
      const L = layers[k];
      const entry = L.flat ? this.reg.get(L.key) : this.slopes.get(L.key, rel);
      const s = this.makeSprite(entry);
      s.position.set(pos.x, pos.y);
      if (L.tint !== undefined) s.tint = L.tint;
      (k === 0 ? base : over).addChild(s);
      list.push(s);
      if (L.water !== undefined) this.water.set(i, { s, v: L.water });
    }
    this.ground[i] = list;
  }

  private buildObjects(x: number, y: number) {
    const w = this.world;
    const i = w.idx(x, y);
    const old = this.objects[i];
    if (old) for (const s of old) s.destroy();
    const layers = objectLayers(w, x, y);
    if (!layers.length) {
      this.objects[i] = undefined;
      return;
    }
    const list: Sprite[] = [];
    for (const L of layers) {
      const s = this.makeSprite(this.reg.get(L.key));
      const p = tileToWorld(x + L.u, y + L.v, L.z);
      s.position.set(p.x, p.y);
      s.zIndex = L.depth;
      this.objectLayer.addChild(s);
      list.push(s);
    }
    this.objects[i] = list;
  }

  /** Reconstrói um tile e os vizinhos (costa, cercas e conexões dependem deles). */
  refreshTile(x: number, y: number) {
    const w = this.world;
    const chunks = new Set<number>();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!w.inside(x + dx, y + dy)) continue;
        this.buildGround(x + dx, y + dy);
        chunks.add(this.chunkIndex(x + dx, y + dy));
      }
    }
    for (const k of chunks) this.drawUnderlay(k);
    this.buildObjects(x, y);
    this.rebuildWaterIndex();
    this.slopes.flush();
  }

  // ------------------------------------------------------------ rótulos

  private makeLabel(text: string, bg: number, sub?: string, accent?: number) {
    const c = new Container();
    const t = new Text({
      text,
      style: { fontFamily: LABEL_FONT, fontSize: 12.5, fontWeight: '700', fill: 0xffffff, letterSpacing: 0.25 },
      resolution: 2,
    });
    const padL = accent !== undefined ? 11 : 8;
    const padR = 9;
    let h = 21;
    let wdt = t.width + padL + padR;
    let st: Text | null = null;
    if (sub) {
      st = new Text({ text: sub, style: { fontFamily: LABEL_FONT, fontSize: 9.8, fontWeight: '500', fill: 0xdce3ee }, resolution: 2 });
      h = 33;
      wdt = Math.max(wdt, st.width + padL + padR);
    }
    const g = new Graphics();
    const x0 = -wdt / 2;
    const y0 = -h - 4;
    // sombra
    g.roundRect(x0 + 1, y0 + 2.5, wdt, h, 7).fill({ color: 0x0b1726, alpha: 0.34 });
    // ponteiro (setinha embaixo)
    g.poly([-4, -4, 4, -4, 0, 1]).fill({ color: bg, alpha: 0.92 });
    // corpo
    g.roundRect(x0, y0, wdt, h, 7).fill({ color: bg, alpha: 0.92 });
    if (accent !== undefined) {
      g.roundRect(x0 + 3, y0 + 4, 3, h - 8, 1.5).fill({ color: accent, alpha: 0.95 });
    }
    g.roundRect(x0, y0, wdt, h, 6).stroke({ width: 1, color: 0xffffff, alpha: 0.16 });
    const tx = accent !== undefined ? 2 : 0;
    t.anchor.set(0.5, 0);
    t.position.set(tx, y0 + 3);
    c.addChild(g, t);
    if (st) {
      st.anchor.set(0.5, 0);
      st.position.set(tx, y0 + 18);
      c.addChild(st);
    }
    return c;
  }

  private buildTownLabels() {
    for (const l of this.townLabels) l.destroy({ children: true });
    this.townLabels = [];
    for (const t of this.world.towns) {
      const accent = t.population >= 1500 ? 0xf5b942 : t.population >= 700 ? 0x6fa8ff : 0x8ea0b8;
      const c = this.makeLabel(t.name, 0x131b28, `${t.population.toLocaleString('pt-BR')} hab.`, accent);
      const p = this.groundPoint(t.x + 0.5, t.y + 0.5);
      c.position.set(p.x, p.y - 38);
      this.labelLayer.addChild(c);
      this.townLabels.push(c);
    }
    this.lastZoom = -1;
  }

  refreshTownLabels() {
    this.buildTownLabels();
  }

  syncStationLabels() {
    const seen = new Set<number>();
    for (const st of this.world.stations) {
      if (st.removed || !st.tiles.length) continue;
      seen.add(st.id);
      let c = this.stationLabels.get(st.id);
      if (!c) {
        const bg = st.kind === 'rail' ? 0x173d78 : st.kind === 'truck' ? 0x6b3a16 : 0x6b470c;
        const accent = st.kind === 'rail' ? 0x5da2ff : st.kind === 'truck' ? 0xff8a4c : 0xf5b942;
        c = this.makeLabel(st.name, bg, this.stationSubs.get(st.id) || undefined, accent);
        this.labelLayer.addChild(c);
        this.stationLabels.set(st.id, c);
      }
      const mid = st.tiles[Math.floor(st.tiles.length / 2)];
      const p = this.groundPoint(mid.x + 0.5, mid.y + 0.5);
      c.position.set(p.x, p.y - 28);
    }
    for (const [id, c] of this.stationLabels) {
      if (!seen.has(id)) {
        c.destroy({ children: true });
        this.stationLabels.delete(id);
      }
    }
    this.lastZoom = -1;
  }

  /** Atualiza a 2ª linha do letreiro das estações (carga esperando); recria só o que mudou. */
  setStationSubtitles(fn: (st: Station) => string) {
    let changed = false;
    for (const st of this.world.stations) {
      if (st.removed || !st.tiles.length) continue;
      const sub = fn(st);
      if ((this.stationSubs.get(st.id) ?? '') === sub) continue;
      this.stationSubs.set(st.id, sub);
      const old = this.stationLabels.get(st.id);
      if (old) {
        old.destroy({ children: true });
        this.stationLabels.delete(st.id);
      }
      changed = true;
    }
    if (changed) this.syncStationLabels();
  }

  /** Texto flutuante de dinheiro (+R$ / -R$). */
  popup(tx: number, ty: number, text: string, color: number) {
    const c = new Container();
    const t = new Text({
      text,
      style: { fontFamily: LABEL_FONT, fontSize: 14, fontWeight: '800', fill: color, stroke: { color: 0x0b0f16, width: 4, join: 'round' } },
      resolution: 2,
    });
    t.anchor.set(0.5, 1);
    c.addChild(t);
    const p = this.groundPoint(tx + 0.5, ty + 0.5);
    this.labelLayer.addChild(c);
    this.popups.push({ c, wx: p.x, wy: p.y - 18, age: 0, life: 2.4 });
  }

  // ------------------------------------------------------------ veículos e efeitos

  syncVehicles(list: VehicleView[]) {
    const seen = new Set<string>();
    for (const v of list) {
      seen.add(v.id);
      const key = `veh.${v.kind}.${v.dir}`;
      const e = this.reg.frameAt(key, this.time);
      let s = this.vehicles.get(v.id);
      if (!s) {
        s = this.makeSprite(e);
        this.objectLayer.addChild(s);
        this.vehicles.set(v.id, s);
      } else if (s.texture !== e.texture) {
        s.texture = e.texture;
        s.anchor.set(e.ax / e.texture.width, e.ay / e.texture.height);
        s.scale.set(e.scale);
      }
      const p = tileToWorld(v.x, v.y, v.z * HEIGHT_PX);
      s.position.set(p.x, p.y);
      s.visible = !v.hidden;
      const tint = v.tint ?? 0xffffff;
      if (s.tint !== tint) s.tint = tint;
      const z = Math.round((v.x + v.y + 0.02 + (v.bias ?? 0)) * 100) / 100;
      if (s.zIndex !== z) s.zIndex = z;
    }
    for (const [id, s] of this.vehicles) {
      if (!seen.has(id)) {
        s.destroy();
        this.vehicles.delete(id);
      }
    }
  }

  syncSignals(list: SignalView[]) {
    const seen = new Set<string>();
    for (const v of list) {
      seen.add(v.id);
      const e = this.reg.get(v.key);
      let s = this.signals.get(v.id);
      if (!s) {
        s = this.makeSprite(e);
        this.objectLayer.addChild(s);
        this.signals.set(v.id, s);
      } else if (s.texture !== e.texture) s.texture = e.texture;
      const p = tileToWorld(v.x, v.y, v.z * HEIGHT_PX);
      s.position.set(p.x, p.y);
      s.zIndex = v.x + v.y;
    }
    for (const [id, s] of this.signals) {
      if (!seen.has(id)) {
        s.destroy();
        this.signals.delete(id);
      }
    }
  }

  /**
   * Emite uma baforada de fumaça/vapor em coordenadas de tile. `z` em px acima do chão,
   * ou absoluto (em px) se `opt.abs` for true.
   */
  smoke(tx: number, ty: number, z: number, opt: { size?: number; life?: number; tint?: number; rise?: number; abs?: boolean } = {}) {
    if (this.particles.length > 400) return;
    const p = tileToWorld(tx, ty, opt.abs ? z : z + this.world.surfaceZ(tx, ty) * HEIGHT_PX);
    const s = this.pool.pop() ?? this.makeSprite(this.reg.get('fx.smoke'));
    s.position.set(p.x + (Math.random() - 0.5) * 2, p.y);
    s.tint = opt.tint ?? 0xf2f2f2;
    s.alpha = 0;
    s.visible = true;
    if (!s.parent) this.fxLayer.addChild(s);
    const size = opt.size ?? 0.35;
    this.particles.push({
      s,
      vx: 6 + Math.random() * 4,
      vy: -(opt.rise ?? 14) - Math.random() * 6,
      age: 0,
      life: opt.life ?? 2.2,
      s0: size * 0.4,
      s1: size * 1.4,
      a0: 0.75,
    });
  }

  update(dt: number, simDt: number) {
    this.time += dt;
    // animação da água (mais suave em 4 quadros)
    this.waterTimer += dt;
    if (this.waterTimer > 0.42) {
      this.waterTimer = 0;
      this.waterFrame = (this.waterFrame + 1) % WATER_FRAMES;
      for (const { s, v } of this.water.values()) s.texture = this.reg.get(`g.water.${v}.${this.waterFrame}`).texture;
    }
    // nuvens translúcidas deslizando devagar
    const N = this.world.size;
    for (const cl of this.clouds) {
      cl.x += cl.speed * dt;
      cl.y += cl.speed * 0.22 * dt;
      if (cl.x > N * 36) cl.x = -N * 36;
      if (cl.y > N * 34) cl.y = -240;
      cl.g.position.set(cl.x, cl.y);
    }
    // brilhos do sol sobre a água (reaproveita fx.sparkle)
    if (this.waterTiles.length && this.cam.zoom >= 0.35) {
      this.sparkleTimer -= dt;
      if (this.sparkleTimer <= 0 && this.sparkles.length < 28) {
        this.sparkleTimer = 0.09;
        const idx = this.waterTiles[Math.floor(Math.random() * this.waterTiles.length)];
        const tx = idx % N;
        const ty = (idx / N) | 0;
        const p = tileToWorld(tx + 0.2 + Math.random() * 0.6, ty + 0.2 + Math.random() * 0.6, 0);
        const s = this.makeSprite(this.reg.get('fx.sparkle'));
        s.position.set(p.x, p.y);
        s.alpha = 0;
        this.fxLayer.addChild(s);
        this.sparkles.push({ s, wx: p.x, wy: p.y, age: 0, life: 0.9 + Math.random() * 0.8 });
      }
    }
    for (let k = this.sparkles.length - 1; k >= 0; k--) {
      const sp = this.sparkles[k];
      sp.age += dt;
      const t = sp.age / sp.life;
      if (t >= 1) {
        sp.s.destroy();
        this.sparkles.splice(k, 1);
        continue;
      }
      const wave = Math.sin(t * Math.PI);
      sp.s.alpha = 0.68 * wave;
      sp.s.scale.set(0.5 * (0.65 + 0.55 * wave));
    }
    // partículas
    for (let k = this.particles.length - 1; k >= 0; k--) {
      const p = this.particles[k];
      p.age += simDt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.s.visible = false;
        this.pool.push(p.s);
        this.particles.splice(k, 1);
        continue;
      }
      p.s.x += p.vx * simDt;
      p.s.y += p.vy * simDt;
      p.vy *= 1 - 0.4 * simDt;
      p.s.scale.set(p.s0 + (p.s1 - p.s0) * t);
      p.s.alpha = p.a0 * Math.min(1, t * 8) * (1 - t) ** 1.3;
    }
    // textos flutuantes
    const inv = 1 / this.cam.zoom;
    for (let k = this.popups.length - 1; k >= 0; k--) {
      const p = this.popups[k];
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        p.c.destroy({ children: true });
        this.popups.splice(k, 1);
        continue;
      }
      p.c.position.set(p.wx, p.wy - t * 28);
      p.c.scale.set(inv);
      p.c.alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
    }
  }

  // ------------------------------------------------------------ overlay de seleção

  drawOverlay(o: OverlayState) {
    const g = this.overlay;
    g.clear();
    const z = this.cam.zoom;
    const gp = (fx: number, fy: number) => this.groundPoint(fx, fy);
    const diamond = (x: number, y: number) => {
      const c = this.world.inside(x, y) ? this.world.tileCorners(x, y) : [0, 0, 0, 0];
      const n = tileToWorld(x, y, c[0] * HEIGHT_PX);
      const e = tileToWorld(x + 1, y, c[1] * HEIGHT_PX);
      const s = tileToWorld(x + 1, y + 1, c[2] * HEIGHT_PX);
      const wp = tileToWorld(x, y + 1, c[3] * HEIGHT_PX);
      return [n.x, n.y, e.x, e.y, s.x, s.y, wp.x, wp.y];
    };
    for (const t of o.tiles) {
      g.poly(diamond(t.x, t.y)).fill({ color: t.color, alpha: t.alpha });
      g.poly(diamond(t.x, t.y)).stroke({ width: 1.2 / z, color: t.color, alpha: Math.min(1, t.alpha * 3) });
    }
    for (const p of o.pieces) {
      const geo = pieceGeom(p.piece);
      const a = gp(p.x + geo.a[0], p.y + geo.a[1]);
      const b = gp(p.x + geo.b[0], p.y + geo.b[1]);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 7, color: 0x000000, alpha: 0.35, cap: 'round' });
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: 4, color: p.ok ? 0xffffff : 0xff4d4d, alpha: 0.95, cap: 'round' });
    }
    for (const s of o.segments ?? []) {
      const a = s.z0 !== undefined ? tileToWorld(s.x0, s.y0, s.z0 * HEIGHT_PX) : gp(s.x0, s.y0);
      const b = s.z1 !== undefined ? tileToWorld(s.x1, s.y1, s.z1 * HEIGHT_PX) : gp(s.x1, s.y1);
      const thin = s.color !== undefined;
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: thin ? 6 : 9, color: 0x000000, alpha: 0.3, cap: 'round' });
      g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({ width: thin ? 3 : 6, color: s.color ?? (s.ok ? 0xffffff : 0xff4d4d), alpha: 0.85, cap: 'round' });
    }
    for (const ar of o.arrows ?? []) {
      const geo = pieceGeom(ar.piece);
      const A = gp(ar.x + geo.a[0], ar.y + geo.a[1]);
      const B = gp(ar.x + geo.b[0], ar.y + geo.b[1]);
      const head = (from: { x: number; y: number }, to: { x: number; y: number }) => {
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const L = Math.hypot(dx, dy) || 1;
        const ux = dx / L;
        const uy = dy / L;
        const tx = from.x + dx * 0.78;
        const ty = from.y + dy * 0.78;
        const s = 6;
        g.poly([tx + ux * s, ty + uy * s, tx - ux * s - uy * s * 0.8, ty - uy * s + ux * s * 0.8, tx - ux * s + uy * s * 0.8, ty - uy * s - ux * s * 0.8]).fill({
          color: 0x5dff9a,
          alpha: 0.95,
        });
      };
      g.moveTo(A.x, A.y).lineTo(B.x, B.y).stroke({ width: 3, color: 0x0c3a20, alpha: 0.7, cap: 'round' });
      if (ar.dir !== 'back') head(A, B);
      if (ar.dir !== 'fwd') head(B, A);
    }
    if (o.hover) {
      g.poly(diamond(o.hover.x, o.hover.y)).stroke({ width: Math.max(1, 1.8 / z), color: o.hoverColor, alpha: 0.95 });
    }
  }

  // ------------------------------------------------------------ câmera

  get screen() {
    return this.app.screen;
  }

  screenToWorld(sx: number, sy: number) {
    const z = this.cam.zoom;
    return { x: (sx - this.root.x) / z, y: (sy - this.root.y) / z };
  }

  /**
   * Tela -> ponto do mapa, considerando o relevo: anda pelo raio de visão de cima para baixo
   * (da frente para trás) e para no primeiro ponto em que o terreno alcança o raio.
   */
  screenToTile(sx: number, sy: number) {
    const p = this.screenToWorld(sx, sy);
    const w = this.world;
    const top = w.maxHeight + 1;
    let prev = worldToTile(p.x, p.y + top * HEIGHT_PX);
    for (let h = top; h >= 0; h -= 0.125) {
      const t = worldToTile(p.x, p.y + h * HEIGHT_PX);
      if (w.inside(Math.floor(t.x), Math.floor(t.y)) && w.surfaceZ(t.x, t.y) >= h) return t;
      prev = t;
    }
    return prev;
  }

  applyCamera() {
    const { width, height } = this.app.screen;
    const z = this.cam.zoom;
    this.root.scale.set(z);
    this.root.position.set(Math.round(width / 2 - this.cam.x * z), Math.round(height / 2 - this.cam.y * z));

    if (z !== this.lastZoom) {
      this.lastZoom = z;
      const inv = 1 / z;
      const s = Math.min(inv, 2.2);
      const townVis = z > 0.18;
      const townAlpha = Math.max(0, Math.min(1, (z - 0.18) / 0.12));
      for (const l of this.townLabels) {
        l.scale.set(s);
        l.visible = townVis;
        l.alpha = townAlpha;
      }
      const stVis = z > 0.34;
      const stAlpha = Math.max(0, Math.min(1, (z - 0.34) / 0.14));
      for (const l of this.stationLabels.values()) {
        l.scale.set(s * 0.9);
        l.visible = stVis;
        l.alpha = stAlpha;
      }
    }

    // culling dos chunks de chão
    const vx0 = -this.root.x / z - 64;
    const vy0 = -this.root.y / z - 64;
    const vx1 = vx0 + width / z + 128;
    const vy1 = vy0 + height / z + 128;
    const cps = this.chunksPerSide;
    for (let cy = 0; cy < cps; cy++) {
      for (let cx = 0; cx < cps; cx++) {
        const x0 = cx * CHUNK;
        const y0 = cy * CHUNK;
        const x1 = x0 + CHUNK;
        const y1 = y0 + CHUNK;
        const minX = (x0 - y1) * HALF_W;
        const maxX = (x1 - y0) * HALF_W;
        const minY = (x0 + y0) * HALF_H - (this.world.maxHeight + 1) * HEIGHT_PX;
        const maxY = (x1 + y1) * HALF_H;
        const vis = maxX >= vx0 && minX <= vx1 && maxY >= vy0 && minY <= vy1;
        const c = this.chunks[cy * cps + cx];
        if (c.visible !== vis) c.visible = vis;
      }
    }
  }

  /** Cantos da tela em coordenadas de tile (para o minimapa). */
  viewCorners(): [number, number][] {
    const { width, height } = this.app.screen;
    return [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ].map(([sx, sy]) => {
      const t = this.screenToTile(sx, sy);
      return [t.x, t.y] as [number, number];
    });
  }
}
