import * as THREE from 'three';
import { paintFacades } from './facades';
import { paintFinish } from './roofs';
import { paintSigns } from './signs';

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  // na CPU: o Chrome às vezes perde o desenho de um canvas acelerado antes de ele virar textura, e a parede fica preta
  return [c, c.getContext('2d', { willReadFrequently: true })!];
}

function wrapTex(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, srgb = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface ProceduralTextures {
  terrainDetail: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  stoneMap: THREE.CanvasTexture;
  stoneBump: THREE.CanvasTexture;
  asphaltMap: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  roadAtlas: THREE.CanvasTexture;
  skirtMap: THREE.CanvasTexture;
  facades: THREE.Texture;
  /** telha, chapa e manchas (`roofs.ts`) */
  finish: THREE.Texture;
  /** hotel, cinema, relógio e propaganda (`signs.ts`) */
  signs: THREE.Texture;
  fieldMap: THREE.CanvasTexture;
  fieldBump: THREE.CanvasTexture;
  ballastMap: THREE.CanvasTexture;
  lampGlow: THREE.CanvasTexture;
  dispose: () => void;
}

/** Textura tileável de micro-variação do terreno (tira o aspecto "plástico/massinha"). */
function buildTerrainTextures() {
  const S = 256;
  const r = makeRng(101);
  const [dc, dx] = makeCanvas(S, S);
  const [bc, bx] = makeCanvas(S, S);

  dx.fillStyle = '#ececec';
  dx.fillRect(0, 0, S, S);
  bx.fillStyle = '#808080';
  bx.fillRect(0, 0, S, S);

  // manchas suaves orgânicas com contraste real (tira o aspecto liso de "feltro")
  for (let i = 0; i < 180; i++) {
    const x = r() * S;
    const y = r() * S;
    const rad = 10 + r() * 28;
    const shade = r() < 0.5 ? 196 : 254;
    const bShade = r() < 0.5 ? 92 : 170;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const g = dx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        g.addColorStop(0, `rgba(${shade},${shade},${shade},0.22)`);
        g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
        dx.fillStyle = g;
        dx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);

        const bg = bx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        bg.addColorStop(0, `rgba(${bShade},${bShade},${bShade},0.26)`);
        bg.addColorStop(1, `rgba(${bShade},${bShade},${bShade},0)`);
        bx.fillStyle = bg;
        bx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }

  // micro-grânulos de relva/solo
  for (let i = 0; i < 5500; i++) {
    const x = r() * S;
    const y = r() * S;
    const v = 200 + Math.floor(r() * 55);
    dx.fillStyle = `rgba(${v},${v},${v},0.42)`;
    dx.fillRect(x, y, 2, 2);
    const bv = 82 + Math.floor(r() * 96);
    bx.fillStyle = `rgba(${bv},${bv},${bv},0.42)`;
    bx.fillRect(x, y, 2, 2);
  }

  return {
    map: wrapTex(dc, 22, 22, true),
    bump: wrapTex(bc, 22, 22, false),
  };
}

/** Alvenaria de pedra calcária para túneis, fundações e pilares de ponte. */
function buildStoneTextures() {
  const S = 128;
  const r = makeRng(202);
  const [c, ctx] = makeCanvas(S, S);
  const [b, bctx] = makeCanvas(S, S);

  ctx.fillStyle = '#b9b0a1';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#404040';
  bctx.fillRect(0, 0, S, S);

  const rows = 6;
  const rh = S / rows;
  for (let row = 0; row < rows; row++) {
    const cols = 4;
    const cw = S / cols;
    const off = row % 2 === 0 ? 0 : cw * 0.5;
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + off;
      const y = row * rh;
      const lum = 165 + Math.floor((r() - 0.5) * 34);
      ctx.fillStyle = `rgb(${lum + 8},${lum + 2},${lum - 9})`;
      ctx.fillRect(x + 2, y + 2, cw - 3, rh - 3);
      bctx.fillStyle = `rgb(${155 + Math.floor(r() * 55)},${155 + Math.floor(r() * 55)},${155 + Math.floor(r() * 55)})`;
      bctx.fillRect(x + 2, y + 2, cw - 3, rh - 3);
    }
  }
  // sujeira / argamassa sutil
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(60,55,48,0.08)' : 'rgba(255,250,240,0.08)';
    ctx.fillRect(r() * S, r() * S, 2, 2);
  }
  return { map: wrapTex(c, 1, 1, true), bump: wrapTex(b, 1, 1, false) };
}

