import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '@engine/core/rng';
import { CARGO_IDS, type CargoId } from '@engine/economy/cargo';
import { Obj, type Station } from '@engine/world/types';
import type { World } from '@engine/world/World';
import { LiveBatch } from './instances';
import { blobGeometry, CONTACT_BLOB } from './contact';
import { freightTile, isFreightStation, stationTurned } from './freight';
import { WALK_TOP } from './roads';
import { makeHeapGeo } from './scenery';
import { ELEV } from './terrain';

/** Daqui em diante uma pessoa tem menos de 3 px. */
const PEOPLE_DIST = 62;
const CARGO_DIST = 120;
const SHIRTS = [0xc8483c, 0x3f74b8, 0xe0b040, 0xf0ebe0, 0x4a9162, 0x7a5a9c, 0xd98350, 0x35506e, 0x8a9aa8, 0xb8627c].map((c) => new THREE.Color(c));
const SKIN = [0xf0c8a4, 0xd9a47a, 0xa8714b, 0x7a4d33].map((c) => new THREE.Color(c));
type PileKind = 'heap' | 'log' | 'crate' | 'sack' | 'barrel' | 'cow';

/**
 * Como cada carga aparece esperando na estação: o tipo de monte, os tons e quanto cabe em cada um (menor = enche mais
 * depressa). Monte a granel e pilha de toras são um por plataforma e crescem; o resto vai se juntando, um do lado do outro.
 */
const look = (kind: PileKind, per: number, ...tones: number[]) => ({ kind, per, tones: tones.map((c) => new THREE.Color(c)) });
export const PILES: Partial<Record<CargoId, ReturnType<typeof look>>> = {
  coal: look('heap', 1.6, 0x2b2928),
  iron: look('heap', 1.6, 0xa2512f),
  stone: look('heap', 1.6, 0xbdb7a8),
  grain: look('heap', 1.6, 0xe6c25c),
  wood: look('log', 1.6, 0x86603f),
  cane: look('log', 1.6, 0x8fae48),
  steel: look('log', 1.6, 0x76838f),
  goods: look('crate', 1.1, 0xb98a55, 0xa8743f, 0x8f6b47),
  food: look('crate', 1.1, 0xe9eceb, 0xcfe0e6, 0xe4d9c4),
  oil: look('barrel', 1.2, 0x3a3a42, 0x2f5f58),
  fuel: look('barrel', 1.2, 0xc84336, 0xd8d2c4),
  coffee: look('sack', 1.2, 0xcdb483, 0xbfa26e, 0xd8c39a),
  roast: look('sack', 1.2, 0x8a5a3a, 0x744a30),
  cement: look('sack', 1.2, 0xcfd2cf, 0xb9bfbd),
  mail: look('sack', 1.3, 0xd9cba8, 0xc9b68c, 0x6f87a8),
  cattle: look('cow', 1.4, 0xf4f0e8, 0xb87a4e, 0xeadfcf),
};

/** Comprimento e largura da sombra de contato de cada monte, para uma cópia de tamanho 1. */
const FOOT: Record<PileKind, [number, number]> = { heap: [1.85, 2], log: [1.35, 2], crate: [2.1, 2.1], sack: [2.1, 2.1], barrel: [2.2, 2.2], cow: [1.6, 1.1] };

/** Alguém parado esperando: lugar, rumo e aparência (tudo tirado de `seed`). */
interface Spot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  seed: number;
}

interface Pile {
  kind: PileKind;
  m: THREE.Matrix4;
  tint: THREE.Color;
  shade: THREE.Matrix4 | null;
}

/** Quem anda para lá e para cá num trecho reto de calçada. */
interface Walker {
  /** ponta inicial do trecho, direção (0 = ao longo de x, 1 = de y) e comprimento */
  x: number;
  y: number;
  axis: 0 | 1;
  len: number;
  side: number;
  speed: number;
  seed: number;
}

interface Place {
  id: number;
  x: number;
  y: number;
  /** o que mudou desde a última montagem? */
  sign: string;
  spots: Spot[];
  piles: Pile[];
  /** onde os guindastes pegam cada carga: o alto de cada monte, contado da plataforma */
  stacks: Stack[];
}

export interface Stack {
  cargo: CargoId;
  x: number;
  z: number;
  top: number;
}

const colored = (g: THREE.BufferGeometry, shade: (y: number) => number) => {
  const f = g.index ? g.toNonIndexed() : g;
  f.deleteAttribute('uv');
  const p = f.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) col.fill(shade(p.getY(i)), i * 3, i * 3 + 3);
  f.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return f;
};

