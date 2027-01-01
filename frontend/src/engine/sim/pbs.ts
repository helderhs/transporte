import { goalTest, nextSegs, type Goal } from '../rail/graph';
import { circles, isBarrier, lineOf, trunkOf, type Line } from '../rail/layout';
import { findRoute, LEFT_COST, leftToll, routeCost, sameSeg, search, type Phase } from '../rail/route';
import { bit, LAYER_DEPOT, LAYER_GROUND, makeSeg, PIECE_EDGES, reverseSeg, type Seg } from '../rail/track';
import { EDGE_DX, EDGE_DY, Obj } from '../world/types';
import type { World } from '../world/World';
import { dirKey, overlaps, segKey, SIG_BOTH, signalAgainst, signalFacing, signalOn } from './signals';

/**
 * Reserva de caminho (PBS — path based signalling), como no OpenTTD: numa linha com sinais, o trem só anda depois de reservar
 * o caminho até o próximo sinal virado para ele, o fim da plataforma onde vai parar, o portão do depósito ou um fim de linha.
 * Vale para quem chega a um sinal e também para quem sai da plataforma ou do depósito. Trens com caminhos que não se cruzam
 * passam ao mesmo tempo, e numa mesma via vão em fila, um a cada sinal.
 *
 * Numa via única, por onde se vai e se volta, o trem tenta combinar a viagem (`pass`) até o primeiro lugar onde pode ficar sem
 * atrapalhar, e esse lugar é dele: assim dois trens se cruzam num desvio e outros vêm atrás em fila. Se não há esse lugar, porque vem
 * alguém de frente ou a estação de destino está cheia, ele sai assim mesmo, de sinal em sinal (`advance`), enquanto houver via
 * livre. Quando dois param de frente no mesmo sinal, um dá meia-volta, como no OpenTTD (`facing`), e volta para a plataforma; o
 * outro vem atrás.
 *
 * `w.reservations` guarda também o que está debaixo de cada trem (`claim`), com ou sem sinais: é a única coisa a consultar
 * para saber se um trecho está livre.
 */

export interface PbsTrain {
  id: number;
  readonly length: number;
  /** trechos sob o trem, e os que ele já tem pela frente */
  segs: Seg[];
  /** distância da frente do trem desde o começo de `segs[0]` */
  head: number;
  ahead: Seg[];
  /** o resto do caminho até o destino, depois de `ahead` (vazio = calcular) */
  route: Seg[];
  /** segundos parado à espera de caminho */
  waiting: number;
  /** segundos desde que não acha para onde ir, contando o que andou sem ter combinado a viagem */
  held: number;
  /** nenhum caminho até o destino, nem com a linha vazia */
  lost: boolean;
  /** versão do mapa (`World.rev`) em que se achou caminho até o destino */
  reach: number;
  /** o melhor caminho até o destino com a linha vazia, visto em `reach` */
  best: Seg[];
  /** via, no sentido de quem vem de frente, que ele pediu para esvaziar */
  asks: Line | null;
  /** o que falta da viagem combinada por uma via única, depois de `ahead` */
  pass: Seg[];
  /** vai sair do caminho: o lugar para onde ele vai o deixa inteiro fora dos desvios, então outros podem vir atrás */
  leads: boolean;
  /** a plataforma de onde saiu sem nada combinado: continua dele, para poder voltar (vazio = tem para onde ir) */
  home: Seg[];
  /** dando passagem a quem veio de frente: vai virar, está voltando para `home`, ou já voltou e espera a vez */
  yielding: 'turn' | 'back' | 'home' | null;
  /** onde cansou de esperar e voltou (`segKey`, -1 = em lugar nenhum) e o quanto evita passar lá: na próxima, prefere outro caminho */
  avoid: number;
  shun: number;
  /** chaves reservadas por este trem */
  resv: Set<number>;
  /** por onde ele ainda vai: o destino e, enquanto for só de passagem, o seguinte */
  goals(w: World): { goal: Goal; pass: boolean }[];
}

const MAX_FREE_PATH = 800;
/** Volta a mais (em tiles) que vale a pena dar para não esperar; cresce com o tempo parado. */
const DETOUR = 12;
/** O mesmo, para cada vez que ele desistiu de esperar num lugar e voltou. */
const AVOID_COST = 60;
/** Peso de cada trecho ocupado depois do pedaço reservado: prefere a via ou a plataforma livre. */
const BUSY_COST = 2;
/** O mesmo, para uma plataforma em que já há um trem: por uma livre vale a pena dar a volta de `DETOUR`, mesmo pela esquerda. */
const FULL_COST = DETOUR + LEFT_COST;
/** Até onde (em trechos vistos) se procura outra plataforma antes de o trem se prender a uma só. */
const NEAR_NODES = 600;

/** Espera (em segundos) que dá direito a pedir a vez numa via tomada por quem vem de frente. */
const PATIENCE = 20;
/** Folga entre a cauda de um trem parado e o desvio atrás dele. */
const TAIL_GAP = 0.3;

/** De quem é a reserva `key` (-1 = de ninguém). */
const ownerOf = (w: World, key: number) => {
  const r = w.reservations.get(key);
  return r === undefined ? -1 : r >> 2;
};

/** O trem que ocupa ou reservou o trecho, ou algo que se cruza com ele (-1 = livre para `id`). */
export function takenBy(w: World, s: Seg, id: number): number {
  if (s.layer === LAYER_DEPOT) return -1;
  const base = w.idx(s.x, s.y) * 8;
  for (const p of overlaps(w, s)) {
    const o = ownerOf(w, (base + p) * 4 + s.layer);
    if (o >= 0 && o !== id) return o;
  }
  return -1;
}

/** Custo a mais de um trecho ocupado, para quem só está escolhendo o caminho. */
const busyCost = (w: World, s: Seg, id: number) => {
  const o = ownerOf(w, segKey(w, s));
  return o < 0 || o === id ? 0 : BUSY_COST;
};

