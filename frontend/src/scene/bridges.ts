import * as THREE from 'three';
import { CONTACT_STRIP, contactStrip } from './contact';
import { type Built, DARK, DECK_JOINT, DECK_LIP, newBuilt, pieceKit, type P3, skin, solid, STEEL, STONE } from './pieces';
import { GAUGE } from './rails';
import { makeBridgeRoad, ROAD_TOP, WALK_TOP } from './roads';

/**
 * As pontes. A de trem é uma fila de vãos: os curtos têm uma viga baixa de cada lado, os compridos um arco de aço na cor da
 * companhia. A de rua é uma laje com a viga que engrossa em curva até cada pilar. O pilar fica sempre na emenda de dois vãos, que cai
 * na borda de um tile: assim nunca está no caminho do que atravessa por baixo.
 * Tudo em medidas a partir do meio do tile, com a ponte ao longo de x e o tabuleiro em y = 0.
 */

export interface BridgeMaterials {
  stone: THREE.Material;
  concrete: THREE.Material;
  steelDark: THREE.Material;
  ballast: THREE.Material;
  tie: THREE.Material;
  rail: THREE.Material;
  road: THREE.Material;
  roadGuard: THREE.Material;
}

/** O aço pintado dos arcos: claro, para a ponte não virar uma grade preta. */
const PAINTED = solid(0x93a0ab);
const PAINTED_DARK = solid(0x66737f);
const GIRDER = solid(0x46525d);
const PLANKS = solid(0x7b6a55);
const NICHE = solid(0x716c63);
const DAMP = solid(0x6d6c5c);

/** comprimento que cada vão procura ter, em tiles */
const IDEAL = 4.2;
/** a partir daqui o vão tem arco; menor que isto, só a viga dos lados */
const ARCH_FROM = 3;
/** altura mínima das travessas entre os dois arcos: o trem passa embaixo */
const CLEAR = 0.55;

/** o vão mais comprido que `bridgeParts` faz */
export const SPAN_MAX = 6;

const partsOf = new Map<number, number[]>();

/** Em que vãos se divide uma ponte de `span` tiles entre as cabeceiras: sempre igual de um lado e do outro, com o maior no meio. */
export function bridgeParts(span: number): number[] {
  const known = partsOf.get(span);
  if (known) return known;
  let n = 1;
  for (let k = 2; k <= span; k++) if ((k % 2 || span % 2 === 0) && Math.abs(span / k - IDEAL) < Math.abs(span / n - IDEAL)) n = k;
  const parts = Array.from({ length: n }, () => Math.floor(span / n));
  let extra = span % n;
  const mid = (n - 1) / 2;
  if (n % 2 && (n === 3 || extra % 2)) {
    const all = n === 3 ? extra : 1;
    parts[mid] += all;
    extra -= all;
  }
  for (let k = n % 2 ? 1 : 0.5; extra > 0; k++, extra -= 2) for (const s of [-1, 1]) parts[mid + s * k]++;
  partsOf.set(span, parts);
  return parts;
}

/** Um tile de ponte dentro do vão dele. */
export interface SpanTile {
  /** tiles do vão, e qual deles é este (a partir de 0) */
  len: number;
  at: number;
  /** o vão acaba num pilar (e não na cabeceira) */
  pier: boolean;
}

/** O tile `k` (0 = o primeiro depois da cabeceira) de uma ponte de `span` tiles. */
export function spanTile(span: number, k: number): SpanTile {
  const parts = bridgeParts(span);
  let at = k;
  let p = 0;
  while (at >= parts[p]) at -= parts[p++];
  return { len: parts[p], at, pier: at === parts[p] - 1 && p < parts.length - 1 };
}

/** Altura do arco (ou do alto da viga lateral) a `u` tiles do começo do vão. */
const rise = (len: number, u: number) => ((len < ARCH_FROM ? 0.07 + 0.045 * len : 0.4 + 0.1 * len) * 4 * u * (len - u)) / (len * len);

type Kit = ReturnType<typeof pieceKit>;

