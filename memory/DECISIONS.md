# Decisions & Lessons

- 2026-11-28: Repo is public so GitHub Pages is free; therefore no personal data in repo or issues.
- 2026-11-28: Two test seams only: (A) application service layer with in-memory Repository + fake Clock + fake IdentityVerifier; (B) pure scheduling core.
- 2026-11-28: Cloud project is named HuminPharmacy (repo stays `shift-scheduler`). The account has a Vertex "express mode" project that hijacks Cloud Console navigation; workaround is to open console URLs with `?project=<GCP_PROJECT_ID>` instead of the project picker.
- 2026-11-28: "Publish app" stays disabled until Branding has home page, privacy-policy URL and authorized domain (`aceyyoung0926.github.io`). Privacy URL = `<PAGES_URL>privacy.html`.
- 2026-11-28: GAS build = esbuild IIFE bundle (`globalName: __app`) + appended top-level wrappers for doGet/doPost/setupSheets (Apps Script only sees top-level function declarations). `.clasp.json` is generated from `.env` and gitignored.
- 2026-11-28: Script is container-bound to the Sheet and uses scope `spreadsheets.currentonly` (least privilege), so no Sheet ID in code or script properties.
- 2026-11-28: Redeploy with `clasp update-deployment <GAS_DEPLOYMENT_ID>` (npm run deploy:gas) so the /exec URL baked into the PWA never changes. A new `create-deployment` would change the URL.
- 2026-11-28: Sheet headers are Chinese (manager edits the Sheet); code reads columns by header name and maps labels<->codes in `src/gas/schema.ts`. Data cells formatted as plain text so dates stay `YYYY-MM-DD`.
- 2026-11-28: Without `VITE_GAS_URL` the PWA runs the same app service in-browser over fictional demo data (useful for local dev).
- 2026-11-28: Don't `pkill -f` with a pattern that also appears in the same bash command line: it kills the tool's own shell (exit 144).
- 2026-11-28: Login uses OIDC implicit flow (`response_type=id_token`, scope `openid email`, full-page redirect, state+nonce checked client-side) on every platform instead of the GIS popup/button: one code path, works in iOS home-screen mode. Redirect URI = origin + BASE_URL, registered in the OAuth client.
- 2026-11-28: Sessions are stateless HMAC tokens; the allowlist (Rules 主管 email / Staff email + 離職日) is re-checked on every call, so removing someone revokes access immediately without a session store.
- 2026-11-28: All data actions go through doPost with a text/plain JSON body (simple CORS request, token never in a URL). doGet is a health check only.
- 2026-11-28: Adding an oauthScope to appsscript.json breaks the deployed web app until the owner re-authorizes by running any function in the editor. Plan scope changes with the user.
- 2026-11-28: GOOGLE_CLIENT_ID / ADMIN_EMAIL reach the GAS bundle via esbuild `define` from .env at build time; the PWA gets VITE_* from repo variables in CI (local dev falls back to .env; VITE_DEMO=1 forces demo).
