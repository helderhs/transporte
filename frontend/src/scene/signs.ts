import * as THREE from 'three';
import { BOX_VARYINGS, measuresBox } from './facades';
import { patchShader } from './wind';

/**
 * Letreiros da cidade: hotel, cinema, relógio de torre e propaganda pintada na parede. Todos numa folha só e num material só; cada
 * cópia é uma chapa fina (o desenho sai nas duas faces ±z dela) e a "cor" diz qual desenho usar e quanto ele brilha à noite.
 */

const S = 1024;

interface Sign {
  /** lugar na folha: x, y (a partir de cima), largura e altura */
  at: [number, number, number, number];
  /** brilho próprio à noite, de 0 a 1 */
  glow: number;
  draw: (c: CanvasRenderingContext2D, w: number, h: number) => void;
}

const FONT = '"Arial Black", Impact, "Arial Narrow", sans-serif';

/** Texto de uma linha, encolhido para caber em `wide`. */
function line(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, wide: number, color: string, shade?: string) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = `900 ${size}px ${FONT}`;
  const k = Math.min(1, wide / c.measureText(text).width);
  c.save();
  c.translate(x, y);
  c.scale(k, 1);
  if (shade) {
    c.fillStyle = shade;
    c.fillText(text, 5 / k, 5);
  }
  c.fillStyle = color;
  c.fillText(text, 0, 0);
  c.restore();
}

function plate(c: CanvasRenderingContext2D, w: number, h: number, back: string, edge: string, border = 10) {
  c.fillStyle = edge;
  c.fillRect(0, 0, w, h);
  c.fillStyle = back;
  c.fillRect(border, border, w - border * 2, h - border * 2);
}

/** Lâmpadas em volta da chapa. */
function bulbs(c: CanvasRenderingContext2D, w: number, h: number, color: string, step = 26) {
  c.fillStyle = color;
  const dot = (x: number, y: number) => {
    c.beginPath();
    c.arc(x, y, 5.5, 0, 7);
    c.fill();
  };
  const [nx, ny] = [Math.round((w - 24) / step), Math.round((h - 24) / step)];
  for (let k = 0; k <= nx; k++) for (const y of [12, h - 12]) dot(12 + (k * (w - 24)) / nx, y);
  for (let k = 1; k < ny; k++) for (const x of [12, w - 12]) dot(x, 12 + (k * (h - 24)) / ny);
}

/** Uma letra embaixo da outra. */
const upright = (word: string, back: string, edge: string, color: string) => (c: CanvasRenderingContext2D, w: number, h: number) => {
  plate(c, w, h, back, edge, 24);
  bulbs(c, w, h, '#fff1c4');
  const gap = (h - 70) / word.length;
  [...word].forEach((l, k) => line(c, l, w / 2, 38 + gap * (k + 0.5), Math.min(84, gap * 0.98), w - 52, color, 'rgba(0,0,0,0.35)'));
};

const banner = (text: string, back: string, edge: string, color: string) => (c: CanvasRenderingContext2D, w: number, h: number) => {
  plate(c, w, h, back, edge, 8);
  line(c, text, w / 2, h / 2 + 4, 84, w - 50, color, 'rgba(0,0,0,0.4)');
};

/** Locomotiva a vapor de perfil, em silhueta. */
function engine(c: CanvasRenderingContext2D, x: number, y: number, k: number, color: string, light: string) {
  c.save();
  c.translate(x, y);
  c.scale(k, k);
  c.fillStyle = color;
  c.fillRect(0, -44, 34, 40);
  c.fillRect(-5, -52, 44, 9);
  c.fillRect(30, -32, 74, 26);
  c.fillRect(84, -52, 12, 22);
  c.fillRect(80, -58, 20, 8);
  c.fillRect(52, -40, 14, 10);
  c.fillRect(-4, -8, 118, 8);
  c.beginPath();
  c.moveTo(108, -8);
  c.lineTo(126, 8);
  c.lineTo(104, 8);
  c.fill();
  for (const [wx, r] of [[14, 12], [42, 12], [70, 12], [94, 8]]) {
    c.beginPath();
    c.arc(wx, 14 - r, r, 0, 7);
    c.fill();
  }
  c.fillStyle = light;
  c.fillRect(8, -36, 16, 13);
  for (const [wx, r] of [[14, 5], [42, 5], [70, 5]]) {
    c.beginPath();
    c.arc(wx, 2, r, 0, 7);
    c.fill();
  }
  for (const [px, py, r] of [[84, -70, 9], [70, -80, 13], [48, -88, 17], [20, -92, 20]]) {
    c.beginPath();
    c.arc(px, py, r, 0, 7);
    c.fill();
  }
  c.restore();
}

