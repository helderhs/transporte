import { Rng } from '@engine/core/rng';
import type { Command } from '@engine/game/commands';
import { Game } from '@engine/game/Game';
import type { Industry } from '@engine/world/industry';
import { World } from '@engine/world/World';
import { Terrain } from '@engine/world/types';
import { buildNetwork, type NetworkResult } from './network';
import type { ProceduralTextures } from './textures';

/**
 * Um canteiro com um exemplo de cada obra. Num mundo compartilhado ninguém construiu nada ainda, e sem isto a placa de vídeo só
 * conheceria os materiais de trilho, estação e ponte na primeira obra, travando a tela por um instante. Serve para a preparação
 * (`warmUp`) e vai embora em seguida.
 */
export function sampleNetwork(tex: ProceduralTextures): NetworkResult {
  const w = new World(40, 1);
  w.terrain.fill(Terrain.Grass);
  w.heights.fill(1);
  // uma lombada, para o túnel
  for (let y = 0; y <= 40; y++) for (let x = 30; x <= 34; x++) w.heights[y * 41 + x] = 2;
  const g = new Game(w, new Rng(1));
  const line = (x: number, y: number, n: number) => Array.from({ length: n }, (_, k) => ({ x: x + k, y }));
  const works: Command[] = [
    { type: 'track', pieces: line(3, 6, 24).map((t) => ({ ...t, piece: 0 })) },
    { type: 'track', pieces: [{ x: 14, y: 6, piece: 2 }, { x: 14, y: 5, piece: 3 }] },
    { type: 'railDepot', x: 2, y: 6, dir: 1 },
    { type: 'station', tiles: line(5, 6, 3), axis: 0 },
    { type: 'station', tiles: line(5, 12, 6), axis: 0 },
    { type: 'waypoint', x: 24, y: 6 },
    { type: 'signal', sx: 18.5, sy: 6.7, ex: 18.5, ey: 6.7, kind: 'twoway', every: 4, lanes: false },
    { type: 'signal', sx: 21.5, sy: 6.7, ex: 21.5, ey: 6.7, kind: 'oneway', every: 4, lanes: false },
    { type: 'road', pieces: line(4, 20, 12).map((t, k) => ({ ...t, add: (k ? 8 : 0) | (k < 11 ? 2 : 0) })) },
    { type: 'garage', x: 3, y: 20, dir: 1 },
    { type: 'roadStop', x: 7, y: 20, kind: 'bus' },
    { type: 'roadStop', x: 9, y: 20, kind: 'truck' },
    // passagem de nível
    { type: 'track', pieces: [19, 20, 21].map((y) => ({ x: 12, y, piece: 1 })) },
    { type: 'bridge', x0: 20, y0: 3, x1: 20, y1: 10, kind: 'rail' },
    { type: 'bridge', x0: 16, y0: 15, x1: 24, y1: 15, kind: 'road' },
    { type: 'tunnel', x: 29, y: 20 },
  ];
  for (const c of works) {
    const out = g.apply(c, 1);
    if (import.meta.env.DEV && !out.ok) console.warn(`canteiro: ${c.type}: ${out.error}`);
  }
  // ao lado de uma indústria a estação é a de carga
  w.industries.push({ x: 7, y: 13, w: 1, h: 1 } as Industry);
  return buildNetwork(w, tex);
}