/** Corpo (roupa, tingida por pessoa) e cabeça (tom de pele) separados: a cor da cópia multiplica a malha inteira. */
function personParts() {
  const legs = colored(new THREE.CylinderGeometry(0.0125, 0.0105, 0.05, 6).translate(0, 0.025, 0), () => 0.28);
  const torso = colored(new THREE.CylinderGeometry(0.0125, 0.0185, 0.052, 7).translate(0, 0.074, 0), () => 1);
  const head = colored(new THREE.IcosahedronGeometry(0.0145, 1).translate(0, 0.115, 0), () => 1);
  const hair = colored(new THREE.SphereGeometry(0.0158, 7, 4, 0, Math.PI * 2, 0, Math.PI * 0.42).rotateZ(0.35).translate(-0.001, 0.1165, 0), () => 0.2);
  return { body: mergeGeometries([legs, torso]), head: mergeGeometries([head, hair]) };
}

/** Seis toras em pirâmide, ao longo de x (comprimento e largura 1), com as pontas claras. */
function logPile() {
  const parts: THREE.BufferGeometry[] = [];
  for (let q = 0; q < 3; q++) {
    for (let k = 0; k < 3 - q; k++) {
      const at = [(q + k) % 2 ? 0.03 : -0.02, 0.166 + q * 0.29, (k - (2 - q) / 2) * 0.335] as const;
      const wood = (r: number, len: number, shade: number) => parts.push(colored(new THREE.CylinderGeometry(r, r, len, 8).rotateZ(Math.PI / 2).translate(...at), () => shade));
      wood(0.166, 0.96, 0.86 + ((q * 2 + k) % 3) * 0.12);
      wood(0.134, 0.975, 1.75);
    }
  }
  return mergeGeometries(parts);
}

/** Tambor de pé, com os dois frisos. */
function barrel() {
  const ring = (y: number) => colored(new THREE.CylinderGeometry(0.52, 0.52, 0.06, 12).translate(0, y, 0), () => 0.7);
  return mergeGeometries([colored(new THREE.CylinderGeometry(0.48, 0.48, 1, 12).translate(0, 0.5, 0), (y) => (y > 0.9 ? 1.15 : 0.95)), ring(0.34), ring(0.68)]);
}

/** Boi de comprimento 1, olhando para +x. As manchas são só mais escuras: a cor vem da cópia. */
function cow() {
  const box = (l: number, h: number, d: number, x: number, y: number, z: number, shade: number) => colored(new THREE.BoxGeometry(l, h, d).translate(x, y, z), () => shade);
  const legs = [-0.32, 0.3].flatMap((x) => [-0.12, 0.12].map((z) => box(0.1, 0.4, 0.1, x, 0.2, z, 0.85)));
  return mergeGeometries([box(0.86, 0.4, 0.4, 0, 0.6, 0, 1), box(0.3, 0.41, 0.41, -0.14, 0.61, 0, 0.42), box(0.2, 0.26, 0.24, 0.46, 0.76, 0, 1), box(0.28, 0.22, 0.24, 0.6, 0.84, 0, 0.5), ...legs]);
}

/**
 * Vida no mapa: gente nas plataformas e pontos (tanta quanta estiver esperando), a carga parada na estação e pedestres nas
 * calçadas. Só o que está perto da câmera é desenhado.
 */