/** Asfalto grafite suave com granulação sutil. */
function buildAsphaltTextures() {
  const S = 128;
  const r = makeRng(303);
  const [c, ctx] = makeCanvas(S, S);
  const [b, bctx] = makeCanvas(S, S);

  ctx.fillStyle = '#535a65';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);

  for (let i = 0; i < 3600; i++) {
    const x = r() * S;
    const y = r() * S;
    const v = 70 + Math.floor(r() * 38);
    ctx.fillStyle = `rgba(${v},${v + 4},${v + 10},0.42)`;
    ctx.fillRect(x, y, 1.5, 1.5);
    const bv = 95 + Math.floor(r() * 70);
    bctx.fillStyle = `rgba(${bv},${bv},${bv},0.4)`;
    bctx.fillRect(x, y, 1.5, 1.5);
  }
  return { map: wrapTex(c, 2, 2, true), bump: wrapTex(b, 2, 2, false) };
}

// ---- estradas: tudo numa textura só, em colunas (a pista inteira sai em um desenho por bloco)
const ROAD_W = 1280;
const ROAD_H = 512;
/** gordura em volta de cada coluna, para as cores não vazarem de longe */
const GUT = 8;
const px = (x0: number, w: number) => ({ x0, w });
const ROAD_PX = {
  country: px(GUT, 246),
  town: px(246 + GUT * 3, 246),
  plain: px(246 * 2 + GUT * 5, 256),
  zebra: px(246 * 2 + 256 + GUT * 7, 246),
  walk: px(246 * 3 + 256 + GUT * 9, 100),
  gravel: px(246 * 3 + 356 + GUT * 11, 64),
};
/** Intervalo de U de cada coluna. V = distância ao longo da via, em tiles. */
export const ROAD_COLS = Object.fromEntries(
  Object.entries(ROAD_PX).map(([k, c]) => [k, [c.x0 / ROAD_W, (c.x0 + c.w) / ROAD_W] as const]),
) as Record<keyof typeof ROAD_PX, readonly [number, number]>;