/**
 * Custo a mais de um trecho, para quem só está escolhendo por onde ir. Um trem parado numa plataforma pode demorar a sair, então
 * ela pesa bem mais do que uma via ocupada, seja o destino ou só passagem.
 */
export const choiceCost = (w: World, id: number) => (s: Seg) => busyCost(w, s, id) + (fullPlatform(w, id, s) ? FULL_COST : 0);

/** Os trens que ocupam ou reservaram algum trecho, por número. */
const known = new WeakMap<World, Map<number, PbsTrain>>();

const trainsIn = (w: World) => {
  let m = known.get(w);
  if (!m) known.set(w, (m = new Map()));
  return m;
};

/** Os números dos trens, na ordem em que a reserva os percorre (faz parte do mundo gravado). */
export const trainOrder = (w: World) => [...trainsIn(w).keys()];

/** Mundo carregado: `trains` na ordem de `trainOrder`. */
export const setTrainOrder = (w: World, trains: readonly PbsTrain[]) => known.set(w, new Map(trains.map((t) => [t.id, t])));

/** As vias de cada viagem combinada, guardadas até ela ou a ferrovia mudar. */
const passLines = new WeakMap<Seg[], { rev: number; lines: Set<Line> }>();

/** Outro trem combinou passar por esta via, neste sentido? */
function booked(w: World, t: PbsTrain, line: Line): boolean {
  for (const o of trainsIn(w).values()) {
    if (o === t || !o.pass.length) continue;
    let c = passLines.get(o.pass);
    if (!c || c.rev !== w.rev) passLines.set(o.pass, (c = { rev: w.rev, lines: new Set(o.pass.map((s) => lineOf(w, s).line)) }));
    if (c.lines.has(line)) return true;
  }
  return false;
}

const reverseLine = (w: World, line: Line) => lineOf(w, reverseSeg(line.segs[0])).line;

/** Vem alguém de frente nesta via corrida, do trecho `k` até o próximo desvio? `sure` = só conta quem tem para onde ir. */
function opposed(w: World, t: PbsTrain, line: Line, k: number, sure = false): boolean {
  const n = line.segs.length;
  for (let j = k; j < (line.ring ? k + n : n); j++) {
    const r = w.reservations.get(line.keys[j % n]);
    if (r !== undefined && r >> 2 !== t.id && (r & 3) !== line.segs[j % n].from && (!sure || passesOn(w, r >> 2))) return true;
  }
  return booked(w, t, reverseLine(w, line));
}

/** Este trem ocupa o caminho só de passagem? */
const passesOn = (w: World, id: number) => !!trainsIn(w).get(id)?.leads;

/** Dá para seguir por esta via, do trecho `k` em diante, atrás de quem já está nela? */
function canFollow(w: World, t: PbsTrain, line: Line, k: number): boolean {
  if (opposed(w, t, line, k)) return false;
  for (let j = k; j < line.segs.length; j++) {
    const o = ownerOf(w, line.keys[j]);
    if (o >= 0 && o !== t.id && !passesOn(w, o)) return false;
  }
  return true;
}

/** O trem cabe entre o último desvio e o sinal que está na entrada de `s`? */
function fits(w: World, t: PbsTrain, s: Seg): boolean {
  const { line, k } = lineOf(w, s);
  return line.at[line.ring ? line.segs.length : k] >= t.length + TAIL_GAP;
}

/** Plataforma, ou via que não é a única: um trem pode ficar ali o tempo que for. */
const isPlace = (w: World, s: Seg) =>
  isBarrier(w, s) ? w.obj[w.idx(s.x, s.y)] === Obj.Station : circles(w, s);

/** Até onde este trem poderia esperar: a primeira via por onde vem gente de frente, e se ele chega ao destino sem outra espera. */
function lineAhead(w: World, t: PbsTrain): { opposed: Line | null; last: boolean } {
  for (const s of t.route.length ? t.route : t.best) {
    if (!signalFacing(w, s)) continue;
    if (signalOn(w, s) !== SIG_BOTH) return { opposed: null, last: false };
    const { line, k } = lineOf(w, s);
    if (opposed(w, t, line, k)) return { opposed: line, last: false };
    if (circles(w, s) && fits(w, t, s)) return { opposed: null, last: false };
  }
  return { opposed: null, last: true };
}

/**
 * Revezamento. Um trem pode só alcançar vias por onde vem gente de frente sem parar. Depois de
 * esperar demais ele pede a vez: ninguém mais entra naquela via no outro sentido (`givesWay`), ela esvazia e ele passa. O pedido
 * vale enquanto ele estiver parado ali.
 */
function askForTurn(w: World, t: PbsTrain) {
  t.asks = null;
  const line = t.waiting < PATIENCE ? null : lineAhead(w, t).opposed;
  const back = line && reverseLine(w, line);
  if (!back || (back.askedBy && back.askedBy !== t && back.askedBy.asks === back)) return;
  back.askedBy = t;
  t.asks = back;
}

/** Entrar em `s` seria passar na frente de quem pediu a vez naquela via? */
function givesWay(w: World, t: PbsTrain, s: Seg): boolean {
  const { line, k } = lineOf(w, s);
  return k === 0 && !!line.askedBy && line.askedBy !== t && line.askedBy.asks === line;
}

/** Este trem pode reservar o trecho agora? Entrar numa via por onde alguém combinou vir de frente, não. */
function canTake(w: World, t: PbsTrain, s: Seg): boolean {
  if (takenBy(w, s, t.id) >= 0 || givesWay(w, t, s)) return false;
  const { line, k } = lineOf(w, s);
  return k > 0 || isBarrier(w, s) || !booked(w, t, reverseLine(w, line));
}

