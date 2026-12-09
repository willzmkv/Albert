import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', '..');

export default defineConfig({
  root: path.resolve(import.meta.dirname),
  base: './',
  plugins: [react()],
  resolve: { alias: { '@shared': path.join(root, 'src/shared'), '@node': path.join(root, 'src/node') } },
  build: { outDir: path.join(root, '.layout-audit', 'site'), emptyOutDir: true, target: 'chrome100', sourcemap: false },
  server: { fs: { allow: [root] } },
});
