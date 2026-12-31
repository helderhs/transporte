import * as THREE from 'three';
import { BOX_VARYINGS, HASH_GLSL, measuresBox } from './facades';
import { patchShader } from './wind';

/**
 * Acabamento do que se vê de cima: telhados e pátios. Tudo pintado pelo shader com uma textura só, em medidas do jogo, então a telha
 * tem o mesmo tamanho numa casinha e num galpão e nenhuma peça a mais é desenhada. De longe o desenho some e fica a cor de sempre.
 */

const S = 256;
/** quanto do jogo cabe na textura */
const SPAN = 0.26;

/** Vermelho: telha de barro. Verde: chapa com emendas. Azul: manchas. Média 0,5 em todos, para a cor não mudar de longe. */
export function paintFinish() {
  const hash = (x: number, y: number, k: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  /** ruído que emenda nas bordas, com `n` células por lado */
  const noise = (x: number, y: number, n: number) => {
    const [fx, fy] = [(x / S) * n, (y / S) * n];
    const [ix, iy] = [Math.floor(fx), Math.floor(fy)];
    const [tx, ty] = [fx - ix, fy - iy].map((t) => t * t * (3 - 2 * t));
    const at = (i: number, j: number) => hash((ix + i) % n, (iy + j) % n, n);
    return (at(0, 0) * (1 - tx) + at(1, 0) * tx) * (1 - ty) + (at(0, 1) * (1 - tx) + at(1, 1) * tx) * ty;
  };
  const layers = [new Float32Array(S * S), new Float32Array(S * S), new Float32Array(S * S)];
  const tile = S / 8;
  const sheet = S / 4;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const row = Math.floor(y / tile);
      const v = y / tile - row;
      const sx = x / tile + (row % 2) / 2;
      const col = Math.floor(sx) % 8;
      const u = (sx - Math.floor(sx)) * 2 - 1;
      // a beirada de baixo de cada telha é redonda e faz sombra na fileira de baixo
      const lip = v - (0.16 - 0.16 * Math.sqrt(Math.max(0, 1 - u * u)));
      const tone = 0.86 + hash(col, row, 3) * 0.28;
      layers[0][i] = lip < 0 ? 0.34 : (0.5 + 0.42 * Math.sqrt(Math.max(0, 1 - u * u * 0.94))) * tone * (lip < 0.1 ? 1.22 : 1) * (1 - 0.42 * Math.max(0, v - 0.62) * 2.6);

      const q = x % sheet;
      layers[1][i] = (0.94 + hash(Math.floor(x / sheet), 1, 5) * 0.12 + (noise(x, y, 32) - 0.5) * 0.08) * (q < 4 ? 1.34 : q < 9 ? 0.62 : 1);
      layers[2][i] = noise(x, y, 4) * 0.42 + noise(x, y, 11) * 0.3 + noise(x, y, 40) * 0.18 + noise(x, y, 110) * 0.1;
    }
  }
  const data = new Uint8Array(S * S * 4).fill(255);
  layers.forEach((l, c) => {
    let sum = 0;
    for (const v of l) sum += v;
    const mean = sum / l.length;
    // manchas: mais contraste, que a soma de ruídos achatou
    const gain = c === 2 ? 1.9 : 0.5 / mean;
    for (let i = 0; i < l.length; i++) data[i * 4 + c] = Math.max(0, Math.min(255, Math.round(255 * (0.5 + (l[i] - mean) * gain))));
  });
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Corpo comum: `body` pinta `diffuseColor`; `px` é o tamanho de um ponto da tela, para o risco fino sumir de longe. */
function finished(mat: THREE.MeshStandardMaterial, key: string, finish: THREE.Texture, body: string, after = '') {
  const uFinish = { value: finish };
  patchShader(mat, key, (shader) => {
    shader.uniforms.uFinish = uFinish;
    measuresBox(shader);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        ${BOX_VARYINGS}
        uniform sampler2D uFinish;
        ${HASH_GLSL}
        vec3 finishAt(vec2 p) { return texture2D(uFinish, p / ${SPAN}).rgb; }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float glass = 0.0;
        float lit = 0.0;
        {
          float px = length(fwidth(vBox));
          float fine = 1.0 - smoothstep(0.008, 0.03, px);
          ${body}
        }`,
      );
    if (after) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', after);
  });
  return mat;
}

/** Telhado de duas águas (`gableRoof`): telha de barro nas cores quentes, chapa nas outras. */
export const tiledRoof = (finish: THREE.Texture) =>
  finished(
    new THREE.MeshStandardMaterial({ roughness: 0.82 }),
    'roof-tiles',
    finish,
    /* glsl */ `
    float slope = length(vec2(vBoxSize.z * 0.5, vBoxSize.y));
    // da beirada até a cumeeira, medido em cima da telha
    float up = (1.0 - abs(vBox.z) / (vBoxSize.z * 0.5)) * slope;
    float along = vBox.x;
    vec3 stain = finishAt(vec2(along, up) * 0.17 + vBoxAt * 0.37);
    bool clay = vColor.r > vColor.b * 1.3;
    float skin = 1.0;
    if (vBoxN.y > 0.05) {
      vec3 p = finishAt(vec2(along, up));
      skin = clay ? 1.0 + (p.r - 0.5) * 1.15 : 1.0 + (p.g - 0.5) * 1.1;
      skin *= 0.9 + stain.b * 0.2;
      float ridge = slope - up;
      float side = vBoxSize.x * 0.5 - abs(along);
      // cumeeira, testeira e calha
      skin = mix(skin, ridge < 0.017 ? 1.2 : ridge < 0.03 ? 0.62 : side < 0.014 ? 1.22 : side < 0.022 ? 0.7 : up < 0.012 ? 0.6 : skin, fine);
    } else if (vBoxN.y < -0.05) skin = 0.55;
    else skin = 1.12;
    diffuseColor.rgb *= skin;`,
  );

/** Laje com platibanda (`traySlab`): manta com emendas, manchas de chuva e o canto escuro junto da mureta. */
export const flatRoof = (finish: THREE.Texture) =>
  finished(
    new THREE.MeshStandardMaterial({ roughness: 0.84 }),
    'roof-flat',
    finish,
    /* glsl */ `
    if (vBoxN.y > 0.5) {
      if (vBox.y < vBoxSize.y * 0.6) {
        vec2 inner = vBoxSize.xz * (0.5 - ${TRAY.toFixed(3)}) - abs(vBox.xz);
        float edge = min(inner.x, inner.y);
        vec3 p = finishAt(vBox.xz * 0.5 + vBoxAt * 0.31);
        vec3 grain = finishAt(vBox.xz * 2.3);
        float skin = 0.76 + (p.b - 0.5) * 0.42 + (grain.b - 0.5) * 0.2 * fine;
        float seam = abs(fract(vBox.x / 0.17 + 0.5) - 0.5) * 0.17;
        skin *= 1.0 - (1.0 - smoothstep(0.0015, 0.005, seam)) * 0.22 * fine;
        diffuseColor.rgb *= skin * mix(0.6, 1.0, smoothstep(0.0, 0.085, edge));
      } else diffuseColor.rgb *= 1.14;
    }`,
  );

/** Telhado em dentes de serra: chapa nas águas e vidraça na face em pé, que acende à noite. */
export const sawRoof = (finish: THREE.Texture) =>
  finished(
    new THREE.MeshStandardMaterial({ roughness: 0.74, metalness: 0.12, emissive: 0xffc980, emissiveIntensity: 0.02 }),
    'roof-saw',
    finish,
    /* glsl */ `
    if (vBoxN.x > 0.9) {
      float h = vBox.y / vBoxSize.y;
      vec2 at = vec2(vBox.z / 0.085, h * 2.0);
      vec2 bar = abs(fract(at) - 0.5) * vec2(0.085, vBoxSize.y * 0.5);
      bool frame = h < 0.14 || h > 0.88 || max(bar.x - 0.0425 + 0.004, bar.y - vBoxSize.y * 0.25 + 0.004) > 0.0 && fine > 0.4;
      glass = frame ? 0.0 : 1.0;
      lit = 0.5 + 0.4 * finishHash(vec3(floor(at), vBoxAt.x));
      diffuseColor.rgb = frame ? diffuseColor.rgb * 1.15 : mix(vec3(0.05, 0.1, 0.15), vec3(0.22, 0.36, 0.46), h);
    } else if (vBoxN.y > 0.05) {
      vec3 p = finishAt(vec2(vBox.z, vBox.x));
      vec3 stain = finishAt(vBox.zx * 0.17 + vBoxAt * 0.37);
      diffuseColor.rgb *= (1.0 + (p.g - 0.5) * 1.1) * (0.88 + stain.b * 0.24);
    } else diffuseColor.rgb *= 0.86;`,
    'totalEmissiveRadiance *= glass * lit;',
  );

/** Chão do pátio das indústrias: placas de concreto nas cores neutras; terra batida, com marcas de pneu, nas outras. */
export const yardPad = (finish: THREE.Texture) =>
  finished(
    new THREE.MeshStandardMaterial({ roughness: 0.94 }),
    'yard',
    finish,
    /* glsl */ `
    if (vBoxN.y > 0.5) {
      vec2 at = vBoxAt + vBox.xz;
      vec3 big = finishAt(at * 0.09);
      vec3 mid = finishAt(at * 0.31 + 0.4);
      vec3 grain = finishAt(at * 1.7);
      float skin = 1.0 + (big.b - 0.5) * 0.3 + (mid.b - 0.5) * 0.26 + (grain.b - 0.5) * 0.22 * fine;
      float hue = max(vColor.r, max(vColor.g, vColor.b)) / max(0.001, min(vColor.r, min(vColor.g, vColor.b)));
      if (hue < 1.42) {
        vec2 joint = abs(fract(at * 2.0 + 0.5) - 0.5) * 0.5;
        float line = 1.0 - smoothstep(0.002, 0.006 + px, min(joint.x, joint.y));
        skin *= 1.0 - line * 0.34 * fine;
        skin *= 0.95 + finishHash(vec3(floor(at * 2.0), 3.0)) * 0.1;
      } else {
        // rodeiras que vão e vêm pelo pátio
        float bend = at.y + sin(at.x * 2.1) * 0.1;
        float rut = abs(abs(fract(bend) - 0.5) - 0.07);
        skin *= 1.0 - (1.0 - smoothstep(0.012, 0.03, rut)) * 0.2 * smoothstep(0.35, 0.65, mid.b);
      }
      diffuseColor.rgb *= skin;
    } else diffuseColor.rgb *= 0.8;`,
  );

/** Empena: o triângulo de parede embaixo do telhado, com a janelinha do sótão. */
export const gableWall = (finish: THREE.Texture) =>
  finished(
    new THREE.MeshStandardMaterial({ roughness: 0.86 }),
    'gable-wall',
    finish,
    /* glsl */ `
    float high = vBoxSize.y;
    // fiadas de tijolo nas paredes de barro, na medida das de facades.ts
    if (vColor.r > vColor.b * 1.94) {
      vec2 brick = vec2(vBox.z / 0.03, vBox.y / 0.0141);
      brick.x += mod(floor(brick.y), 2.0) * 0.5;
      float mortar = max(step(0.88, fract(brick.y)), step(0.94, fract(brick.x)));
      diffuseColor.rgb *= mix(0.92, mix(0.86 + finishHash(vec3(floor(brick), 2.0)) * 0.1, 1.02, mortar), fine);
    }
    // distância até a água do telhado: ali embaixo é sombra
    float under = high * (1.0 - abs(vBox.z) / (vBoxSize.z * 0.5)) - vBox.y;
    vec2 at = vec2(vBox.z, vBox.y - high * 0.36);
    vec2 half_ = vec2(0.026, min(0.034, high * 0.2));
    if (high > 0.1 && fine > 0.05) {
      vec2 out_ = abs(at) - half_;
      float edge = max(out_.x, out_.y);
      if (edge < 0.0) diffuseColor.rgb = abs(at.x) < 0.0028 || abs(at.y) < 0.0028 ? vec3(0.86, 0.83, 0.76) : vec3(0.07, 0.13, 0.18);
      else if (edge < 0.008) diffuseColor.rgb = vec3(0.86, 0.83, 0.76);
    }
    diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.0, 0.07, under)) * 0.97;`,
  );

// ---- as peças

/** largura da platibanda, em fração da laje */
const TRAY = 0.038;

/** Telhado de duas águas com espessura e beiral, aberto embaixo: 1 × 1 no chão, 1 de altura, cumeeira ao longo de x. */
export function gableRoof() {
  const s = new THREE.Shape();
  s.moveTo(-0.5, 0);
  s.lineTo(0, 1);
  s.lineTo(0.5, 0);
  s.lineTo(0.5, -0.1);
  s.lineTo(0, 0.88);
  s.lineTo(-0.5, -0.1);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5).rotateY(Math.PI / 2);
}

/** As duas empenas (só os triângulos das pontas). */
export function gableEnds() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 1, 0, -0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0], 3));
  return g;
}

/** Laje de lado 1 com mureta em volta: o fundo fica em 0,5 e a mureta sobe até 1,15. */
export function traySlab() {
  const o = 0.5;
  const i = 0.5 - TRAY;
  const top = 1.15;
  const pos: number[] = [];
  const nor: number[] = [];
  const quad = (n: [number, number, number], ...p: [number, number, number][]) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      pos.push(...p[k]);
      nor.push(...n);
    }
  };
  quad([0, 1, 0], [-i, 0.5, i], [i, 0.5, i], [i, 0.5, -i], [-i, 0.5, -i]);
  quad([0, -1, 0], [-o, -0.5, -o], [o, -0.5, -o], [o, -0.5, o], [-o, -0.5, o]);
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2;
    const [c, s] = [Math.round(Math.cos(a)), Math.round(Math.sin(a))];
    const at = (x: number, y: number, z: number): [number, number, number] => [x * c + z * s, y, -x * s + z * c];
    quad([s, 0, c], at(-o, -0.5, o), at(o, -0.5, o), at(o, top, o), at(-o, top, o));
    quad([-s, 0, -c], at(i, 0.5, i), at(-i, 0.5, i), at(-i, top, i), at(i, top, i));
    quad([0, 1, 0], at(-o, top, o), at(o, top, o), at(i, top, i), at(-i, top, i));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}
