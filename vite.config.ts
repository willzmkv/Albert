import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

function cepClassicHtmlPlugin(): Plugin {
  return {
    name: 'cep-classic-html',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script\s+type="module"\s+crossorigin\s+src="([^"]+)"\s*><\/script>/gi, '<script defer src="$1"></script>')
        .replace(/\s+crossorigin/gi, '');
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/client'),
  base: './',
  plugins: [react(), cepClassicHtmlPlugin()],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@node': path.resolve(__dirname, 'src/node'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/client'),
    emptyOutDir: true,
    target: 'chrome100',
    sourcemap: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
      },
    },
  },
});
