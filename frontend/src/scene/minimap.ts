import { hash2 } from '@engine/core/rng';
import { mix, rgb, shade } from '@engine/core/color';
import type { CargoId } from '@engine/economy/cargo';
import { bit, PIECE_EDGES, TRACK_X, TRACK_Y } from '@engine/rail/track';
import { INDUSTRY } from '@engine/world/industry';
import { EDGE_DX, EDGE_DY, Obj, SE, SW, Terrain, type Town } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { hexColor } from '../format';
import type { TileBounds } from './dispose';
import { LEVEL_COLORS } from './relief';

/**
 * O mapa visto de cima, usado pelo minimapa e pelo mapa grande. O chão é uma imagem pronta (`paintMinimap`, refeita só onde
 * mudou); ruas e trilhos são linhas (`mapWays`), para ficarem nítidos em qualquer zoom; `drawMap` junta tudo num quadro.
 */

/** Pixels por tile na imagem do chão. */
export const MINIMAP_PX = 2;

const CROP_COLORS = [0x94754c, 0xd6bb69, 0x74a854, 0xa3b863];
const SHALLOW = 0x4d97bb;
const DEEP = 0x235d88;
/** tiles até a água ficar com a cor de fundo */
const SHELF = 9;

/** distância de cada tile de água até a terra (0 = terra) */
const shores = new WeakMap<World, Uint8Array>();

/** Refaz as distâncias em `b` (ou no mapa todo); as de fora dela têm de estar certas e servem de partida. */
function shoreDistance(w: World, old?: Uint8Array, b: TileBounds = { x0: 0, y0: 0, x1: w.size - 1, y1: w.size - 1 }) {
  const N = w.size;
  const dist = old ?? new Uint8Array(N * N);
  const rings: number[][] = Array.from({ length: SHELF + 1 }, () => []);
  for (let y = Math.max(0, b.y0 - 1); y <= Math.min(N - 1, b.y1 + 1); y++) {
    for (let x = Math.max(0, b.x0 - 1); x <= Math.min(N - 1, b.x1 + 1); x++) {
      const i = y * N + x;
      if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) dist[i] = w.terrain[i] === Terrain.Water ? SHELF : 0;
      rings[dist[i]].push(i);
    }
  }
  for (let d = 1; d < SHELF; d++) {
    for (const i of rings[d - 1]) {
      const x = i % N;
      const y = (i / N) | 0;
      for (let e = 0; e < 4; e++) {
        const nx = x + EDGE_DX[e];
        const ny = y + EDGE_DY[e];
        if (nx < 0 || ny < 0 || nx >= N || ny >= N || dist[ny * N + nx] <= d) continue;
        dist[ny * N + nx] = d;
        rings[d].push(ny * N + nx);
      }
    }
  }
  return dist;
}

function shoreMoved(w: World, shore: Uint8Array, b: TileBounds) {
  for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if ((shore[y * w.size + x] > 0) !== w.isWater(x, y)) return true;
  return false;
}

function groundColor(w: World, x: number, y: number): number {
  const i = w.idx(x, y);
  const o = w.obj[i];
  if (o === Obj.House) return hash2(x, y, 3) < 0.5 ? 0xb8674f : 0xcbb59b;
  if (o === Obj.Industry) return INDUSTRY[w.industries[w.industryAt[i]]?.kind ?? 'factory'].map;
  switch (w.terrain[i]) {
    case Terrain.Field:
      return CROP_COLORS[w.crop[i] & 3];
    case Terrain.Dirt:
      return 0x9e8666;
    case Terrain.Paved:
      return 0xc9c3b6;
  }
  if (o === Obj.Trees) return hash2(x, y, 5) < 0.5 ? 0x3f7544 : 0x47804b;
  return w.terrain[i] === Terrain.Rough ? 0x86a05a : 0x76a95b;
}

