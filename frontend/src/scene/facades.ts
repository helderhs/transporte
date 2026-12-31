import * as THREE from 'three';
import { patchShader } from './wind';

/**
 * Fachadas. Cada textura é uma folha de peças do tamanho de um andar (4 × 2): embaixo as do térreo (porta, vitrine), em cima as
 * janelas. O shader monta a parede com elas, na medida certa em qualquer prédio, e sorteia por prédio e por janela qual usar e quais
 * acendem à noite. O alfa diz o que é cada ponto: 1 = parede (recebe a cor do prédio), 0,5 = moldura, porta, toldo (cor própria),
 * 0 = vidro (reflete o céu e acende).
 */
export type FacadeKind = 'house' | 'houseBrick' | 'apt' | 'aptBrick' | 'office' | 'factory';

/** pontos por peça e o tamanho dela no jogo (altura de um andar) */
const S = 192;
const COLS = 4;
const ROWS = 2;
const FLOOR = 0.225;

const WALL = '#ffffff';
const SOLID = '#808080';
const GLASS = '#000000';

function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const canvas = () => {
  const c = document.createElement('canvas');
  c.width = S * COLS;
  c.height = S * ROWS;
  return c.getContext('2d', { willReadFrequently: true })!;
};

/** Uma folha em desenho: a cor e, ao lado, do que é cada ponto. */
class Sheet {
  private rgb = canvas();
  private what = canvas();
  private ox = 0;
  private oy = 0;

  /** passa a desenhar na peça `col` do térreo (`row` 0) ou dos andares (1); y para baixo, de 0 a S */
  cell(col: number, row: number) {
    this.ox = col * S;
    this.oy = (ROWS - 1 - row) * S;
    for (const c of [this.rgb, this.what]) {
      c.restore();
      c.save();
      c.beginPath();
      c.rect(this.ox, this.oy, S, S);
      c.clip();
    }
  }

  /** sem `what`, é só sombra ou luz por cima do que já está ali */
  rect(x: number, y: number, w: number, h: number, fill: string | [string, string], what?: string) {
    if (typeof fill === 'string') this.rgb.fillStyle = fill;
    else {
      const g = this.rgb.createLinearGradient(0, this.oy + y, 0, this.oy + y + h);
      g.addColorStop(0, fill[0]);
      g.addColorStop(1, fill[1]);
      this.rgb.fillStyle = g;
    }
    this.rgb.fillRect(this.ox + x, this.oy + y, w, h);
    if (!what) return;
    this.what.fillStyle = what;
    this.what.fillRect(this.ox + x, this.oy + y, w, h);
  }

  texture() {
    const W = S * COLS;
    const H = S * ROWS;
    const rgb = this.rgb.getImageData(0, 0, W, H).data;
    const what = this.what.getImageData(0, 0, W, H).data;
    const out = new Uint8Array(W * H * 4);
    // a textura começa por baixo
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const from = ((H - 1 - y) * W + x) * 4;
        const to = (y * W + x) * 4;
        out[to] = rgb[from];
        out[to + 1] = rgb[from + 1];
        out[to + 2] = rgb[from + 2];
        out[to + 3] = what[from];
      }
    }
    const t = new THREE.DataTexture(out, W, H);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  }
}

function plaster(s: Sheet, r: () => number, base = '#f8f5ef') {
  s.rect(0, 0, S, S, base, WALL);
  for (let k = 0; k < 90; k++) s.rect(r() * S, r() * S, 6 + r() * 26, 4 + r() * 12, r() < 0.5 ? 'rgba(80,70,60,0.022)' : 'rgba(255,255,255,0.05)');
}

/** Tijolo aparente: fiadas desencontradas, que emendam de uma peça para a outra. */
function bricks(s: Sheet, r: () => number) {
  s.rect(0, 0, S, S, '#dcd2c6', WALL);
  const high = S / 16;
  const long = S / 8;
  for (let q = 0; q < 16; q++) {
    for (let k = -1; k < 8; k++) {
      const v = 226 + r() * 29;
      s.rect(k * long + (q % 2) * (long / 2) + 1, q * high + 1, long - 2, high - 2, `rgb(${v},${v - 6},${v - 12})`);
      // a última da fiada desencontrada continua na peça vizinha
    }
    if (q % 2) s.rect(S - long / 2 + 1, q * high + 1, long / 2, high - 2, '#eee7de');
  }
}