function buildRoadAtlas() {
  const r = makeRng(404);
  const [c, ctx] = makeCanvas(ROAD_W, ROAD_H);
  const rect = (x: number, y: number, w: number, h: number, style: string | CanvasGradient) => {
    ctx.fillStyle = style;
    ctx.fillRect(x, y, w, h);
  };
  /** granulado; os pontos perto do fim repetem no começo (a textura emenda ao longo da via) */
  const grain = (x0: number, w: number, n: number, lo: number, hi: number, alpha: number, size: number, warm = 0) => {
    for (let k = 0; k < n; k++) {
      const v = lo + r() * (hi - lo);
      const x = x0 + r() * w;
      const y = r() * ROAD_H;
      const s = size * (0.6 + r() * 0.8);
      ctx.fillStyle = `rgba(${v + warm},${v + warm * 0.5},${v - warm * 0.5},${alpha})`;
      ctx.fillRect(x, y, s, s);
      if (y + s > ROAD_H) ctx.fillRect(x, y - ROAD_H, s, s);
    }
  };

  // asfalto
  const asphaltEnd = ROAD_PX.zebra.x0 + ROAD_PX.zebra.w + GUT;
  rect(0, 0, asphaltEnd, ROAD_H, '#4d5157');
  grain(0, asphaltEnd, 30000, 58, 112, 0.34, 2.4);

  for (const k of ['country', 'town'] as const) {
    const { x0, w } = ROAD_PX[k];
    const at = (o: number) => x0 + (0.5 + o / 0.44) * w;
    // trilhas dos pneus: duas por faixa, um pouco mais escuras
    for (const lane of [-0.11, 0.11])
      for (const wheel of [-0.052, 0.052]) {
        const m = at(lane + wheel);
        const g = ctx.createLinearGradient(m - 20, 0, m + 20, 0);
        g.addColorStop(0, 'rgba(30,32,36,0)');
        g.addColorStop(0.5, 'rgba(30,32,36,0.2)');
        g.addColorStop(1, 'rgba(30,32,36,0)');
        rect(m - 20, 0, 40, ROAD_H, g);
      }
    // faixa central amarela: dois traços por tile
    for (const y of [0.12, 0.62]) rect(at(0) - 4.5, y * ROAD_H, 9, 0.26 * ROAD_H, '#e3b341');
    for (const s of [-1, 1]) {
      if (k === 'country') rect(at(s * 0.198) - 3.5, 0, 7, ROAD_H, '#dedbd2');
      else {
        // sarjeta
        const e = at(s * 0.22);
        rect(s < 0 ? e - GUT : e - 12, 0, GUT + 12, ROAD_H, 'rgba(178,174,164,0.55)');
      }
    }
  }
  // faixa de pedestres: barras no sentido da pista
  {
    const { x0, w } = ROAD_PX.zebra;
    const bars = 6;
    const span = w * (0.34 / 0.44);
    const step = span / (bars - 0.45);
    for (let k = 0; k < bars; k++) rect(x0 + (w - span) / 2 + k * step, 0, step * 0.55, ROAD_H, '#e2dfd6');
  }
  // desgaste da pintura
  grain(0, asphaltEnd, 9000, 70, 105, 0.3, 2.2);

  // calçada: meio-fio claro + placas de concreto
  {
    const { x0, w } = ROAD_PX.walk;
    rect(x0 - GUT, 0, w + GUT * 2, ROAD_H, '#b7b0a3');
    grain(x0 - GUT, w + GUT * 2, 5200, 150, 205, 0.3, 2.2, 6);
    const plates = 8;
    for (let k = 0; k < plates; k++) {
      if (r() < 0.5) rect(x0 + 18, (k * ROAD_H) / plates, w - 18 + GUT, ROAD_H / plates, `rgba(${r() < 0.5 ? '255,250,238' : '70,64,56'},0.09)`);
      rect(x0 + 18, (k * ROAD_H) / plates, w - 18 + GUT, 3, 'rgba(92,86,76,0.5)');
    }
    rect(x0 - GUT, 0, GUT + 16, ROAD_H, '#d8d3c6');
    rect(x0 + 16, 0, 3, ROAD_H, 'rgba(92,86,76,0.55)');
  }
  // acostamento: cascalho junto ao asfalto, terra com capim na beira
  {
    const { x0, w } = ROAD_PX.gravel;
    const g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
    g.addColorStop(0, '#80796b');
    g.addColorStop(0.45, '#857a5c');
    g.addColorStop(1, '#66793c');
    rect(x0 - GUT, 0, w + GUT * 2, ROAD_H, g);
    grain(x0 - GUT, w + GUT * 2, 4200, 84, 168, 0.4, 2.6, 12);
  }
  const map = wrapTex(c, 1, 1, true);
  map.anisotropy = 8;
  return map;
}

/** Estratos geológicos para a base do diorama. */
function buildSkirtTexture() {
  const [c, ctx] = makeCanvas(256, 128);
  const r = makeRng(404);
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, '#4f8245');
  grad.addColorStop(0.11, '#58894c');
  grad.addColorStop(0.14, '#7d6044');
  grad.addColorStop(0.45, '#604935');
  grad.addColorStop(0.68, '#4a3d34');
  grad.addColorStop(1.0, '#2a2726');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);

  // veios horizontais de sedimento
  for (let i = 0; i < 18; i++) {
    const y = 18 + r() * 100;
    ctx.fillStyle = r() < 0.5 ? 'rgba(20,16,14,0.16)' : 'rgba(180,150,120,0.09)';
    ctx.fillRect(0, y, 256, 2 + r() * 4);
  }
  // pedrinhas
  for (let i = 0; i < 160; i++) {
    const x = r() * 256;
    const y = 20 + r() * 102;
    ctx.fillStyle = r() < 0.5 ? 'rgba(195,180,160,0.16)' : 'rgba(25,22,20,0.22)';
    ctx.fillRect(x, y, 2 + r() * 4, 1.5 + r() * 2.5);
  }
  return wrapTex(c, 16, 1, true);
}

