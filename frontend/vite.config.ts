import path from 'node:path';
import react from '@vitejs/plugin-react';
import type { AcceptedPlugin } from 'postcss';
import { defineConfig } from 'vite';
import { engineId } from './engine-id.mjs';

/**
 * `:hover` só vale onde há mouse: no toque, o navegador deixa aceso o último botão tocado. Cada regra com `:hover` vai para dentro de
 * `@media (hover: hover)`, sem ninguém precisar se lembrar disso no CSS.
 */
const hoverOnly: AcceptedPlugin = {
  postcssPlugin: 'hover-only',
  Once(root, { AtRule }) {
    root.walkRules(/:hover/, (rule) => {
      if (rule.parent?.type === 'atrule' && (rule.parent as { params?: string }).params === '(hover: hover)') return;
      const rest = rule.selectors.filter((s) => !s.includes(':hover'));
      const media = new AtRule({ name: 'media', params: '(hover: hover)' });
      media.append(rule.clone({ selectors: rule.selectors.filter((s) => s.includes(':hover')) }));
      rule.after(media);
      if (rest.length) rule.selectors = rest;
      else rule.remove();
    });
  },
};

export default defineConfig(({ command }) => ({
  plugins: [react()],
  css: { postcss: { plugins: [hoverOnly] } },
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