/** Lastro, dormentes e trilhos, ou a pista. `rails` = comprimento dos trilhos: na quebra da rampa, a emenda deles não cai no fim do lastro. */
function surface(b: Built, { box }: Kit, len: number, road: boolean, m: BridgeMaterials, rails = len + 0.04) {
  if (road) {
    b.group.add(makeBridgeRoad(len, m.road));
    return;
  }
  box(m.ballast, [len, 0.036, 0.44], [0, 0.018, 0]);
  const n = Math.max(6, Math.round(len / 0.095));
  for (let k = 0; k < n; k++) b.ties.push(new THREE.Matrix4().makeScale(0.043, 0.022, 0.29).setPosition(((k + 0.5) / n - 0.5) * len, 0.034, 0));
  for (const s of [-GAUGE, GAUGE]) {
    box(m.steelDark, [rails, 0.014, 0.025], [0, 0.049, s]);
    box(m.rail, [rails, 0.012, 0.018], [0, 0.06, s], true);
  }
}

/** Um tile do vão da ponte de trem. */
export function railSpan(t: SpanTile, m: BridgeMaterials, paint: THREE.Material): Built {
  const b = newBuilt();
  const kit = pieceKit(b.group, b.fine);
  const { box, beam, shape, small } = kit;
  const { len, at } = t;

  box(m.concrete, [1.002, 0.05, 0.68], [0, -0.025, 0], true);
  for (const s of [-1, 1]) {
    box(GIRDER, [1.002, 0.056, 0.045], [0, -0.077, s * 0.27]);
    // longarina de fora, onde os pendurais do arco se prendem, e o passadiço
    box(PAINTED_DARK, [1.002, 0.075, 0.028], [0, -0.008, s * 0.352], true);
    box(PLANKS, [1.002, 0.012, 0.1], [0, 0.006, s * 0.274]);
  }
  surface(b, kit, 1, false, m);
  small(() => {
    // vigas transversais, que se veem por baixo
    for (const x of [-0.375, -0.125, 0.125, 0.375]) box(STEEL, [0.02, 0.04, 0.6], [x, -0.07, 0]);
    for (const s of [-1, 1]) for (let k = 0; k < 7; k++) box(DARK, [0.005, 0.0126, 0.1], [(k + 0.5) / 7 - 0.5, 0.0062, s * 0.274]);
    for (const s of [-1, 1]) shape(contactStrip([-0.5, 0.0128, s * 0.336], [0.5, 0.0128, s * 0.336], [0, 0, -s * 0.06], 0.25), CONTACT_STRIP);
  });

  if (len < ARCH_FROM) sideGirders();
  else arches();
  return b;

  /** viga cheia, mais alta no meio do vão, com os reforços e a mesa de cima na cor da companhia */
  function sideGirders() {
    const top = (x: number) => 0.05 + rise(len, at + 0.5 + x);
    const xs = [-0.5, -0.25, 0, 0.25, 0.5];
    for (const s of [-1, 1]) {
      const z = s * 0.352;
      for (let k = 0; k < 4; k++) {
        const [x0, x1] = [xs[k], xs[k + 1]];
        shape(skin([[[x0, 0, z - 0.009], [x1, 0, z - 0.009], [x1, 0, z + 0.009], [x0, 0, z + 0.009]], [[x0, top(x0), z - 0.009], [x1, top(x1), z - 0.009], [x1, top(x1), z + 0.009], [x0, top(x0), z + 0.009]]]), PAINTED);
        beam(paint, [x0, top(x0), z], [x1, top(x1), z], 0.05, 0.02, true);
        const mid = (x0 + x1) / 2;
        box(PAINTED_DARK, [0.012, top(mid) - 0.02, 0.036], [mid, top(mid) / 2, z]);
      }
    }
  }

  /** os dois arcos, os pendurais, as diagonais e o que os une por cima */
  function arches() {
    const h = (node: number) => rise(len, at + node / 2);
    const x = (node: number) => node / 2 - 0.5;
    const last = len * 2 - at * 2;
    for (const s of [-1, 1]) {
      const z = s * 0.345;
      for (const k of [0, 1]) {
        beam(paint, [x(k), h(k) + 0.02, z], [x(k + 1), h(k + 1) + 0.02, z], 0.046, 0.05, true);
        if (h(k) > 0.01) box(PAINTED, [0.02, h(k), 0.026], [x(k), h(k) / 2, z], true);
        // diagonais descendo para o meio do vão; nos dois triângulos das pontas não cabem
        const [a, c] = at + (k + 0.5) / 2 < len / 2 ? [k, k + 1] : [k + 1, k];
        if (h(k) > 0.01 && h(k + 1) > 0.01) beam(PAINTED, [x(a), h(a), z], [x(c), 0.02, z], 0.014, 0.018);
      }
      // sapata do arco, em cima do apoio
      if (at === 0) box(PAINTED_DARK, [0.1, 0.07, 0.06], [-0.455, 0.03, z]);
      if (at === len - 1) box(PAINTED_DARK, [0.1, 0.07, 0.06], [0.455, 0.03, z]);
      small(() => {
        // chapas de emenda no arco e corrimão do passadiço
        for (const k of [0, 1]) if (h(k) > 0.01) box(PAINTED_DARK, [0.085, 0.066, 0.054], [x(k), h(k) + 0.014, z]);
        for (const y of [0.09, 0.15]) box(PAINTED, [1, 0.008, 0.008], [0, y, s * 0.326]);
        for (const px of [-0.25, 0.25]) box(PAINTED, [0.01, 0.15, 0.01], [px, 0.08, s * 0.326]);
      });
    }
    for (const k of [0, 1]) {
      const [y0, y1] = [h(k), h(k + 1)];
      if (y0 >= CLEAR) box(PAINTED_DARK, [0.026, 0.03, 0.68], [x(k), y0 + 0.01, 0], true);
      if (y0 >= CLEAR && y1 >= CLEAR) for (const s of [-1, 1]) beam(PAINTED_DARK, [x(k), y0 + 0.01, -s * 0.33], [x(k + 1), y1 + 0.01, s * 0.33], 0.014, 0.012);
      // mãos-francesas na primeira e na última travessa
      const edge = y0 >= CLEAR && (rise(len, at + (k - 1) / 2) < CLEAR || (k + 1 <= last && rise(len, at + (k + 1) / 2) < CLEAR));
      if (edge) small(() => [-1, 1].forEach((s) => beam(PAINTED_DARK, [x(k), y0 - 0.1, s * 0.335], [x(k), y0 + 0.002, s * 0.22], 0.018)));
    }
  }
}

