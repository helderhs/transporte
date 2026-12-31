import * as THREE from 'three';
import { EDGE_DX, EDGE_DY, Obj } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { CONTACT_STRIP, contactStrip } from './contact';
import { arc, type Built, extrude, newBuilt, pieceKit, type P3, skin, solid, STONE } from './pieces';

/**
 * As bocas dos túneis: um portal de pedra na encosta e o aterro de grama que o junta ao morro. A encosta sobe só um nível, menos que a
 * altura de um trem; sem o aterro o portal ficava solto em cima dela, como uma caixa.
 * Medidas a partir do meio do tile da boca, com o túnel entrando para +x.
 */

/** Onde a boca começa, meia largura do vão e altura em que o arco nasce. O interior visto da cabine (`ride.ts`) usa as mesmas. */
export const MOUTH = 0.14;
export const MOUTH_HALF = 0.27;
export const MOUTH_SPRING = 0.29;

/** altura do corpo do portal, e a do aterro atrás dele, que passa um nada por cima */
const TOP = 0.57;
const SOIL = TOP + 0.018;

const VOUSSOIR = [solid(0xd6cdbb), solid(0xc3b9a5)];
const LINING = [solid(0x6a6256), solid(0x35312b), solid(0x141311)];
const BLACK = solid(0x050608);
const GRAVEL = solid(0x7c756a);

const opening: [number, number][] = [[-MOUTH_HALF, 0], ...arc(0, MOUTH_SPRING, MOUTH_HALF, MOUTH_HALF, Math.PI, 0, 14), [MOUTH_HALF, 0]];
/** pedra com a textura na mesma medida das outras construções */
function masonry(g: THREE.BufferGeometry) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 1.9, uv.getY(k) * 1.9);
  return g;
}
const BODY = masonry(extrude([[-0.5, 0], [-0.5, TOP], [0.5, TOP], [0.5, 0]], 0.5 - MOUTH, opening));
/** a platibanda, mais alta no meio */
const CREST: [number, number][] = [[-0.5, 0.62], [-0.25, 0.62], [-0.21, 0.672], [0.21, 0.672], [0.25, 0.62], [0.5, 0.62]];
const PARAPET = masonry(extrude([[-0.5, TOP], ...CREST, [0.5, TOP]], 0.09));

/** O muro de cada lado da entrada desce do portal até o chão: a altura dele em cada ponto do caminho. */
const wingTop = (x: number) => 0.11 + 0.39 * THREE.MathUtils.clamp((x + 0.5) / (MOUTH + 0.5), 0, 1);

