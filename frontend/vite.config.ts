import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { engineId } from './engine-id.mjs';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  define: { __ENGINE__: JSON.stringify(command === 'build' ? engineId() : 'dev') },
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, './src/engine'),
    },
  },
  server: {
    port: 5181,
    // o servidor de jogo (../backend), no mesmo endereço das páginas: assim o cookie da conta vale para os dois
    proxy: { '/api': { target: process.env.KARGO_API ?? 'http://127.0.0.1:3002', ws: true } },
  },
}));