/**
 * Como se entra em `s` vindo do pedaço `phase` do caminho: em que pedaço se passa a estar, ou `null` se por enquanto não dá.
 * `start` = é ali que o trem está, e o sinal da entrada já é o dele; `share` = pode combinar a passagem por uma via única.
 */
function step(w: World, t: PbsTrain, s: Seg, phase: Phase, start: boolean, share = true): Phase | null {
  if (phase === 2) return 2;
  if (!start && signalFacing(w, s)) {
    const { line, k } = lineOf(w, s);
    // o de mão única é sempre um lugar de esperar; o de mão dupla, só se ninguém vier de frente
    if (signalOn(w, s) !== SIG_BOTH) return 2;
    if (fits(w, t, s)) {
      if (circles(w, s)) {
        if (!opposed(w, t, line, k)) return 2;
      } else if (!phase && share && canFollow(w, t, line, k)) phase = 1;
    }
  }
  if (!phase || isPlace(w, s)) return canTake(w, t, s) ? phase : null;
  if (isBarrier(w, s)) {
    const o = takenBy(w, s, t.id);
    return o < 0 || passesOn(w, o) ? phase : null;
  }
  const { line, k } = lineOf(w, s);
  return k > 0 || (!givesWay(w, t, s) && canFollow(w, t, line, k)) ? phase : null;
}

/** Um caminho, dividido em pedaços (ver `Phase`): `segs` até `now` é para reservar já; até `pass`, combinado; o resto é previsão. */
interface Way {
  segs: Seg[];
  now: number;
  pass: number;
}

const wayOf = (segs: Seg[], phases: Phase[]): Way => {
  const upTo = (p: Phase) => {
    const k = phases.findIndex((q) => q >= p);
    return k < 0 ? segs.length : k;
  };
  return { segs, now: upTo(1), pass: upTo(2) };
};

/** O pedaço em que o caminho acaba. */
const phaseOf = (r: Way): Phase => (r.pass < r.segs.length ? 2 : r.now < r.segs.length ? 1 : 0);

const joined = (a: Way, b: Way): Way => ({
  segs: [...a.segs, ...b.segs],
  now: phaseOf(a) ? a.now : a.segs.length + b.now,
  pass: a.segs.length + b.pass,
});

/**
 * Um caminho qualquer de `from` até um lugar de esperar ou uma parada. `how`: `free` = só por onde dá para ir agora; `any` =
 * mesmo ocupado; `end` = pode acabar num fim de linha.
 */
function wander(w: World, t: PbsTrain, from: Seg, phase: Phase, stops: (s: Seg) => boolean, how: 'free' | 'any' | 'end'): Way | null {
  const path: Seg[] = [];
  const phases: Phase[] = [];
  const seen = new Set<number>();
  const enter = (o: Seg, now: Phase): Phase | null => {
    if (how !== 'any') return step(w, t, o, now, !path.length, how === 'free');
    return path.length && signalFacing(w, o) && (signalOn(w, o) !== SIG_BOTH || (fits(w, t, o) && circles(w, o))) ? 2 : 0;
  };
  const dfs = (s: Seg, now: Phase): boolean => {
    if (path.length > MAX_FREE_PATH) return false;
    if (path.length && stops(s)) return true;
    const opts = nextSegs(w, s).filter((o) => !signalAgainst(w, o));
    if (!opts.length) return how === 'end' && path.length > 0;
    // prefere seguir reto
    opts.sort((a, b) => Number(b.piece === s.piece) - Number(a.piece === s.piece));
    for (const o of opts) {
      const next = enter(o, now);
      if (next === 2) return true; // para antes do próximo sinal
      const k = dirKey(w, o) * 2 + (next ?? 0);
      if (next === null || seen.has(k)) continue;
      seen.add(k);
      path.push(o);
      phases.push(next);
      if (dfs(o, next)) return true;
      path.pop();
      phases.pop();
    }
    return false;
  };
  return dfs(from, phase) ? wayOf(path, phases) : null;
}

/** Para onde vai um trem sem destino ou perdido. Se a saída está ocupada, ele espera por ela em vez de ir a um fim de linha. */
function anyFreePath(w: World, t: PbsTrain, from: Seg, phase: Phase, stops: (s: Seg) => boolean): Way | null {
  const out = wander(w, t, from, phase, stops, 'free');
  if (out || wander(w, t, from, phase, stops, 'any')) return out;
  return phase ? null : wander(w, t, from, phase, stops, 'end');
}

/** O resto da plataforma, do trecho `s` até o fim dela, onde o trem para. */
function platformAfter(w: World, s: Seg): Seg[] {
  const sid = w.station[w.idx(s.x, s.y)];
  const out: Seg[] = [];
  if (sid < 0) return out;
  let last = s;
  for (let guard = 0; guard < 64; guard++) {
    const nx = last.x + EDGE_DX[last.to];
    const ny = last.y + EDGE_DY[last.to];
    if (!w.inside(nx, ny) || w.station[w.idx(nx, ny)] !== sid) break;
    const n = nextSegs(w, last).find((o) => o.layer === LAYER_GROUND && o.x === nx && o.y === ny);
    if (!n) break;
    out.push(n);
    last = n;
  }
  return out;
}

/** Este trem pode parar na plataforma em que está o trecho `s`? */
const platformFree = (w: World, id: number, s: Seg) => [s, ...platformAfter(w, s)].every((n) => takenBy(w, n, id) < 0);

/**
 * Entrar em `s` é entrar numa plataforma em que já há outro trem? Só o primeiro quadro responde, mas pela plataforma inteira: um
 * trem menor que ela para lá na frente e deixa esse quadro vazio.
 */
