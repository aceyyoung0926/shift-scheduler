import { defineConfig, loadEnv } from 'vite';

// GitHub Pages serves the app at /<repo>/.
// API URL and OAuth client ID: CI passes VITE_* vars; locally they fall back to
// GAS_URL / GOOGLE_CLIENT_ID in the gitignored .env. VITE_DEMO=1 forces the
// offline demo (fictional data, no Google sign-in).
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const demo = env.VITE_DEMO === '1';
  const gasUrl = demo ? '' : (env.VITE_GAS_URL ?? env.GAS_URL ?? '');
  const clientId = env.VITE_GOOGLE_CLIENT_ID ?? env.GOOGLE_CLIENT_ID ?? '';
  return {
    root: 'web',
    base: env.VITE_BASE ?? '/shift-scheduler/',
    envDir: false,
    define: {
      'import.meta.env.VITE_GAS_URL': JSON.stringify(gasUrl),
      'import.meta.env.VITE_GOOGLE_CLIENT_ID': JSON.stringify(clientId),
    },
    build: { outDir: '../dist/web', emptyOutDir: true },
    server: { port: 5173, strictPort: true },
  };
});