/** tinta velha: riscos e manchas claras por cima da propaganda */
function weather(c: CanvasRenderingContext2D, w: number, h: number) {
  let s = 77;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 260; k++) {
    c.fillStyle = r() < 0.6 ? 'rgba(236,226,206,0.13)' : 'rgba(40,30,24,0.08)';
    c.fillRect(r() * w, r() * h, 2 + r() * 22, 1 + r() * 5);
  }
}

const mural = (draw: (c: CanvasRenderingContext2D) => void) => (c: CanvasRenderingContext2D, w: number, h: number) => {
  draw(c);
  weather(c, w, h);
};

const SIGNS = {
  hotel: { at: [0, 0, 128, 512], glow: 1, draw: upright('HOTEL', '#8e2a26', '#3a1c1a', '#fff0cf') },
  cine: { at: [128, 0, 128, 512], glow: 1, draw: upright('CINE', '#1f4a63', '#c79f55', '#ffe39a') },
  hotelRoof: { at: [256, 0, 512, 128], glow: 1, draw: banner('GRANDE HOTEL', '#23303a', '#c79f55', '#ffd98a') },
  hotelRoof2: { at: [0, 768, 512, 128], glow: 1, draw: banner('HOTEL CENTRAL', '#6f2620', '#ecdcb8', '#fff0cf') },
  hotelRoof3: { at: [512, 768, 512, 128], glow: 1, draw: banner('HOTEL ESTAÇÃO', '#24493f', '#d8c7a4', '#f6ecd2') },
  marquee: {
    at: [256, 128, 512, 128],
    glow: 1,
    draw: (c, w, h) => {
      plate(c, w, h, '#f6ecd2', '#a8352c', 24);
      bulbs(c, w, h, '#fff1c4', 24);
      line(c, 'HOJE', w / 2, 45, 34, w - 70, '#a8352c');
      line(c, 'O EXPRESSO DA SERRA', w / 2, 82, 44, w - 64, '#23262b');
    },
  },
  clock: {
    at: [768, 0, 256, 256],
    glow: 0.75,
    draw: (c, w, h) => {
      plate(c, w, h, '#5a4a3a', '#d8c7a4', 14);
      c.translate(w / 2, h / 2);
      c.fillStyle = '#f8f1de';
      c.beginPath();
      c.arc(0, 0, 98, 0, 7);
      c.fill();
      c.strokeStyle = '#2b2620';
      c.lineCap = 'round';
      const hand = (turn: number, from: number, to: number, wide: number) => {
        c.lineWidth = wide;
        c.beginPath();
        c.moveTo(Math.sin(turn) * from, -Math.cos(turn) * from);
        c.lineTo(Math.sin(turn) * to, -Math.cos(turn) * to);
        c.stroke();
      };
      for (let k = 0; k < 12; k++) hand((k * Math.PI) / 6, k % 3 ? 82 : 72, 90, k % 3 ? 5 : 10);
      hand(5.3, -10, 46, 12);
      hand(0.9, -14, 70, 8);
    },
  },
  travel: {
    at: [256, 256, 512, 256],
    glow: 0.5,
    draw: (c, w, h) => {
      plate(c, w, h, '#1f4f6b', '#e9dcc0', 10);
      c.fillStyle = '#e8b04a';
      c.fillRect(10, 176, w - 20, 70);
      engine(c, 316, 154, 1.2, '#16222b', '#f4ead2');
      line(c, 'VIAJE', 150, 66, 74, 250, '#ffe9bd', 'rgba(0,0,0,0.35)');
      line(c, 'DE TREM', 150, 134, 58, 250, '#ffffff', 'rgba(0,0,0,0.35)');
      line(c, 'KARGO LINES', w / 2, 213, 46, w - 60, '#3a2418');
    },
  },
  coffee: {
    at: [0, 512, 256, 256],
    glow: 0,
    draw: mural((c) => {
      plate(c, 256, 256, '#7a2f25', '#ecdcb8', 10);
      line(c, 'CAFÉ', 128, 62, 78, 210, '#f6e6c2', 'rgba(0,0,0,0.3)');
      c.fillStyle = '#f6e6c2';
      c.fillRect(74, 132, 92, 56);
      c.beginPath();
      c.arc(120, 184, 46, 0, Math.PI);
      c.fill();
      c.strokeStyle = '#f6e6c2';
      c.lineWidth = 11;
      c.beginPath();
      c.arc(172, 160, 19, -1.5, 1.6);
      c.stroke();
      c.lineWidth = 7;
      for (const x of [96, 122, 148]) {
        c.beginPath();
        c.moveTo(x, 124);
        c.bezierCurveTo(x - 14, 114, x + 14, 108, x, 98);
        c.stroke();
      }
    }),
  },
  milk: {
    at: [256, 512, 256, 256],
    glow: 0,
    draw: mural((c) => {
      plate(c, 256, 256, '#2f6a8c', '#f2ead6', 10);
      line(c, 'LEITE', 88, 78, 54, 140, '#ffffff', 'rgba(0,0,0,0.3)');
      line(c, 'FRESCO', 88, 130, 34, 136, '#ffe39a');
      line(c, 'todo dia', 88, 176, 28, 130, '#ffffff');
      c.fillStyle = '#fbf8ee';
      c.fillRect(176, 104, 50, 120);
      c.fillRect(188, 58, 26, 50);
      c.fillStyle = '#c9493c';
      c.fillRect(185, 48, 32, 16);
      c.fillRect(176, 146, 50, 34);
    }),
  },
  cloth: {
    at: [512, 512, 256, 256],
    glow: 0,
    draw: mural((c) => {
      plate(c, 256, 256, '#d8a33f', '#3b2a1e', 9);
      line(c, 'CASA DOS', 128, 58, 36, 200, '#3b2a1e');
      line(c, 'TECIDOS', 128, 106, 58, 216, '#8e2a26', 'rgba(255,240,200,0.5)');
      ['#8e2a26', '#2f6a8c', '#3f7a5c', '#f2ead6', '#7a3f52'].forEach((f, k) => {
        c.fillStyle = f;
        c.fillRect(30 + k * 40, 150, 34, 76);
        c.fillStyle = 'rgba(0,0,0,0.2)';
        c.fillRect(56 + k * 40, 150, 8, 76);
      });
    }),
  },
  line: {
    at: [768, 512, 256, 256],
    glow: 0,
    draw: mural((c) => {
      plate(c, 256, 256, '#2f5a48', '#ecdcb8', 10);
      engine(c, 62, 150, 1.05, '#f1e4c4', '#2f5a48');
      line(c, 'KARGO LINES', 128, 200, 36, 214, '#ffd98a');
      line(c, 'leva e traz', 128, 230, 24, 180, '#f1e4c4');
    }),
  },
} satisfies Record<string, Sign>;