export class WorldLife {
  readonly group = new THREE.Group();
  /** a mancha escura embaixo do que está pousado no chão */
  readonly shades = new LiveBatch([{ geo: blobGeometry(), mat: CONTACT_BLOB, castShadow: false }]);
  private bodies: LiveBatch;
  private heads: LiveBatch;
  private piles: Record<Pile['kind'], LiveBatch>;
  private places: Place[] = [];
  private walkers: Walker[] = [];
  private timer = 0;
  private streetsDirty = true;
  private m = new THREE.Matrix4();
  private e = new THREE.Euler();
  private frustum = new THREE.Frustum();
  private ball = new THREE.Sphere(new THREE.Vector3(), 2.5);

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const { body, head } = personParts();
    this.bodies = new LiveBatch([{ geo: body, mat, castShadow: true, tint: true }]);
    this.heads = new LiveBatch([{ geo: head, mat, castShadow: false, tint: true }]);
    const crate = colored(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), (y) => (y > 0.5 ? 1.08 : 0.8));
    const sack = colored(new THREE.SphereGeometry(0.5, 8, 6).scale(1, 0.72, 0.8).translate(0, 0.32, 0), (y) => 0.72 + y * 0.45);
    const pile = (geo: THREE.BufferGeometry) => new LiveBatch([{ geo, mat, castShadow: true, tint: true }]);
    this.piles = { heap: pile(colored(makeHeapGeo(), (y) => 0.8 + y * 0.3)), crate: pile(crate), sack: pile(sack), log: pile(logPile()), barrel: pile(barrel()), cow: pile(cow()) };
    this.group.add(this.shades.group, this.bodies.group, this.heads.group, ...Object.values(this.piles).map((p) => p.group));
  }

  /** O desenho das cópias desta carga: os guindastes põem aqui a que está no gancho. */
  pileBatch(cargo: CargoId) {
    return this.piles[PILES[cargo]!.kind];
  }

  stacksOf(station: number): readonly Stack[] {
    return this.places.find((p) => p.id === station)?.stacks ?? [];
  }

  /** Ruas ou estações mudaram de lugar. */
  invalidate() {
    this.streetsDirty = true;
    this.timer = 0;
  }

  reset() {
    this.places = [];
    this.walkers = [];
    this.invalidate();
  }

  update(w: World, camera: THREE.PerspectiveCamera, time: number, dt: number, night: boolean) {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.5;
      this.places = w.stations.filter((s) => !s.removed && s.tiles.length).map((s) => this.furnish(w, s, this.places.find((p) => p.id === s.id)));
      if (this.streetsDirty) {
        this.streetsDirty = false;
        this.walkers = findWalkers(w);
      }
    }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eye = camera.position;
    const seen = (x: number, y: number, z: number, reach: number) => {
      const d = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2;
      return d < reach * reach && this.frustum.intersectsSphere(((this.ball.center.x = x), (this.ball.center.y = y), (this.ball.center.z = z), this.ball));
    };

    for (const p of this.places) {
      if (Math.hypot(p.x - eye.x, p.y - eye.z) > CARGO_DIST + 12) continue;
      for (const q of p.piles) {
        const e = q.m.elements;
        if (!seen(e[12], e[13], e[14], CARGO_DIST)) continue;
        this.piles[q.kind].add(q.m, q.tint);
        // o que está em cima de outro volume não toca o chão
        if (q.shade) this.shades.add(q.shade);
      }
      for (const s of p.spots) {
        if (!seen(s.x, s.y, s.z, PEOPLE_DIST)) continue;
        // muda o peso de uma perna para a outra e olha em volta de vez em quando
        const look = Math.sin(time * 0.35 + s.seed * 3.7);
        this.person(s.x, s.y, s.z, s.yaw + look * look * look * 0.9, Math.sin(time * 1.3 + s.seed) * 0.03, s.seed);
      }
    }
    for (const k of this.walkers) {
      if (night && k.seed % 3) continue;
      const lap = k.len * 2;
      const at = (time * k.speed + k.seed * 0.731) % lap;
      const back = at > k.len;
      const d = back ? lap - at : at;
      const x = k.axis ? k.x + 0.5 + k.side : k.x + d;
      const z = k.axis ? k.y + d : k.y + 0.5 + k.side;
      if (Math.abs(x - eye.x) > PEOPLE_DIST || Math.abs(z - eye.z) > PEOPLE_DIST) continue;
      const y = w.surfaceZ(x, z) * ELEV + WALK_TOP;
      if (!seen(x, y, z, PEOPLE_DIST)) continue;
      const step = Math.sin(time * k.speed * 62 + k.seed);
      this.person(x, y + Math.abs(step) * 0.004, z, (k.axis ? -Math.PI / 2 : 0) + (back ? Math.PI : 0), step * 0.07, k.seed);
    }
    this.bodies.commit();
    this.heads.commit();
    this.shades.commit();
    for (const p of Object.values(this.piles)) p.commit();
  }

  private person(x: number, y: number, z: number, yaw: number, lean: number, seed: number) {
    const tall = 0.92 + hash2(seed, 5, 611) * 0.2;
    this.m.makeRotationFromEuler(this.e.set(lean, yaw, 0, 'YXZ'));
    for (let i = 0; i < 12; i++) this.m.elements[i] *= tall;
    this.m.setPosition(x, y, z);
    this.bodies.add(this.m, SHIRTS[Math.floor(hash2(seed, 1, 601) * SHIRTS.length)]);
    this.heads.add(this.m, SKIN[Math.floor(hash2(seed, 2, 607) * SKIN.length)]);
  }

  /** Lugares de quem espera e montes de carga da estação. Quem já estava lá não troca de lugar. */
  private furnish(w: World, st: Station, old?: Place): Place {
    const waiting = (c: string) => st.cargo?.[c]?.waiting ?? 0;
    // muita gente não cabe: cresce devagar depois das primeiras dezenas
    const people = Math.round(Math.sqrt(waiting('pax')) * 1.9);
    const loads = CARGO_IDS.flatMap((c) => {
      const how = PILES[c];
      const n = waiting(c);
      return how && n > 0 ? [{ c, ...how, size: Math.ceil(Math.sqrt(n) / how.per) }] : [];
    });
    const sign = [people, ...loads.map((l) => l.c + l.size), ...st.tiles.map((t) => `${t.x},${t.y}`)].join('|');
    if (old?.sign === sign) return old;
    const place: Place = { id: st.id, x: st.tiles[0].x, y: st.tiles[0].y, sign, spots: [], piles: [], stacks: [] };

    const n = st.tiles.length;
    st.tiles.forEach((t, k) => {
      const i = w.idx(t.x, t.y);
      const rail = w.obj[i] === Obj.Station;
      const truckStop = !rail && (w.objData[i] & 1) === 1;
      const freight = rail && isFreightStation(w, t.x, t.y);
      // na última plataforma a beirada é do trilho dos guindastes
      const edge = freight && !freightTile(w, t.x, t.y).more;
      const turned = rail ? stationTurned(w, t.x, t.y, w.objData[i]) : ((w.objData[i] >> 1) & 1) === 1;
      const base = w.surfaceZ(t.x + 0.5, t.y + 0.5) * ELEV + (rail ? 0.14 : truckStop ? 0.02 : WALK_TOP);
      /** ponto do tile: `u` ao longo da via, `v` para o lado */
      // a estação de carga vira para o outro lado (`freightBack`)
      const spin = !turned ? 0 : freight ? 1 : -1;
      const at = (u: number, v: number): [number, number] => (spin ? [t.x + 0.5 + v * spin, t.y + 0.5 - u * spin] : [t.x + 0.5 + u, t.y + 0.5 + v]);
      const turn = (spin * Math.PI) / 2;

      // cada tile recebe a sua parte; o lugar de cada um sai sempre igual, então a fila cresce sem embaralhar
      const mine = Math.min(rail ? 16 : 9, Math.floor(people / n) + (k < people % n ? 1 : 0));
      for (let q = 0; q < mine && !truckStop; q++) {
        const seed = t.x * 131 + t.y * 977 + q * 17;
        const side = freight ? 1 : q % 2 ? 1 : -1;
        const u = (hash2(seed, 3, 617) - 0.5) * (rail ? 0.9 : 0.4);
        const v = side * (rail ? 0.235 + hash2(seed, 4, 619) * 0.1 : 0.27 + hash2(seed, 4, 619) * 0.04);
        const [x, z] = at(u, v);
        place.spots.push({ x, y: base, z, yaw: turn + side * (Math.PI / 2) + (hash2(seed, 6, 631) - 0.5) * 1.6, seed });
      }

      const put = (kind: Pile['kind'], u: number, v: number, size: [number, number, number], tint: THREE.Color, yaw = 0, lift = 0) => {
        const [x, z] = at(u, v);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(x, base + lift, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, turn + yaw, 0)), new THREE.Vector3(...size));
        const [l, d] = FOOT[kind];
        const shade = lift ? null : new THREE.Matrix4().makeRotationY(turn + yaw).scale(new THREE.Vector3(size[0] * l, 1, size[2] * d)).setPosition(x, base + 0.0035, z);
        place.piles.push({ kind, m, tint, shade });
      };
      const stack = (cargo: CargoId, u: number, v: number, top: number) => {
        const [x, z] = at(u, v);
        if (freight) place.stacks.push({ cargo, x, z, top });
      };
      const share = (total: number) => Math.min(6, Math.floor(total / n) + (k < total % n ? 1 : 0));
      // fundo da plataforma, longe de quem espera e do trem
      const back = truckStop ? 0.36 : edge ? 0.36 : rail ? 0.4 : 0.31;
      const from = truckStop ? 0.43 : -0.4;
      const slot = (q: number): [number, number] => (truckStop ? [q % 2 ? from : -from, q % 4 < 2 ? back : -back] : [from + q * 0.155, back]);
      let used = 0;
      for (const l of loads) {
        const n = share(l.size);
        const seed = t.x * 7 + t.y * 13 + l.c.length;
        const tint = (q: number) => l.tones[(seed + q) % l.tones.length];
        if (!n || used >= 6) continue;
        if (l.kind === 'heap') {
          const grow = 0.13 + n * 0.022;
          if (freight) {
            // mais comprido do que largo, para não sair da plataforma
            const [u, v] = [used ? 0.22 : loads.length > 1 ? -0.18 : -0.1, edge ? 0.325 : 0.37];
            put('heap', u, v, [Math.min(loads.length > 1 ? 0.3 : 0.55, grow * 2.1), grow * 0.72, Math.min(edge ? 0.15 : 0.2, grow)], tint(0));
            stack(l.c, u, v, grow * 0.72);
          } else put('heap', truckStop ? 0.43 : used ? 0.22 : -0.16, back - 0.03, [grow * (truckStop ? 0.8 : 1.5), grow * 0.72, grow], tint(0), 0.3);
          used += 3;
          continue;
        }
        if (l.kind === 'log') {
          const grow = 0.1 + n * 0.018;
          const [u, v] = [truckStop ? 0.43 : used ? 0.22 : -0.14, edge ? 0.325 : back - 0.02];
          put('log', u, v, [truckStop ? 0.13 : 0.34, grow, Math.min(edge ? 0.19 : 1, grow * 1.15)], tint(0));
          stack(l.c, u, v, grow * 0.91);
          used += 3;
          continue;
        }
        // com mais de uma carga esperando, cada uma fica com metade do espaço
        for (let q = 0; q < Math.min(n, loads.length > 1 ? 3 : 6) && used < 6; q++, used++) {
          const [u, v] = slot(used);
          const r = (k: number) => hash2(seed + q, k, 641);
          if (l.kind === 'crate') {
            const s = 0.085 + r(1) * 0.035;
            put('crate', u, v, [s * 1.15, s, s], tint(q), (r(2) - 0.5) * 0.5);
            const two = r(3) > 0.45;
            if (two) put('crate', u + 0.01, v, [s * 0.8, s * 0.75, s * 0.75], tint(q + 1), 0.5, s);
            stack(l.c, u, v, two ? s * 1.75 : s);
          } else if (l.kind === 'cow') put('cow', u, v - 0.01, [0.115, 0.115, 0.115], tint(q), r(2) * 6.28);
          else if (l.kind === 'barrel') for (let j = 0; j < 3; j++) put('barrel', u + (j - 1) * 0.044, v + (j % 2 ? -0.038 : 0), [0.046, 0.066, 0.046], tint(q + (j === 1 ? 1 : 0)));
          else for (let j = 0; j < 3; j++) put('sack', u + (j - 1) * 0.036, v + (j % 2) * 0.03, [0.056, 0.06, 0.05], tint(q + j), j * 1.3 + seed, j === 1 ? 0.028 : 0);
          if (l.kind === 'sack') stack(l.c, u, v, 0.07);
        }
      }
    });
    return place;
  }

  dispose() {
    for (const b of [this.shades, this.bodies, this.heads, ...Object.values(this.piles)]) b.dispose();
    this.group.removeFromParent();
  }
}