export function portalModel(stone: THREE.Material, paint: THREE.Material): Built {
  const b = newBuilt();
  const { box, beam, shape, small } = pieceKit(b.group, b.fine);

  // o tile inteiro é escavado no terreno: este é o piso dele
  box(GRAVEL, [1.02, 0.06, 1.02], [0, -0.03, 0]);
  shape(BODY, stone, (0.5 + MOUTH) / 2);
  shape(PARAPET, stone, MOUTH + 0.04);
  // por trás, para quando há obra em cima do morro e o aterro não cabe
  box(stone, [0.01, TOP, 1], [0.501, TOP / 2, 0]);

  // cornija, a faixa da companhia e o capeamento da platibanda
  box(STONE, [0.12, 0.026, 1.004], [MOUTH + 0.022, TOP - 0.004, 0], true);
  box(paint, [0.012, 0.03, 0.72], [MOUTH - 0.008, TOP + 0.032, 0]);
  for (let k = 0; k < CREST.length - 1; k++) beam(STONE, [MOUTH + 0.04, CREST[k][1] + 0.01, CREST[k][0]], [MOUTH + 0.04, CREST[k + 1][1] + 0.01, CREST[k + 1][0]], 0.12, 0.024, true);

  // pilastras com a base e o remate
  for (const s of [-1, 1]) {
    const z = s * 0.415;
    box(stone, [0.07, TOP, 0.1], [MOUTH - 0.012, TOP / 2, z], true);
    box(STONE, [0.09, 0.05, 0.12], [MOUTH - 0.014, 0.025, z]);
    box(STONE, [0.09, 0.024, 0.12], [MOUTH - 0.014, TOP - 0.075, z]);
    // luminária dos dois lados da boca
    small(() => beam(BLACK, [MOUTH - 0.04, 0.4, z], [MOUTH - 0.085, 0.43, z], 0.008));
    b.props.lamp.push(new THREE.Matrix4().makeScale(0.42, 0.55, 0.42).setPosition(MOUTH - 0.088, 0.405, z));
  }
  b.props.glow.push(new THREE.Matrix4().makeScale(0.8, 1, 0.86).setPosition(-0.08, 0.071, 0).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)));

  // as aduelas em volta do arco, uma a uma, com a chave maior no alto; e as ombreiras
  const front = MOUTH - 0.03;
  const wedges = 11;
  for (let k = 0; k < wedges; k++) {
    const key = k === (wedges - 1) / 2;
    const [a0, a1] = [(k / wedges) * Math.PI + 0.012, ((k + 1) / wedges) * Math.PI - 0.012];
    const out = key ? 0.372 : 0.345;
    const on = (a: number, r: number, x: number): P3 => [x, MOUTH_SPRING + Math.sin(a) * r, Math.cos(a) * r];
    const ring = (x: number) => [on(a0, 0.262, x), on(a1, 0.262, x), on(a1, out, x), on(a0, out, x)];
    shape(skin([ring(MOUTH + 0.03), ring(key ? front - 0.012 : front)], { top: true }), VOUSSOIR[key ? 0 : k % 2]);
  }
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) box(VOUSSOIR[(k + 1) % 2], [0.06, 0.09, k % 2 ? 0.07 : 0.088], [MOUTH, 0.048 + k * 0.0955, s * (0.262 + (k % 2 ? 0.035 : 0.044))]);

  // dentro, a galeria escurece até sumir
  const stops = [MOUTH + 0.02, 0.24, 0.35, 0.49];
  const tube = (x: number) => opening.map(([z, y]): P3 => [x, y, z * 0.985]);
  LINING.forEach((mat, k) => (shape(skin([tube(stops[k]), tube(stops[k + 1])], { inside: true, open: true }), mat).castShadow = false));
  box(BLACK, [0.01, 0.57, 0.56], [0.488, 0.285, 0]);
  // e a via some no escuro junto com ela
  box(BLACK, [0.13, 0.07, 0.55], [0.425, 0.035, 0]);
  for (const reach of [0.16, 0.34]) shape(contactStrip([0.36, 0.0692, -0.262], [0.36, 0.0692, 0.262], [-reach, 0, 0]), CONTACT_STRIP);

  // muros laterais descendo até o chão, com o capeamento claro e um pilarete na ponta
  for (const s of [-1, 1]) {
    const [z0, z1] = [s * 0.43, s * 0.5];
    const foot = (y: (x: number) => number): P3[] => [[-0.5, y(-0.5), z0], [MOUTH, y(MOUTH), z0], [MOUTH, y(MOUTH), z1], [-0.5, y(-0.5), z1]];
    shape(skin([foot(() => -0.05), foot(wingTop)]), stone);
    beam(STONE, [-0.5, wingTop(-0.5) + 0.008, s * 0.463], [MOUTH, wingTop(MOUTH) + 0.008, s * 0.463], 0.094, 0.026, true);
    box(stone, [0.1, 0.17, 0.1], [-0.45, 0.085, s * 0.452], true);
    box(STONE, [0.12, 0.024, 0.12], [-0.45, 0.18, s * 0.452], true);
  }
  small(() => {
    for (const s of [-1, 1]) {
      shape(contactStrip([-0.5, 0.004, s * 0.429], [MOUTH, 0.004, s * 0.429], [0, 0, -s * 0.09]), CONTACT_STRIP);
      shape(contactStrip([MOUTH - 0.002, 0.004, s * 0.36], [MOUTH - 0.002, 0.3, s * 0.36], [0, 0, -s * 0.03], 0.3), CONTACT_STRIP);
    }
    // embaixo da cornija
    shape(contactStrip([MOUTH - 0.003, TOP - 0.018, -0.36], [MOUTH - 0.003, TOP - 0.018, 0.36], [0, -0.07, 0], 0.15), CONTACT_STRIP);
  });
  return b;
}