function fullPlatform(w: World, id: number, s: Seg): boolean {
  if (!isStation(w, s)) return false;
  const bx = s.x + EDGE_DX[s.from];
  const by = s.y + EDGE_DY[s.from];
  return !(w.inside(bx, by) && w.station[w.idx(bx, by)] === w.station[w.idx(s.x, s.y)]) && !platformFree(w, id, s);
}

/** Algum quadro da estação serve para este trem parar? Se nenhum serve, nem adianta procurar o caminho até lá. */
function anyPlatformFree(w: World, id: number, sid: number): boolean {
  for (const { x, y } of w.stations[sid]?.tiles ?? []) {
    const i = w.idx(x, y);
    if (w.obj[i] !== Obj.Station) continue;
    for (let p = 0; p < 6; p++) {
      if (!(w.track[i] & bit(p))) continue;
      const [a, b] = PIECE_EDGES[p];
      if (platformFree(w, id, makeSeg(x, y, p, a, b)) || platformFree(w, id, makeSeg(x, y, p, b, a))) return true;
    }
  }
  return false;
}

/** Há um trem em cada plataforma da estação? */
function stationFull(w: World, id: number, sid: number): boolean {
  const lanes = new Map<number, boolean>();
  for (const { x, y } of w.stations[sid]?.tiles ?? []) {
    const i = w.idx(x, y);
    if (w.obj[i] !== Obj.Station) continue;
    const piece = w.track[i] & 1 ? 0 : 1;
    const lane = (piece ? x : y) * 2 + piece;
    const o = ownerOf(w, (i * 8 + piece) * 4);
    lanes.set(lane, !!lanes.get(lane) || (o >= 0 && o !== id));
  }
  return lanes.size > 0 && [...lanes.values()].every(Boolean);
}

/** O que segura um trem que espera: quem vem de frente, a estação cheia, ou só o caminho ocupado. */
export function waitsFor(w: World, t: PbsTrain): 'oncoming' | 'platform' | 'path' {
  if (t.pass.length) return 'path';
  const at = lineAhead(w, t);
  if (at.opposed) return 'oncoming';
  const goal = t.goals(w)[0]?.goal;
  // no último sinal antes da plataforma, ou no de antes dos desvios (ver `boxedIn`)
  const door = (t.route.length ? t.route : t.best).filter((s, k) => k && signalFacing(w, s)).length <= 1;
  return (at.last || door) && goal?.kind === 'station' && stationFull(w, t.id, goal.id) ? 'platform' : 'path';
}

/** O caminho já calculado serve enquanto não há desvio pela frente: assim a linha reta não pede busca a cada sinal. */
function followRoute(w: World, t: PbsTrain, from: Seg): Way | 'wait' | null {
  let prev = from;
  for (let k = 0; k < t.route.length; k++) {
    const s = t.route[k];
    const opts = nextSegs(w, prev).filter((o) => !signalAgainst(w, o));
    if (opts.length !== 1 || !sameSeg(opts[0], s)) return null;
    const phase = step(w, t, s, 0, !k);
    if (phase === 2) return { segs: t.route, now: k, pass: k };
    if (phase === 1) return null;
    if (phase === null) return 'wait';
    prev = s;
  }
  return null;
}

/**
 * Seguir por este caminho seria passar dos desvios só para esperar na porta de uma plataforma ocupada, com a cauda em cima deles?
 * Melhor esperar aqui mesmo, no sinal de antes: daqui ele ainda entra na que vagar primeiro, e não fecha a passagem das outras.
 * Vale também para quem só atravessa a estação: com alguém ainda nos desvios, a porta da ocupada pode ser a única livre agora.
 */
function boxedIn(w: World, t: PbsTrain, from: Seg, way: Way, test: (s: Seg) => boolean): boolean {
  const { segs, pass } = way;
  const door = segs[pass];
  // quem ainda está numa plataforma sai dela, para outro poder entrar; quem cabe depois do desvio não atrapalha ninguém
  if (fits(w, t, door) || t.segs.some((s) => isStation(w, s))) return false;
  let k = pass;
  for (let signal = false, room = 0; ; room += segs[k++].len) {
    if (k === segs.length) return false;
    // há outro sinal mais adiante, ainda antes de algum desvio: dá para escolher lá
    if (signal && nextSegs(w, segs[k - 1]).filter((o) => !signalAgainst(w, o)).length > 1) return false;
    if (fullPlatform(w, t.id, segs[k])) break;
    if (k === pass || !signalFacing(w, segs[k])) continue;
    // ou um em que ele já está inteiro fora destes desvios
    if (room >= t.length + TAIL_GAP) return false;
    signal = true;
  }
  // outro caminho até o destino ou, para quem só passa, até depois da plataforma, onde as vias voltam a se juntar
  const sid = w.station[w.idx(segs[k].x, segs[k].y)];
  while (k < segs.length && w.station[w.idx(segs[k].x, segs[k].y)] === sid) k++;
  const after = new Map(segs.slice(k).map((s, j) => [dirKey(w, s), k + j + 1]));
  const other = search(w, from, 2, (s) => test(s) || after.has(dirKey(w, s)), (n) => (sameSeg(n, door) ? null : { phase: 2, cost: 0 }), NEAR_NODES);
  if (!other) return false;
  const upTo = after.get(dirKey(w, other.path[other.path.length - 1]));
  return routeCost(w, other.path) <= routeCost(w, segs.slice(0, upTo)) + FULL_COST;
}

/**
 * Sair do depósito agora seria parar no primeiro sinal com a cauda no portão, e alguém está vindo para cá? Lá dentro ele não
 * atrapalha ninguém; no portão, os dois podem ficar um esperando o outro: este pela linha, o que chega pelo portão.
 */