/**
 * Quanto a viga da ponte de rua engrossa num apoio: `deep` onde nada passa embaixo dos vãos dele (água, vale fundo), e aí a curva vai de
 * pilar a pilar; `low` onde ainda tem de caber um trem no meio do tile; nada onde ele passa ao comprido.
 */
export const SWELL = { deep: 0.22, low: 0.13, none: 0 };
const SOFFIT = 0.078;

/** O que a viga da ponte de rua tem de saber das duas pontas do vão. */
export interface Girder {
  /** quanto a viga engrossa em cada apoio (`SWELL`) */
  swell: [number, number];
  /** posição na ponte, para os postes de luz se alternarem */
  step: number;
}

/** Um tile do vão da ponte de rua. */
export function roadSpan(t: SpanTile, g: Girder, m: BridgeMaterials): Built {
  const b = newBuilt();
  const kit = pieceKit(b.group, b.fine);
  const { box, shape, small } = kit;
  const { len, at } = t;

  const near = (d: number, swell: number) => swell * Math.max(0, 1 - d / (swell > SWELL.low ? len / 2 : Math.min(0.8, len / 2))) ** 2;
  const depth = (x: number) => SOFFIT + Math.max(near(at + 0.5 + x, g.swell[0]), near(len - at - 0.5 - x, g.swell[1]));
  const ring = (x: number): P3[] => [[x, -0.04, -0.27], [x, -0.04, 0.27], [x, -depth(x), 0.2], [x, -depth(x), -0.2]];
  shape(skin(Array.from({ length: 7 }, (_, k) => ring(k / 6 - 0.5))), m.concrete);
  box(m.concrete, [1.002, 0.045, 0.7], [0, -0.0225, 0], true);
  surface(b, kit, 1, true, m);
  for (const s of [-1, 1]) {
    // cornija, mureta e guarda-corpo de tubo
    box(DECK_LIP, [1.002, 0.052, 0.03], [0, -0.016, s * 0.357], true);
    box(DECK_LIP, [1.002, 0.07, 0.034], [0, 0.045, s * 0.336], true);
    parapet(kit, m, s);
  }
  small(() => {
    // junta de dilatação sobre o apoio
    if (at === 0) box(DARK, [0.014, 0.002, 0.44], [-0.49, ROAD_TOP + 0.0014, 0]);
    for (const x of [-0.25, 0.25]) box(DECK_JOINT, [0.004, 0.053, 0.031], [x, -0.016, 0.3575]);
    for (const s of [-1, 1]) shape(contactStrip([-0.5, WALK_TOP + 0.001, s * 0.319], [0.5, WALK_TOP + 0.001, s * 0.319], [0, 0, -s * 0.05], 0.2), CONTACT_STRIP);
  });
  if (g.step % 2 === 0) lampPost(b, 0, 0.075, g.step % 4 ? 0.336 : -0.336);
  return b;
}

