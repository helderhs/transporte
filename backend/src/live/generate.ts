import { Worker } from 'node:worker_threads';
import type { WorldSettings } from '@engine/game/settings';

/** No desenvolvimento o código ainda é TypeScript, e um worker começa sem o tsx: ele é ligado aqui antes de abrir o arquivo. */
const DEV = `
  const { workerData } = require('node:worker_threads');
  import('tsx/esm/api').then(({ register }) => { register(); return import(workerData.file); });
`;

/** Gera um mundo novo, já gravado e comprimido. Um mapa gigante leva segundos: fica num worker, para os outros mundos não pararem. */
export function generate(seed: number, settings: WorldSettings): Promise<Uint8Array> {
  // depois do build os dois são arquivos .js lado a lado
  const dev = import.meta.url.endsWith('.ts');
  const file = new URL(dev ? './generate.worker.ts' : './generate.worker.js', import.meta.url);
  return new Promise((resolve, reject) => {
    const w = new Worker(dev ? DEV : file, { eval: dev, workerData: { seed, settings, file: file.href } });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`a geração do mapa parou (${code})`)));
  });
}