function blocksGate(w: World, t: PbsTrain, way: Way): boolean {
  const { segs, pass } = way;
  if (t.segs.some((s) => s.layer !== LAYER_DEPOT) || segs.slice(0, pass).reduce((n, s) => n + s.len, 0) >= t.length + TAIL_GAP) return false;
  let end = pass + 1;
  while (end < segs.length && !signalFacing(w, segs[end])) end++;
  if (firstOn(w, t, segs.slice(pass, end)) < 0) return false;
  const depot = w.railDepotAt(t.segs[0].x, t.segs[0].y)?.id;
  return [...trainsIn(w).values()].some((o) => {
    const goal = o.goals(w)[0]?.goal;
    return goal?.kind === 'depot' && goal.id === depot && o.segs.some((s) => s.layer !== LAYER_DEPOT);
  });
}

/** O caminho de `from` até `goal`. 'wait' = por enquanto não dá; 'none' = não existe caminho. */
function pathTo(w: World, t: PbsTrain, from: Seg, phase: Phase, first: boolean, goal: Goal): Way | 'wait' | 'none' {
  const test = goalTest(w, goal);
  const platform = goal.kind === 'station';
  const extra = choiceCost(w, t.id);
  const r = search(
    w,
    from,
    phase,
    // plataforma de destino só serve se estiver livre até o fim (onde o trem vai parar)
    (s, at) => test(s) && (at === 2 || !platform || platformFree(w, t.id, s)),
    (n, prev, at) => {
      const next = step(w, t, n, at, first && prev === from);
      // onde não é preciso estar livre, o que está ocupado só pesa na escolha
      return next === null ? null : { phase: next, cost: (next ? extra(n) : 0) + (segKey(w, n) === t.avoid ? t.shun : 0) };
    },
  );
  // já parado aqui: não procura de novo o que já se sabe que existe
  if (!r && first && t.waiting > 0 && t.reach === w.rev) return 'wait';
  const shortest = findRoute(w, from, test);
  if (first) {
    t.reach = shortest ? w.rev : -1;
    t.best = shortest ?? [];
  }
  if (!shortest) return 'none';
  const worth = shortest.some((s) => fullPlatform(w, t.id, s)) ? FULL_COST : DETOUR;
  if (!r || routeCost(w, r.path) > routeCost(w, shortest) + worth + t.shun + Math.max(t.waiting, t.held)) return 'wait';
  const way = wayOf(r.path, r.phases);
  if (phaseOf(way) === 2) return blocksGate(w, t, way) || boxedIn(w, t, from, way, test) ? 'wait' : way;
  if (!platform) return way;
  const rest = platformAfter(w, r.path[r.path.length - 1]);
  return joined(way, { segs: rest, now: rest.length, pass: rest.length });
}

/** O caminho inteiro, passando pelos pontos de passagem que estiverem antes do próximo lugar de esperar. */
function freePath(w: World, t: PbsTrain, from: Seg, stops: (s: Seg) => boolean): Way | null {
  const known = followRoute(w, t, from);
  if (known) return known === 'wait' ? null : known;
  let way: Way = { segs: [], now: 0, pass: 0 };
  t.lost = false;
  for (const { goal, pass } of t.goals(w)) {
    const first = !way.segs.length;
    const r = pathTo(w, t, way.segs[way.segs.length - 1] ?? from, phaseOf(way), first, goal);
    if (r === 'wait') return null;
    if (r === 'none') {
      t.lost = first;
      break;
    }
    way = joined(way, r);
    // ponto de passagem não é lugar de esperar: o caminho continua até o destino seguinte
    if (phaseOf(way) === 2 || !pass) return way;
  }
  const end = way.segs[way.segs.length - 1] ?? from;
  const any = anyFreePath(w, t, end, phaseOf(way), stops);
  if (any) return joined(way, any);
  return !way.segs.length || nextSegs(w, end).length ? null : way;
}

/** Parado no fim deste caminho, o trem fica inteiro fora dos desvios? (Num fim de linha ele ainda vai querer voltar.) */
function endsClear(w: World, t: PbsTrain, path: Seg[]): boolean {
  const last = path[path.length - 1];
  const obj = w.obj[w.idx(last.x, last.y)];
  if (obj === Obj.RailDepot) return true;
  if (obj !== Obj.Station && !nextSegs(w, last).length) return false;
  let len = 0;
  for (let k = path.length - 1; k >= 0 && len < t.length + TAIL_GAP; k--) {
    if (isBarrier(w, path[k]) && w.obj[w.idx(path[k].x, path[k].y)] !== Obj.Station) return false;
    len += path[k].len;
  }
  return true;
}

/** O trem que está no caminho deste (-1 = ninguém): o mais curto até uma plataforma livre ou, se não há nenhuma, até a mais perto. */
export function blockerId(w: World, t: PbsTrain, from: Seg): number {
  const goal = t.goals(w)[0]?.goal;
  if (!goal) return -1;
  const test = goalTest(w, goal);
  const room = goal.kind === 'station' && anyPlatformFree(w, t.id, goal.id);
  const route = (room && findRoute(w, from, (s) => test(s) && platformFree(w, t.id, s))) || findRoute(w, from, test);
  if (!route) return -1;
  for (const s of [...route, ...(goal.kind === 'station' ? platformAfter(w, route[route.length - 1]) : [])]) {
    const o = takenBy(w, s, t.id);
    if (o >= 0) return o;
  }
  return -1;
}

const sameTrack = (a: Seg, b: Seg) => a.x === b.x && a.y === b.y && a.piece === b.piece && a.layer === b.layer;

const isStation = (w: World, s: Seg) => s.layer === LAYER_GROUND && w.obj[w.idx(s.x, s.y)] === Obj.Station;

/**
 * A plataforma para onde o trem pode voltar se seguir pelo caminho `path`: a em que está; vindo do depósito, a que atravessa; no
 * meio da linha, a que ficou para trás, se está livre e não é preciso passar por outra via para chegar nela, ou se (`far`) não há
 * ninguém no caminho até lá.
 */