/** Fileiras / sulcos agrícolas (deixa as plantações lindas de perto e de longe). */
function buildFieldTextures() {
  const S = 128;
  const r = makeRng(909);
  const [c, ctx] = makeCanvas(S, S);
  const [b, bctx] = makeCanvas(S, S);
  ctx.fillStyle = '#dadada';
  ctx.fillRect(0, 0, S, S);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, S, S);
  const rows = 8;
  const rh = S / rows;
  for (let i = 0; i < rows; i++) {
    const y = i * rh;
    const g = ctx.createLinearGradient(0, y, 0, y + rh);
    g.addColorStop(0.0, '#b5b5b5');
    g.addColorStop(0.28, '#f8f8f8');
    g.addColorStop(0.55, '#e8e8e8');
    g.addColorStop(0.88, '#9e9e9e');
    g.addColorStop(1.0, '#b5b5b5');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, S, rh);

    const bg = bctx.createLinearGradient(0, y, 0, y + rh);
    bg.addColorStop(0.0, '#404040');
    bg.addColorStop(0.42, '#dcdcdc');
    bg.addColorStop(0.86, '#303030');
    bg.addColorStop(1.0, '#404040');
    bctx.fillStyle = bg;
    bctx.fillRect(0, y, S, rh);
  }
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,245,0.22)' : 'rgba(60,55,40,0.16)';
    ctx.fillRect(r() * S, r() * S, 2, 1.5);
  }
  return { map: wrapTex(c, 1, 1, true), bump: wrapTex(b, 1, 1, false) };
}

/** Brita granulada natural (granito cinza-quente com contraste de sombra entre pedrinhas). */
function buildBallastTexture() {
  const S = 128;
  const r = makeRng(1111);
  const [c, ctx] = makeCanvas(S, S);
  ctx.fillStyle = '#6f6a62';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 3600; i++) {
    const shade = r();
    const v = shade < 0.25 ? 64 + Math.floor(r() * 34) : shade < 0.8 ? 98 + Math.floor(r() * 44) : 140 + Math.floor(r() * 36);
    const warm = Math.floor((r() - 0.35) * 14);
    ctx.fillStyle = `rgb(${v + warm},${v + Math.floor(warm * 0.4)},${v - Math.floor(warm * 0.5)})`;
    const sz = 1.4 + r() * 2.1;
    ctx.fillRect(r() * S, r() * S, sz, sz);
  }
  return wrapTex(c, 2, 1, true);
}

/** Halo radial suave de luz quente para postes de rua e estações à noite. */
function buildLampGlowTexture() {
  const S = 64;
  const [c, ctx] = makeCanvas(S, S);
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0.0, 'rgba(255, 224, 152, 0.85)');
  g.addColorStop(0.35, 'rgba(255, 200, 112, 0.34)');
  g.addColorStop(1.0, 'rgba(255, 190, 96, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(): ProceduralTextures {
  const terrain = buildTerrainTextures();
  const stone = buildStoneTextures();
  const asphalt = buildAsphaltTextures();
  const roadAtlas = buildRoadAtlas();
  const skirtMap = buildSkirtTexture();
  const facades = paintFacades();
  const finish = paintFinish();
  const signs = paintSigns();
  const field = buildFieldTextures();
  const ballastMap = buildBallastTexture();
  const lampGlow = buildLampGlowTexture();

  const all: THREE.Texture[] = [
    terrain.map, terrain.bump,
    stone.map, stone.bump,
    asphalt.map, asphalt.bump,
    roadAtlas,
    skirtMap,
    facades,
    finish,
    signs,
    field.map, field.bump,
    ballastMap,
    lampGlow,
  ];

  return {
    terrainDetail: terrain.map,
    terrainBump: terrain.bump,
    stoneMap: stone.map,
    stoneBump: stone.bump,
    asphaltMap: asphalt.map,
    asphaltBump: asphalt.bump,
    roadAtlas,
    skirtMap,
    facades,
    finish,
    signs,
    fieldMap: field.map,
    fieldBump: field.bump,
    ballastMap,
    lampGlow,
    dispose: () => {
      for (const t of all) t.dispose();
    },
  };
}
