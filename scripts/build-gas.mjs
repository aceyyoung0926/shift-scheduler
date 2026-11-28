// Bundles src/gas/main.ts into dist/gas/Code.js for Apps Script.
// Apps Script only calls top-level function declarations, so the bundle's
// exports are re-exposed as plain global functions.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, appendFileSync } from 'node:fs';

const OUT = 'dist/gas';
const ENTRY_POINTS = ['doGet', 'doPost', 'setupSheets'];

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
});
appendFileSync(
  `${OUT}/Code.js`,
  '\n' + ENTRY_POINTS.map((f) => `function ${f}(e) { return __app.${f}(e); }`).join('\n') + '\n',
);
copyFileSync('gas/appsscript.json', `${OUT}/appsscript.json`);
console.log(`built ${OUT}/Code.js (${ENTRY_POINTS.join(', ')})`);