function parapet({ box, small }: Kit, m: BridgeMaterials, s: number) {
  box(m.roadGuard, [1.002, 0.014, 0.02], [0, 0.162, s * 0.336]);
  small(() => box(m.roadGuard, [1.002, 0.009, 0.01], [0, 0.12, s * 0.336]));
  for (const x of [-0.375, -0.125, 0.125, 0.375]) box(m.roadGuard, [0.012, 0.09, 0.018], [x, 0.118, s * 0.336]);
}

/** Poste de luz na mureta: o mesmo das ruas, com o clarão só em cima da pista. */
function lampPost(b: Built, x: number, y: number, z: number) {
  b.props.post.push(new THREE.Matrix4().makeTranslation(x, y, z));
  b.props.lamp.push(new THREE.Matrix4().makeTranslation(x, y + 0.45, z));
  b.props.glow.push(new THREE.Matrix4().makeScale(1, 1, 0.6).setPosition(x, 0.066, z * 0.2).multiply(FLAT));
}
const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** Como o pilar chega ao chão. */
export interface PierSite {
  /** do tabuleiro ao chão (ou ao fundo do rio) */
  drop: number;
  /** do tabuleiro à superfície da água, se está dentro dela */
  water?: number;
  /** trilho ou rua passa ao comprido por baixo: duas colunas, uma de cada lado */
  straddle: boolean;
  /** quanto a viga de rua engrossa em cima dele (`SWELL`) */
  swell?: number;
}