/** Trechos retos de rua de cidade e quem passeia neles: mais gente onde a cidade é maior. */
function findWalkers(w: World): Walker[] {
  const out: Walker[] = [];
  const N = w.size;
  /** 0 = rua reta ao longo de x, 1 = ao longo de y, −1 = esquina, cruzamento ou outra coisa */
  const straight = (x: number, y: number) => {
    if (!w.inside(x, y)) return -1;
    const i = w.idx(x, y);
    if (!w.roadTown[i] || w.track[i] || w.obj[i] !== Obj.None) return -1;
    return w.road[i] === 0b1010 ? 0 : w.road[i] === 0b0101 ? 1 : -1;
  };
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (!w.roadTown[y * N + x]) continue;
      const axis = straight(x, y);
      if (axis < 0) continue;
      const [dx, dy] = axis ? [0, 1] : [1, 0];
      if (straight(x - dx, y - dy) === axis) continue;
      let len = 1;
      while (straight(x + dx * len, y + dy * len) === axis) len++;
      const town = w.nearestTown(x, y);
      const busy = Math.min(1.7, 0.5 + (town?.population ?? 0) / 2600);
      const crowd = Math.floor(len * busy + hash2(x, y, 653));
      for (let q = 0; q < Math.min(8, crowd); q++) {
        const seed = x * 389 + y * 1543 + q * 71;
        const side = (hash2(seed, 1, 659) < 0.5 ? -1 : 1) * (0.255 + hash2(seed, 2, 661) * 0.05);
        out.push({ x, y, axis: axis as 0 | 1, len, side, speed: 0.13 + hash2(seed, 3, 673) * 0.09, seed });
      }
    }
  }
  return out;
}

