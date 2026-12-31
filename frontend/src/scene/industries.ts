import * as THREE from 'three';
import { hash2 } from '@engine/core/rng';
import { EDGE_DX, EDGE_DY } from '@engine/world/types';
import type { Spinner } from './spinners';

/** Uma cópia: posição/tamanho e, se variar, a cor. */
export interface Item {
  matrix: THREE.Matrix4;
  color?: THREE.Color;
}

export interface Chimney {
  x: number;
  y: number;
  z: number;
  size: number;
  color: number;
}

type V3 = readonly [number, number, number];
export type PutPiece = (list: Item[], x: number, y: number, z: number, sx: number, sy: number, sz: number, color: number | THREE.Color, rx?: number, ry?: number, rz?: number) => void;

/** O que `scenery.ts` empresta: as listas de peças do bloco (cada uma vira um desenho só) e o que ele já sabe fazer. */
export interface IndustryKit {
  lists: Record<'wall' | 'brick' | 'home' | 'gable' | 'ends' | 'saw' | 'flat' | 'cyl' | 'dome' | 'cooling' | 'heaps' | 'cone' | 'glow' | 'row' | 'stalk' | 'hedge' | 'rock' | 'fence', Item[]>;
  put: PutPiece;
  addTree: (fx: number, fy: number, group: number, seed: number) => void;
  chimneys: Chimney[];
  spinners: Spinner[];
  /** qual peça de indústria está neste tile ('' = nenhuma) */
  keyAt: (x: number, y: number) => string;
}

export const BARK = [0x7a5233, 0x8a5f3c, 0x6d4a30, 0x94683f];
const PLANKS = [0xdcb57c, 0xe6c48f, 0xd2a86c];
export const TREE_CONIFERS = [0x2b6254, 0x244f4d, 0x397360];
/** metal em brasa: passa de 1 para o brilho (bloom) pegar */
const GLOW = new THREE.Color(2.1, 0.5, 0.07);
/** pelagem: corpo e manchas */
const COWS = [[0xf4f0e8, 0x2b2826], [0x96603c, 0x7a4a2c], [0xeadfcf, 0xa3683f], [0xcdbfa9, 0xf0e8da]];

/** Peças que servem para mais de uma indústria: a função decide pelo nome do tile. */
const SAME: Record<string, string> = { factory_chimney: 'power_chimney', forest_cut: 'forest_trees', factory_office: 'power_hall' };

/**
 * Desenha as indústrias, um tile por vez. Dentro das peças tudo é medido a partir do meio do tile, no chão:
 * x para a direita e z para baixo no mapa (de −0,5 a 0,5) e y para cima. As chaves são as de `layout` em `world/industry.ts`.
 */
