import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command, OrderCommand } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import { WORLD_DEFAULTS } from '@engine/game/settings';
import { loadGame, saveGame } from '@engine/game/snapshot';
import { pieceForEdges } from '@engine/rail/track';
import type { CompanyVehicle } from '@engine/sim/CompanyVehicle';
import type { Train } from '@engine/sim/Train';

type Spot = [number, number];

/** Um terreno plano e vazio, longe de tudo: nas paradas daqui nunca há carga, então quem espera encher espera para sempre. */
function field() {
  const { game: g } = Game.create(77, { ...WORLD_DEFAULTS, mapSize: 256, trainWear: 0, roadWear: 0 }, false);
  g.system({ type: 'join', name: 'Ana', color: 0xffffff });
  g.company(1)!.money = 1e8;
  const w = g.world;
  for (let y = 6; y <= 50; y++) {
    for (let x = 6; x <= 50; x++) {
      const i = w.idx(x, y);
      w.obj[i] = w.objData[i] = w.road[i] = w.foundation[i] = 0;
      w.heights[y * (w.size + 1) + x] = 3;
    }
  }
  const act = (cmd: Command) => {
    const out = g.apply(cmd, 1);
    assert.equal(out.ok, true, `${cmd.type}: ${out.error} ${out.hint ?? ''}`);
    return out;
  };
  return { g, w, act };
}

/** Um trem dando a volta por três estações, ou um ônibus indo e vindo por três pontos; os dois esperam encher na primeira. */
function line(type: 'trem' | 'ônibus') {
  const { g, w, act } = field();
  const edge = (a: Spot, b: Spot) => (b[1] < a[1] ? 0 : b[0] > a[0] ? 1 : b[1] > a[1] ? 2 : 3);
  let key: string;
  let stops: number[];
  if (type === 'trem') {
    const loop: Spot[] = [];
    for (let x = 12; x < 40; x++) loop.push([x, 12]);
    for (let y = 12; y < 24; y++) loop.push([40, y]);
    for (let x = 40; x > 12; x--) loop.push([x, 24]);
    for (let y = 24; y > 12; y--) loop.push([12, y]);
    act({ type: 'track', pieces: loop.map((t, k) => ({ x: t[0], y: t[1], piece: pieceForEdges(edge(t, loop.at(k - 1)!), edge(t, loop[(k + 1) % loop.length])) })) });
    // o depósito fica fora da volta, com entrada e saída no sentido dos trens
    act({ type: 'track', pieces: [{ x: 15, y: 12, piece: pieceForEdges(3, 0) }, { x: 15, y: 12, piece: pieceForEdges(0, 1) }] });
    act({ type: 'railDepot', x: 15, y: 11, dir: 2 });
    const before = w.stations.length;
    for (const [x, y] of [[20, 12], [30, 12], [26, 24]]) act({ type: 'station', tiles: [0, 1, 2].map((k) => ({ x: x + k, y })), axis: 0 });
    stops = [before, before + 1, before + 2];
    const coach = { spec: 'coach', cargo: 'pax', flip: false, own: null } as const;
    key = act({ type: 'assemble', depot: w.railDepots.length - 1, pieces: [{ spec: 'mogul', cargo: null, flip: false, own: null }, coach] }).key!;
  } else {
    act({ type: 'road', pieces: Array.from({ length: 30 }, (_, k) => ({ x: 11 + k, y: 12, add: (k ? 8 : 0) | (k < 29 ? 2 : 0) })) });
    const depot = act({ type: 'garage', x: 10, y: 12, dir: 1 }).id!;
    stops = [18, 26, 34].map((x) => act({ type: 'roadStop', x, y: 12, kind: 'bus' }).id!);
    key = act({ type: 'buyRoad', depot, cargo: 'bus' }).key!;
  }
  const v = g.find(key) as Train | CompanyVehicle;
  const order = (action: OrderCommand) => act({ type: 'orders', key, action });
  for (const target of stops) order({ type: 'add', kind: 'station', target });
  order({ type: 'set', i: 0, patch: { load: 'full' } });
  act({ type: 'stop', key, on: false });
  const at = () => stops.indexOf('lastStation' in v ? v.lastStation : v.lastStop);
  /** Anda até a próxima chegada (ou até o tempo acabar) e diz em que parada foi. */
  const arrival = (seconds = 90) => {
    let was = v.state;
    for (let n = 0; n < seconds * 20; n++) {
      g.step();
      if (v.state === 'load' && was !== 'load') return at();
      was = v.state;
    }
    return -1;
  };
  const wait = (seconds: number) => {
    for (let n = 0; n < seconds * 20; n++) g.step();
  };
  assert.equal(arrival(), 0);
  wait(60);
  assert.equal(v.state, 'load', 'sem ninguém para embarcar, ele espera encher');
  assert.equal(at(), 0);
  return { g, v, order, arrival, wait, stops };
}

for (const type of ['trem', 'ônibus'] as const) {
  test(`pular a ordem: o ${type} que espera encher parte na hora, para onde se pediu`, () => {
    for (const [i, next] of [[1, 2], [2, 0]]) {
      const { g, v, order, arrival, wait } = line(type);
      order({ type: 'skipTo', i });
      wait(1);
      assert.notEqual(v.state, 'load', 'partiu');
      assert.equal(v.cur, i, 'a ordem pedida não é pulada na partida');
      assert.equal(arrival(), i);
      assert.equal(arrival(), next, 'e dali segue a lista');
      // quem entrar agora no mundo vê o mesmo
      const twin = loadGame(saveGame(g));
      g.system({ type: 'sync' });
      twin.system({ type: 'sync' });
      for (let n = 0; n < 600; n++) {
        g.step();
        twin.step();
      }
      assert.equal(twin.hash(), g.hash());
    }
  });

  test(`escolher a ordem em que o ${type} já está não o tira da parada`, () => {
    const { v, order, wait } = line(type);
    order({ type: 'skipTo', i: 0 });
    wait(5);
    assert.equal(v.state, 'load');
    assert.equal(v.cur, 0);
  });

  test(`deixar de esperar carga completa vale na mesma parada (${type})`, () => {
    const { v, order, arrival } = line(type);
    order({ type: 'set', i: 0, patch: { load: 'normal' } });
    assert.equal(arrival(), 1);
    assert.equal(v.cur, 1);
  });

  test(`apagar a ordem em que o ${type} está carregando o manda para a seguinte`, () => {
    const { order, arrival } = line(type);
    order({ type: 'remove', i: 0 });
    assert.equal(arrival(), 1);
    assert.equal(arrival(), 2);
  });
}
