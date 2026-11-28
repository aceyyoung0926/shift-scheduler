// Technical settings injected by scripts/build-gas.mjs from the local .env at
// build time (esbuild `define`). The built bundle is never committed.
declare const __GOOGLE_CLIENT_ID__: string;
declare const __ADMIN_EMAIL__: string;
declare const __APP_URL__: string;

export const GOOGLE_CLIENT_ID: string = typeof __GOOGLE_CLIENT_ID__ === 'string' ? __GOOGLE_CLIENT_ID__ : '';

/** Only used by setupSheets to pre-fill the Rules tab; the Rules tab is the source of truth. */
export const ADMIN_EMAIL_SEED: string = typeof __ADMIN_EMAIL__ === 'string' ? __ADMIN_EMAIL__ : '';

/** The PWA's address (PAGES_URL), linked from notification emails. */
export const APP_URL: string = typeof __APP_URL__ === 'string' ? __APP_URL__ : '';