/** Pinta o chão visto de cima (sem rotação). Com `area`, refaz só aquele retângulo; `heights` = uma cor por altura. */
export function paintMinimap(w: World, canvas: HTMLCanvasElement, heights: boolean, area?: TileBounds) {
  const N = w.size;
  const S = MINIMAP_PX;
  if (canvas.width !== N * S) {
    canvas.width = N * S;
    canvas.height = N * S;
    area = undefined;
  }
  let shore = shores.get(w);
  if (!shore) shores.set(w, (shore = shoreDistance(w)));
  // aterro ou canal: a água em volta também muda de cor, conforme a terra ficou mais perto ou mais longe
  else if (area && shoreMoved(w, shore, area)) {
    area = { x0: Math.max(0, area.x0 - SHELF), y0: Math.max(0, area.y0 - SHELF), x1: Math.min(N - 1, area.x1 + SHELF), y1: Math.min(N - 1, area.y1 + SHELF) };
    shoreDistance(w, shore, area);
  }
  const x0 = Math.max(0, (area?.x0 ?? 0) - 1);
  const y0 = Math.max(0, (area?.y0 ?? 0) - 1);
  const x1 = Math.min(N - 1, (area?.x1 ?? N - 1) + 1);
  const y1 = Math.min(N - 1, (area?.y1 ?? N - 1) + 1);
  const ctx = canvas.getContext('2d')!;
  const wpx = (x1 - x0 + 1) * S;
  const img = ctx.createImageData(wpx, (y1 - y0 + 1) * S);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = w.idx(x, y);
      let c: number;
      if (w.terrain[i] === Terrain.Water) {
        c = mix(SHALLOW, DEEP, Math.sqrt((shore[i] - 1) / (SHELF - 1)));
      } else {
        // relevo: mais claro no alto e nas encostas viradas para o noroeste
        const [hN, hE, hS, hW] = w.terrainCorners(x, y);
        const slope = (hS - hN) * 0.1 + (hE - hW) * 0.05;
        const base = w.tileBase(x, y);
        if (heights) c = shade(w.isFlat(x, y) ? LEVEL_COLORS[base] : mix(LEVEL_COLORS[base], LEVEL_COLORS[base + 1], 0.5), 1 + slope);
        else c = shade(groundColor(w, x, y), Math.max(0.7, Math.min(1.3, 0.88 + base * 0.035 + slope)));
      }
      const [r, g, b] = rgb(c);
      for (let py = 0; py < S; py++) {
        for (let px = 0; px < S; px++) {
          const k = (((y - y0) * S + py) * wpx + (x - x0) * S + px) * 4;
          img.data[k] = r;
          img.data[k + 1] = g;
          img.data[k + 2] = b;
          img.data[k + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(img, x0 * S, y0 * S);
}

/** Ruas e trilhos como linhas, em coordenadas de tile. */
export interface MapWays {
  roads: Path2D;
  /** um traçado por companhia, com a cor dela */
  rails: { color: string; path: Path2D }[];
}

export function mapWays(w: World): MapWays {
  const N = w.size;
  const roads = new Path2D();
  const rails = new Map<number, Path2D>();
  const line = (p: Path2D, x0: number, y0: number, x1: number, y1: number) => {
    p.moveTo(x0, y0);
    p.lineTo(x1, y1);
  };
  const railOf = (owner: number) => {
    let p = rails.get(owner);
    if (!p) rails.set(owner, (p = new Path2D()));
    return p;
  };
  // cada reta vira um traço só; `along` percorre x (linhas) e depois y (colunas)
  for (const along of [true, false]) {
    const straight = bit(along ? TRACK_X : TRACK_Y);
    for (let a = 0; a < N; a++) {
      let road = -1;
      let rail = -1;
      let owner = 0;
      for (let b = 0; b <= N; b++) {
        const i = b < N ? (along ? a * N + b : b * N + a) : -1;
        const on = i >= 0 && w.road[i] !== 0 && w.roadLink(along ? b : a, along ? a : b, along ? SE : SW, true);
        if (on && road < 0) road = b;
        else if (!on && road >= 0) {
          if (along) line(roads, road + 0.5, a + 0.5, b + 0.5, a + 0.5);
          else line(roads, a + 0.5, road + 0.5, a + 0.5, b + 0.5);
          road = -1;
        }
        const own = i >= 0 && w.track[i] & straight ? w.railOwner[i] : 0;
        if (own === owner) continue;
        if (owner) {
          if (along) line(railOf(owner), rail, a + 0.5, b, a + 0.5);
          else line(railOf(owner), a + 0.5, rail, a + 0.5, b);
        }
        owner = own;
        rail = b;
      }
    }
  }
  const diagonals = ~(bit(TRACK_X) | bit(TRACK_Y));
  for (let i = 0; i < N * N; i++) {
    if (!(w.track[i] & diagonals)) continue;
    const x = i % N;
    const y = (i / N) | 0;
    for (let p = 0; p < 6; p++) {
      if (p === TRACK_X || p === TRACK_Y || !(w.track[i] & bit(p))) continue;
      const [a, b] = PIECE_EDGES[p].map((e) => [x + 0.5 + EDGE_DX[e] / 2, y + 0.5 + EDGE_DY[e] / 2]);
      line(railOf(w.railOwner[i]), a[0], a[1], b[0], b[1]);
    }
  }
  for (const s of [...w.tunnels, ...w.bridges]) {
    if (s.removed) continue;
    const road = 'kind' in s && s.kind === 'road';
    line(road ? roads : railOf(w.railOwner[w.idx(s.x0, s.y0)]), s.x0 + 0.5, s.y0 + 0.5, s.x1 + 0.5, s.y1 + 0.5);
  }
  return { roads, rails: [...rails].map(([owner, path]) => ({ color: hexColor(w.companies.find((c) => c.id === owner)?.color ?? 0x9aa0a6), path })) };
}

/** Algo do mapa que tem nome e pode ser clicado. */
export interface MapSpot {
  kind: 'town' | 'station' | 'industry' | 'vehicle';
  /** número do lugar, ou a chave do veículo */
  id: number | string;
}

/** O que os mapas precisam para desenhar um quadro (coordenadas em tiles). */
export interface MapData {
  base: HTMLCanvasElement;
  /** muda sempre que `base` é repintada */
  painted: number;
  ways: MapWays;
  size: number;
  /** alvo da câmera */
  x: number;
  y: number;
  /** giro que deixa a frente da câmera para cima */
  yaw: number;
  /** contorno da área visível: perto à esquerda, perto à direita, longe à direita, longe à esquerda */
  frustum: [number, number][];
  /** a vista vai até o horizonte (o contorno foi cortado) */
  horizon: boolean;
  /** o que está com a janela aberta */
  open: MapSpot | null;
  /** escolhendo o destino de uma ordem: só as estações respondem ao mouse */
  picking: boolean;
  vehicles: { key: string; x: number; y: number; dx: number; dy: number; train: boolean; alert: boolean }[];
  towns: readonly Town[];
  industries: { id: number; name: string; x: number; y: number; color: string; makes: readonly CargoId[]; takes: readonly CargoId[] }[];
  stations: { id: number; name: string; x: number; y: number; rail: boolean }[];
}

/** De onde o mapa é visto: tile no meio, giro e pixels por tile, num quadro de w × h. */
export interface MapCamera {
  cx: number;
  cy: number;
  yaw: number;
  scale: number;
  w: number;
  h: number;
}

export type MapLayer = 'towns' | 'stations' | 'industries' | 'vehicles';

export interface MapOptions {
  layers: Record<MapLayer, boolean>;
  /** destaca de onde esta carga sai e para onde vai; o resto apaga */
  cargo: CargoId | null;
  cargoColor: string;
  /** a cidade produz / compra a carga destacada */
  townMakes: boolean;
  townTakes: boolean;
  hover: MapSpot | null;
  /** canto de baixo reservado para os botões */
  corner: [w: number, h: number];
  now: number;
}

export function toMap(c: MapCamera, x: number, y: number): [number, number] {
  const dx = (x - c.cx) * c.scale;
  const dy = (y - c.cy) * c.scale;
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  return [c.w / 2 + dx * cos - dy * sin, c.h / 2 + dx * sin + dy * cos];
}

export function toTile(c: MapCamera, px: number, py: number): [number, number] {
  const mx = (px - c.w / 2) / c.scale;
  const my = (py - c.h / 2) / c.scale;
  const cos = Math.cos(c.yaw);
  const sin = Math.sin(c.yaw);
  return [c.cx + mx * cos + my * sin, c.cy + my * cos - mx * sin];
}

/** Lugar clicável do último quadro: retângulo em pixels e o ponto dele. */
export interface MapHit {
  spot: MapSpot;
  x: number;
  y: number;
  box: [x0: number, y0: number, x1: number, y1: number];
}

export function hitAt(hits: readonly MapHit[], px: number, py: number): MapHit | null {
  let best: MapHit | null = null;
  let bd = Infinity;
  for (const h of hits) {
    const [x0, y0, x1, y1] = h.box;
    if (px < x0 || py < y0 || px > x1 || py > y1) continue;
    // veículo e estação passam na frente do lugar que está atrás deles
    const d = Math.hypot(h.x - px, h.y - py) - (h.spot.kind === 'vehicle' ? 6 : h.spot.kind === 'station' ? 3 : 0);
    if (d < bd) {
      bd = d;
      best = h;
    }
  }
  return best;
}

export const sameSpot = (a: MapSpot | null, b: MapSpot | null) => a?.kind === b?.kind && a?.id === b?.id;

const INK = 'rgba(9,15,22,0.9)';
const OUTSIDE = '#141c23';
const FONT = 'Barlow, "Segoe UI", system-ui, sans-serif';
export const MAP_COLORS = { rail: '#6cb2ff', road: '#f0a43a', train: '#ffd257', roadVehicle: '#fff2c4', alert: '#ff5d52' };

/**
 * O chão e as vias são o que mais custa num quadro do mapa (todas as ruas, traço por traço). Com a vista parada eles saem daqui, já
 * prontos; enquanto ela anda, são desenhados direto.
 */
export class MapGround {
  private ready = document.createElement('canvas');
  private last: unknown[] = [];
  private kept = false;

  draw(ctx: CanvasRenderingContext2D, dpr: number, v: MapData, c: MapCamera, far: boolean) {
    const now = [c.cx, c.cy, c.yaw, c.scale, c.w, c.h, dpr, v.painted, v.ways];
    const still = now.every((x, k) => x === this.last[k]);
    this.last = now;
    if (!still) {
      this.kept = false;
      return drawGround(ctx, dpr, v, c, far);
    }
    const { ready } = this;
    if (!this.kept) {
      this.kept = true;
      ready.width = ctx.canvas.width;
      ready.height = ctx.canvas.height;
      drawGround(ready.getContext('2d')!, dpr, v, c, far);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(ready, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

/** Chão e vias, em coordenadas de tile. */
function drawGround(ctx: CanvasRenderingContext2D, dpr: number, v: MapData, c: MapCamera, far: boolean) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = OUTSIDE;
  ctx.fillRect(0, 0, c.w, c.h);
  ctx.save();
  ctx.translate(c.w / 2, c.h / 2);
  ctx.rotate(c.yaw);
  ctx.scale(c.scale, c.scale);
  ctx.translate(-c.cx, -c.cy);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(v.base, 0, 0, v.size, v.size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const stroke = (p: Path2D, color: string, px: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = px / c.scale;
    ctx.stroke(p);
  };
  const road = Math.max(0.8, c.scale * 0.5);
  if (!far) stroke(v.ways.roads, 'rgba(60,54,46,0.55)', road + 1.2);
  stroke(v.ways.roads, far ? 'rgba(240,233,218,0.72)' : '#efe8d8', road);
  const rail = Math.max(1.7, c.scale * 0.42);
  for (const r of v.ways.rails) stroke(r.path, '#14100d', rail + (far ? 1.8 : 2.2));
  for (const r of v.ways.rails) stroke(r.path, r.color, rail);
  ctx.restore();
}

export function drawMap(ctx: CanvasRenderingContext2D, dpr: number, v: MapData, c: MapCamera, o: MapOptions, ground: MapGround): MapHit[] {
  const hits: MapHit[] = [];
  const inside = (x: number, y: number, m = 6) => x > -m && y > -m && x < c.w + m && y < c.h + m;
  const hit = (kind: MapSpot['kind'], id: MapSpot['id'], x: number, y: number, r: number) => hits.push({ spot: { kind, id }, x, y, box: [x - r, y - r, x + r, y + r] });
  /** de longe só cabe o essencial */
  const far = c.scale < 0.62;

  ground.draw(ctx, dpr, v, c, far);
  drawView(ctx, v, c);

  const dim = (on: boolean) => {
    ctx.globalAlpha = o.cargo && !on ? 0.22 : 1;
  };
  /** `rank` maior escolhe o lugar primeiro */
  const labels: { text: string; x: number; y: number; color: string; size: number; spot: MapSpot; ox: number; oy: number; rank: number; faint?: boolean }[] = [];

  // indústrias: a cor é a da carga que sai dela (ou que ela recebe)
  if (o.layers.industries) {
    const r = far ? 2 : Math.min(5, 3 + c.scale * 0.6);
    for (const i of v.industries) {
      const [px, py] = toMap(c, i.x, i.y);
      if (!inside(px, py)) continue;
      const makes = !!o.cargo && i.makes.includes(o.cargo);
      const takes = !!o.cargo && i.takes.includes(o.cargo);
      const on = makes || takes;
      // onde os passageiros trabalham: são muitas, então ficam menores e sem nome de longe, para as cidades se verem
      const crew = takes && o.cargo === 'pax';
      dim(on);
      if (takes) ring(ctx, px, py, crew ? 3.2 : 6, o.cargoColor, crew ? 0.55 : 1);
      else diamond(ctx, px, py, makes ? 6.5 : r, makes ? o.cargoColor : i.color, makes ? '#fff' : far ? null : INK);
      // de longe são só pontinhos: apontar para um deles seria sorte
      if (on || (!o.cargo && !far)) hit('industry', i.id, px, py, Math.max(r, on ? 6 : 0) + 3);
      if (crew ? c.scale > 3 : on || (!o.cargo && c.scale > 3)) labels.push({ text: i.name, x: px, y: py - 9, color: on ? '#fff' : '#f3dcc8', size: 12, ox: px, oy: py, spot: { kind: 'industry', id: i.id }, rank: on && !crew ? 3 : 0 });
    }
  }
  ctx.globalAlpha = 1;

  if (o.layers.stations) {
    const r = far ? 2.2 : 3.2;
    for (const s of v.stations) {
      const [px, py] = toMap(c, s.x, s.y);
      if (!inside(px, py)) continue;
      ctx.fillStyle = '#fff';
      ctx.fillRect(px - r - 1, py - r - 1, r * 2 + 2, r * 2 + 2);
      ctx.fillStyle = s.rail ? '#1c5fa3' : '#b36a08';
      ctx.fillRect(px - r, py - r, r * 2, r * 2);
      hit('station', s.id, px, py, r + 4);
      if (c.scale > 2.2) labels.push({ text: s.name, x: px, y: py - 9, color: s.rail ? '#b9dcff' : '#ffd9a0', size: 12, ox: px, oy: py, spot: { kind: 'station', id: s.id }, rank: 1 });
    }
  }

  if (o.layers.towns) {
    const on = !o.cargo || o.townMakes || o.townTakes;
    // as maiores primeiro: elas ficam com o lugar do nome
    for (const t of [...v.towns].sort((a, b) => b.population - a.population)) {
      const [px, py] = toMap(c, t.x + 0.5, t.y + 0.5);
      if (!inside(px, py, 40)) continue;
      const r = Math.min(5.5, 1.6 + Math.sqrt(t.population) / 24) * (far ? 0.75 : 1);
      dim(on);
      if (o.cargo && on) ring(ctx, px, py, r + 3, o.cargoColor);
      dot(ctx, px, py, r, '#fff', INK, 1.4);
      hit('town', t.id, px, py, r + 4);
      labels.push({ text: t.name, x: px, y: py - r - 5, color: '#fff', size: far ? 11.5 : 12 + Math.min(3, t.population / 1500), ox: px, oy: py, spot: { kind: 'town', id: t.id }, rank: 2, faint: !on });
    }
    ctx.globalAlpha = 1;
  }

  // nomes: quem encostaria em outro, ou nos botões, fica de fora
  labels.sort((a, b) => b.rank - a.rank);
  const taken: MapHit['box'][] = [[c.w - o.corner[0], c.h - o.corner[1], c.w, c.h]];
  const gap = far ? 5 : 2;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  for (const l of labels) {
    if (l.y < 10 || l.y > c.h - 2 || l.ox < 0 || l.ox > c.w) continue;
    ctx.font = `600 ${l.size}px ${FONT}`;
    const half = ctx.measureText(l.text).width / 2 + 2;
    const x = Math.max(half + 2, Math.min(c.w - half - 2, l.x));
    const box: MapHit['box'] = [x - half, l.y - l.size + 1, x + half, l.y + 4];
    if (taken.some((b) => box[0] < b[2] + gap && box[2] > b[0] - gap && box[1] < b[3] + gap && box[3] > b[1] - gap)) continue;
    taken.push(box);
    hits.push({ spot: l.spot, x: l.ox, y: l.oy, box });
    ctx.globalAlpha = l.faint ? 0.6 : 1;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,14,22,0.82)';
    ctx.strokeText(l.text, x, l.y);
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, x, l.y);
  }
  ctx.globalAlpha = 1;

  if (o.layers.vehicles) {
    for (const m of v.vehicles) {
      const [px, py] = toMap(c, m.x, m.y);
      if (!inside(px, py)) continue;
      const r = m.train ? 3.6 : 2.6;
      if (m.alert) {
        // problema: um anel que se abre, para o olho achar
        const t = (o.now / 1300) % 1;
        ctx.globalAlpha = 1 - t;
        ctx.beginPath();
        ctx.arc(px, py, r + t * 9, 0, Math.PI * 2);
        ctx.strokeStyle = MAP_COLORS.alert;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      const color = m.alert ? MAP_COLORS.alert : m.train ? MAP_COLORS.train : MAP_COLORS.roadVehicle;
      if (far) dot(ctx, px, py, r, color, INK, 1.2);
      else arrow(ctx, px, py, Math.atan2(m.dy, m.dx) + c.yaw, r * 1.55, color);
      hit('vehicle', m.key, px, py, r + 4);
    }
  }

  // o que está aberto numa janela e o que está sob o mouse
  for (const [spot, color] of [[v.open, '#ffc233'], [o.hover, '#fff']] as const) {
    const h = spot && hits.find((q) => sameSpot(q.spot, spot));
    if (!h) continue;
    ctx.beginPath();
    ctx.arc(h.x, h.y, 9, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  return v.picking ? hits.filter((h) => h.spot.kind === 'station') : hits;
}

/** O pedaço do mapa que aparece na tela: forte perto da câmera, sumindo na direção do horizonte. */
function drawView(ctx: CanvasRenderingContext2D, v: MapData, c: MapCamera) {
  const p = v.frustum.map(([x, y]) => toMap(c, x, y));
  const mid = (a: number, b: number) => [(p[a][0] + p[b][0]) / 2, (p[a][1] + p[b][1]) / 2] as const;
  const [nx, ny] = mid(0, 1);
  const [fx, fy] = mid(2, 3);
  const fade = (near: number, away: number) => {
    const g = ctx.createLinearGradient(nx, ny, fx, fy);
    g.addColorStop(0, `rgba(255,255,255,${near})`);
    g.addColorStop(1, `rgba(255,255,255,${v.horizon ? away : near})`);
    return g;
  };
  ctx.beginPath();
  p.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = fade(0.2, 0);
  ctx.fill();
  ctx.beginPath();
  // com o horizonte à vista não há borda de longe
  for (const k of v.horizon ? [3, 0, 1, 2] : [3, 0, 1, 2, 3]) ctx.lineTo(p[k][0], p[k][1]);
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = fade(0.95, 0);
  ctx.stroke();
}

function dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, line: string, width: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = line;
  ctx.stroke();
}

function ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, thick = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(9,15,22,0.55)';
  ctx.fill();
  ctx.lineWidth = 6 * thick;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  ctx.lineWidth = 3.4 * thick;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function diamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, line: string | null) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (!line) return;
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = line;
  ctx.stroke();
}

/** Ponta de seta no rumo do veículo. */
function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, r: number, fill: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(r * 1.15, 0);
  ctx.lineTo(-r * 0.85, r * 0.8);
  ctx.lineTo(-r * 0.45, 0);
  ctx.lineTo(-r * 0.85, -r * 0.8);
  ctx.closePath();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}
