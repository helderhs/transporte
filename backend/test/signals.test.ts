import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { pieceForEdges } from '@engine/rail/track';
import type { Piece } from '@engine/sim/catalog';
import { waitsFor } from '@engine/sim/pbs';
import { signalFor } from '@engine/sim/signals';
import type { Train } from '@engine/sim/Train';
import { Obj } from '@engine/world/types';

type Spot = [number, number];
const LEFT = 12;
const TOP = 12;
const BOTTOM = 42;
/** primeiro quadro das plataformas (o de cima) e o comprimento delas */
const PLAT = 30;
const LONG = 8;
const LANES = [18, 19, 20];

/**
 * Uma volta de mão única: a linha desce pela esquerda, vira embaixo, se divide em três plataformas, com um sinal na porta de cada
 * uma, e volta por cima. O último sinal antes dos desvios fica em (LANES[0] - 1, BOTTOM). `both` = sinais de mão dupla;
 * `passing` = quantos dos trens (os últimos) só atravessam a estação das três plataformas, sem parar nela.
 */
function yard(trains: number, both = false, passing = 0) {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  const w = g.world;
  // um canto plano e vazio
  for (let y = 6; y <= 50; y++) {
    for (let x = 6; x <= 50; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.heights[y * (w.size + 1) + x] = 3;
    }
  }
  const ok = (cmd: Parameters<Game['apply']>[0]) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
    return out;
  };
  const edge = (a: Spot, b: Spot) => (b[1] < a[1] ? 0 : b[0] > a[0] ? 1 : b[1] > a[1] ? 2 : 3);
  for (const x of LANES) {
    const loop: Spot[] = [];
    for (let y = TOP; y < BOTTOM; y++) loop.push([LEFT, y]);
    for (let k = LEFT; k < x; k++) loop.push([k, BOTTOM]);
    for (let y = BOTTOM; y > TOP; y--) loop.push([x, y]);
    for (let k = x; k > LEFT; k--) loop.push([k, TOP]);
    const pieces = loop.map((t, k) => ({ x: t[0], y: t[1], piece: pieceForEdges(edge(t, loop.at(k - 1)!), edge(t, loop[(k + 1) % loop.length])) }));
    ok({ type: 'track', pieces: pieces.filter((p) => !(w.track[w.idx(p.x, p.y)] & (1 << p.piece))) });
  }
  const lane = (x: number, y0: number, n: number) => Array.from({ length: n }, (_, k) => ({ x, y: y0 + k }));
  ok({ type: 'station', tiles: LANES.flatMap((x) => lane(x, PLAT, LONG)), axis: 1 });
  ok({ type: 'station', tiles: lane(LEFT, TOP + 3, LONG), axis: 1 });
  const sig = (x: number, y: number, piece: number, from: number) => {
    w.setSignal(x, y, piece, signalFor(piece, from, both));
    w.touch(x, y);
  };
  for (let y = TOP + 3 + LONG; y < BOTTOM - 1; y += 4) sig(LEFT, y, 1, 0);
  sig(LANES[0] - 1, BOTTOM, 0, 3);
  for (const x of LANES) {
    sig(x, PLAT + LONG + 1, 1, 2);
    sig(x, PLAT - 1, 1, 2);
  }
  sig(LEFT + 1, TOP, 0, 1);
  ok({ type: 'track', pieces: [{ x: LEFT + 4, y: TOP, piece: 2 }] });
  ok({ type: 'railDepot', x: LEFT + 4, y: TOP - 1, dir: 2 });
  const depot = w.railDepots.length - 1;
  const [st, far] = w.stations.filter((s) => !s.removed && s.owner === 1).slice(-2);
  const engine: Piece = { spec: 'mogul', cargo: null, flip: false, own: null };
  const coach: Piece = { spec: 'coach', cargo: 'pax', flip: false, own: null };
  const fleet = Array.from({ length: trains }, (_, n) => {
    const key = ok({ type: 'assemble', depot, pieces: [engine, ...Array<Piece>(5).fill(coach)] }).key!;
    for (const s of n < trains - passing ? [st, far] : [far]) ok({ type: 'orders', key, action: { type: 'add', kind: 'station', target: s.id } });
    ok({ type: 'stop', key, on: false });
    return g.find(key) as Train;
  });
  const front = (t: Train) => t.segs[t.segs.length - 1];
  /** em qual das três plataformas o trem está parado (-1 = nenhuma) */
  const laneOf = (t: Train) => (t.state === 'load' && w.obj[w.idx(front(t).x, front(t).y)] === Obj.Station ? LANES.indexOf(front(t).x) : -1);
  /** Anda até `done`. Quem está em `held` fica carregando sem parar. */
  const held = new Set<Train>();
  const until = (what: string, seconds: number, done: () => boolean) => {
    for (let n = 0; n < seconds * 20; n++) {
      g.step();
      for (const t of held) t.timer = 1e6;
      if (done()) return;
    }
    assert.fail(`não aconteceu: ${what} (${fleet.map((t) => `trem ${t.id} em ${front(t).x},${front(t).y}, ${t.waiting.toFixed(0)} s parado`).join('; ')})`);
  };
  /** Segura cada um que chega até haver `n` trens nas plataformas. */
  const fill = (n: number) =>
    until(`${n} plataformas ocupadas`, 150, () => {
      for (const t of fleet) if (laneOf(t) >= 0 && held.size < n) held.add(t);
      return held.size === n;
    });
  return { g, w, fleet, held, front, laneOf, until, fill };
}