/** O pilar na emenda de dois vãos, com o tabuleiro em y = 0. */
export function pierModel(site: PierSite, road: boolean, m: BridgeMaterials): Built {
  const b = newBuilt();
  const { box, shape, small } = pieceKit(b.group, b.fine);
  const foot = -site.drop - 0.06;
  const slab = (hx: number, hz: number, y: number): P3[] => [[-hx, y, -hz], [hx, y, -hz], [hx, y, hz], [-hx, y, hz]];

  if (site.straddle) {
    // a viga que liga as colunas fica na altura das do tabuleiro, para o trem de baixo ainda caber
    box(m.concrete, [0.13, 0.104, 1], [0, -0.088, 0], true);
    for (const s of [-1, 1]) {
      box(m.concrete, [0.11, -foot - 0.05, 0.1], [0, (foot - 0.05) / 2, s * 0.44], true);
      box(DECK_LIP, [0.15, 0.05, 0.12], [0, -site.drop + 0.02, s * 0.438]);
    }
    return b;
  }

  if (road) {
    // coluna oval, com a cabeça que abre até a largura da viga
    const oval = (rx: number, rz: number, y: number): P3[] => Array.from({ length: 10 }, (_, k) => [Math.cos((k / 5) * Math.PI) * rx, y, Math.sin((k / 5) * Math.PI) * rz]);
    const head = -SOFFIT - (site.swell ?? SWELL.low) + 0.012;
    const neck = head - 0.15;
    const low = Math.min(neck - 0.02, foot);
    shape(skin([oval(0.075, 0.15, low), oval(0.07, 0.14, neck)]), m.concrete);
    shape(skin([oval(0.07, 0.14, neck), slabRound(0.085, 0.225, head - 0.035)]), m.concrete);
    box(m.concrete, [0.18, 0.045, 0.47], [0, head - 0.0225, 0], true);
    // bloco de fundação: no chão ou à flor da água
    const base = site.water !== undefined ? -site.water + 0.05 : -site.drop + 0.03;
    if (base < neck) shape(skin([oval(0.17, 0.26, foot), oval(0.16, 0.25, base)], { top: true }), m.concrete);
    return b;
  }

  // pilar de pedra que alarga para baixo, com cinta e capitel mais claros
  const top = -0.17;
  const wide = (y: number): [number, number] => [0.085 + (top - y) * 0.028, 0.29 + (top - y) * 0.034];
  shape(skin([slab(...wide(foot), foot), slab(...wide(top), top)], { top: true }), m.stone);
  box(STONE, [0.23, 0.034, 0.7], [0, top + 0.012, 0], true);
  for (const s of [-1, 1]) box(STEEL, [0.12, 0.034, 0.07], [0, -0.123, s * 0.27]);
  small(() => {
    box(STONE, [0.2, 0.022, 0.64], [0, top - 0.02, 0]);
    // cintas nos pilares altos
    for (let y = top - 0.7; y > foot + 0.4; y -= 0.7) box(STONE, [wide(y)[0] * 2 + 0.022, 0.03, wide(y)[1] * 2 + 0.022], [0, y, 0]);
  });
  if (site.water === undefined) {
    const y = -site.drop + 0.07;
    const [hx, hz] = wide(y);
    if (y < top - 0.1) shape(skin([slab(hx + 0.045, hz + 0.045, foot), slab(hx + 0.035, hz + 0.035, y)], { top: true }), m.stone);
    return b;
  }
  // dentro d'água: o corta-água de pedra dos dois lados e a faixa úmida na linha dela
  const up = Math.min(top - 0.12, -site.water + 0.2);
  const [hx, hz] = wide(up);
  for (const s of [-1, 1]) {
    const nose = (out: number, y: number): P3[] => [[-hx - 0.01, y, s * (hz - 0.02)], [hx + 0.01, y, s * (hz - 0.02)], [0, y, s * (hz + out)]];
    shape(skin([nose(0.17, foot), nose(0.15, up)]), m.stone);
    shape(skin([nose(0.17, up), nose(0.165, up + 0.025), nose(0.001, up + 0.11)]), STONE);
    small(() => shape(skin([nose(0.168, -site.water! - 0.06), nose(0.166, -site.water! + 0.022)]), DAMP).scale.set(1.04, 1, 1.004));
  }
  small(() => box(DAMP, [hx * 2 + 0.016, 0.08, hz * 2 - 0.02], [0, -site.water! - 0.018, 0]));
  return b;

  function slabRound(rx: number, rz: number, y: number): P3[] {
    return Array.from({ length: 10 }, (_, k) => {
      const [c, s] = [Math.cos((k / 5) * Math.PI), Math.sin((k / 5) * Math.PI)];
      return [Math.sign(c) * rx * Math.min(1, Math.abs(c) * 1.8), y, Math.sign(s) * rz * Math.min(1, Math.abs(s) * 1.8)];
    });
  }
}

/**
 * A cabeceira: um aterro murado de pedra que sobe `up` de -x a +x, onde começa o vão. y = 0 é por onde se entra; `drop` = dali até o
 * chão mais baixo do tile.
 */