export type SignKind = keyof typeof SIGNS;
const KINDS = Object.keys(SIGNS) as SignKind[];
export const MURALS: SignKind[] = ['coffee', 'milk', 'cloth', 'line'];
export const HOTELS: SignKind[] = ['hotelRoof', 'hotelRoof2', 'hotelRoof3'];

/** O que vai no lugar da cor da cópia. */
export const signColor = (kind: SignKind) => new THREE.Color(KINDS.indexOf(kind), SIGNS[kind].glow, 0);

export function paintSigns() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const c = canvas.getContext('2d', { willReadFrequently: true })!;
  for (const { at, draw } of Object.values(SIGNS) as Sign[]) {
    c.save();
    c.beginPath();
    c.rect(...at);
    c.clip();
    c.translate(at[0], at[1]);
    draw(c, at[2], at[3]);
    c.restore();
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function signMaterial(map: THREE.Texture) {
  const mat = new THREE.MeshStandardMaterial({ map, emissive: 0xffffff, emissiveIntensity: 0.02, roughness: 0.7 });
  const uPlaces = { value: KINDS.map((k) => SIGNS[k].at).map(([x, y, w, h]) => new THREE.Vector4(x / S, 1 - (y + h) / S, w / S, h / S)) };
  patchShader(mat, 'sign', (shader) => {
    shader.uniforms.uPlaces = uPlaces;
    measuresBox(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BOX_VARYINGS}\nuniform vec4 uPlaces[${KINDS.length}];`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec2 on = vec2(vBox.x * sign(vBoxN.z) / vBoxSize.x, vBox.y / vBoxSize.y) + 0.5;
        vec4 place = uPlaces[int(vColor.r + 0.5)];
        vec3 art = texture2D(map, place.xy + clamp(on, 0.01, 0.99) * place.zw).rgb;
        float face = step(0.5, abs(vBoxN.z));`,
      )
      .replace('#include <color_fragment>', 'diffuseColor.rgb = mix(vec3(0.05), art, face);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= art * face * vColor.g;');
  });
  return mat;
}
