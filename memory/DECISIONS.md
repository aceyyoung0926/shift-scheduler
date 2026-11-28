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