export function headModel(up: number, drop: number, road: boolean, m: BridgeMaterials, paint: THREE.Material): Built {
  const b = newBuilt();
  const outer = pieceKit(b.group, b.fine);
  const { box, beam, shape, small } = outer;
  const foot = -drop - 0.08;
  const half = 0.34;
  const at = (x: number) => up * (x + 0.5);
  const slope = Math.atan2(up, 1);
  const long = Math.hypot(1, up);

  // o corpo do aterro para um pouco antes da ponta de cima: na quebra da rampa ele apareceria atravessado na pista
  const base: P3[] = [[-0.5, foot, -half], [0.5, foot, -half], [0.5, foot, half], [-0.5, foot, half]];
  shape(skin([base, base.map(([x, , z]): P3 => [x, at(x) - 0.03, z])]), m.stone);

  // a via, inclinada com a rampa
  const deck = newBuilt();
  const kit = pieceKit(deck.group);
  // sobra só para o lado do pé, pelo mesmo motivo
  kit.box(m.concrete, [long + 0.02, 0.06, 0.66], [-0.01, -0.03, 0], true);
  surface(deck, kit, long + 0.03, road, m, long + 0.132 * Math.tan(slope / 2) + 0.002);
  deck.group.position.y = up / 2;
  deck.group.rotation.z = slope;
  deck.group.updateMatrix();
  b.group.add(deck.group);
  for (const t of deck.ties) b.ties.push(t.premultiply(deck.group.matrix));
  if (road && up > 0.02) {
    // a pista fica acima da laje, então na quebra lá do alto rampa e vão se afastam: fecha a fresta
    const gap = WALK_TOP * Math.tan(slope / 2) + 0.002;
    const seam = makeBridgeRoad(gap, m.road);
    seam.position.set(0.501 - gap / 2, up, 0);
    b.group.add(seam);
  }

  const along = (mat: THREE.Material, y: number, z: number, w: number, h: number, shadow = false) => beam(mat, [-0.5, y, z], [0.5, up + y, z], w, h, shadow);
  for (const s of [-1, 1]) {
    // capeamento claro em cima do muro e o guarda-corpo
    along(STONE, 0.006, s * 0.352, 0.05, 0.05, true);
    if (road) along(DECK_LIP, 0.045, s * 0.336, 0.034, 0.07);
    const z = s * (road ? 0.336 : 0.352);
    const metal = road ? m.roadGuard : PAINTED_DARK;
    along(road ? metal : paint, road ? 0.162 : 0.165, z, 0.02, road ? 0.014 : 0.022);
    small(() => along(metal, road ? 0.12 : 0.1, z, 0.01, 0.009));
    for (const x of [-0.3, -0.1, 0.1, 0.3]) box(metal, [0.014, 0.14, 0.016], [x, at(x) + 0.095, z]);

    // pilares: o alto, onde a ponte se apoia, e o baixo, na entrada
    pillar(0.435, s * 0.4, foot, up + 0.21, 0.062);
    pillar(-0.45, s * 0.385, Math.min(foot, -0.05), at(-0.45) + 0.2, 0.042);
  }
  if (up + drop > 0.36) small(blindArches);
  if (drop < 0.02) small(() => [-1, 1].forEach((s) => shape(contactStrip([-0.5, 0.006, s * 0.342], [0.4, 0.006, s * 0.342], [0, 0, s * 0.11]), CONTACT_STRIP)));
  return b;

  function pillar(x: number, z: number, y0: number, y1: number, r: number) {
    const sq = (k: number, y: number): P3[] => [[x - k, y, z - k], [x + k, y, z - k], [x + k, y, z + k], [x - k, y, z + k]];
    shape(skin([sq(r + 0.008, y0), sq(r, y1)]), m.stone);
    shape(skin([sq(r + 0.016, y1), sq(r + 0.016, y1 + 0.024), sq(0.001, y1 + 0.024 + r * 0.7)]), STONE);
  }

  /** arco cego no muro, dos dois lados: um recuo escuro com a moldura de pedra clara */
  function blindArches() {
    const x = 0.17;
    const r = 0.115;
    const spring = Math.max(foot + 0.1, Math.min(at(x - r) - 0.09, at(x) - 0.06 - r) - 0.02);
    if (spring - foot < 0.1) return;
    const pts = (k: number): [number, number][] => [[x - k, foot], ...Array.from({ length: 9 }, (_, i): [number, number] => [x - Math.cos((i / 8) * Math.PI) * k, spring + Math.sin((i / 8) * Math.PI) * k]), [x + k, foot]];
    for (const s of [-1, 1]) {
      const z = s * (half + 0.003);
      const face = (list: [number, number][], out: number) => list.map(([px, py]): P3 => [px, py, z + s * out]);
      shape(skin([face(pts(r), -0.01), face(pts(r), 0)], { top: true }), NICHE).castShadow = false;
      const arcs = [pts(r - 0.004), pts(r + 0.03)];
      for (let k = 0; k < arcs[0].length - 1; k++) {
        const wedge = [arcs[0][k], arcs[0][k + 1], arcs[1][k + 1], arcs[1][k]];
        shape(skin([face(wedge, -0.01), face(wedge, 0.012)], { top: true }), STONE).castShadow = false;
      }
    }
  }
}
