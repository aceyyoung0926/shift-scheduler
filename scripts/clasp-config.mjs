// Writes the gitignored .clasp.json from SCRIPT_ID in .env, so the script ID
// never lands in the public repo.
import { readFileSync, writeFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8')
    .split('\n')
    .map((l) => l.match(/^([A-Z_]+)='?(.*?)'?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
if (!env.SCRIPT_ID) throw new Error('SCRIPT_ID missing in .env: run scripts/setup-wizard.sh');
writeFileSync('.clasp.json', JSON.stringify({ scriptId: env.SCRIPT_ID, rootDir: 'dist/gas' }, null, 2) + '\n');
console.log('wrote .clasp.json');