function homeOf(w: World, t: PbsTrain, path: Seg[] = [], far = false): Seg[] {
  const long = (all: Seg[]) => all.reduce((n, s) => n + s.len, 0) >= t.length;
  const at = t.segs.find((s) => isStation(w, s)) ?? path.find((s) => isStation(w, s));
  if (!at) {
    const tail = reverseSeg(t.segs[0]);
    // o mais comum é vir alguém logo atrás: aí nem procura
    if (far ? meets(w, t, [tail]) : !onSingle(w, t)) return [];
    const back = findRoute(w, tail, (s) => isStation(w, s) && platformFree(w, t.id, s));
    const here = trunkOf(w, t.segs[t.segs.length - 1]);
    if (!back) return [];
    const near = back.every((s) => !signalOn(w, s) || trunkOf(w, s) === here);
    if (far ? firstOn(w, t, back) >= 0 || meets(w, t, back) : !near) return [];
    const first = back[back.length - 1];
    const all = [first, ...platformAfter(w, first)];
    return long(all) ? all : [];
  }
  const all = [...platformAfter(w, reverseSeg(at)), at, ...platformAfter(w, at)];
  const free = all.every((s) => takenBy(w, s, t.id) < 0);
  return free && (t.segs.includes(at) || long(all)) ? all : [];
}

function setHome(w: World, t: PbsTrain, home: Seg[]) {
  t.home = home;
  for (const s of home) claim(w, t, s);
}

/** Vem alguém de frente em alguma das vias do caminho `path`? `sure`: ver `opposed`. */
function meets(w: World, t: PbsTrain, path: readonly Seg[], sure = false): boolean {
  const seen = new Set<Line>();
  return path.some((s) => {
    const { line, k } = lineOf(w, s);
    if (isBarrier(w, s) || seen.has(line)) return false;
    seen.add(line);
    return opposed(w, t, line, k, sure);
  });
}

/** O primeiro trem no caminho `path` (-1 = ninguém). */
function firstOn(w: World, t: PbsTrain, path: readonly Seg[]): number {
  for (const s of path) {
    const o = takenBy(w, s, t.id);
    if (o >= 0) return o;
  }
  return -1;
}

const frontOf = (t: PbsTrain) => t.ahead[t.ahead.length - 1] ?? t.segs[t.segs.length - 1];

/**
 * Numa via única, sem ter combinado a viagem: vai até o próximo sinal, se a via estiver livre até lá, venha quem vier. A plataforma
 * de onde sai fica guardada para a volta. Não passa do desvio onde a via encontra outra: depois dele poderia não haver volta.
 */
function advance(w: World, t: PbsTrain, from: Seg): Seg[] | null {
  if (!t.best.length || !nextSegs(w, from).some((o) => sameSeg(o, t.best[0]))) return null;
  const nextSignal = (k: number) => {
    do k++;
    while (k < t.best.length && !(signalFacing(w, t.best[k]) && fits(w, t, t.best[k])));
    return k;
  };
  const k = nextSignal(0);
  if (k === t.best.length || signalOn(w, t.best[k]) !== SIG_BOTH || circles(w, t.best[k])) return null;
  const path = t.best.slice(0, k);
  // por um sinal de mão única não daria para voltar
  if (path.some((s) => takenBy(w, s, t.id) >= 0 || givesWay(w, t, s) || signalAgainst(w, reverseSeg(s)) || (!isBarrier(w, s) && circles(w, s)))) return null;
  if (t.home.length) {
    if (trunkOf(w, from) !== trunkOf(w, t.best[k])) return null;
  } else {
    // já de frente para quem está na porta, não adianta sair; e quem voltou para dar passagem deixa o outro passar primeiro
    if (!onTheLine(w, t) && firstOn(w, t, t.best.slice(k, nextSignal(k))) >= 0) return null;
    if (t.yielding && lineAhead(w, t).opposed && !goesAlone(w, t)) return null;
    const home = homeOf(w, t, path);
    if (!home.length) return null;
    setHome(w, t, home);
    t.yielding = null;
  }
  t.best = t.best.slice(k);
  t.route = [];
  t.leads = false;
  return path;
}

/** Com a frente numa via única, por onde se vai e se volta? */
function onSingle(w: World, t: PbsTrain): boolean {
  const front = t.segs[t.segs.length - 1];
  return !isBarrier(w, front) && !circles(w, front);
}

/** Fora das estações e dos depósitos? */
const onTheLine = (w: World, t: PbsTrain) => t.segs.every((s) => s.layer !== LAYER_DEPOT && !isStation(w, s));

/** Saiu da plataforma sem ter para onde ir? */
const venturing = (t: PbsTrain) => t.home.length > 0 && !t.pass.length;

/** `o` teria para onde ir se os que saíram sem ter voltassem todos para as plataformas deles? */
function goesAlone(w: World, o: PbsTrain): boolean {
  if (o.pass.length) return true;
  const gone: [number, number][] = [];
  const going: [PbsTrain, Seg[]][] = [];
  for (const t of trainsIn(w).values()) {
    if (t === o || !t.home.length) continue;
    going.push([t, t.pass]);
    t.pass = [];
    const home = new Set(t.home.map((s) => segKey(w, s)));
    for (const k of t.resv) if (!home.has(k) && ownerOf(w, k) === t.id) gone.push([k, w.reservations.get(k)!]);
  }
  for (const [k] of gone) w.reservations.delete(k);
  const { lost, reach, best } = o;
  const way = freePath(w, o, frontOf(o), () => false);
  Object.assign(o, { lost, reach, best });
  for (const [k, v] of gone) w.reservations.set(k, v);
  for (const [t, pass] of going) t.pass = pass;
  return !!way;
}

