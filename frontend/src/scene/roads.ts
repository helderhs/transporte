import * as THREE from 'three';
import { ROAD_HALF, TURN_INSET } from '@engine/sim/RoadVehicle';
import { EDGE_DX, EDGE_DY, Obj, opposite } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { StripBuilder, type Band, type PathPoint } from './strips';
import { ROAD_COLS } from './textures';

/** Topo do asfalto acima do terreno. */
export const ROAD_TOP = 0.04;
/** Calçada: topo e borda externa. */
export const WALK_TOP = 0.062;
const WALK_OUT = 0.34;
const SHOULDER_OUT = 0.3;
/** faixa junto à borda (linha branca / sarjeta) que acompanha as esquinas */
const RIM = 0.05;
/** começo do arco, medido do centro do tile */
const TURN_AT = 0.5 - TURN_INSET;

const H = ROAD_HALF;

/** Coluna da textura no afastamento o (−H..H) da pista. */
function laneU(town: boolean, o: number) {
  const [a, b] = town ? ROAD_COLS.town : ROAD_COLS.country;
  return a + ((o + H) / (2 * H)) * (b - a);
}
const mix = ([a, b]: readonly [number, number], t: number) => a + (b - a) * t;

/** O que vem depois da borda do asfalto: meio-fio e calçada na cidade, acostamento de terra no campo. side = −1 esquerda, +1 direita. */
function verge(town: boolean, side: 1 | -1, base = 0): { bands: Band[]; wobble: number } {
  const p = (d: number, h: number, u: number): [number, number, number] => [(base + d) * side, h, u];
  const pts = town
    ? [
        p(0, ROAD_TOP - 0.004, mix(ROAD_COLS.walk, 0)),
        p(0, WALK_TOP, mix(ROAD_COLS.walk, 0.04)),
        p(WALK_OUT - H, WALK_TOP, mix(ROAD_COLS.walk, 0.94)),
        p(WALK_OUT - H, -0.02, mix(ROAD_COLS.walk, 1)),
      ]
    : [p(0, ROAD_TOP, mix(ROAD_COLS.gravel, 0)), p(SHOULDER_OUT - H, -0.008, mix(ROAD_COLS.gravel, 1))];
  const bands: Band[] = [];
  for (let k = 0; k < pts.length - 1; k++) bands.push(side > 0 ? { from: pts[k], to: pts[k + 1] } : { from: pts[k + 1], to: pts[k] });
  return { bands, wobble: town ? 0 : 0.03 };
}

/** Tile com calçada: rua da cidade ou parada de ônibus/caminhão. */
export function hasSidewalk(w: World, x: number, y: number) {
  if (!w.inside(x, y)) return false;
  const i = w.idx(x, y);
  return w.road[i] !== 0 && w.obj[i] !== Obj.Depot && w.obj[i] !== Obj.BridgeHead && (!!w.roadTown[i] || w.obj[i] === Obj.RoadStop);
}

function arc(cx: number, cz: number, r: number, ax: number, az: number, bx: number, bz: number, total: number, steps: number, s0: number, s1: number, flip: 1 | -1): PathPoint[] {
  const out: PathPoint[] = [];
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const c = Math.cos(t * total);
    const q = Math.sin(t * total);
    const dx = ax * c + bx * q;
    const dz = az * c + bz * q;
    out.push({ x: cx + dx * r, z: cz + dz * r, nx: dx * flip, nz: dz * flip, s: s0 + (s1 - s0) * t });
  }
  return out;
}

