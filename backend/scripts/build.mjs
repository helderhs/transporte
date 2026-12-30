import { build } from 'esbuild';
import { engineId } from '../../frontend/engine-id.mjs';

// o motor do jogo mora no frontend; aqui ele entra no mesmo arquivo do servidor. As bibliotecas continuam em node_modules
await build({
  entryPoints: { server: 'src/server.ts', 'generate.worker': 'src/live/generate.worker.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: true,
  define: { __ENGINE__: JSON.stringify(engineId()) },
  alias: { '@engine': '../frontend/src/engine' },
  logLevel: 'info',
});