for (const both of [false, true]) {
  const kind = both ? 'mão dupla' : 'mão única';

  test(`com uma plataforma livre, o trem não espera na porta de uma ocupada (${kind})`, () => {
    const { fleet, laneOf, fill } = yard(3, both);
    fill(3);
    assert.deepEqual(fleet.map(laneOf).sort(), [0, 1, 2], 'um trem em cada uma');
  });

  test(`com todas ocupadas, espera antes dos desvios e entra na que vagar (${kind})`, () => {
    for (const freed of [0, 1, 2]) {
      const { w, fleet, held, front, laneOf, until, fill } = yard(4, both);
      fill(3);
      const last = fleet.find((t) => !held.has(t))!;
      until('o quarto trem parar no sinal', 90, () => last.waiting > 2 && !last.inDepot);
      assert.deepEqual([front(last).x, front(last).y], [LANES[0] - 2, BOTTOM]);
      assert.equal(waitsFor(w, last), 'platform');
      const out = [...held].find((t) => laneOf(t) === freed)!;
      held.delete(out);
      out.timer = 0;
      until(`o quarto trem entrar na plataforma ${freed + 1}`, 60, () => laneOf(last) >= 0);
      assert.equal(laneOf(last), freed);
    }
  });

  // com os de mão dupla ele reserva até sair da plataforma, então nunca pega uma ocupada
  if (!both) test(`quem só atravessa a estação não vai para a porta da ocupada enquanto outro está nos desvios (${kind})`, () => {
    const { fleet, laneOf, front, until, fill } = yard(3, both, 2);
    fill(1);
    assert.equal(laneOf(fleet[0]), 0);
    // o da frente demora nos desvios, já depois da entrada da ocupada: para o outro, ela é a única que se alcança
    const [, slow, next] = fleet;
    until('o da frente chegar aos desvios', 90, () => slow.segs[0].x === LANES[0] + 1 && slow.segs[0].y === BOTTOM);
    slow.stopped = true;
    until('o de trás encostar', 60, () => next.waiting > 5);
    assert.deepEqual([front(next).x, front(next).y], [LANES[0] - 2, BOTTOM]);
    slow.stopped = false;
    until('o de trás atravessar', 60, () => front(next).y === TOP);
  });

  test(`com todas ocupadas, quem só atravessa também espera antes dos desvios (${kind})`, () => {
    for (const freed of [0, 1, 2]) {
      const { fleet, held, front, laneOf, until, fill } = yard(4, both, 1);
      fill(3);
      const last = fleet[3];
      until('o quarto trem parar no sinal', 90, () => last.waiting > 2 && !last.inDepot);
      assert.deepEqual([front(last).x, front(last).y], [LANES[0] - 2, BOTTOM]);
      const out = [...held].find((t) => laneOf(t) === freed)!;
      held.delete(out);
      out.timer = 0;
      until(`o quarto trem atravessar pela plataforma ${freed + 1}`, 60, () => front(last).x === LANES[freed] && front(last).y < PLAT + LONG);
    }
  });
}

test('preso atrás de quem não sai, com outra plataforma livre: recua até antes dos desvios e vai por ela', () => {
  const { w, fleet, held, front, laneOf, until, fill } = yard(2, false, 1);
  fill(1);
  assert.equal(laneOf(fleet[0]), 0);
  const [, stuck] = fleet;
  // as outras duas portas viradas ao contrário: a da ocupada é a única que existe
  const doors = (from: number) => {
    for (const x of LANES.slice(1)) {
      w.setSignal(x, PLAT + LONG + 1, 1, signalFor(1, from, false));
      w.touch(x, PLAT + LONG + 1);
    }
  };
  doors(0);
  until('ele parar na porta da ocupada', 120, () => stuck.waiting > 2 && front(stuck).x === LANES[0] && front(stuck).y > PLAT + LONG);
  doors(2);
  until('ele recuar e atravessar por outra', 90, () => front(stuck).y === TOP);
  assert.ok(held.has(fleet[0]) && laneOf(fleet[0]) === 0, 'o outro nem se mexeu');
});