/** Pedra em blocos grandes. */
function ashlar(s: Sheet, r: () => number) {
  s.rect(0, 0, S, S, '#f3efe8', WALL);
  for (let q = 0; q < 6; q++) {
    for (let k = 0; k < 3; k++) s.rect((k - (q % 2) / 2) * (S / 3), q * (S / 6), S / 3, S / 6, `rgba(70,62,54,${r() * 0.06})`);
    s.rect(0, q * (S / 6), S, 1.5, 'rgba(60,54,48,0.16)');
  }
}

interface PaneOptions {
  frame?: string;
  /** folhas de vidro na largura e na altura */
  across?: number;
  down?: number;
  /** cortina: dos lados, ou descida até esta fração do vidro */
  curtain?: 'sides' | number;
  sill?: string | null;
  border?: number;
}

/** Janela ou vitrine: vão escuro, moldura, vidro, cortina e peitoril. */
function pane(s: Sheet, x: number, y: number, w: number, h: number, { frame = '#f3efe6', across = 2, down = 2, curtain, sill = '#e9e3d6', border = 5 }: PaneOptions = {}) {
  s.rect(x - 4, y - 4, w + 8, h + 8, 'rgba(40,32,26,0.34)');
  s.rect(x, y, w, h, frame, SOLID);
  const gap = 3.5;
  const gw = (w - border * 2 - gap * (across - 1)) / across;
  const gh = (h - border * 2 - gap * (down - 1)) / down;
  const glass = (fill: string, x0: number, y0: number, x1: number, y1: number) => {
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < down; j++) {
        const px = x + border + i * (gw + gap);
        const py = y + border + j * (gh + gap);
        const [a, b, c, d] = [Math.max(px, x0), Math.max(py, y0), Math.min(px + gw, x1), Math.min(py + gh, y1)];
        if (c > a && d > b) s.rect(a, b, c - a, d - b, fill, GLASS);
      }
    }
  };
  // o alto do vidro fica na sombra do vão; embaixo ele devolve o céu
  const bands = 8;
  for (let k = 0; k < bands; k++) {
    const t = k / (bands - 1);
    glass(`rgb(${44 + t * 48},${66 + t * 58},${86 + t * 62})`, x, y + (h * k) / bands, x + w, y + (h * (k + 1)) / bands + 0.5);
  }
  if (curtain === 'sides') {
    glass('#d9cfb9', x, y, x + w * 0.24, y + h);
    glass('#d9cfb9', x + w * 0.76, y, x + w, y + h);
  } else if (curtain) glass('#ddd4c0', x, y, x + w, y + h * curtain);
  s.rect(x + border, y + border, w - border * 2, 6, 'rgba(10,14,20,0.42)');
  if (sill) {
    s.rect(x - 7, y + h, w + 14, 8, sill, SOLID);
    s.rect(x - 7, y + h + 8, w + 14, 7, 'rgba(40,32,26,0.26)');
  }
}

/** Venezianas abertas dos dois lados do vão. */
function shutters(s: Sheet, x: number, y: number, w: number, h: number, color: string, wide = 23) {
  for (const at of [x - wide - 1, x + w + 1]) {
    s.rect(at - 2, y - 2, wide + 4, h + 6, 'rgba(40,32,26,0.28)');
    s.rect(at, y - 1, wide, h + 2, color, SOLID);
    for (let k = 0; k < 11; k++) s.rect(at + 3.5, y + 5 + (k * (h - 10)) / 11, wide - 7, 2, 'rgba(0,0,0,0.24)');
  }
}