/**
 * Parado de frente para outro trem, que só espera por ele: é este que tem de voltar? Volta quem abre caminho para o outro. Se nem
 * assim o outro teria para onde ir (`jam`), volta quem chegou por último ou, se o outro nem saiu da plataforma, este mesmo.
 */
export function facing(w: World, t: PbsTrain): { from: PbsTrain; jam: boolean } | null {
  if (t.yielding || t.pass.length || !(t.home.length || (onTheLine(w, t) && onSingle(w, t)))) return null;
  let found: { from: PbsTrain; jam: boolean } | null = null;
  for (const o of trainsIn(w).values()) {
    if (o === t || !(o.waiting > 0)) continue;
    const first = o.pass.length ? firstOn(w, o, o.pass) : blockerId(w, o, frontOf(o));
    if (first !== t.id) continue;
    if (goesAlone(w, o)) {
      // os dois teriam para onde ir: passa quem está nisso há mais tempo (quem já está voltando não tem de esperar)
      if (!o.pass.length && (t.held > o.held || (t.held === o.held && t.id < o.id)) && goesAlone(w, t)) continue;
      found = { from: o, jam: false };
      break;
    }
    const stays = !venturing(o) && !onTheLine(w, o);
    const last = o.waiting > t.waiting || (o.waiting === t.waiting && o.id < t.id);
    if (o.waiting >= 1 && (stays || last) && blockerId(w, t, frontOf(t)) === o.id && !goesAlone(w, t)) found = { from: o, jam: true };
  }
  if (found && !t.home.length) setHome(w, t, homeOf(w, t));
  return t.home.length ? found : null;
}

/**
 * O sinal não abre. Dando meia-volta, o trem acharia agora um caminho livre até o destino (`'other'`)? Senão ele pode ao menos
 * voltar para a plataforma, liberar a via e tentar de novo de lá, por este caminho ou por outro (`'home'`). Onde há mais de uma via
 * a fila costuma andar sozinha: só depois de muito tempo (`long`), e se não há ninguém atrás.
 */
export function wayAround(w: World, t: PbsTrain, long: boolean): 'other' | 'home' | null {
  if (t.yielding || t.pass.length || !onTheLine(w, t)) return null;
  const { lost, reach, best, route } = t;
  const back = reverseSeg(t.segs[0]);
  const fore = route.length ? route : best;
  t.route = [];
  const goal = t.goals(w)[0]?.goal;
  const way = goal && !goalTest(w, goal)(back) ? freePath(w, t, back, () => false) : null;
  const found = way && !t.lost && t.best.length ? routeCost(w, t.best) : Infinity;
  Object.assign(t, { lost, reach, best, route });
  // quanto mais tempo parado, mais longe vale a pena ir
  if (found <= routeCost(w, fore) + DETOUR + 2 * t.waiting) return 'other';
  if (!t.home.length) setHome(w, t, homeOf(w, t, [], long));
  if (!t.home.length) return null;
  const at = fore.length ? segKey(w, fore[0]) : -1;
  // a via da esquerda, que ele deixa para quem vem de frente, tem de valer a pena já na próxima vez
  t.shun = (at === t.avoid ? t.shun : 0) + AVOID_COST + (fore.length ? leftToll(w, lineOf(w, fore[0]).line.segs) : 0);
  t.avoid = at;
  return 'home';
}

/** Via livre atrás do trem para ele recuar `need` tiles, na ordem em que passaria por ela (`null` = não há tanto espaço). */
function roomBehind(w: World, t: PbsTrain, need: number): Seg[] | null {
  const path: Seg[] = [];
  const go = (at: Seg, got: number): boolean => {
    if (got >= need) return true;
    for (const n of nextSegs(w, at)) {
      if (signalAgainst(w, n) || !canTake(w, t, n) || w.railDepotAt(n.x, n.y) || [...t.segs, ...path].some((s) => sameTrack(s, n))) continue;
      path.push(n);
      if (go(n, got + n.len)) return true;
      path.pop();
    }
    return false;
  };
  return go(reverseSeg(t.segs[0]), t.head - t.length) ? path : null;
}

/**
 * Quem está na frente não sai do lugar. O trem está em cima de um desvio que, agora, tem outro caminho livre até o destino, e há espaço
 * atrás para recuar até antes dele? Então reserva esse espaço e vai: de lá ele vira de novo e toma o outro caminho. Nunca passa
 * por um sinal de costas nem recua sem ter para onde ir depois.
 */
export function backOff(w: World, t: PbsTrain): boolean {
  if (t.yielding || t.pass.length || t.home.length || t.segs.some((s) => s.layer === LAYER_DEPOT)) return false;
  const { lost, reach, best, route, avoid, shun } = t;
  const door = (route.length ? route : best)[0];
  if (!door) return false;
  const at = segKey(w, door);
  let need = t.head - t.segs.reduce((n, s) => n + s.len, 0) + t.segs[t.segs.length - 1].len;
  for (let k = t.segs.length - 2; k >= 0; need += t.segs[k--].len) {
    const from = t.segs[k];
    if (nextSegs(w, from).filter((o) => !signalAgainst(w, o)).length < 2) continue;
    Object.assign(t, { route: [], avoid: at, shun: (at === avoid ? shun : 0) + AVOID_COST });
    const way = freePath(w, t, from, () => false);
    // o caminho, e também o que vem logo depois do sinal onde ele acaba: senão trocaria uma espera por outra
    let end = way ? way.pass + 1 : 0;
    while (way && end < way.segs.length && !signalFacing(w, way.segs[end])) end++;
    const good = !!way?.segs.length && !t.lost && !sameSeg(way.segs[0], t.segs[k + 1]) && firstOn(w, t, way.segs.slice(0, end)) < 0;
    Object.assign(t, { lost, reach, best, route });
    // um pouco mais, para a frente desocupar mesmo o trecho depois do desvio
    const room = good ? roomBehind(w, t, need + 0.1) : null;
    if (room) {
      t.pass = room;
      for (const s of room) claim(w, t, s);
      setHome(w, t, [room[room.length - 1] ?? reverseSeg(t.segs[0])]);
      return true;
    }
    Object.assign(t, { avoid, shun });
  }
  return false;
}

