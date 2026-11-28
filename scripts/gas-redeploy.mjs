// Points the existing web-app deployment (GAS_DEPLOYMENT_ID in .env) at a new
// version, so the /exec URL the PWA was built with never changes.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const id = readFileSync('.env', 'utf8').match(/^GAS_DEPLOYMENT_ID='?([^'\n]+)'?$/m)?.[1];
if (!id) throw new Error('GAS_DEPLOYMENT_ID missing in .env');
const desc = `deploy ${new Date().toISOString()}`;
execFileSync('npx', ['clasp', 'update-deployment', id, '-d', desc], { stdio: 'inherit' });