/** Toldo listrado, com a sombra dele. */
function awning(s: Sheet, x: number, y: number, w: number, h: number, color: string) {
  s.rect(x, y + h, w, 15, 'rgba(20,16,14,0.4)');
  const n = Math.round(w / 15);
  for (let k = 0; k < n; k++) s.rect(x + (k * w) / n, y, w / n + 0.5, h, k % 2 ? '#f4eee0' : color, SOLID);
  s.rect(x, y, w, h, ['rgba(255,255,255,0.18)', 'rgba(0,0,0,0.2)']);
}

function door(s: Sheet, x: number, y: number, w: number, color: string, glazed = false) {
  const h = S - y;
  s.rect(x - 7, y - 7, w + 14, h + 7, '#ede7da', SOLID);
  s.rect(x, y, w, h, color, SOLID);
  s.rect(x, y, w, 5, 'rgba(0,0,0,0.35)');
  if (glazed) for (const k of [0, 1]) s.rect(x + 6 + (k * (w - 4)) / 2, y + 10, w / 2 - 10, h - 34, ['#38546c', '#7c9db4'], GLASS);
  else {
    s.rect(x + 7, y + 9, w - 14, h * 0.26, ['#3a566d', '#7596ae'], GLASS);
    for (const k of [0.45, 0.72]) s.rect(x + 8, y + h * k, w - 16, h * 0.2, 'rgba(0,0,0,0.2)');
  }
  s.rect(x + w - 9, y + h * 0.52, 4, 8, '#e3c069', SOLID);
}