// ------------------------------------------------------------ o aterro

/** Altura do aterro acima da base do túnel no ponto (x, z) do portal. */
function fill(x: number, z: number) {
  const { smoothstep } = THREE.MathUtils;
  const along = x < MOUTH ? wingTop(x) - 0.05 : x < 0.5 ? THREE.MathUtils.lerp(wingTop(MOUTH) - 0.05, SOIL, smoothstep(x, MOUTH, 0.16)) : SOIL * (1 - smoothstep(x, 0.5, 1.5));
  return along * (1 - smoothstep(Math.abs(z), 0.5, 1.4));
}

/** maior dos dois, com a passagem de um para o outro arredondada */
function blend(ground: number, soil: number) {
  const k = 0.2;
  const h = THREE.MathUtils.clamp(0.5 + (0.5 * (soil - ground)) / k, 0, 1);
  return ground + (soil - ground) * h + k * h * (1 - h);
}

const CELLS = 6;
const EARTH = new THREE.Color(0x7a6a50);

/**
 * O chão que cobre as bocas de todos os túneis. Vai só até onde não há nada construído; ali acaba num corte de terra. `aRaise` = quanto
 * o ponto está acima do terreno: com uma ferramenta na mão o aterro se abaixa em volta do mouse, para não tampar a prévia.
 */
