# Project Constitution & Development Guidelines (CLAUDE.md)

## 1. Language & Communication Protocol
* **Internal Reasoning & Code**: Always use **English** for internal thinking, technical reasoning, code comments, variable/function naming, Git commit messages, and technical logs/docs (`memory/*.md`).
* **User Interaction**: Always use **Traditional Chinese (繁體中文)** when conversing with the user, reporting progress, or asking for clarification.
* **Product docs** (`docs/排班軟體-規劃.md`, issue specs) are written in Traditional Chinese because the user reads them.

## 2. Project Overview & Architecture
* **Project Name**: shift-scheduler（排班軟體）
* **Goal**: A pharmacy shift-scheduling PWA for ~12 staff: leave registration → automatic 6-week roster → manager publishes.
* **Tech Stack**: TypeScript everywhere.
  * Frontend: PWA on GitHub Pages.
  * API: Google Apps Script web app (`doGet`/`doPost`), deployed with `clasp`.
  * Data: a private Google Sheet, accessed only through the Repository interface.
  * Auth: Google Sign-In (Google Identity Services ID token, verified by Apps Script, email allowlist in the Staff sheet).
  * Tests: Vitest.
* **Full plan & all decisions**: `docs/排班軟體-規劃.md`.

## 3. Directory Map
```text
├── CLAUDE.md          # Project rules & guardrails (always loaded)
├── docs/
│   ├── 排班軟體-規劃.md # Product plan + every decision from the grilling session
│   ├── agents/        # Issue tracker / triage labels / domain doc conventions
│   └── adr/           # Architecture decision records (created lazily)
├── memory/
│   ├── PROGRESS.md    # Current status, blockers & next minimal action
│   └── DECISIONS.md   # Lessons learned & finalized technical decisions
└── (src/, tests/ to be created by the first tickets)
```

## 4. Environment Guardrails
1. **No hardcoded config**: Business rules (headcounts, caps, timeline offsets) live in the Sheet's Rules tab. Technical settings (Sheet ID, OAuth client ID, Apps Script URL) live in a config module / script properties, never inline.
2. **Public repo, no personal data**: This repo is public (required for free GitHub Pages). Never commit staff names, emails, leave data, tokens, `.clasprc.json`, or Sheet contents. Use fixtures with fake names in tests.
3. **Seams**: Only the Repository / Clock / IdentityVerifier / Mailer adapters touch Google APIs. The application service layer and the scheduling core must run in Node under Vitest.
4. **Safety first**: Anything that emails all staff or publishes a roster must be manager-triggered or explicitly scheduled; default to dry-run in scripts.

## 5. Anti-Drift Handoff & Verification Loop
* **On Session Start**: Read `docs/排班軟體-規劃.md`, `memory/PROGRESS.md`, and `memory/DECISIONS.md` before taking any action.
* **Verification Loop**: After modifying code, run `npm test` (Vitest) and the type checker. Never claim completion without test verification.
* **Before Session End / Git Commit**: Update `memory/PROGRESS.md` and record new pitfalls or technical choices in `memory/DECISIONS.md`.

## Agent skills

### Issue tracker

Issues 放在 GitHub Issues（aceyyoung0926/shift-scheduler，使用 `gh` CLI）。See `docs/agents/issue-tracker.md`.

### Triage labels

使用預設五個標籤：needs-triage / needs-info / ready-for-agent / ready-for-human / wontfix。See `docs/agents/triage-labels.md`.

### Domain docs

Single-context：根目錄 `GLOSSARY.md` + `docs/adr/`。See `docs/agents/domain.md`.