export function industryDrawer(kit: IndustryKit) {
  const { wall, brick, home, gable, ends, saw, flat, cyl, dome, cooling, heaps, cone, glow, row, stalk, hedge, rock, fence } = kit.lists;
  /** tile e chão do que está sendo desenhado */
  let x = 0;
  let y = 0;
  let ground = 0;

  const put: PutPiece = (list, px, py, pz, ...rest) => kit.put(list, x + 0.5 + px, ground + py, y + 0.5 + pz, ...rest);
  const addTree = (px: number, pz: number, group: number, seed: number) => kit.addTree(x + 0.5 + px, y + 0.5 + pz, group, seed);
  const smoke = (c: Chimney) => kit.chimneys.push({ ...c, x: x + 0.5 + c.x, y: ground + c.y, z: y + 0.5 + c.z });
  const spin = (s: Spinner) => kit.spinners.push({ ...s, x: x + 0.5 + s.x, y: ground + s.y, z: y + 0.5 + s.z });
  /** Telhado de duas águas sobre um corpo de `body` de largura (z), com a empena na cor dele. */
  const roof = (px: number, py: number, pz: number, sx: number, h: number, sz: number, color: number, long: number, body: number, walls: number) => {
    put(gable, px, py, pz, sx, h, sz, color);
    put(ends, px, py, pz, long, h * (body / sz - 0.05), body, walls);
  };
  /** Peça comprida de um ponto a outro, com o eixo `axis` da geometria virado para lá. */
  const span = (list: Item[], a: V3, b: V3, axis: V3, size: (len: number) => THREE.Vector3, color: number) => {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const scale = size(d.length());
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(...axis), d.normalize());
    const at = new THREE.Vector3(x + 0.5 + (a[0] + b[0]) / 2, ground + (a[1] + b[1]) / 2, y + 0.5 + (a[2] + b[2]) / 2);
    list.push({ matrix: new THREE.Matrix4().compose(at, q, scale), color: new THREE.Color(color) });
  };
  /** Viga fina (perna de torre, esteira, escora). */
  const beam = (list: Item[], a: V3, b: V3, w: number, h: number, color: number) => span(list, a, b, [1, 0, 0], (len) => new THREE.Vector3(len, h, w), color);
  /** Cano ou tubo de diâmetro `r`. */
  const pipe = (a: V3, b: V3, r: number, color: number) => span(cyl, a, b, [0, 1, 0], (len) => new THREE.Vector3(r, len, r), color);

  /** Tora deitada, com as pontas claras. `yaw` = rumo; `r` = raio. */
  const log = (px: number, py: number, pz: number, len: number, r: number, yaw: number, seed: number) => {
    put(cyl, px, py, pz, r * 2, len, r * 2, BARK[Math.floor(hash2(seed, 3, 701) * BARK.length)], 0, yaw, Math.PI / 2);
    put(cyl, px, py, pz, r * 1.64, len + 0.008, r * 1.64, 0xdcb581, 0, yaw, Math.PI / 2);
  };
  /** Pilha de toras em pirâmide: `n` na fileira de baixo. */
  const logStack = (px: number, py: number, pz: number, n: number, rows: number, len: number, r: number, yaw: number) => {
    for (let q = 0; q < rows; q++) {
      for (let k = 0; k < n - q; k++) {
        const off = (k - (n - q - 1) / 2) * r * 2.04;
        const slip = (hash2(q * 7 + k, n, 709) - 0.5) * 0.05;
        log(px + Math.sin(yaw) * off + Math.cos(yaw) * slip, py + r + q * r * 1.76, pz + Math.cos(yaw) * off - Math.sin(yaw) * slip, len, r, yaw, q * 11 + k + n);
      }
    }
  };
  /** Tábuas serradas empilhadas, com os sarrafos que deixam o ar passar. */
  const planks = (px: number, py: number, pz: number, len: number, wide: number, layers: number, turned: boolean) => {
    const size = (l: number, h: number, d: number): [number, number, number] => (turned ? [d, h, l] : [l, h, d]);
    for (let k = 0; k < layers; k++) {
      const yy = py + k * 0.064;
      for (const s of [-0.36, 0.36]) put(wall, px + (turned ? 0 : s * len), yy + 0.008, pz + (turned ? s * len : 0), ...size(0.03, 0.016, wide), 0x7d5c3c);
      put(wall, px, yy + 0.04, pz, ...size(len * (0.96 + hash2(k, layers, 719) * 0.04), 0.048, wide), PLANKS[k % PLANKS.length]);
    }
  };
  /** Monte a granel de largura `s`; `tall` = altura em relação à largura. */
  const mound = (px: number, pz: number, s: number, tall: number, color: number) => put(heaps, px, 0.01, pz, s, s * tall, s, color, 0, px * 9 + pz * 5);
  const coal = (px: number, pz: number, s: number, tall = 0.52) => mound(px, pz, s, tall, 0x2b2928);
  const mounds = (a: number, b: number) => {
    mound(-0.14, -0.1, 0.62, 0.5, a);
    mound(0.2, 0.2, 0.46, 0.46, b);
    // pedras que rolaram dos montes
    for (let k = 0; k < 14; k++) {
      const r = hash2(x * 11 + k, y * 7, 887);
      const s = 0.08 + r * r * 0.17;
      const [mx, mz, ms] = k % 3 ? [-0.14, -0.1, 0.36] : [0.2, 0.2, 0.27];
      const turn = k * 2.4 + r;
      const out = k < 9 ? 1 : 0.55;
      put(rock, mx + Math.cos(turn) * ms * out, 0.02 + (k < 9 ? 0 : ms * 0.42), mz + Math.sin(turn) * ms * out, s * 1.2, s * 0.85, s, k % 2 ? a : b, r * 6, r * 9);
    }
  };

  /** Cerca nos lados em que o vizinho não é do mesmo tipo. */
  const edges = (key: string, color: number) => {
    for (let e = 0; e < 4; e++) {
      if (kit.keyAt(x + EDGE_DX[e], y + EDGE_DY[e]) === key) continue;
      put(fence, EDGE_DX[e] * 0.47, 0.025, EDGE_DY[e] * 0.47, 1.03, 1, 1, color, 0, EDGE_DY[e] ? 0 : Math.PI / 2);
    }
  };
  const cow = (px: number, pz: number, yaw: number, seed: number) => {
    const [coat, spot] = COWS[Math.floor(hash2(seed, 5, 821) * COWS.length)];
    const grazing = hash2(seed, 6, 823) < 0.5;
    const part = (dx: number, py: number, dz: number, l: number, h: number, d: number, color: number) =>
      put(wall, px + dx * Math.cos(yaw) + dz * Math.sin(yaw), py + 0.025, pz - dx * Math.sin(yaw) + dz * Math.cos(yaw), l, h, d, color, 0, yaw);
    part(0, 0.07, 0, 0.1, 0.046, 0.046, coat);
    part(-0.018, 0.0715, 0, 0.036, 0.046, 0.0475, spot);
    for (const dx of [-0.038, 0.038]) for (const dz of [-0.014, 0.014]) part(dx, 0.024, dz, 0.012, 0.05, 0.012, coat);
    const head = grazing ? 0.03 : 0.092;
    part(0.054, (0.075 + head) / 2, 0, 0.022, Math.abs(0.075 - head) + 0.03, 0.026, coat);
    part(0.072, head, 0, 0.034, 0.026, 0.026, spot);
    part(0.09, head - 0.004, 0, 0.008, 0.018, 0.022, 0xe0a898);
  };
  const herd = (n: number) => {
    for (let k = 0; k < n; k++) {
      const seed = x * 37 + y * 91 + k * 7;
      cow(-0.26 + (k % 2) * 0.42 + (hash2(seed, 1, 827) - 0.5) * 0.2, -0.24 + Math.floor(k / 2) * 0.42 + (hash2(seed, 2, 829) - 0.5) * 0.2, hash2(seed, 3, 839) * Math.PI * 2, seed);
    }
  };

  /** Parede da cava, em três degraus irregulares, com pedras soltas no pé. */
  const cliff = (tones: number[]) => {
    const steps = [
      [-0.36, 0.28, 0.72],
      [-0.1, 0.27, 0.45],
      [0.15, 0.25, 0.2],
    ];
    steps.forEach(([pz, deep, h], q) => {
      for (let k = 0; k < 4; k++) {
        const r = hash2(x * 4 + k, y * 3 + q, 853);
        const r2 = hash2(x * 4 + k, y * 5 + q, 857);
        const hh = h * (0.88 + r * 0.24);
        put(wall, -0.375 + k * 0.25, hh * 0.5, pz + (r2 - 0.5) * 0.06, 0.252, hh, deep + 0.06, tones[Math.floor(r2 * tones.length)], 0, (r - 0.5) * 0.12);
      }
    });
    for (let k = 0; k < 6; k++) {
      const r = hash2(x * 7 + k, y, 859);
      const q = k % 3;
      const s = 0.14 + r * 0.16;
      put(rock, -0.42 + k * 0.168, q === 2 ? 0.03 : steps[q + 1][2] + 0.02, q === 2 ? 0.34 + r * 0.1 : steps[q + 1][0] - 0.05, s * 1.2, s * 0.8, s, tones[(k + 1) % tones.length], r * 3, r * 5);
    }
  };
  /** Escavadeira de esteiras trabalhando num monte. */
  const digger = (ore: number) => {
    const yellow = 0xe0a62f;
    for (const s of [-1, 1]) {
      put(wall, -0.12, 0.05, s * 0.095, 0.34, 0.08, 0.06, 0x33383f);
      put(wall, -0.12, 0.05, s * 0.095, 0.27, 0.045, 0.064, 0x59626c);
    }
    put(cyl, -0.12, 0.105, 0, 0.18, 0.04, 0.18, 0x33383f);
    put(wall, -0.17, 0.2, 0, 0.26, 0.16, 0.2, yellow);
    put(wall, -0.29, 0.2, 0, 0.05, 0.13, 0.19, 0x59626c);
    put(wall, -0.03, 0.24, -0.055, 0.1, 0.22, 0.09, yellow);
    put(wall, -0.02, 0.29, -0.055, 0.085, 0.08, 0.096, 0x35536f);
    beam(wall, [-0.02, 0.18, 0.05], [0.2, 0.52, 0.05], 0.045, 0.055, yellow);
    beam(wall, [0.19, 0.53, 0.05], [0.33, 0.24, 0.05], 0.035, 0.04, yellow);
    beam(wall, [0.02, 0.2, 0.05], [0.12, 0.4, 0.05], 0.016, 0.016, 0xc9d1d8);
    put(wall, 0.33, 0.2, 0.05, 0.1, 0.09, 0.11, 0x4b5662, 0, 0, 0.5);
    mound(0.32, 0.04, 0.34, 0.42, ore);
    mound(-0.26, -0.36, 0.26, 0.42, ore);
    mound(0.16, 0.38, 0.24, 0.42, ore);
  };
  /** Britador: tremonha no alto, corpo sobre pernas e as esteiras que entram e saem. */
  const crusher = (body: number, ore: number) => {
    for (const ox of [-0.18, 0.18]) for (const oz of [-0.16, 0.16]) put(wall, ox, 0.14, oz, 0.045, 0.28, 0.045, 0x4b5662);
    put(wall, 0, 0.46, 0, 0.46, 0.4, 0.42, body);
    // chapas onduladas e a faixa de janelas
    const rib = new THREE.Color(body).multiplyScalar(0.8);
    for (let k = 0; k < 6; k++) for (const s of [-1, 1]) {
      put(wall, -0.2 + k * 0.08, 0.46, s * 0.211, 0.014, 0.4, 0.008, rib);
      put(wall, s * 0.231, 0.46, -0.18 + k * 0.072, 0.008, 0.4, 0.014, rib);
    }
    for (const s of [-1, 1]) {
      put(wall, 0, 0.56, s * 0.214, 0.3, 0.06, 0.008, 0x35536f);
      put(wall, s * 0.234, 0.56, 0, 0.008, 0.06, 0.26, 0x35536f);
    }
    put(saw, 0, 0.66, 0, 0.5, 0.12, 0.46, 0x4b5662);
    put(wall, 0.02, 0.24, 0, 0.18, 0.08, 0.2, 0x4b5662);
    beam(wall, [-0.62, 0.1, 0.04], [-0.12, 0.7, 0.04], 0.11, 0.04, 0x59626c);
    put(wall, -0.38, 0.17, 0.04, 0.025, 0.34, 0.09, 0x4b5662);
    beam(wall, [0.02, 0.16, 0.06], [0.6, 0.36, 0.06], 0.1, 0.035, 0x59626c);
    put(wall, 0.4, 0.13, 0.06, 0.025, 0.26, 0.08, 0x4b5662);
    mound(0.02, 0.03, 0.2, 0.6, ore);
    mound(0.3, 0.34, 0.26, 0.45, ore);
  };
  /** Tanque cilíndrico com teto baixo e escada. */
  const tank = (px: number, pz: number, r: number, h: number, color: number, roof: number) => {
    put(cyl, px, h * 0.5, pz, r, h, r, color);
    put(dome, px, h, pz, r * 0.47, r * 0.09, r * 0.47, roof);
    put(cyl, px, h, pz, r * 0.96, 0.014, r * 0.96, roof);
    put(wall, px + r * 0.52, h * 0.5, pz, 0.014, h, 0.05, 0x59626c);
  };
  /** Bobina de aço deitada. */
  const coil = (px: number, py: number, pz: number) => {
    put(cyl, px, py, pz, 0.15, 0.15, 0.15, 0xa9b4bf, Math.PI / 2);
    put(cyl, px, py, pz, 0.06, 0.156, 0.06, 0x343c46, Math.PI / 2);
  };
  const kiln = (py: number, end: number) => {
    pipe([-0.5, py, 0], [0.5, end, 0], 0.24, 0xa9a196);
    for (const ox of [-0.3, 0.28]) put(cyl, ox, py + (end - py) * (ox + 0.5), 0, 0.29, 0.05, 0.29, 0x59626c, 0, 0, Math.PI / 2);
    put(cyl, 0, (py + end) / 2, 0, 0.32, 0.03, 0.32, 0xb9704e, 0, 0, Math.PI / 2);
  };
  const pier = (px: number, h: number) => {
    put(wall, px, h * 0.32, 0, 0.12, h * 0.64, 0.34, 0xc4bfb4);
    put(wall, px, h * 0.64, 0, 0.16, 0.03, 0.38, 0xa29c90);
  };
  /** Armazém com docas dos dois lados. */
  const dock = (body: number, top: number, door: number) => {
    put(wall, 0, 0.21, 0, 0.86, 0.42, 0.7, body);
    put(wall, 0, 0.055, 0, 0.92, 0.09, 0.84, 0x8f867a);
    roof(0, 0.42, 0, 0.94, 0.17, 0.8, top, 0.86, 0.7, body);
    for (const ox of [-0.27, 0, 0.27]) {
      for (const s of [-1, 1]) {
        put(wall, ox, 0.2, s * 0.352, 0.19, 0.22, 0.012, door);
        put(wall, ox, 0.34, s * 0.4, 0.22, 0.015, 0.12, top, s * 0.25);
      }
    }
  };
  /** Canteiro na frente do escritório: arbusto, não árvore, para não tapar a indústria. */
  const bushes = () => {
    for (const [ox, oz, s] of [[-0.36, 0.34, 0.5], [-0.2, 0.36, 0.4], [0.2, 0.36, 0.42], [0.36, 0.33, 0.52], [0.42, -0.02, 0.4]]) put(hedge, ox, 0.05, oz, s, s * 0.8, s, 0x4a874f, 0, ox * 9);
  };
  /** Escritório de dois andares. */
  const office = (body: number, trim: number) => {
    put(brick, 0, 0.23, -0.04, 0.66, 0.46, 0.5, body);
    put(flat, 0, 0.48, -0.04, 0.72, 0.045, 0.56, trim);
    put(wall, 0, 0.1, 0.216, 0.12, 0.2, 0.012, trim);
    put(wall, 0, 0.215, 0.27, 0.2, 0.014, 0.12, trim);
    put(wall, 0.16, 0.54, -0.12, 0.16, 0.08, 0.14, 0x9ca4ad);
    bushes();
  };
  /** Casinha de administração. */
  const cottage = (body: number, top: number) => {
    put(home, 0, 0.18, -0.06, 0.6, 0.36, 0.46, body);
    roof(0, 0.36, -0.06, 0.7, 0.24, 0.58, top, 0.6, 0.46, body);
    put(wall, -0.16, 0.54, -0.1, 0.07, 0.2, 0.07, 0x8c5244);
    put(wall, 0, 0.12, 0.176, 0.12, 0.22, 0.014, top);
    bushes();
  };
  /** Sacas de juta empilhadas: `n` camadas de duas. */
  const sacks = (px: number, pz: number, n: number, base = 0.012) => {
    const tone = [0xc9b083, 0xd6c096, 0xb99d6e];
    for (let q = 0; q < n; q++) {
      const turn = q % 2;
      for (const s of [-1, 1]) put(cyl, px + (turn ? 0 : s * 0.052), base + 0.028 + q * 0.05, pz + (turn ? s * 0.052 : 0), 0.056, 0.185, 0.095, tone[(q + (s > 0 ? 1 : 0)) % 3], 0, turn ? 0 : Math.PI / 2, Math.PI / 2);
    }
  };
  const caneBundle = (px: number, py: number, pz: number, len: number, yaw: number) => {
    for (let k = 0; k < 3; k++) {
      const off = (k - 1) * 0.026;
      put(cyl, px + Math.sin(yaw) * off, py + (k === 1 ? 0.014 : 0), pz + Math.cos(yaw) * off, 0.036, len * (0.92 + k * 0.04), 0.036, [0x9fb653, 0xb9c265, 0x86a548][k], 0, yaw, Math.PI / 2);
    }
    put(cyl, px, py + 0.004, pz, 0.075, 0.02, 0.075, 0x8a7355, 0, yaw, Math.PI / 2);
  };
  /** Rumo das fileiras: o mesmo em toda a plantação. */
  const alongX = () => ((x >> 3) + (y >> 3)) % 2 === 0;
  /** Fileiras de cana, com as folhas mais claras no alto. */
  const cane = (n: number) => {
    const turn = alongX();
    for (let k = 0; k < n; k++) {
      const off = (k + 0.5) / n - 0.5;
      const r = hash2((turn ? y : x) * n + k, 7, 863);
      const h = 0.27 + r * 0.06;
      const at = (list: Item[], base: number, tall: number, wide: number, color: number) => put(list, turn ? 0 : off, base, turn ? off : 0, 1, tall, wide, color, 0, turn ? 0 : Math.PI / 2);
      at(row, 0, h, 0.17, r < 0.5 ? 0x6f8f36 : 0x7c9c3e);
      at(stalk, h * 0.42, h * 0.8, 0.19, r < 0.5 ? 0x93b34a : 0xa3c056);
      at(stalk, h * 0.75, h * 0.66, 0.09, r < 0.5 ? 0xc3d27c : 0xb7cc6a);
    }
  };
  /** Pés de café em linha, com os frutos vermelhos. */
  const coffeeRows = (n: number) => {
    const turn = alongX();
    for (let k = 0; k < n; k++) {
      const off = (k + 0.5) / n - 0.5;
      const r = hash2((turn ? y : x) * n + k, 11, 877);
      put(stalk, turn ? 0 : off, 0, turn ? off : 0, 1, 0.15 + r * 0.03, 0.17, r < 0.5 ? 0x2f6a38 : 0x3a7a40, 0, turn ? 0 : Math.PI / 2);
      for (let q = 0; q < 5; q++) {
        const u = -0.44 + ((q + hash2(k * 5 + q, x + y, 881)) / 5) * 0.92;
        const side = q % 2 ? 0.045 : -0.045;
        put(wall, turn ? u : off + side, 0.07 + hash2(q, k + x, 883) * 0.05, turn ? off + side : u, 0.018, 0.018, 0.018, q % 3 ? 0xc8372c : 0xd98a2e);
      }
    }
  };

  const tiles: Record<string, (key: string) => void> = {
    coal_heap() {
      coal(-0.16, -0.1, 0.56);
      coal(0.2, 0.18, 0.42);
      coal(0.2, -0.24, 0.3);
    },
    coal_building() {
      put(brick, 0, 0.24, 0, 0.78, 0.48, 0.68, 0xa65c44);
      roof(0, 0.48, 0, 0.84, 0.26, 0.74, 0x4d545d, 0.78, 0.68, 0xa65c44);
    },
    coal_shed() {
      // galpão de triagem com a esteira que traz o carvão do pátio
      put(wall, -0.14, 0.22, -0.06, 0.58, 0.44, 0.6, 0x7c7972);
      put(saw, -0.14, 0.44, -0.06, 0.64, 0.18, 0.66, 0x525a64);
      beam(wall, [0.47, 0.07, 0.1], [0.02, 0.5, 0.1], 0.11, 0.05, 0x565049);
      put(wall, 0.24, 0.13, 0.1, 0.03, 0.26, 0.09, 0x3d4148);
      coal(0.36, 0.14, 0.26);
    },
    coal_yard() {
      // vagonetes numa linha estreita, um montinho e toras de escora
      for (const s of [-0.035, 0.035]) put(wall, 0, 0.022, -0.2 + s, 0.98, 0.012, 0.012, 0x4a4a4c);
      for (const ox of [-0.26, -0.06, 0.24]) {
        put(wall, ox, 0.075, -0.2, 0.15, 0.09, 0.11, 0x5b6068);
        put(heaps, ox, 0.11, -0.2, 0.1, 0.05, 0.075, 0x242220);
      }
      coal(-0.2, 0.2, 0.4);
      for (const [oy, oz] of [[0.045, 0.16], [0.045, 0.23], [0.045, 0.3], [0.1, 0.195], [0.1, 0.265]]) put(cyl, 0.22, oy, oz, 0.066, 0.36, 0.066, 0x9a7650, 0, 0, Math.PI / 2);
    },
    power_cooling() {
      put(cooling, 0, 0, 0, 0.95, 1.38, 0.95, 0xd9d2c6);
      smoke({ x: 0, y: 1.44, z: 0, size: 0.62, color: 0xf8fbff });
    },
    power_chimney(key) {
      const isPower = key === 'power_chimney';
      const h = isPower ? 1.85 : 1.55;
      put(cyl, 0, h * 0.5, 0, 0.18, h, 0.18, isPower ? 0xe5e0d6 : 0xa65442);
      put(wall, 0, 0.08, 0, 0.34, 0.16, 0.34, isPower ? 0xb7b1a5 : 0x8c4a3b);
      for (const top of isPower ? [0.16, 0.44] : [0.05]) put(cyl, 0, h - top, 0, 0.196, isPower ? 0.14 : 0.07, 0.196, isPower ? 0xc84336 : 0x7d4034);
      smoke({ x: 0, y: h + 0.08, z: 0, size: 0.36, color: isPower ? 0xc8ccd2 : 0x9fa3aa });
    },
    power_transformer() {
      // subestação: três transformadores e a torre da linha de transmissão
      for (const ox of [-0.3, 0, 0.3]) {
        put(wall, ox, 0.12, 0.2, 0.19, 0.2, 0.24, 0x7d8a92);
        for (const oz of [0.13, 0.27]) put(cyl, ox, 0.27, oz, 0.035, 0.11, 0.035, 0xb9704e);
      }
      for (const [ox, oz] of [[-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) beam(wall, [ox, 0, -0.22 + oz], [ox * 0.18, 1.12, -0.22 + oz * 0.18], 0.02, 0.02, 0x8b959e);
      for (const [oy, len] of [[0.74, 0.5], [0.94, 0.36]]) {
        put(wall, 0, oy, -0.22, len, 0.022, 0.03, 0x8b959e);
        for (const s of [-1, 1]) put(cyl, (s * len) / 2, oy - 0.05, -0.22, 0.024, 0.08, 0.024, 0xb9704e);
      }
    },
    power_yard() {
      // depósito de carvão da usina, com a esteira que sobe para a caldeira (no tile à esquerda)
      coal(0.06, 0.12, 0.66);
      coal(0.3, -0.26, 0.34);
      beam(wall, [0.02, 0.16, -0.16], [-0.62, 0.6, -0.16], 0.12, 0.06, 0x6a7178);
      put(wall, -0.26, 0.17, -0.16, 0.035, 0.34, 0.1, 0x4b525a);
    },
    farm_silo() {
      for (const [ox, oz] of [[-0.16, -0.12], [0.16, 0.12]]) {
        put(cyl, ox, 0.44, oz, 0.24, 0.88, 0.24, 0xc2c6cc);
        put(dome, ox, 0.88, oz, 0.115, 0.115, 0.115, 0xdce0e6);
      }
    },
    farm_house() {
      // casa da fazenda, com varanda e chaminé
      put(home, 0, 0.2, -0.04, 0.58, 0.4, 0.5, 0xf3ece0);
      roof(0, 0.4, -0.04, 0.68, 0.26, 0.62, 0x8a4a3b, 0.58, 0.5, 0xf3ece0);
      put(wall, -0.18, 0.6, 0.06, 0.08, 0.22, 0.08, 0x8c5244);
      put(wall, 0, 0.215, 0.32, 0.56, 0.022, 0.24, 0x8a4a3b, 0.16);
      for (const ox of [-0.25, 0, 0.25]) put(wall, ox, 0.1, 0.4, 0.022, 0.2, 0.022, 0xf3ece0);
      addTree(-0.4, -0.4, 0, x * 7 + y * 3);
    },
    farm_yard() {
      // fardos de feno e o cata-vento do poço
      for (const [ox, oy, oz] of [[0.12, 0.09, 0.26], [0.3, 0.09, 0.26], [0.21, 0.235, 0.26], [0.32, 0.09, 0.02]]) put(cyl, ox, oy, oz, 0.17, 0.18, 0.17, 0xdcb95a, Math.PI / 2);
      for (const [ox, oz] of [[-0.09, -0.09], [0.09, -0.09], [-0.09, 0.09], [0.09, 0.09]]) beam(wall, [-0.24 + ox, 0, -0.2 + oz], [-0.24 + ox * 0.2, 0.78, -0.2 + oz * 0.2], 0.016, 0.016, 0x8d8f90);
      spin({ kind: 'fan', x: -0.24, y: 0.82, z: -0.13, seed: x * 3 + y });
      put(wall, -0.24, 0.82, -0.23, 0.014, 0.014, 0.18, 0x8d8f90);
      put(wall, -0.24, 0.82, -0.33, 0.012, 0.1, 0.15, 0xc24a3a);
    },
    coal_tower() {
      // torre do poço: cavalete de aço com as duas polias no alto e as escoras até a casa do guincho
      const top = 1.16;
      const tz = -0.2;
      put(brick, 0, 0.19, 0.3, 0.56, 0.38, 0.36, 0x9a5642);
      roof(0, 0.38, 0.3, 0.62, 0.15, 0.42, 0x495059, 0.56, 0.36, 0x9a5642);
      for (const [ox, oz] of [[-0.19, -0.17], [0.19, -0.17], [-0.19, 0.15], [0.19, 0.15]]) beam(wall, [ox, 0, tz + oz], [ox * 0.42, top, tz + oz * 0.42], 0.035, 0.035, 0x39424d);
      for (const s of [-1, 1]) beam(wall, [s * 0.24, 0.42, 0.22], [s * 0.08, top, tz + 0.05], 0.035, 0.035, 0x39424d);
      for (const oy of [0.36, 0.72]) {
        const k = 1 - (oy / 1.16) * 0.58;
        for (const oz of [-0.17, 0.15]) put(wall, 0, oy, tz + oz * k, 0.38 * k, 0.022, 0.022, 0x4b5662);
        for (const ox of [-0.19, 0.19]) put(wall, ox * k, oy, tz, 0.022, 0.022, 0.32 * k, 0x4b5662);
      }
      put(wall, 0, top + 0.01, tz, 0.26, 0.03, 0.24, 0x39424d);
      [-1, 1].forEach((s, k) => {
        spin({ kind: 'sheave', x: s * 0.055, y: top + 0.13, z: tz, seed: (x * 5 + y) * 2 + k });
        for (const oz of [-0.03, 0.03]) put(wall, s * 0.09, top + 0.07, tz + oz, 0.012, 0.14, 0.02, 0x39424d, oz * 5);
      });
    },
    factory_hall() {
      put(brick, 0, 0.28, 0, 0.86, 0.56, 0.78, 0xb86d52);
      put(saw, 0, 0.56, 0, 0.88, 0.22, 0.8, 0x707882);
    },
    factory_store() {
      // armazém com docas
      put(wall, 0, 0.2, 0, 0.84, 0.4, 0.72, 0xc9bfae);
      put(wall, 0, 0.06, 0, 0.86, 0.1, 0.74, 0x8f867a);
      roof(0, 0.4, 0, 0.9, 0.16, 0.8, 0x59656f, 0.84, 0.72, 0xc9bfae);
      for (const ox of [-0.26, 0, 0.26]) for (const s of [-1, 1]) put(wall, ox, 0.15, s * 0.365, 0.17, 0.24, 0.012, 0x3f6d8f);
    },
    farm_barn() {
      put(wall, 0, 0.24, 0, 0.82, 0.48, 0.66, 0xb23e30);
      roof(0, 0.48, 0, 0.88, 0.28, 0.74, 0x524640, 0.82, 0.66, 0xb23e30);
      // porteiras com moldura branca nos dois lados
      for (const s of [-1, 1]) {
        put(wall, 0, 0.17, s * 0.332, 0.3, 0.31, 0.012, 0xf1ece0);
        put(wall, 0, 0.16, s * 0.336, 0.25, 0.27, 0.012, 0x7d2a21);
        put(wall, 0, 0.16, s * 0.341, 0.35, 0.02, 0.01, 0xf1ece0, 0, 0, 0.82);
      }
    },
    forest_trees(key) {
      // talhão em pé (seis pinheiros) ou já derrubado: tocos, toras no chão e uma árvore que sobrou
      const cut = key === 'forest_cut';
      for (let k = 0; k < 6; k++) {
        const px = (k % 3 - 1) * 0.32 + (hash2(x * 3 + k, y, 727) - 0.5) * 0.14;
        const pz = (k < 3 ? -0.24 : 0.24) + (hash2(x, y * 3 + k, 733) - 0.5) * 0.16;
        const seed = x * 97 + y * 57 + k * 13;
        if (!cut || k === (x + y) % 6) addTree(px, pz, hash2(seed, 1, 739) < 0.86 ? 1 : 0, seed);
        else {
          put(cyl, px, 0.035, pz, 0.085, 0.07, 0.085, BARK[k % BARK.length]);
          put(cyl, px, 0.037, pz, 0.07, 0.072, 0.07, 0xdcb581);
        }
      }
      if (cut) for (const [ox, oz, a] of [[-0.12, 0.02, 0.35], [0.2, 0.08, -0.5], [0.04, -0.06, 1.2]]) log(ox, 0.036, oz, 0.36, 0.034, a + hash2(x, y, 743), x + y + a * 10);
    },
    forest_young() {
      // replantio: mudas em fileiras
      for (let k = 0; k < 16; k++) {
        const s = 0.24 + hash2(x * 5 + k, y, 751) * 0.2;
        put(cone, (k % 4 - 1.5) * 0.24, 0.2 * s, (Math.floor(k / 4) - 1.5) * 0.24, s, s, s, TREE_CONIFERS[k % 3], 0, k);
      }
    },
    forest_camp() {
      // cabana dos lenhadores, de toras, com a chaminé de pedra e a pilha de lenha
      for (let k = 0; k < 6; k++) for (const s of [-1, 1]) log(-0.04, 0.035 + k * 0.056, -0.08 + s * 0.2, 0.62, 0.031, 0, k * 3 + s);
      for (const s of [-1, 1]) put(wall, -0.04 + s * 0.255, 0.18, -0.08, 0.05, 0.35, 0.38, 0x80583a);
      roof(-0.04, 0.35, -0.08, 0.72, 0.24, 0.58, 0x4e6b4f, 0.56, 0.4, 0x80583a);
      put(wall, -0.04, 0.13, 0.146, 0.13, 0.24, 0.02, 0x4b3524);
      put(wall, 0.15, 0.2, 0.146, 0.1, 0.09, 0.02, 0xf0c878);
      put(wall, -0.3, 0.34, -0.16, 0.1, 0.68, 0.12, 0x8d8880);
      smoke({ x: -0.3, y: 0.72, z: -0.16, size: 0.17, color: 0xdedcd6 });
      logStack(0.36, 0, 0.22, 3, 2, 0.2, 0.026, Math.PI / 2);
      put(cyl, 0.1, 0.04, 0.36, 0.1, 0.08, 0.1, 0xa87c4f);
      addTree(-0.42, 0.36, 1, x * 19 + y);
    },
    forest_logs() {
      // pátio de toras com o guindaste de madeira que carrega
      logStack(-0.16, 0, -0.2, 5, 3, 0.52, 0.042, 0);
      logStack(-0.18, 0, 0.28, 4, 2, 0.46, 0.038, 0);
      const mast: [number, number, number] = [0.32, 0.92, 0];
      beam(wall, [0.32, 0, 0], mast, 0.05, 0.05, 0x6d4a30);
      for (const [ox, oz] of [[0.1, -0.26], [0.1, 0.26], [-0.2, 0]]) beam(wall, [0.32 + ox * 1.1, 0, oz], [0.32, 0.62, 0], 0.026, 0.026, 0x7a5233);
      const tip: [number, number, number] = [-0.2, 0.82, -0.12];
      beam(wall, [0.32, 0.3, 0], tip, 0.034, 0.034, 0x8a5f3c);
      beam(wall, mast, tip, 0.01, 0.01, 0x2f343b);
      beam(wall, tip, [tip[0], 0.5, tip[2]], 0.008, 0.008, 0x2f343b);
      log(tip[0], 0.47, tip[2], 0.4, 0.036, 0.25, x + y);
    },
    sawmill_hall() {
      // galpão aberto na frente: dá para ver a serra cortando a tora
      put(wall, 0, 0.03, 0, 0.94, 0.05, 0.84, 0x9c7b52);
      put(wall, 0, 0.28, -0.38, 0.92, 0.5, 0.05, 0xb98a58);
      for (const s of [-1, 1]) put(wall, s * 0.44, 0.28, -0.17, 0.05, 0.5, 0.42, 0xa97a4c);
      for (const ox of [-0.44, 0, 0.44]) put(wall, ox, 0.28, 0.37, 0.045, 0.5, 0.045, 0x6d4a30);
      put(wall, 0, 0.52, 0.37, 0.94, 0.05, 0.05, 0x6d4a30);
      roof(0, 0.53, 0, 1, 0.26, 0.96, 0x9c4636, 0.92, 0.78, 0xb98a58);
      for (const ox of [-0.22, 0.12]) put(wall, ox, 0.71, 0.2, 0.16, 0.02, 0.2, 0xb9d2dc, 0.5);
      put(wall, 0, 0.12, 0.16, 0.8, 0.04, 0.2, 0x5f6b74);
      for (const ox of [-0.34, 0.34]) put(wall, ox, 0.08, 0.16, 0.05, 0.08, 0.18, 0x4c5660);
      spin({ kind: 'saw', x: 0.06, y: 0.17, z: 0.2, seed: x * 3 + y });
      log(-0.18, 0.185, 0.17, 0.42, 0.045, 0, x);
      put(wall, 0.27, 0.165, 0.17, 0.26, 0.045, 0.07, PLANKS[1]);
      put(heaps, 0.12, 0.05, 0.33, 0.2, 0.09, 0.14, 0xe3c48e);
    },
    sawmill_logs() {
      // toras chegando, e a esteira que as leva para a serra (no tile à direita)
      logStack(-0.12, 0, -0.24, 6, 4, 0.62, 0.038, 0);
      beam(wall, [-0.38, 0.05, 0.17], [0.6, 0.13, 0.17], 0.15, 0.03, 0x5f6b74);
      for (const [ox, h] of [[-0.24, 0.06], [0.08, 0.09], [0.38, 0.11]]) put(wall, ox, h * 0.5, 0.17, 0.04, h, 0.13, 0x4c5660);
      log(-0.12, 0.12, 0.17, 0.44, 0.042, 0, y);
      logStack(-0.14, 0, 0.39, 2, 1, 0.5, 0.036, 0);
    },
    sawmill_boiler() {
      // caldeira a serragem: casa de máquinas, chaminé e o monte de serragem
      put(brick, -0.12, 0.2, -0.1, 0.6, 0.4, 0.56, 0xa65c44);
      roof(-0.12, 0.4, -0.1, 0.68, 0.2, 0.64, 0x59656f, 0.6, 0.56, 0xa65c44);
      put(cyl, 0.3, 0.6, -0.24, 0.12, 1.2, 0.12, 0x4a525c);
      put(cyl, 0.3, 1.2, -0.24, 0.145, 0.05, 0.145, 0x343b44);
      put(wall, 0.3, 0.06, -0.24, 0.24, 0.12, 0.24, 0x8c4a3b);
      smoke({ x: 0.3, y: 1.28, z: -0.24, size: 0.32, color: 0xe2ddd2 });
      put(heaps, 0.2, 0.01, 0.28, 0.42, 0.26, 0.36, 0xe3c48e, 0, 1.1);
      put(heaps, -0.2, 0.01, 0.34, 0.28, 0.13, 0.22, 0xd8b67d, 0, 2.3);
    },
    sawmill_planks() {
      // tábuas prontas, secando ao ar livre
      planks(-0.24, 0.015, -0.25, 0.4, 0.26, 5, false);
      planks(0.24, 0.015, -0.25, 0.4, 0.26, 4, false);
      planks(-0.24, 0.015, 0.2, 0.4, 0.26, 3, false);
      planks(0.26, 0.015, 0.18, 0.4, 0.24, 5, true);
    },
    sawmill_yard() {
      // telheiro de secagem
      for (const ox of [-0.38, 0.38]) for (const oz of [-0.36, 0.16]) put(wall, ox, 0.23, oz, 0.04, 0.46, 0.04, 0x6d4a30);
      put(gable, 0, 0.46, -0.1, 0.92, 0.16, 0.68, 0x4e6b4f);
      planks(-0.18, 0.015, -0.1, 0.42, 0.28, 5, true);
      planks(0.18, 0.015, -0.1, 0.42, 0.28, 4, true);
      logStack(0, 0, 0.36, 3, 2, 0.6, 0.034, 0);
    },
    sawmill_office() {
      put(home, 0, 0.18, -0.06, 0.6, 0.36, 0.46, 0xd9b98a);
      roof(0, 0.36, -0.06, 0.7, 0.24, 0.58, 0x4e6b4f, 0.6, 0.46, 0xd9b98a);
      put(wall, 0, 0.03, 0.26, 0.6, 0.04, 0.18, 0x9c7b52);
      for (const ox of [-0.26, 0.26]) put(wall, ox, 0.14, 0.33, 0.024, 0.24, 0.024, 0x6d4a30);
      put(wall, 0, 0.265, 0.27, 0.62, 0.02, 0.2, 0x4e6b4f, 0.14);
      addTree(0.41, 0.4, 0, x * 23 + y);
    },
    factory_yard() {
      for (const [ox, oz, c] of [[-0.2, -0.16, 0x3b6ea8], [0.16, -0.12, 0xb86a3a], [-0.08, 0.18, 0x4c8a56]]) put(wall, ox, 0.14, oz, 0.32, 0.26, 0.16, c);
    },
    power_hall(key) {
      const isHall = key === 'power_hall';
      const h = isHall ? 0.66 : 0.4;
      put(brick, 0, h * 0.5, 0, 0.82, h, 0.74, isHall ? 0xc8baa2 : 0xcfc6b5);
      put(flat, 0, h + 0.025, 0, 0.86, 0.05, 0.78, isHall ? 0x677078 : 0x5c4842);
    },

    // ---- fazenda: pasto ----
    farm_pasture() {
      put(wall, 0, 0.012, 0, 1, 0.03, 1, 0x5c8f3f);
      for (let k = 0; k < 7; k++) put(hedge, hash2(x + k, y, 907) * 0.84 - 0.42, 0.03, hash2(x, y + k, 911) * 0.84 - 0.42, 0.16, 0.12, 0.16, k % 2 ? 0x6aa048 : 0x4f8238, 0, k);
      edges('farm_pasture', 0x9a7650);
      herd(3);
      // cocho com água
      put(wall, 0.3, 0.05, -0.3, 0.2, 0.06, 0.09, 0x8b959e);
      put(wall, 0.3, 0.078, -0.3, 0.17, 0.01, 0.06, 0x5bbad6);
    },

    // ---- mina de ferro e pedreira ----
    iron_face: () => cliff([0xa65a3e, 0x8d4a34, 0xb86e4c, 0x7a4231]),
    quarry_face: () => cliff([0xc2bcae, 0xaaa494, 0xd3cdbf, 0x98927f]),
    iron_digger: () => digger(0xa2512f),
    quarry_digger: () => digger(0x9e9888),
    iron_heap: () => mounds(0x9c4a2e, 0x7f3d29),
    quarry_heap: () => mounds(0x9e9888, 0x898374),
    iron_crusher: () => crusher(0x7b4a3d, 0x9c4a2e),
    quarry_crusher: () => crusher(0x7d8790, 0xc4beb0),
    iron_yard() {
      // trilhos estreitos com os vagonetes cheios de minério
      for (const oz of [-0.24, 0.1]) {
        for (const s of [-0.035, 0.035]) put(wall, 0, 0.022, oz + s, 0.98, 0.012, 0.012, 0x4a4a4c);
        for (let k = 0; k < 7; k++) put(wall, -0.42 + k * 0.14, 0.017, oz, 0.03, 0.008, 0.12, 0x5e4632);
      }
      [[-0.3, -0.24], [-0.1, -0.24], [0.12, -0.24], [0.26, 0.1]].forEach(([ox, oz]) => {
        put(wall, ox, 0.075, oz, 0.15, 0.09, 0.11, 0x55606b);
        put(heaps, ox, 0.11, oz, 0.1, 0.055, 0.075, 0x9c4a2e);
      });
      mound(-0.2, 0.34, 0.3, 0.5, 0x9c4a2e);
      for (const [oy, oz] of [[0.04, 0.3], [0.04, 0.37], [0.098, 0.335]]) put(cyl, 0.24, oy, oz, 0.066, 0.36, 0.066, 0x9a7650, 0, 0, Math.PI / 2);
    },
    iron_office: () => cottage(0xd8c3a0, 0x7a4231),
    quarry_blocks() {
      // blocos cortados, prontos para sair, e o pau de carga que os levanta
      const tone = [0xd0cabb, 0xc2bcac, 0xdad5c8];
      for (const [ox, oz, layers] of [[-0.26, -0.24, 2], [0.08, -0.28, 1], [-0.24, 0.22, 1], [0.26, 0.26, 2]] as const) {
        for (let q = 0; q < layers; q++) for (let k = 0; k < 2 - (q && 1); k++) put(wall, ox + (k - (q ? 0 : 0.5)) * 0.17, 0.065 + q * 0.112, oz, 0.155, 0.105, 0.2, tone[(k + q + layers) % 3], 0, (hash2(x + k, y + q, 811) - 0.5) * 0.12);
      }
      beam(wall, [0.02, 0, 0.02], [0.02, 0.84, 0.02], 0.045, 0.045, 0x7a5233);
      for (const [ox, oz] of [[-0.2, 0.12], [0.16, 0.2]]) beam(wall, [ox, 0, oz], [0.02, 0.6, 0.02], 0.022, 0.022, 0x7a5233);
      beam(wall, [0.02, 0.2, 0.02], [0.36, 0.7, -0.22], 0.03, 0.03, 0x8a5f3c);
      beam(wall, [0.02, 0.83, 0.02], [0.36, 0.7, -0.22], 0.009, 0.009, 0x2f343b);
      beam(wall, [0.36, 0.7, -0.22], [0.36, 0.36, -0.22], 0.009, 0.009, 0x2f343b);
      put(wall, 0.36, 0.3, -0.22, 0.15, 0.1, 0.13, tone[0], 0, 0.3);
    },

    // ---- siderúrgica ----
    steel_stoves() {
      // os três regeneradores que aquecem o ar do alto-forno, e o duto que leva até ele
      for (const [k, ox] of [-0.3, 0, 0.3].entries()) {
        put(cyl, ox, 0.46, -0.12, 0.26, 0.92, 0.26, k % 2 ? 0x75828f : 0x687582);
        put(dome, ox, 0.92, -0.12, 0.125, 0.12, 0.125, 0x8d5a42);
        for (const oy of [0.3, 0.62]) put(cyl, ox, oy, -0.12, 0.275, 0.025, 0.275, 0x4c5660);
        put(cyl, ox, 0.2, 0.08, 0.09, 0.22, 0.09, 0x8d5a42, Math.PI / 2);
      }
      pipe([-0.36, 0.2, 0.18], [0.72, 0.2, 0.18], 0.1, 0x8d5a42);
      put(brick, -0.02, 0.1, 0.36, 0.7, 0.2, 0.18, 0x9a6a50);
      put(flat, -0.02, 0.21, 0.36, 0.74, 0.03, 0.22, 0x4c5660);
    },
    steel_furnace() {
      // alto-forno: cuba, ventre e goela, com a rampa que leva a carga até o topo
      put(wall, 0, 0.05, 0, 0.86, 0.1, 0.8, 0x6f6861);
      put(cyl, 0, 0.24, 0, 0.5, 0.32, 0.5, 0x7d4a38);
      for (const [oy, h, r] of [[0.46, 0.14, 0.46], [0.6, 0.18, 0.4], [0.78, 0.2, 0.34], [0.98, 0.22, 0.27]]) put(cyl, 0, oy, 0, r, h, r, 0x5d6a76);
      for (const [oy, r] of [[0.4, 0.55], [0.7, 0.43], [0.89, 0.36], [1.1, 0.33]]) put(cyl, 0, oy, 0, r, 0.022, r, 0x343c46);
      put(cyl, 0, 1.17, 0, 0.17, 0.14, 0.17, 0x7d4a38);
      for (const [ox, oz] of [[-0.1, -0.08], [0.1, -0.08], [-0.1, 0.08], [0.1, 0.08]]) pipe([ox, 1.06, oz], [ox * 0.5, 1.38, oz * 0.5], 0.045, 0x8d5a42);
      put(cyl, 0, 1.4, 0, 0.13, 0.1, 0.13, 0x8d5a42);
      pipe([-0.02, 1.4, 0], [-0.42, 0.72, -0.1], 0.06, 0x8d5a42);
      beam(wall, [0.62, 0.06, 0.02], [0.06, 1.2, 0.02], 0.1, 0.045, 0x3f4853);
      for (const [ox, h] of [[0.48, 0.32], [0.3, 0.68]]) for (const oz of [-0.04, 0.08]) put(wall, ox, h * 0.5, oz, 0.022, h, 0.022, 0x343c46);
      // corrida do ferro-gusa: a única luz forte da usina
      put(glow, 0, 0.13, 0.27, 0.1, 0.09, 0.03, GLOW);
      put(glow, 0.02, 0.107, 0.36, 0.045, 0.012, 0.16, GLOW);
      put(glow, 0.12, 0.107, 0.43, 0.24, 0.012, 0.035, GLOW);
      put(cyl, 0.3, 0.15, 0.42, 0.15, 0.13, 0.15, 0x3a3230);
      put(cyl, 0.3, 0.21, 0.42, 0.12, 0.02, 0.12, 0xff8b3a);
      smoke({ x: 0, y: 1.5, z: 0, size: 0.4, color: 0xb59a8c });
    },
    steel_ore() {
      mound(-0.08, -0.22, 0.56, 0.5, 0x9c4a2e);
      mound(0.12, 0.24, 0.5, 0.5, 0x8c4229);
      // pórtico que despeja o minério
      for (const oz of [-0.44, 0.44]) for (const ox of [0.22, 0.4]) beam(wall, [ox, 0, oz], [0.31, 0.62, oz], 0.03, 0.03, 0xd9a63a);
      put(wall, 0.31, 0.64, 0, 0.07, 0.06, 0.98, 0xd9a63a);
      put(wall, 0.31, 0.58, 0.12, 0.13, 0.08, 0.13, 0x3f4853);
      put(wall, 0.31, 0.44, 0.12, 0.006, 0.22, 0.006, 0x2f343b);
      put(wall, 0.31, 0.32, 0.12, 0.1, 0.06, 0.08, 0x59626c);
    },
    steel_coal() {
      coal(-0.12, -0.2, 0.58);
      coal(0.2, 0.22, 0.5);
      coal(-0.24, 0.28, 0.32);
      put(wall, 0.32, 0.17, -0.3, 0.24, 0.34, 0.28, 0x6f6861);
      put(saw, 0.32, 0.34, -0.3, 0.28, 0.12, 0.32, 0x4c5660);
    },
    steel_chimney() {
      for (const [ox, oz, h] of [[-0.2, -0.16, 1.95], [0.2, 0.12, 1.6]]) {
        put(cyl, ox, h * 0.5, oz, 0.17, h, 0.17, 0xa65c44);
        put(wall, ox, 0.09, oz, 0.3, 0.18, 0.3, 0x7d4a38);
        for (const top of [0.05, 0.3]) put(cyl, ox, h - top, oz, 0.186, 0.05, 0.186, 0xe9e2d4);
        smoke({ x: ox, y: h + 0.08, z: oz, size: 0.38, color: 0x9a938d });
      }
      pipe([0.2, 0.3, 0.12], [0.62, 0.3, 0.12], 0.1, 0x59626c);
    },
    steel_mill() {
      // laminação: um galpão comprido que passa de um tile para o outro
      put(brick, 0, 0.27, 0, 1, 0.54, 0.76, 0x8c97a3);
      put(saw, 0, 0.54, 0, 1, 0.2, 0.8, 0x4f5b68);
      put(wall, 0, 0.5, 0, 1.002, 0.035, 0.78, 0xc8553d);
      for (const s of [-1, 1]) put(wall, 0, 0.13, s * 0.382, 0.26, 0.26, 0.012, 0x39424d);
      put(glow, 0, 0.05, 0.391, 0.16, 0.07, 0.006, GLOW);
    },
    steel_yard() {
      // bobinas e vergalhões sob a ponte rolante
      for (const [ox, oz] of [[-0.3, -0.26], [-0.12, -0.26], [0.06, -0.26], [-0.21, -0.26]]) coil(ox, ox === -0.21 ? 0.19 : 0.075, oz);
      for (let q = 0; q < 3; q++) for (let k = 0; k < 4 - q; k++) put(wall, 0, 0.035 + q * 0.042, 0.18 + (k - (3 - q) / 2) * 0.06, 0.74, 0.034, 0.045, k % 2 ? 0x8f9aa6 : 0x7a8592);
      for (const oz of [-0.44, 0.44]) for (const ox of [-0.42, 0.42]) put(wall, ox, 0.27, oz, 0.035, 0.54, 0.035, 0xd9a63a);
      for (const oz of [-0.44, 0.44]) put(wall, 0, 0.55, oz, 0.92, 0.035, 0.035, 0xd9a63a);
      put(wall, 0.24, 0.59, 0, 0.07, 0.05, 0.92, 0xc98f2c);
      put(wall, 0.24, 0.45, -0.1, 0.007, 0.24, 0.007, 0x2f343b);
      coil(0.24, 0.3, -0.1);
    },

    // ---- frigorífico ----
    meat_pen() {
      edges('meat_pen', 0xf3efe5);
      herd(4);
      put(wall, -0.32, 0.05, 0.02, 0.09, 0.06, 0.34, 0x8a7355);
      put(wall, -0.32, 0.08, 0.02, 0.06, 0.012, 0.31, 0xdcb95a);
    },
    meat_hall() {
      put(brick, 0, 0.26, 0, 0.92, 0.52, 0.8, 0xf1efe9);
      put(wall, 0, 0.07, 0, 0.93, 0.14, 0.81, 0x3f7f86);
      roof(0, 0.52, 0, 0.98, 0.2, 0.88, 0x6f8792, 0.92, 0.8, 0xf1efe9);
      for (const ox of [-0.28, 0, 0.28]) {
        put(cyl, ox, 0.75, 0, 0.1, 0.08, 0.1, 0xd9dde0);
        put(cyl, ox, 0.8, 0, 0.13, 0.025, 0.13, 0x8b959e);
      }
      // rampa por onde entra o gado
      put(wall, -0.46, 0.075, 0.18, 0.2, 0.03, 0.18, 0x8a7355, 0, 0, 0.35);
    },
    meat_tower() {
      // torre de resfriamento, máquinas de frio e a chaminé da caldeira
      for (const ox of [-0.24, 0.1]) {
        put(wall, ox, 0.2, -0.2, 0.28, 0.4, 0.3, 0xd6dadb);
        for (const oy of [0.12, 0.2, 0.28]) put(wall, ox, oy, -0.2, 0.29, 0.02, 0.31, 0x7f98a0);
        put(cyl, ox, 0.43, -0.2, 0.2, 0.07, 0.2, 0x8b959e);
      }
      put(cyl, 0.34, 0.62, 0.02, 0.12, 1.24, 0.12, 0xe9e2d4);
      for (const top of [0.06, 0.22]) put(cyl, 0.34, 1.24 - top, 0.02, 0.135, 0.06, 0.135, 0x3f7f86);
      smoke({ x: 0.34, y: 1.32, z: 0.02, size: 0.24, color: 0xf0f2f4 });
      put(wall, -0.12, 0.13, 0.26, 0.5, 0.26, 0.26, 0xf1efe9);
      put(flat, -0.12, 0.275, 0.26, 0.54, 0.03, 0.3, 0x6f8792);
      pipe([-0.24, 0.36, 0.02], [0.1, 0.36, 0.02], 0.035, 0x5bbad6);
    },
    meat_dock: () => dock(0xf1efe9, 0x6f8792, 0x3f7f86),
    meat_office: () => office(0xcfd8d6, 0x3f7f86),

    // ---- poço de petróleo ----
    oil_pump() {
      // cavalo de pau: só a viga de cima balança (`spinners.ts`)
      put(wall, -0.02, 0.025, 0, 0.72, 0.05, 0.24, 0xa19a8c);
      for (const oz of [-0.06, 0.06]) {
        beam(wall, [-0.12, 0.05, oz], [0, 0.4, oz * 0.4], 0.028, 0.028, 0x2f6f63);
        beam(wall, [0.14, 0.05, oz], [0, 0.4, oz * 0.4], 0.028, 0.028, 0x2f6f63);
      }
      spin({ kind: 'pump', x: 0, y: 0.42, z: 0, seed: x * 5 + y * 3 });
      put(wall, -0.25, 0.09, 0, 0.16, 0.1, 0.13, 0x3a3f47);
      put(cyl, -0.25, 0.15, 0, 0.13, 0.1, 0.13, 0xc84336, Math.PI / 2);
      // cabeça do poço e o cano que sai dela
      put(cyl, 0.264, 0.08, 0, 0.06, 0.12, 0.06, 0xb9704e);
      put(wall, 0.264, 0.2, 0, 0.008, 0.2, 0.008, 0x2f343b);
      pipe([0.264, 0.06, 0], [0.264, 0.06, 0.46], 0.028, 0x59626c);
      put(rock, -0.36, 0.02, 0.34, 0.16, 0.1, 0.13, 0x5a5148);
    },
    oil_derrick() {
      // torre de perfuração, treliçada até o alto
      put(wall, 0, 0.05, 0, 0.7, 0.1, 0.7, 0x8a7355);
      const top = 1.55;
      const at = (oy: number) => 0.27 * (1 - oy / top) + 0.05;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) beam(wall, [sx * at(0), 0.1, sz * at(0)], [sx * at(top), top, sz * at(top)], 0.028, 0.028, 0x4b5662);
      const levels = [0.1, 0.42, 0.72, 0.98, 1.2, 1.38, 1.55];
      for (let k = 1; k < levels.length; k++) {
        const [a, b] = [levels[k - 1], levels[k]];
        const [ra, rb] = [at(a), at(b)];
        for (const s of [-1, 1]) {
          put(wall, 0, b, s * rb, rb * 2, 0.016, 0.016, 0x4b5662);
          put(wall, s * rb, b, 0, 0.016, 0.016, rb * 2, 0x4b5662);
          const z = k % 2 ? s : -s;
          beam(wall, [-ra * z, a, s * ra], [rb * z, b, s * rb], 0.011, 0.011, 0x6d7884);
          beam(wall, [s * ra, a, -ra * z], [s * rb, b, rb * z], 0.011, 0.011, 0x6d7884);
        }
      }
      put(wall, 0, top + 0.03, 0, 0.18, 0.05, 0.18, 0xc84336);
      put(cyl, 0, 0.62, 0, 0.022, 1.1, 0.022, 0x2f343b);
      put(wall, 0.3, 0.19, 0.3, 0.26, 0.2, 0.2, 0x7b8a72);
      roof(0.3, 0.29, 0.3, 0.3, 0.09, 0.24, 0x4b5662, 0.26, 0.2, 0x7b8a72);
      for (const ox of [-0.36, -0.29]) put(cyl, ox, 0.13, 0.32, 0.06, 0.09, 0.06, 0x2f6f63);
    },
    oil_tank() {
      for (const [ox, oz, r, h] of [[-0.16, -0.14, 0.52, 0.36], [0.27, 0.27, 0.32, 0.27]]) tank(ox, oz, r, h, 0x59534d, 0xc8b28c);
      pipe([-0.14, 0.05, 0.12], [-0.14, 0.05, 0.46], 0.03, 0x59626c);
    },

    // ---- refinaria ----
    refinery_columns() {
      // torres de destilação, com passadiços e os canos que descem de cada uma
      const flip = x % 2 ? 1 : -1;
      put(wall, 0, 0.04, 0, 0.86, 0.06, 0.62, 0xa7a196);
      for (const [ox, oz, r, h] of [[-0.26 * flip, -0.06, 0.17, 1.62], [0.02 * flip, 0.08, 0.24, 1.16], [0.3 * flip, -0.06, 0.14, 1.36]]) {
        put(cyl, ox, h * 0.5, oz, r, h, r, 0xc3cad1);
        put(dome, ox, h, oz, r * 0.48, r * 0.42, r * 0.48, 0xd9dfe4);
        for (let oy = 0.36; oy < h; oy += 0.34) {
          put(cyl, ox, oy, oz, r + 0.09, 0.016, r + 0.09, 0x59626c);
          put(cyl, ox, oy + 0.06, oz, r + 0.095, 0.007, r + 0.095, 0xe0b13c);
        }
        pipe([ox + r * 0.62, 0.08, oz + r * 0.3], [ox + r * 0.62, h * 0.94, oz + r * 0.3], 0.026, 0x8d5a42);
        pipe([ox + r * 0.62, h * 0.94, oz + r * 0.3], [ox, h * 0.99, oz], 0.026, 0x8d5a42);
      }
      smoke({ x: 0.02 * flip, y: 1.32, z: 0.08, size: 0.22, color: 0xf3f5f7 });
    },
    refinery_pipes() {
      // ponte de tubulação e trocadores de calor
      for (const ox of [-0.36, 0, 0.36]) {
        for (const oz of [-0.18, 0.18]) put(wall, ox, 0.27, oz, 0.03, 0.54, 0.03, 0x59626c);
        for (const oy of [0.34, 0.53]) put(wall, ox, oy, 0, 0.03, 0.025, 0.42, 0x59626c);
      }
      const hue = [0xc3cad1, 0x8d5a42, 0xe0b13c, 0xc3cad1, 0x3f7f86];
      hue.forEach((c, k) => pipe([-0.5, 0.375, (k - 2) * 0.08], [0.5, 0.375, (k - 2) * 0.08], 0.04, c));
      for (const [k, c] of [0xc3cad1, 0xc3cad1, 0x8d5a42].entries()) pipe([-0.5, 0.57, (k - 1) * 0.1], [0.5, 0.57, (k - 1) * 0.1], 0.055, c);
      for (const ox of [-0.19, 0.19]) {
        pipe([ox - 0.14, 0.13, 0.34], [ox + 0.14, 0.13, 0.34], 0.12, 0xd9dfe4);
        for (const s of [-0.08, 0.08]) put(wall, ox + s, 0.04, 0.34, 0.03, 0.08, 0.12, 0x59626c);
      }
      pipe([0, 0.375, -0.16], [0, 0.05, -0.36], 0.04, 0xe0b13c);
      put(wall, 0, 0.09, -0.36, 0.26, 0.18, 0.15, 0xa65c44);
    },
    refinery_flare() {
      // esferas de gás e a tocha acesa
      for (const [ox, oz, r] of [[-0.22, -0.18, 0.2], [0.02, 0.26, 0.17]]) {
        const cyy = r + 0.09;
        put(dome, ox, cyy, oz, r, r, r, 0xe3e8ec);
        put(dome, ox, cyy, oz, r, r, r, 0xc7cfd6, Math.PI);
        put(cyl, ox, cyy, oz, r * 2.03, 0.014, r * 2.03, 0x59626c);
        for (let k = 0; k < 6; k++) put(cyl, ox + Math.cos((k * Math.PI) / 3) * r * 0.95, cyy * 0.5, oz + Math.sin((k * Math.PI) / 3) * r * 0.95, 0.024, cyy, 0.024, 0x59626c);
      }
      put(cyl, 0.36, 0.9, -0.26, 0.05, 1.8, 0.05, 0xd0d6db);
      for (const top of [0.12, 0.36, 0.6]) put(cyl, 0.36, 1.8 - top, -0.26, 0.055, 0.1, 0.055, 0xc84336);
      for (const [ox, oz] of [[0.06, -0.44], [0.44, 0.06]]) beam(wall, [ox, 0, oz], [0.36, 1.3, -0.26], 0.007, 0.007, 0x59626c);
      spin({ kind: 'flame', x: 0.36, y: 1.8, z: -0.26, seed: x + y * 3 });
      smoke({ x: 0.36, y: 2.04, z: -0.26, size: 0.18, color: 0x77716c });
    },
    refinery_tanks() {
      tank(0, 0, 0.82, 0.4, 0xeceff1, 0xd2d9de);
      put(cyl, 0, 0.3, 0, 0.88, 0.05, 0.88, x % 2 ? 0x3f7f86 : 0xc8553d);
      // escada que sobe em volta do costado
      for (let k = 0; k < 9; k++) put(wall, Math.cos(0.5 + k * 0.16) * 0.455, 0.04 + k * 0.043, Math.sin(0.5 + k * 0.16) * 0.455, 0.05, 0.01, 0.07, 0x59626c, 0, -(0.5 + k * 0.16));
      for (const s of [-1, 1]) put(wall, 0, 0.035, s * 0.485, 0.98, 0.06, 0.02, 0xb7b1a5);
    },
    refinery_office: () => office(0xe2ddd0, 0xc8553d),

    // ---- canavial e usina de álcool ----
    cane_field() {
      cane(5);
    },
    cane_cut() {
      // parte já colhida: palha no chão, feixes amarrados e a carroça
      for (let k = 0; k < 4; k++) put(stalk, 0, 0, -0.38 + k * 0.17, 0.96, 0.05, 0.12, 0xcdbb74);
      for (const [ox, oz, a] of [[-0.28, -0.3, 0.2], [0.06, -0.16, -0.25], [-0.2, 0.06, 0.1]]) caneBundle(ox, 0.03, oz, 0.3, a);
      put(wall, 0.14, 0.12, 0.3, 0.34, 0.025, 0.18, 0x8a5f3c);
      for (const s of [-1, 1]) {
        put(wall, 0.14, 0.16, 0.3 + s * 0.09, 0.34, 0.06, 0.014, 0x9a7650);
        put(cyl, 0.1, 0.075, 0.3 + s * 0.115, 0.15, 0.018, 0.15, 0x6d4a30, Math.PI / 2);
      }
      beam(wall, [0.3, 0.11, 0.3], [0.46, 0.04, 0.3], 0.02, 0.02, 0x6d4a30);
      for (const [oy, oz] of [[0.16, 0.26], [0.16, 0.34], [0.215, 0.3]]) caneBundle(0.14, oy, oz, 0.36, 0);
    },
    cane_shed() {
      put(wall, 0, 0.2, -0.06, 0.7, 0.4, 0.5, 0xb98a58);
      roof(0, 0.4, -0.06, 0.8, 0.24, 0.62, 0xa8573f, 0.7, 0.5, 0xb98a58);
      put(wall, 0, 0.15, 0.196, 0.28, 0.3, 0.016, 0x5b3f29);
      for (const ox of [-0.25, 0.25]) put(wall, ox, 0.24, 0.196, 0.1, 0.1, 0.014, 0xf0e6cf);
      for (const [ox, oz] of [[-0.3, 0.36], [0.28, 0.38]]) caneBundle(ox, 0.03, oz, 0.3, ox);
      addTree(0.42, -0.42, 0, x * 13 + y);
    },
    distillery_cane() {
      // pátio de cana e a esteira que a leva para a moenda
      for (let q = 0; q < 3; q++) for (let k = 0; k < 4 - q; k++) caneBundle(-0.1, 0.03 + q * 0.062, -0.24 + (k - (3 - q) / 2) * 0.1, 0.62, 0);
      for (let q = 0; q < 2; q++) for (let k = 0; k < 3 - q; k++) caneBundle(-0.22, 0.03 + q * 0.062, 0.36 + (k - (2 - q) / 2) * 0.09, 0.46, 0);
      beam(wall, [-0.36, 0.05, 0.12], [0.62, 0.34, 0.12], 0.14, 0.03, 0x59626c);
      for (const [ox, h] of [[0, 0.14], [0.36, 0.25]]) for (const s of [-1, 1]) put(wall, ox, h * 0.5, 0.12 + s * 0.06, 0.025, h, 0.02, 0x4b5662);
      caneBundle(-0.2, 0.14, 0.12, 0.26, 0);
      caneBundle(0.16, 0.245, 0.12, 0.26, 0);
    },
    distillery_hall() {
      put(brick, 0, 0.29, 0, 0.94, 0.58, 0.78, 0xc58a5e);
      roof(0, 0.58, 0, 1, 0.26, 0.88, 0xa8573f, 0.94, 0.78, 0xc58a5e);
      put(wall, 0, 0.82, 0, 0.6, 0.08, 0.2, 0xd9c8a4);
      roof(0, 0.86, 0, 0.64, 0.09, 0.26, 0xa8573f, 0.6, 0.2, 0xd9c8a4);
      for (const s of [-1, 1]) put(wall, 0, 0.14, s * 0.392, 0.24, 0.28, 0.012, 0x3f5a47);
    },
    distillery_chimney() {
      const h = 1.78;
      put(cyl, 0, h * 0.5, -0.06, 0.2, h, 0.2, 0xb4623f);
      put(cyl, 0, 0.3, -0.06, 0.26, 0.6, 0.26, 0xa65638);
      put(wall, 0, 0.1, -0.06, 0.42, 0.2, 0.42, 0xd9c8a4);
      for (const top of [0.03, 0.14]) put(cyl, 0, h - top, -0.06, 0.225, 0.035, 0.225, 0xd9c8a4);
      smoke({ x: 0, y: h + 0.1, z: -0.06, size: 0.42, color: 0xf4f1ea });
      put(brick, 0.02, 0.13, 0.33, 0.72, 0.26, 0.24, 0xc58a5e);
      put(flat, 0.02, 0.275, 0.33, 0.76, 0.03, 0.28, 0x8c4a3b);
    },
    distillery_bagasse() {
      // montanha de bagaço, que vira o combustível da caldeira
      mound(-0.06, -0.06, 0.68, 0.62, 0xd6c48a);
      mound(0.26, 0.26, 0.36, 0.5, 0xc9b577);
      beam(wall, [0.56, 0.16, -0.24], [0, 0.56, -0.14], 0.1, 0.03, 0x59626c);
      put(wall, 0.22, 0.2, -0.18, 0.025, 0.4, 0.08, 0x4b5662);
    },
    distillery_still() {
      // colunas de cobre da destilaria
      put(brick, -0.12, 0.17, 0.02, 0.56, 0.34, 0.66, 0xc58a5e);
      put(flat, -0.12, 0.355, 0.02, 0.6, 0.03, 0.7, 0x8c4a3b);
      for (const [ox, oz, h, r] of [[-0.24, -0.12, 1.12, 0.17], [0, 0.1, 0.92, 0.2]]) {
        put(cyl, ox, h * 0.5 + 0.1, oz, r, h, r, 0xc07a48);
        for (let oy = 0.5; oy < h + 0.1; oy += 0.17) put(cyl, ox, oy, oz, r + 0.02, 0.018, r + 0.02, 0xe0a56c);
        put(dome, ox, h + 0.1, oz, r * 0.5, r * 0.5, r * 0.5, 0xd98f58);
      }
      pipe([-0.24, 1.26, -0.12], [0, 1.08, 0.1], 0.035, 0xc07a48);
      pipe([0, 1.08, 0.1], [0.3, 0.42, 0.06], 0.035, 0xc07a48);
      put(cyl, 0.32, 0.2, 0.06, 0.24, 0.4, 0.24, 0xd9dfe4);
      put(cyl, 0.32, 0.41, 0.06, 0.2, 0.03, 0.2, 0xc07a48);
      smoke({ x: 0, y: 1.2, z: 0.1, size: 0.18, color: 0xffffff });
    },
    distillery_tanks() {
      for (const [ox, oz] of [[-0.22, -0.22], [0.24, -0.2], [0.02, 0.24]]) {
        tank(ox, oz, 0.38, 0.46, 0xe6eaec, 0xc7cfd6);
        put(cyl, ox, 0.32, oz, 0.405, 0.05, 0.405, 0x5f9a4b);
      }
      pipe([-0.22, 0.05, -0.02], [-0.42, 0.05, 0.4], 0.03, 0x59626c);
    },

    // ---- fábrica de cimento ----
    cement_silos() {
      for (const ox of [-0.24, 0.24]) for (const oz of [-0.24, 0.2]) {
        put(cyl, ox, 0.55, oz, 0.42, 1.1, 0.42, 0xd2cec4);
        for (const oy of [0.3, 0.7]) put(cyl, ox, oy, oz, 0.436, 0.015, 0.436, 0xb7b1a5);
      }
      put(wall, 0, 1.19, -0.02, 0.8, 0.16, 0.34, 0x8fa9ad);
      roof(0, 1.27, -0.02, 0.86, 0.09, 0.4, 0x5c6d74, 0.8, 0.34, 0x8fa9ad);
      put(wall, 0, 0.62, 0.42, 0.1, 1.24, 0.08, 0x8fa9ad);
    },
    cement_tower() {
      // torre dos ciclones, onde a pedra moída é aquecida antes do forno
      const h = 1.62;
      for (const ox of [-0.24, 0.24]) for (const oz of [-0.24, 0.24]) put(wall, ox, h * 0.5, oz, 0.045, h, 0.045, 0x7d8a92);
      for (const oy of [0.4, 0.8, 1.2, h]) put(wall, 0, oy, 0, 0.56, 0.035, 0.56, 0x98a4ab);
      for (const [k, oy] of [0.6, 1.0, 1.4].entries()) {
        const ox = k % 2 ? 0.08 : -0.08;
        put(cyl, ox, oy + 0.04, 0, 0.27, 0.2, 0.27, 0xd9d3c4);
        put(cone, ox, oy - 0.09, 0, 0.5, 0.42, 0.5, 0xd9d3c4, Math.PI);
        pipe([ox, oy + 0.12, 0], [-ox, oy + 0.32, 0], 0.07, 0xb9704e);
      }
      put(wall, 0, 0.17, 0, 0.5, 0.34, 0.5, 0xc4bfb4);
      pipe([0, 0.3, 0.2], [0, 0.34, 0.62], 0.16, 0xb9704e);
      smoke({ x: 0, y: h + 0.1, z: 0, size: 0.34, color: 0xe6e2da });
    },
    cement_heap() {
      mound(0.04, -0.12, 0.66, 0.5, 0xc9c3b4);
      mound(-0.2, 0.28, 0.4, 0.46, 0xbab4a4);
      beam(wall, [0.4, 0.05, 0.1], [-0.6, 0.72, 0], 0.11, 0.04, 0x7d8a92);
      for (const [ox, h] of [[0.02, 0.29], [-0.34, 0.52]]) put(wall, ox, h * 0.5, 0.05, 0.03, h, 0.09, 0x59626c);
    },
    cement_kiln() {
      // forno rotativo: um tubo comprido, levemente inclinado, que continua no tile seguinte
      kiln(0.36, 0.33);
      for (const ox of [-0.3, 0.28]) pier(ox, 0.33);
    },
    cement_kiln_end() {
      pipe([-0.5, 0.33, 0], [0.12, 0.318, 0], 0.24, 0xa9a196);
      put(cyl, -0.2, 0.327, 0, 0.29, 0.05, 0.29, 0x59626c, 0, 0, Math.PI / 2);
      pier(-0.2, 0.32);
      put(brick, 0.26, 0.29, 0, 0.42, 0.58, 0.6, 0xc4bfb4);
      put(flat, 0.26, 0.6, 0, 0.46, 0.04, 0.64, 0x5c6d74);
      put(glow, 0.048, 0.32, 0, 0.012, 0.15, 0.15, GLOW);
      put(cyl, 0.36, 0.95, -0.12, 0.12, 0.7, 0.12, 0xd9d3c4);
      put(cyl, 0.36, 1.24, -0.12, 0.135, 0.06, 0.135, 0x3f7f86);
      smoke({ x: 0.36, y: 1.36, z: -0.12, size: 0.34, color: 0xdcd8d0 });
    },
    cement_dock: () => dock(0xc9c5bb, 0x5c6d74, 0x3f7f86),

    // ---- cafezal e torrefação ----
    coffee_field() {
      coffeeRows(5);
    },
    coffee_house() {
      // casarão da fazenda: paredes brancas, portas e janelas azuis e varanda na frente
      put(wall, 0, 0.035, 0, 0.92, 0.07, 0.8, 0xb9a78c);
      put(wall, 0, 0.22, -0.06, 0.8, 0.32, 0.5, 0xf6f1e4);
      roof(0, 0.37, 0.02, 0.96, 0.24, 0.86, 0xb5573a, 0.8, 0.72, 0xf6f1e4);
      for (const ox of [-0.42, -0.21, 0, 0.21, 0.42]) put(wall, ox, 0.21, 0.36, 0.024, 0.3, 0.024, 0xf6f1e4);
      put(wall, 0, 0.13, 0.36, 0.86, 0.014, 0.012, 0x3f6d9c);
      put(wall, 0, 0.17, 0.194, 0.11, 0.2, 0.012, 0x3f6d9c);
      for (const s of [-1, 1]) for (const ox of [-0.29, -0.16, 0.16, 0.29]) put(wall, ox, 0.23, -0.06 + s * 0.253, 0.07, 0.11, 0.012, 0x3f6d9c);
      for (const s of [-1, 1]) for (const oz of [-0.18, 0.06]) put(wall, s * 0.403, 0.23, oz, 0.012, 0.11, 0.07, 0x3f6d9c);
      put(wall, 0, 0.02, 0.44, 0.18, 0.04, 0.1, 0xcfc6b3);
    },
    coffee_patio() {
      // terreiro: o café secando ao sol, puxado em leiras com o rodo
      put(wall, 0, 0.022, 0, 0.94, 0.03, 0.94, 0xcf9a72);
      for (const s of [-1, 1]) {
        put(wall, s * 0.47, 0.035, 0, 0.03, 0.06, 0.97, 0xe9dcc4);
        put(wall, 0, 0.035, s * 0.47, 0.97, 0.06, 0.03, 0xe9dcc4);
      }
      const tones = [0x8c3a2a, 0x7a4a2c, 0xa8652f, 0x6d4a30];
      for (let k = 0; k < 6; k++) for (const s of [-1, 1]) put(row, s * 0.21, 0.036, -0.35 + k * 0.14, 0.36, 0.045, 0.1, tones[k < 3 ? (s > 0 ? 0 : 1) : s > 0 ? 2 : 3]);
      put(wall, 0.02, 0.1, 0.3, 0.012, 0.16, 0.012, 0x9a7650, 0.3);
    },
    coffee_store() {
      // tulha sobre esteios, com a rampa e as sacas prontas
      for (const ox of [-0.26, 0, 0.26]) for (const oz of [-0.24, 0.14]) put(wall, ox, 0.05, oz, 0.06, 0.1, 0.06, 0x8f867a);
      put(wall, 0, 0.27, -0.05, 0.66, 0.34, 0.5, 0x8a5f3c);
      for (const oy of [0.16, 0.26, 0.36]) put(wall, 0, oy, -0.05, 0.668, 0.012, 0.508, 0x6d4a30);
      roof(0, 0.44, -0.05, 0.78, 0.22, 0.62, 0xb5573a, 0.66, 0.5, 0x8a5f3c);
      put(wall, 0, 0.22, 0.206, 0.16, 0.22, 0.012, 0x4b3524);
      put(wall, 0, 0.055, 0.3, 0.16, 0.02, 0.22, 0x9a7650, 0.45);
      sacks(0.32, 0.34, 3);
      sacks(-0.32, 0.36, 2);
    },
    roastery_silos() {
      for (const [k, ox] of [-0.27, 0.01, 0.29].entries()) {
        put(cyl, ox, 0.52, -0.16, 0.25, 0.8, 0.25, k === 1 ? 0xc9d1c4 : 0xd9dfd6);
        put(cone, ox, 1.0, -0.16, 0.5, 0.36, 0.5, 0x7f8d78);
        for (const s of [-1, 1]) put(wall, ox + s * 0.08, 0.07, -0.16, 0.025, 0.14, 0.18, 0x59626c);
      }
      // elevador de canecas que enche os silos
      put(wall, 0.3, 0.62, 0.12, 0.08, 1.24, 0.08, 0x5f7a55);
      beam(wall, [0.3, 1.2, 0.12], [-0.27, 1.06, -0.12], 0.05, 0.05, 0x5f7a55);
      sacks(-0.24, 0.3, 4);
      sacks(0.04, 0.34, 3);
    },
    roastery_hall() {
      put(brick, 0, 0.29, 0, 0.94, 0.58, 0.8, 0x9c5b43);
      roof(0, 0.58, 0, 1, 0.26, 0.9, 0x4a4038, 0.94, 0.8, 0x9c5b43);
      put(wall, 0, 0.555, 0, 0.96, 0.04, 0.82, 0xe6d3ac);
      // letreiro com a xícara
      for (const s of [-1, 1]) {
        put(wall, 0, 0.42, s * 0.408, 0.42, 0.17, 0.014, 0x4b2f20);
        put(wall, -0.02, 0.41, s * 0.418, 0.11, 0.08, 0.012, 0xf6f1e4);
        put(wall, 0.05, 0.42, s * 0.418, 0.035, 0.035, 0.012, 0xf6f1e4);
        put(wall, -0.01, 0.36, s * 0.418, 0.16, 0.014, 0.014, 0xf6f1e4);
        put(wall, 0, 0.13, s * 0.404, 0.24, 0.26, 0.012, 0x4b2f20);
      }
    },
    roastery_chimney() {
      // o torrador, com a bandeja onde o café esfria, e a chaminé
      put(brick, -0.08, 0.16, -0.18, 0.62, 0.32, 0.46, 0x9c5b43);
      put(flat, -0.08, 0.335, -0.18, 0.66, 0.03, 0.5, 0x4a4038);
      put(cyl, 0.18, 0.62, -0.2, 0.13, 1.24, 0.13, 0x5a4a40);
      put(cyl, 0.18, 1.24, -0.2, 0.16, 0.05, 0.16, 0xc07a48);
      smoke({ x: 0.18, y: 1.32, z: -0.2, size: 0.3, color: 0xcbb9a4 });
      put(cyl, -0.18, 0.21, 0.24, 0.24, 0.3, 0.24, 0x3a3230, 0, 0, Math.PI / 2);
      for (const ox of [-0.33, -0.03]) put(cyl, ox, 0.21, 0.24, 0.26, 0.025, 0.26, 0xc07a48, 0, 0, Math.PI / 2);
      for (const ox of [-0.28, -0.08]) put(wall, ox, 0.05, 0.24, 0.04, 0.1, 0.18, 0x59626c);
      pipe([-0.18, 0.32, 0.24], [0.1, 0.5, -0.08], 0.05, 0xc07a48);
      put(cyl, 0.24, 0.08, 0.26, 0.28, 0.06, 0.28, 0xc3cad1);
      put(cyl, 0.24, 0.105, 0.26, 0.25, 0.02, 0.25, 0x4b2f20);
      put(wall, 0.24, 0.12, 0.26, 0.24, 0.012, 0.02, 0xc3cad1, 0, 0.6);
    },
    roastery_sacks() {
      for (const [ox, oz, n] of [[-0.28, -0.24, 5], [0.04, -0.26, 4], [0.32, -0.22, 5], [-0.14, 0.22, 3], [0.24, 0.24, 4]]) {
        put(wall, ox, 0.025, oz, 0.24, 0.025, 0.24, 0x9a7650);
        sacks(ox, oz, n, 0.035);
      }
    },
    roastery_store: () => dock(0xd9c3a0, 0x4a4038, 0x6d3f26),
    roastery_office: () => cottage(0xe6d3ac, 0x6d3f26),
  };

  return (key: string, tx: number, ty: number, base: number) => {
    x = tx;
    y = ty;
    ground = base;
    tiles[SAME[key] ?? key]?.(key);
  };
}
