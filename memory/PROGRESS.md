# Progress

## 2026-11-28
- Done: grilling session (36 decisions) → `docs/排班軟體-規劃.md`; repo bootstrapped; spec issue published.
- Done: 16 tickets published (#2–#17, sub-issues of #1, native blocked-by edges). Frontier: #2 (T0, human) and #10 (T8 scheduling core, no blockers).
- Milestones: leave registration live by 2027-01-18 12:00; auto-scheduler by 2027-02-01; preview/adjust/publish by 2027-02-08.

## 2026-11-28 (T0 setup, continued)
- Done via browser: Apps Script API ON; Cloud project **HuminPharmacy** (`GCP_PROJECT_ID` in `.env`); OAuth consent screen (External, app name 藥局排班) **published to production**; OAuth web client `shift-scheduler-web` (origins: GitHub Pages origin + `http://localhost:5173`); GitHub Pages enabled (source: Actions).
- Where values live: `.env` (local, gitignored) holds SHEET_ID, SCRIPT_ID, GCP_PROJECT_ID, GOOGLE_CLIENT_ID, PAGES_URL. GitHub repo variable `GOOGLE_CLIENT_ID` set. Client secret not stored (not needed).
- Done: ADMIN_EMAIL set in `.env`. T0 (#2) complete.
- Follow-up for T1: branding page links to `<PAGES_URL>privacy.html`, so T1 must ship a privacy page at that path.