/** Desenha as estradas do tile numa malha só: pista com faixas, esquinas arredondadas, calçada ou acostamento. */
export function addRoadTile(b: StripBuilder, w: World, x: number, y: number) {
  const i = w.idx(x, y);
  const mask = w.road[i];
  const town = hasSidewalk(w, x, y);
  const cx = x + 0.5;
  const cz = y + 0.5;
  const arms = [0, 1, 2, 3].filter((e) => mask & (1 << e));
  const dir = (e: number): [number, number] => [EDGE_DX[e], EDGE_DY[e]];
  const line = (x0: number, z0: number, x1: number, z1: number, s0: number, s1: number, steps: number): PathPoint[] => {
    const l = Math.hypot(x1 - x0, z1 - z0) || 1;
    const nx = -(z1 - z0) / l;
    const nz = (x1 - x0) / l;
    return Array.from({ length: steps + 1 }, (_, k) => {
      const t = k / steps;
      return { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t, nx, nz, s: s0 + (s1 - s0) * t };
    });
  };
  const verges = (path: PathPoint[], side: 1 | -1, base: number) => {
    const v = verge(town, side, base);
    for (const band of v.bands) b.band(path, band, undefined, v.wobble);
  };

  if (arms.length === 2) {
    // reta ou curva: uma seção inteira ao longo do eixo
    const [e0, e1] = arms;
    const [ax, az] = dir(e0);
    const [bx, bz] = dir(e1);
    let path: PathPoint[];
    if (e1 === opposite(e0)) path = line(cx + ax * 0.5, cz + az * 0.5, cx + bx * 0.5, cz + bz * 0.5, 0, 1, 4);
    else {
      const r = TURN_AT;
      const qx = cx + (ax + bx) * r;
      const qz = cz + (az + bz) * r;
      const total = 2 * TURN_INSET + (Math.PI / 2) * r;
      const k = TURN_INSET / total;
      // da borda e0 à e1 o centro do arco fica à esquerda ou à direita
      const right = az * bx - ax * bz > 0;
      path = [
        ...line(cx + ax * 0.5, cz + az * 0.5, cx + ax * r, cz + az * r, 0, k, 1),
        ...arc(qx, qz, r, -bx, -bz, -ax, -az, Math.PI / 2, 10, k, 1 - k, right ? -1 : 1).slice(1),
        ...line(cx + bx * r, cz + bz * r, cx + bx * 0.5, cz + bz * 0.5, 1 - k, 1, 1).slice(1),
      ];
    }
    b.band(path, { from: [-H, ROAD_TOP, laneU(town, -H)], to: [H, ROAD_TOP, laneU(town, H)] });
    verges(path, -1, H);
    verges(path, 1, H);
  } else {
    /** contorno do asfalto, com o lado de fora à direita: faixa da borda + calçada/acostamento */
    const edge = (path: PathPoint[]) => {
      b.band(path, { from: [-RIM, ROAD_TOP, laneU(town, H - RIM)], to: [0, ROAD_TOP, laneU(town, H)] });
      verges(path, 1, 0);
    };
    const inner: [number, number][] = [];
    const plain = (px: number, pz: number) => b.vertex(px, ROAD_TOP, pz, mix(ROAD_COLS.plain, px - x), pz - y);

    if (arms.length === 1) {
      // fim de rua: meia-volta arredondada
      const [ax, az] = dir(arms[0]);
      const sx = az;
      const sz = -ax;
      const turn = arc(cx, cz, H, sx, sz, -ax, -az, Math.PI, 14, 0.5, 1.2, 1);
      edge([
        ...line(cx + ax * 0.5 + sx * H, cz + az * 0.5 + sz * H, cx + sx * H, cz + sz * H, 0, 0.5, 2),
        ...turn.slice(1),
        ...line(cx - sx * H, cz - sz * H, cx + ax * 0.5 - sx * H, cz + az * 0.5 - sz * H, 1.2, 1.7, 2).slice(1),
      ]);
      const mid = line(cx + ax * 0.5, cz + az * 0.5, cx, cz, 0, 0.5, 2);
      // duas metades, com vértice no centro: é onde o leque da ponta se apoia (sem isso abre fresta em tile dobrado)
      const half = (o0: number, o1: number) => b.band(mid, { from: [o0, ROAD_TOP, laneU(town, o0)], to: [o1, ROAD_TOP, laneU(town, o1)] });
      half(-(H - RIM), 0);
      half(0, H - RIM);
      for (const p of turn) inner.push([cx + p.nx * (H - RIM), cz + p.nz * (H - RIM)]);
      const c = plain(cx, cz);
      const v = inner.map(([px, pz]) => plain(px, pz));
      for (let k = 0; k < v.length - 1; k++) b.tri(c, v[k], v[k + 1]);
    } else if (arms.length >= 3) {
      const r = TURN_AT - H;
      for (let e = 0; e < 4; e++) {
        const f = (e + 1) & 3;
        const [ex, ez] = dir(e);
        const [fx, fz] = dir(f);
        if (!(mask & (1 << e))) {
          // lado sem saída: borda reta de ponta a ponta
          const stops = [-TURN_AT, -TURN_AT / 2, 0, TURN_AT / 2, TURN_AT];
          edge([-0.5, ...stops, 0.5].map((k) => ({ x: cx + ex * H + ez * k, z: cz + ez * H - ex * k, nx: ex, nz: ez, s: k + 0.5 })));
          // os mesmos pontos da borda, para o miolo encostar nela sem fresta
          for (const k of stops) inner.push([cx + ex * (H - RIM) + ez * k, cz + ez * (H - RIM) - ex * k]);
        } else {
          // braço: faixa de pedestres na cidade
          const cross = (d0: number, d1: number, u: (o: number) => number) =>
            b.band(line(cx + ex * d1, cz + ez * d1, cx + ex * d0, cz + ez * d0, d1, d0, 1), {
              from: [-(H - RIM), ROAD_TOP, u(-(H - RIM))],
              to: [H - RIM, ROAD_TOP, u(H - RIM)],
            });
          const flat = (o: number) => mix(ROAD_COLS.plain, 0.5 + o);
          if (town && !w.track[i]) {
            cross(TURN_AT, 0.412, flat);
            cross(0.412, 0.486, (o) => mix(ROAD_COLS.zebra, (o + H) / (2 * H)));
            cross(0.486, 0.5, flat);
          } else cross(TURN_AT, 0.5, flat);
        }
        if (mask & (1 << e) && mask & (1 << f)) {
          // esquina: arco em volta do canto do tile
          const qx = cx + (ex + fx) * TURN_AT;
          const qz = cz + (ez + fz) * TURN_AT;
          const bend = arc(qx, qz, r, -ex, -ez, -fx, -fz, Math.PI / 2, 7, TURN_INSET, 0.4, -1);
          edge([
            ...line(cx + fx * 0.5 + ex * H, cz + fz * 0.5 + ez * H, cx + fx * TURN_AT + ex * H, cz + fz * TURN_AT + ez * H, 0, TURN_INSET, 1),
            ...bend.slice(1),
            ...line(cx + ex * TURN_AT + fx * H, cz + ez * TURN_AT + fz * H, cx + ex * 0.5 + fx * H, cz + ez * 0.5 + fz * H, 0.4, 0.5, 1).slice(1),
          ]);
          for (const p of bend) inner.push([p.x - p.nx * RIM, p.z - p.nz * RIM]);
        }
      }
      // miolo do cruzamento, em leque a partir do centro
      inner.sort((p, q) => Math.atan2(p[1] - cz, p[0] - cx) - Math.atan2(q[1] - cz, q[0] - cx));
      const c = plain(cx, cz);
      const v = inner.map(([px, pz]) => plain(px, pz));
      for (let k = 0; k < v.length; k++) b.tri(c, v[(k + 1) % v.length], v[k]);
    }
  }

  // a calçada termina onde a cidade acaba: fecha a ponta
  if (town)
    for (const e of arms) {
      if (hasSidewalk(w, x + EDGE_DX[e], y + EDGE_DY[e])) continue;
      const [ex, ez] = dir(e);
      for (const s of [-1, 1]) {
        const at = (o: number, h: number, u: number) => b.vertex(cx + ex * 0.5 - ez * o * s, h, cz + ez * 0.5 + ex * o * s, mix(ROAD_COLS.walk, u), 0);
        const p = [at(H, WALK_TOP, 0.1), at(WALK_OUT, WALK_TOP, 0.9), at(WALK_OUT, -0.02, 1), at(H, 0, 0)];
        if (s > 0) {
          b.tri(p[0], p[1], p[2]);
          b.tri(p[0], p[2], p[3]);
        } else {
          b.tri(p[0], p[2], p[1]);
          b.tri(p[0], p[3], p[2]);
        }
      }
    }
}

