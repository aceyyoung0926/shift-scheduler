import { defineConfig } from 'vite';

// GitHub Pages serves the app at /<repo>/.
export default defineConfig({
  root: 'web',
  base: process.env.VITE_BASE ?? '/shift-scheduler/',
  envDir: '..',
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { port: 5173, strictPort: true },
});
