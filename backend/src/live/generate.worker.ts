import { parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { Game } from '@engine/game/Game';
import type { WorldSettings } from '@engine/game/settings';
import { saveGame } from '@engine/game/snapshot';

const { seed, settings } = workerData as { seed: number; settings: WorldSettings };
const { game } = Game.create(seed, settings, false);
parentPort!.postMessage(gzipSync(saveGame(game), { level: 6 }));