export function tunnelMounds(w: World, heightAt: (x: number, y: number) => number, colorAt: (x: number, y: number, out: THREE.Color) => void, elev: number): THREE.BufferGeometry {
  const N = w.size;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const raise: number[] = [];
  const index: number[] = [];
  const mouths = new Map<number, { x: number; y: number; dx: number; dy: number; base: number }[]>();
  const own = new Set<number>();
  for (const t of w.tunnels) {
    if (t.removed) continue;
    for (const [x, y, s] of [[t.x0, t.y0, 1], [t.x1, t.y1, -1]]) {
      const m = { x: x + 0.5, y: y + 0.5, dx: EDGE_DX[t.dir] * s, dy: EDGE_DY[t.dir] * s, base: t.h * elev };
      own.add(w.idx(x, y));
      for (const along of [0, 1]) {
        for (const side of [-1, 0, 1]) {
          const [tx, ty] = [x + m.dx * along - m.dy * side, y + m.dy * along + m.dx * side];
          if (!w.inside(tx, ty)) continue;
          const i = w.idx(tx, ty);
          mouths.set(i, [...(mouths.get(i) ?? []), m]);
        }
      }
    }
  }
  const open = (x: number, y: number) => {
    if (!w.inside(x, y)) return false;
    const i = w.idx(x, y);
    return (w.obj[i] === Obj.None || w.obj[i] === Obj.Trees) && !w.track[i] && !w.road[i] && !w.foundation[i] && w.bridgeAt[i] < 0 && !w.isWater(x, y);
  };
  const local = (m: { x: number; y: number; dx: number; dy: number }, x: number, y: number): [number, number] => [(x - m.x) * m.dx + (y - m.y) * m.dy, (y - m.y) * m.dx - (x - m.x) * m.dy];

  const known = new Map<string, number>();
  const color = new THREE.Color();
  /** o ponto (x, y) do mapa: a altura do aterro, ou um nada abaixo do chão onde ele já acabou */
  const vertex = (x: number, y: number, list: { x: number; y: number; dx: number; dy: number; base: number }[], fixed: boolean) => {
    const key = `${x.toFixed(3)} ${y.toFixed(3)}`;
    let v = known.get(key);
    if (v !== undefined) {
      if (fixed) raise[v] = 0;
      return v;
    }
    const ground = heightAt(x, y);
    let h = ground;
    for (const m of list) h = blend(h, m.base + fill(...local(m, x, y)));
    if (h < ground + 0.004) h = ground - 0.012;
    v = pos.length / 3;
    known.set(key, v);
    pos.push(x, h, y);
    uv.push(x / N, y / N);
    colorAt(x, y, color);
    col.push(color.r, color.g, color.b);
    raise.push(fixed ? 0 : Math.max(0, h - ground + 0.03));
    return v;
  };

  const cuts: [a: number, b: number, nx: number, nz: number][] = [];
  for (const [i, list] of mouths) {
    const tx = i % N;
    const ty = (i / N) | 0;
    const mine = own.has(i) ? list.find((m) => Math.abs(m.x - tx - 0.5) + Math.abs(m.y - ty - 0.5) < 0.1) : undefined;
    if (!mine && (own.has(i) || !open(tx, ty))) continue;
    // na borda vale o que os tiles do lado também veem
    const near = new Set(list);
    for (let e = 0; e < 4; e++) if (w.inside(tx + EDGE_DX[e], ty + EDGE_DY[e])) for (const m of mouths.get(w.idx(tx + EDGE_DX[e], ty + EDGE_DY[e])) ?? []) near.add(m);
    const all = [...near];
    const grid: number[] = [];
    for (let b = 0; b <= CELLS; b++) {
      for (let a = 0; a <= CELLS; a++) {
        let [x, y] = [tx + a / CELLS, ty + b / CELLS];
        if (mine) {
          // no tile da boca, só atrás da platibanda
          const [u] = local(mine, x, y);
          if (u < 0) {
            grid.push(-1);
            continue;
          }
          const back = Math.max(0, MOUTH + 0.06 - u);
          x += mine.dx * back;
          y += mine.dy * back;
        }
        grid.push(vertex(x, y, all, !!mine));
      }
    }
    const q = (a: number, b: number) => grid[b * (CELLS + 1) + a];
    for (let b = 0; b < CELLS; b++) {
      for (let a = 0; a < CELLS; a++) {
        const c = [q(a, b), q(a, b + 1), q(a + 1, b + 1), q(a + 1, b)];
        if (c.includes(-1)) continue;
        // tudo abaixo do terreno: não aparece
        if (!mine && c.every((v) => raise[v] <= 0.02 && pos[v * 3 + 1] < heightAt(pos[v * 3], pos[v * 3 + 2]))) continue;
        index.push(c[0], c[1], c[2], c[0], c[2], c[3]);
      }
    }
    if (mine) continue;
    // ao lado de uma obra o aterro não continua: fecha com um corte de terra
    for (let e = 0; e < 4; e++) {
      const [nx, ny] = [tx + EDGE_DX[e], ty + EDGE_DY[e]];
      if (w.inside(nx, ny) && (own.has(w.idx(nx, ny)) || open(nx, ny))) continue;
      for (let k = 0; k < CELLS; k++) {
        const side = (n: number) => (e === 0 ? q(n, 0) : e === 1 ? q(CELLS, n) : e === 2 ? q(n, CELLS) : q(0, n));
        cuts.push([side(k), side(k + 1), EDGE_DX[e], EDGE_DY[e]]);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const nor = Array.from(g.attributes.normal.array);
  for (const [a, b, nx, nz] of cuts) {
    if (raise[a] <= 0.04 && raise[b] <= 0.04) continue;
    const at = pos.length / 3;
    for (const [v, low] of [[a, 0], [b, 0], [b, 1], [a, 1]]) {
      const [x, z] = [pos[v * 3], pos[v * 3 + 2]];
      pos.push(x, low ? pos[v * 3 + 1] - raise[v] - 0.05 : pos[v * 3 + 1], z);
      nor.push(nx, 0, nz);
      uv.push(x / N, z / N);
      col.push(EARTH.r, EARTH.g, EARTH.b);
      raise.push(low ? 0 : raise[v]);
    }
    const cross = (pos[b * 3] - pos[a * 3]) * nz - (pos[b * 3 + 2] - pos[a * 3 + 2]) * nx;
    if (cross < 0) index.push(at, at + 1, at + 2, at, at + 2, at + 3);
    else index.push(at, at + 2, at + 1, at, at + 3, at + 2);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aRaise', new THREE.Float32BufferAttribute(raise, 1));
  g.setIndex(index);
  return g;
}