/** Está de volta à plataforma de onde saiu, no fim dela? */
export const backHome = (w: World, t: PbsTrain, s: Seg) =>
  t.yielding === 'back' && !t.pass.length && t.home.some((h) => sameTrack(h, s)) && !platformAfter(w, s).length;

/** O caminho de volta para a plataforma, combinado como outro qualquer: quem vinha de frente vem atrás, e quem o seguia volta também. */
function wayHome(w: World, t: PbsTrain, from: Seg): boolean {
  const there = (s: Seg) => t.home.some((h) => sameTrack(h, s));
  const path = there(from) ? [] : findRoute(w, from, there);
  if (!path) return false;
  path.push(...platformAfter(w, path[path.length - 1] ?? from));
  if (meets(w, t, path, true)) return false;
  t.pass = path;
  t.leads = endsClear(w, t, path);
  return true;
}

/** Mais um pedaço da viagem já combinada, até o próximo sinal. */
function followPass(w: World, t: PbsTrain): Seg[] | null {
  let k = 0;
  for (; k < t.pass.length; k++) {
    const s = t.pass[k];
    if (k && signalFacing(w, s) && fits(w, t, s)) break;
    if (takenBy(w, s, t.id) >= 0) return null;
  }
  const path = t.pass.slice(0, k);
  t.pass = t.pass.slice(k);
  t.route = t.route.slice(k);
  return path;
}

/**
 * Tenta reservar um caminho que começa depois de `from` (a frente do trem, ou o fim do que ele já reservou). Devolve os
 * trechos reservados, ou null se por enquanto não há caminho livre: o trem espera. `stops` = onde o trem para por conta própria.
 */
export function reservePath(w: World, t: PbsTrain, from: Seg, stops: (s: Seg) => boolean): Seg[] | null {
  if (t.pass.length && !nextSegs(w, from).some((o) => sameSeg(o, t.pass[0]))) dropPass(w, t);
  if (t.yielding === 'back') {
    const back = t.pass.length || wayHome(w, t, from) ? followPass(w, t) : null;
    for (const s of back ?? []) claim(w, t, s);
    return back;
  }
  let path: Seg[] | null = null;
  // sem `route`, o destino ou a ferrovia mudou: procura outro caminho, e só larga o combinado se achar
  const r = t.pass.length && t.route.length ? null : freePath(w, t, from, stops);
  if (t.pass.length && (!r || t.lost)) {
    t.lost = false;
    path = followPass(w, t);
  } else {
    if (!r) {
      askForTurn(w, t);
      path = advance(w, t, from);
      for (const s of path ?? []) claim(w, t, s);
      return path;
    }
    dropPass(w, t);
    leaveHome(w, t);
    t.held = 0;
    path = r.segs.slice(0, r.now);
    t.asks = null;
    t.route = r.segs.slice(r.now);
    t.pass = r.segs.slice(r.now, r.pass);
    t.leads = endsClear(w, t, r.segs.slice(0, r.pass));
    for (const s of t.pass) if (isPlace(w, s)) claim(w, t, s);
  }
  for (const s of path ?? []) claim(w, t, s);
  return path;
}

/** Marca o trecho como deste trem (reservado, ou já debaixo dele). Dentro do galpão cabem vários. */
export function claim(w: World, t: PbsTrain, s: Seg) {
  if (s.layer === LAYER_DEPOT) return;
  const k = segKey(w, s);
  const o = ownerOf(w, k);
  if (o >= 0 && o !== t.id) return;
  w.reservations.set(k, t.id * 4 + s.from);
  t.resv.add(k);
  trainsIn(w).set(t.id, t);
}

function release(w: World, t: PbsTrain, k: number) {
  if (ownerOf(w, k) === t.id) w.reservations.delete(k);
  t.resv.delete(k);
}

/** Desiste da viagem combinada. */
function dropPass(w: World, t: PbsTrain) {
  const old = t.pass;
  t.pass = [];
  for (const s of old) releaseSeg(w, t, s);
}

/** Já tem para onde ir: não precisa mais da plataforma de onde saiu. */
function leaveHome(w: World, t: PbsTrain) {
  const old = t.home;
  t.home = [];
  t.yielding = null;
  for (const s of old) releaseSeg(w, t, s);
}

/** A cauda deixou o trecho para trás. Numa volta fechada ele pode ainda estar sob o trem, ou à frente. */
export function releaseSeg(w: World, t: PbsTrain, s: Seg) {
  const k = segKey(w, s);
  const same = (o: Seg) => segKey(w, o) === k;
  if (!t.segs.some(same) && !t.ahead.some(same) && !t.home.some(same)) release(w, t, k);
}

/**
 * Libera o que o trem reservou, menos os trechos `keep` (que ficam com o sentido de agora: ele pode ter dado meia-volta) e a
 * viagem combinada, se `going` (ele continua indo para o mesmo lado).
 */
export function releaseExcept(w: World, t: PbsTrain, keep: readonly Seg[], going = false) {
  t.asks = null;
  if (!going) {
    dropPass(w, t);
    leaveHome(w, t);
    t.leads = false;
  }
  const ok = new Set([...keep, ...t.pass, ...t.home].map((s) => segKey(w, s)));
  for (const k of [...t.resv]) if (!ok.has(k)) release(w, t, k);
  for (const s of keep) claim(w, t, s);
}

/** Libera todas as reservas (trem que saiu do mapa). */
export const releaseAll = (w: World, t: PbsTrain) => {
  releaseExcept(w, t, []);
  trainsIn(w).delete(t.id);
};
