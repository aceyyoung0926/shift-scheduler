// Bundles src/gas/main.ts into dist/gas/Code.js for Apps Script.
// Apps Script only calls top-level function declarations, so the bundle's
// exports are re-exposed as plain global functions.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, appendFileSync, readFileSync, existsSync } from 'node:fs';

const OUT = 'dist/gas';
const ENTRY_POINTS = ['doGet', 'doPost', 'setupSheets', 'runSchedule', 'installTriggers', 'sendTestEmail', 'testProofStorage', 'showPerfLog', 'onEdit', 'flushOutbox'];

// Technical config comes from the local, gitignored .env (or the environment).
const env = { ...readEnvFile('.env'), ...process.env };
function readEnvFile(path) {
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .map((l) => l.match(/^([A-Z_]+)='?(.*?)'?$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
}
if (!env.GOOGLE_CLIENT_ID) throw new Error('GOOGLE_CLIENT_ID missing: run scripts/setup-wizard.sh');
if (!env.PAGES_URL) throw new Error('PAGES_URL missing: run scripts/setup-wizard.sh');

mkdirSync(OUT, { recursive: true });
await build({
  entryPoints: ['src/gas/main.ts'],
  outfile: `${OUT}/Code.js`,
  bundle: true,
  format: 'iife',
  globalName: '__app',
  target: 'es2019',
  charset: 'utf8',
  legalComments: 'none',
  define: {
    __GOOGLE_CLIENT_ID__: JSON.stringify(env.GOOGLE_CLIENT_ID),
    __ADMIN_EMAIL__: JSON.stringify(env.ADMIN_EMAIL ?? ''),
    __APP_URL__: JSON.stringify(env.PAGES_URL),
  },
});
appendFileSync(
  `${OUT}/Code.js`,
  '\n' + ENTRY_POINTS.map((f) => `function ${f}(e) { return __app.${f}(e); }`).join('\n') + '\n',
);
copyFileSync('gas/appsscript.json', `${OUT}/appsscript.json`);
console.log(`built ${OUT}/Code.js (${ENTRY_POINTS.join(', ')})`);