function paint(kind: FacadeKind) {
  const s = new Sheet();
  const r = random(kind.length * 977 + kind.charCodeAt(0) * 31 + 5);
  const brick = kind.endsWith('Brick') || kind === 'factory';
  const each = (row: number, draw: ((col: number) => void)[]) =>
    draw.forEach((d, col) => {
      s.cell(col, row);
      if (kind === 'office') ashlar(s, r);
      else if (brick) bricks(s, r);
      else plaster(s, r);
      d(col);
    });

  if (kind === 'house' || kind === 'houseBrick') {
    const [x, y, w, h] = [62, 46, 68, 82];
    const lintel = () => brick && s.rect(x - 12, y - 18, w + 24, 14, '#d9cdb9', SOLID);
    const green = brick ? '#3d5548' : '#4d6b5e';
    each(1, [
      () => (lintel(), shutters(s, x, y, w, h, green), pane(s, x, y, w, h)),
      () => (lintel(), shutters(s, x, y, w, h, green), pane(s, x, y, w, h, { curtain: 'sides' })),
      () => {
        lintel();
        pane(s, x - 8, y, w + 16, h, { across: 3, curtain: 0.4 });
        // floreira
        s.rect(x - 14, y + h + 2, w + 28, 13, '#8a5a3c', SOLID);
        for (let k = 0; k < 15; k++) s.rect(x - 13 + k * 6.6, y + h - 7 + (k % 3) * 2, 7, 9, ['#5c8a45', '#c9493c', '#6c9a50', '#e2b64a'][k % 4], SOLID);
      },
      () => (lintel(), pane(s, x - 8, y, w + 16, h, { across: 3, curtain: 'sides' })),
    ]);
    each(0, [
      () => {
        door(s, 70, 62, 52, brick ? '#5a3524' : '#6d3f2a');
        // alpendre e degrau
        s.rect(50, 42, 92, 13, brick ? '#59483d' : '#8a4a36', SOLID);
        s.rect(50, 55, 92, 12, 'rgba(20,16,14,0.34)');
        s.rect(56, S - 9, 80, 9, '#c9c2b4', SOLID);
      },
      () => {
        pane(s, 16, 66, 160, 92, { across: 4, down: 1, frame: '#54392a', border: 7 });
        awning(s, 8, 40, 176, 30, '#b4483a');
      },
      () => {
        pane(s, 16, 66, 160, 92, { across: 3, down: 1, frame: '#2f4a44', border: 7 });
        awning(s, 8, 40, 176, 30, '#3f7a5c');
      },
      () => {
        // garagem
        s.rect(20, 62, 152, 130, '#ede7da', SOLID);
        s.rect(28, 70, 136, 122, '#8f7a62', SOLID);
        for (let k = 0; k < 6; k++) s.rect(28, 70 + k * 20.4, 136, 3, 'rgba(0,0,0,0.28)');
        s.rect(28, 70, 136, 8, 'rgba(0,0,0,0.3)');
      },
    ]);
  } else if (kind === 'apt' || kind === 'aptBrick') {
    const [x, y, w, h] = [58, 42, 76, 92];
    const band = () => {
      s.rect(0, S - 9, S, 9, '#e6dfd0', SOLID);
      s.rect(0, 0, S, 8, 'rgba(40,32,26,0.2)');
    };
    const balcony = () => {
      s.rect(34, S - 30, 124, 11, '#d8d1c3', SOLID);
      s.rect(34, S - 19, 124, 9, 'rgba(30,24,20,0.36)');
      s.rect(34, S - 76, 124, 4, '#38424c', SOLID);
      for (let k = 0; k < 16; k++) s.rect(35 + k * 8, S - 74, 2.6, 44, '#38424c', SOLID);
    };
    each(1, [
      () => (band(), pane(s, x, y, w, h)),
      () => (band(), pane(s, x, y, w, h, { curtain: 0.5 })),
      () => (band(), pane(s, x - 6, y - 4, w + 12, 124, { across: 2, down: 1, sill: null }), balcony()),
      () => (band(), pane(s, x - 6, y - 4, w + 12, 124, { across: 2, down: 1, sill: null, curtain: 'sides' }), balcony()),
    ]);
    const shop = (color: string, frame: string) => () => {
      s.rect(0, 0, S, 12, '#e6dfd0', SOLID);
      pane(s, 12, 58, 168, 104, { across: 3, down: 1, frame, border: 7, sill: null });
      s.rect(12, 160, 168, 20, frame, SOLID);
      awning(s, 6, 34, 180, 30, color);
    };
    each(0, [
      () => {
        s.rect(0, 0, S, 12, '#e6dfd0', SOLID);
        door(s, 62, 60, 68, '#4a3225', true);
        s.rect(40, 36, 112, 15, '#4a5560', SOLID);
        s.rect(40, 51, 112, 13, 'rgba(20,16,14,0.36)');
      },
      shop('#b4483a', '#3b4148'),
      shop('#35648a', '#5a3b29'),
      () => (s.rect(0, 0, S, 12, '#e6dfd0', SOLID), pane(s, 44, 56, 104, 80, { across: 3 })),
    ]);
  } else if (kind === 'office') {
    // pilastras de alto a baixo e o peitoril escuro entre um andar e outro
    const piers = () => {
      s.rect(0, 0, 17, S, 'rgba(255,255,255,0.4)');
      s.rect(S - 17, 0, 17, S, 'rgba(255,255,255,0.4)');
      s.rect(17, 0, 7, S, 'rgba(40,34,30,0.26)');
    };
    const level = (curtain?: PaneOptions['curtain']) => () => {
      piers();
      s.rect(24, 142, 144, 50, '#8d949a', SOLID);
      for (const at of [24, 72, 120]) s.rect(at + 6, 150, 36, 32, 'rgba(20,26,34,0.24)');
      pane(s, 24, 22, 144, 120, { across: 3, down: 2, frame: '#59646e', curtain, sill: null });
    };
    each(1, [level(), level(0.3), level(0.16), level('sides')]);
    const lobby = (doors: boolean) => () => {
      piers();
      pane(s, 22, 40, 148, 144, { across: doors ? 4 : 3, down: 1, frame: '#3c4650', border: 7, sill: null });
      s.rect(12, 24, 168, doors ? 20 : 12, doors ? '#b78f4a' : '#59646e', SOLID);
      s.rect(22, 44, 148, 12, 'rgba(10,14,20,0.4)');
    };
    each(0, [lobby(true), lobby(false), lobby(false), lobby(false)]);
  } else {
    // galpão: pilares de tijolo, vidraça de caixilho de ferro e a cinta de concreto
    const frame = () => {
      for (const at of [0, S - 15]) s.rect(at, 0, 15, S, 'rgba(255,244,230,0.24)');
      s.rect(15, 0, 6, S, 'rgba(40,26,20,0.34)');
      s.rect(0, 0, S, 10, '#cfc6b6', SOLID);
      s.rect(0, 10, S, 7, 'rgba(40,26,20,0.34)');
    };
    const works = (curtain?: number) => () => {
      frame();
      pane(s, 36, 36, 120, 116, { across: 4, down: 4, frame: '#46535b', border: 5, curtain, sill: '#d6cdbd' });
    };
    each(1, [works(), works(), works(0.25), works()]);
    each(0, [
      () => {
        frame();
        s.rect(38, 46, 116, 146, '#cfc6b6', SOLID);
        s.rect(46, 54, 100, 138, '#4f6157', SOLID);
        for (let k = 0; k < 6; k++) s.rect(46 + k * 17, 54, 2.5, 138, 'rgba(0,0,0,0.3)');
        s.rect(94, 54, 4, 138, 'rgba(0,0,0,0.5)');
        s.rect(46, 54, 100, 9, 'rgba(0,0,0,0.36)');
      },
      works(),
      works(0.25),
      works(),
    ]);
  }
  return s.texture();
}