/** Entrada da garagem: asfalto da rua até o portão. */
export function addDepotApron(b: StripBuilder, x: number, y: number, e: number) {
  const ex = EDGE_DX[e];
  const ez = EDGE_DY[e];
  const cx = x + 0.5;
  const cz = y + 0.5;
  const path: PathPoint[] = [0.5, 0.35, 0.18].map((d) => ({ x: cx + ex * d, z: cz + ez * d, nx: ez, nz: -ex, s: d }));
  b.band(path, { from: [-H, ROAD_TOP, mix(ROAD_COLS.plain, 0.5 - H)], to: [H, ROAD_TOP, mix(ROAD_COLS.plain, 0.5 + H)] });
  for (const side of [-1, 1] as const) {
    const v = verge(false, side, H);
    for (const band of v.bands) b.band(path, band, undefined, v.wobble);
  }
}

/** Pista com calçada estreita para o tabuleiro das pontes, ao longo de X, com a laje em y = 0. */
export function makeBridgeRoad(len: number, mat: THREE.Material): THREE.Mesh {
  const b = new StripBuilder(() => 0);
  // faixa tracejada inteira por tile; um remendo curto pega só o começo da textura, sem tracejado
  const end = len < 0.5 ? len : Math.max(1, Math.round(len));
  const path: PathPoint[] = [-1, 1].map((k) => ({ x: (k * len) / 2, z: 0, nx: 0, nz: 1, s: k < 0 ? 0 : end }));
  const out = 0.31;
  b.band(path, { from: [-H, ROAD_TOP, laneU(true, -H)], to: [H, ROAD_TOP, laneU(true, H)] });
  const u = (t: number) => mix(ROAD_COLS.walk, t);
  b.band(path, { from: [H, ROAD_TOP - 0.004, u(0)], to: [H, WALK_TOP, u(0.04)] });
  b.band(path, { from: [H, WALK_TOP, u(0.04)], to: [out, WALK_TOP, u(0.8)] });
  b.band(path, { from: [out, WALK_TOP, u(0.8)], to: [out, 0, u(1)] });
  b.band(path, { from: [-H, WALK_TOP, u(0.04)], to: [-H, ROAD_TOP - 0.004, u(0)] });
  b.band(path, { from: [-out, WALK_TOP, u(0.8)], to: [-H, WALK_TOP, u(0.04)] });
  b.band(path, { from: [-out, 0, u(1)], to: [-out, WALK_TOP, u(0.8)] });
  return b.build(mat);
}