const KINDS: FacadeKind[] = ['house', 'houseBrick', 'apt', 'aptBrick', 'office', 'factory'];

export const paintFacades = () => Object.fromEntries(KINDS.map((k) => [k, paint(k)])) as Record<FacadeKind, THREE.DataTexture>;

/** Largura de uma peça, chance de loja no térreo da frente (−1: galpão, porta só se ficar bem no meio) e dos outros lados, e de janela acesa. */
const PLAN: Record<FacadeKind, [number, number, number, number]> = {
  house: [0.24, 0.5, 0, 0.42],
  houseBrick: [0.24, 0.5, 0, 0.42],
  apt: [0.2, 0.62, 0.3, 0.36],
  aptBrick: [0.2, 0.62, 0.3, 0.36],
  office: [0.2, 1, 1, 0.4],
  factory: [0.25, -1, 0, 0.3],
};

/** Onde fica a porta da frente numa parede de `wide`, contado do meio dela (a mesma conta do shader). */
export function doorOffset(kind: FacadeKind, wide: number) {
  const cols = Math.max(1, Math.floor(wide / PLAN[kind][0] + 0.5));
  return ((Math.floor(cols / 2) + 0.5) / cols - 0.5) * wide;
}

/** O ponto da peça em medidas do jogo, a partir do meio dela, para os shaders que pintam caixas de qualquer tamanho. */
export const BOX_VARYINGS = 'varying vec3 vBox;\nvarying vec3 vBoxSize;\nvarying vec3 vBoxN;\nvarying vec2 vBoxAt;';
export function measuresBox(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${BOX_VARYINGS}`).replace(
    '#include <begin_vertex>',
    /* glsl */ `#include <begin_vertex>
    #ifdef USE_INSTANCING
      vBoxSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vBoxAt = instanceMatrix[3].xz;
    #else
      vBoxSize = vec3(1.0);
      vBoxAt = vec2(0.0);
    #endif
    vBox = position * vBoxSize;
    vBoxN = normal;`,
  );
}
export const HASH_GLSL = /* glsl */ `
  float finishHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.11369, 0.13787));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }`;

/** Material de parede: uma caixa vira prédio, com a frente (porta e lojas) em +z. */
export function facadeMaterial(kind: FacadeKind, map: THREE.Texture) {
  const mat = new THREE.MeshStandardMaterial({ map, emissive: 0xffc980, emissiveIntensity: 0.02, roughness: 0.86 });
  const uPlan = { value: new THREE.Vector4(...PLAN[kind]) };
  patchShader(mat, 'facade', (shader) => {
    shader.uniforms.uPlan = uPlan;
    measuresBox(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BOX_VARYINGS}\nuniform vec4 uPlan;\n${HASH_GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        bool side = abs(vBoxN.x) > 0.5;
        float wide = side ? vBoxSize.z : vBoxSize.x;
        float along = (side ? -vBox.z * sign(vBoxN.x) : vBox.x * sign(vBoxN.z)) + wide * 0.5;
        float above = vBox.y + vBoxSize.y * 0.5;
        float cols = max(1.0, floor(wide / uPlan.x + 0.5));
        float rows = max(1.0, floor(vBoxSize.y / ${FLOOR} + 0.25));
        float tall = min(vBoxSize.y / rows, ${FLOOR} * 1.15);
        vec2 spot = vec2(along / wide * cols, above / tall);
        vec2 sheet = vec2(${1 / COLS}, ${1 / ROWS});
        vec2 dx = dFdx(spot) * sheet;
        vec2 dy = dFdy(spot) * sheet;
        vec2 cell = vec2(clamp(floor(spot.x), 0.0, cols - 1.0), floor(spot.y));
        vec2 f = spot - cell;
        vec2 home = floor(vBoxAt);
        float face = side ? (vBoxN.x > 0.0 ? 1.0 : 3.0) : (vBoxN.z > 0.0 ? 0.0 : 2.0);
        // acima do último andar, só parede
        if (cell.y >= rows) {
          f.y = 0.055 + fract((above - rows * tall) / (tall * 0.1)) * 0.1;
          cell.y = rows - 1.0;
        }
        float luck = finishHash(vec3(cell + home * 1.7, face * 7.3 + 1.0));
        float style = step(0.5, finishHash(vec3(home, 5.0)));
        float pick = style * 2.0 + step(0.5, luck);
        float level = 1.0;
        float glow = uPlan.w;
        if (cell.y < 0.5) {
          bool front = face < 0.5;
          float shop = step(finishHash(vec3(home, 9.0 + face)), front ? uPlan.y : uPlan.z) * step(0.62, wide);
          if (front && cell.x == floor(cols * 0.5) && (uPlan.y > 0.0 || mod(cols, 2.0) > 0.5)) {
            pick = 0.0;
            level = 0.0;
          } else if (shop > 0.5) {
            pick = 1.0 + style;
            level = 0.0;
            glow = 0.85;
          }
        }
        vec4 skin = textureGrad(map, (vec2(pick, level) + clamp(f, 0.004, 0.996)) * sheet, dx, dy);
        if (abs(vBoxN.y) > 0.5) skin = vec4(0.8, 0.8, 0.8, 1.0);
        float bare = clamp(skin.a * 2.0 - 1.0, 0.0, 1.0);
        float glass = clamp(1.0 - skin.a * 2.0, 0.0, 1.0);
        // de longe cada ponto da tela cobre várias janelas: vale a média, senão a cidade pisca à noite
        float many = smoothstep(0.3, 0.9, max(length(dx / sheet), length(dy / sheet)));
        float lit = mix(step(finishHash(vec3(cell * 3.1 + home, face + 21.0)), glow) * (0.55 + luck * 0.6), uPlan.w * 0.85, many);
        // rodapé de pedra, e o escurinho no pé da parede e embaixo do beiral
        float plinth = bare * step(above, 0.026) * step(0.2, vBoxSize.y) * (1.0 - many);
        // (o lado mais comprido é o da cumeeira: na empena, que fica nos outros dois, não há beiral)
        bool gable = side ? vBoxSize.x > vBoxSize.z * 1.002 : vBoxSize.z > vBoxSize.x * 1.002;
        float shade = mix(0.64, 1.0, smoothstep(0.0, 0.11, above));
        if (!gable) shade *= mix(0.68, 1.0, smoothstep(0.0, 0.075, vBoxSize.y - above));`,
      )
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(mix(skin.rgb, skin.rgb * vColor, bare), vec3(0.42, 0.4, 0.37), plinth) * shade;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.16, glass);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= glass * lit;');
  });
  return mat;
}
