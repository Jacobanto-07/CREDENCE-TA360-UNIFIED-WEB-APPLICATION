# Credence TA360 — Phase 0 Baseline Audit Report

**Status:** Local repository baseline established (no production changes, no deployments, no GitHub push, no external resources created).  
**Approved Stack:** Google AI Studio, GitHub, Google Apps Script, Google Sheets, Google Drive, Cloudflare.

---

## 1. Approved Product & Architecture Decisions

| Area | Decision | Phase 0 Action |
| :--- | :--- | :--- |
| **Render / Express (`server.ts`)** | Eventual removal after safe migration | Marked as interim in docs; no runtime removal yet |
| **Daily / Monthly Targets** | Remove from product; preserve historical data | Complete code retirement inventory documented below; historical `Daily_Targets` and `Monthly_Targets` tabs preserved |
| **Recruiter Offers & Onboarding** | Limited access to own candidates | Route `/recruiter/offers-onboarding` kept; nav-link addition planned in frontend multi-role phase |
| **Job Distribution** | Remove completely from TA360 product scope; do **not** modify standalone backend, Sheets, or Drive | Removed from TA360 architecture docs; verified `src/` has zero references; `docs/job-distribution-apps-script/` left completely untouched |

---

## 2. Repository & Runtime Baseline

- **Runtime versions verified locally:**
  - Node.js: `v22.24.0` (matches `.node-version` = `22.24.0` and `package.json` `engines.node >=22.18.0`)
  - npm: `10.9.9`
  - Bun: `1.4.5`
- **Git metadata note:** This local container workspace does not include a `.git` directory (`git status` returns `not a git repository`). Commit history/diffs should be reviewed on your GitHub-connected clone before pushing.
- **Automated test files (`tests/`):** 7 test suites present:
  - `phase1MultiTenantAuth.test.ts`
  - `interviewAutomation.test.ts`
  - `offersOnboarding.test.ts`
  - `requirementDelete.test.ts`
  - `requirementsStatus.test.ts`
  - `resumeParsingAndSearch.test.ts`
  - `sitemap.worker.test.ts`
- **Standalone Job Distribution verification:** `tests/sitemap.worker.test.ts` already asserts that all Job Distribution frontend pages, components, services, types, utils, configs, routes, and menu items are removed from `src/`. **`docs/job-distribution-apps-script/` was NOT modified or deleted.**

---

## 3. Documentation Inconsistencies Fixed in Phase 0

| File | Issue Found | Fix Applied |
| :--- | :--- | :--- |
| `docs/PHASE1_MIGRATION_RUNBOOK.md` | Referenced nonexistent `tracker.platformSetting.*` action; treated Render/Express as permanent; omitted staging guide link; did not flag missing `Code.gs` | Updated to actual `tracker.settings.get` / `tracker.settings.upsert`; noted missing `Code.gs`; marked Render/Express interim; linked `docs/PHASE1_STAGING_PREPARATION.md` |
| `docs/APPS_SCRIPT_TRACKER.md` | Still documented legacy 5-tab single-tenant schema, `CacheService`-only revocation, `Admin`/`Recruiter`-only RBAC, and included Section 6 for Job Distribution | Updated to Phase 1 7-tab schema, durable `rev_jti_*` revocation in `PropertiesService`, 4-role RBAC + bootstrap actions, retired-targets note, and removed Job Distribution from TA360 scope |
| `docs/CLOUDFLARE_DEPLOYMENT.md` | Still listed removed `VITE_JOB_DISTRIBUTION_API_URL` / `src/config/jobDistributionConfig.ts` / `/sitemap.xml`; treated Render/Express as permanent | Removed Job Distribution row; clarified `VITE_DEFAULT_COMPANY_ID` vs `COMP-DEFAULT`; marked `EXPRESS_BACKEND_URL` & `APP_URL` as interim |
| `docs/APPS_SCRIPT_ADDITIONS.md` | Section 3 still referenced Netlify deployment instead of Cloudflare Workers | Updated to Cloudflare Workers Build variables and noted `netlify.toml` is legacy |
| `docs/Code.tracker.gs` (header comment only) | Lines 10–21 still described `CacheService`-only revocation and `Admin`/`Recruiter`-only RBAC | Updated header comment to match actual code; **zero executable logic modified** |

*(Note: `docs/Code.offersOnboarding.gs` line 7 contains a harmless historical header comment saying "Zero changes to existing candidate registration, Job Distribution, OTP auth...". Left untouched to avoid unnecessary churn in runtime `.gs` files.)*

---

## 4. Missing Production `Code.gs` (Do NOT Invent)

- **Status:** **MISSING from repository.**
- **What exists in `docs/`:** `Code.tracker.gs`, `Code.profileSubmissions.gs`, `Code.offersOnboarding.gs`, `Code.interviewAutomation.gs`, and snippet guide `APPS_SCRIPT_ADDITIONS.md`.
- **What is missing:** The live production `Code.gs` entry point containing `doGet(e)`, `doPost(e)`, `companyDetails` handler, and legacy candidate registration submission logic (Columns A–N).
- **Required manual step before staging/production changes:**
  1. Open the production Apps Script Editor in read-only mode.
  2. Export/copy `Code.gs` locally **without modifying production**.
  3. Confirm `doPost(e)` calls `dispatchTrackerAction_(payload)` **before** legacy registration logic so all `tracker.*` actions route properly.
  4. Review `Code.gs` for any secrets/hardcoded IDs before committing it to GitHub (sanitize any secrets into Script Properties).

---

## 5. Hardcoded URLs, Company IDs & Deployment Configurations

| Value | Locations Found | Risk / Notes | Recommended Cleanup (Deferred) |
| :--- | :--- | :--- | :--- |
| Prod Apps Script `/exec` (`AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w`) | `src/config/registrationSchema.ts:12` (fallback), `server.ts:31` (fallback), `render.yaml:15`, `netlify.toml:7-8`, `.env.example:13,42,46`, `docs/CLOUDFLARE_DEPLOYMENT.md:11-12` | Safe for prod continuity as fallback today, but creates risk that misconfigured staging accidentally hits **production**! | Fail closed in staging/dev when env vars are unset; replace hardcoded fallbacks with explicit env vars in a future approved PR |
| Legacy `DEFAULT_COMPANY_ID` (`6ceb9f13-e0a2-441c-928a-4adb21ad7b60`) | `src/config/registrationSchema.ts:28` (fallback), `netlify.toml:9`, `.env.example:49`, `docs/CLOUDFLARE_DEPLOYMENT.md:14` | **Mismatch:** Tracker Phase 1 uses `COMP-DEFAULT`, while public registration falls back to UUID `6ceb9f13-e0a2-441c-928a-4adb21ad7b60` | Add `legacyCompanyId` mapping column to `Tracker_Companies` in Phase 2 so both IDs resolve cleanly to `COMP-DEFAULT` |
| Render URL (`https://credence-ta360-api.onrender.com`) | `docs/PHASE1_MIGRATION_RUNBOOK.md:91` | Interim Phase 1 backend | Remove after Express/Render retirement migration |
| Legacy `netlify.toml` | `/netlify.toml` | Stale hosting config with hardcoded prod URL & legacy company ID | Delete once you confirm no active Netlify site is serving traffic |
| `render.yaml` | `/render.yaml` | Active interim Render Blueprint | Retain during Phase 1; remove when Express/Render is decommissioned |
| `wrangler.jsonc` | `/wrangler.jsonc` | Active Cloudflare Worker config (`credence-ta360-unified-web-application`, `keep_vars: true`) | Retain; simplify `run_worker_first` & remove `__ta360_worker_env.json` hack after Render removal |
| `vite.config.ts` | `/vite.config.ts` | Writes `dist/__ta360_worker_env.json` fallback for `EXPRESS_BACKEND_URL` | Retain until Render removal, then delete plugin block |

---

## 6. Lockfiles & Build Compatibility Review

| Artifact | Size | Tooling Referenced By |
| :--- | :--- | :--- |
| `package-lock.json` | 65,402 bytes | `render.yaml` (`npm install --include=dev && npm run build`), local Node `v22.24.0` / npm `10.9.9` |
| `bun.lock` | 32,827 bytes | `docs/CLOUDFLARE_DEPLOYMENT.md` (`bun run build`), Bun `1.4.5` available locally |
| `package.json` | 979 bytes | `"name": "react-example"`, `"version": "0.0.0"`, `scripts: dev/start/build/preview/clean/lint` |

**Recommendation (do NOT delete yet):**
- Both `npm` and `bun` are currently referenced by different hosting configs (`render.yaml` uses `npm`; Cloudflare docs specify `bun`).
- Deleting `bun.lock` before switching Cloudflare's build command to `npm ci && npm run build` (or deleting `package-lock.json` while Render uses `npm`) could break CI builds.
- **Recommended sequence:**
  1. Confirm the exact build command in Cloudflare Dashboard → **Settings → Builds**.
  2. Standardize on **`npm` + `package-lock.json`** (matches `.node-version`, `render.yaml`, and standard Node/AI Studio tooling), then remove `bun.lock` in a dedicated commit.
  3. Update `package.json` `"name"` to `"credence-ta360"` and `"version"` to `"1.0.0"` in the same cleanup PR.

---

## 7. Daily / Monthly Targets Retirement Inventory (Preserve Historical Data)

Target UI is **already removed** from `src/pages/` and `src/components/`. Historical `Daily_Targets` and `Monthly_Targets` tabs in Google Sheets **must be preserved read-only**.

The following remaining code is queued for safe retirement in a dedicated follow-up cleanup PR:

- **Routes (`src/App.tsx`):** Lines 68, 69, 84 (`/admin/targets`, `/admin/monthly-targets`, `/recruiter/targets` redirect routes).
- **Types (`src/types/tracker.ts`):** `DailyTarget`, `MonthlyTarget`, `RecruiterMonthlyPerformanceRow`, `MonthlyTeamSummary`, and `TrackerState.targets` / `monthlyTargets`.
- **Context (`src/context/TrackerContext.tsx`):** `saveDailyTarget`, `saveMonthlyTarget`, `editMonthlyTarget`, `targets`, `monthlyTargets`.
- **API client (`src/services/trackerApi.ts`):** `SetDailyTargetInput`, `SetMonthlyTargetInput`, `UpdateMonthlyTargetInput`, `MonthlyTargetFilters`, `RecruiterMonthlyPerformanceApiResult`, `setDailyTarget`, `setMonthlyTarget`, `updateMonthlyTarget`, `fetchMonthlyTargets`, `fetchRecruiterMonthlyPerformance`.
- **Calculations (`src/utils/trackerCalculations.ts`):** `dedupeTargets`, `dedupeMonthlyTargets`, and target aggregation/achievement helpers (verify `ReportsPage.tsx` and dashboards still compile after removing unused fields).
- **Backend (`docs/Code.tracker.gs`):** Actions `tracker.setDailyTarget`, `tracker.setMonthlyTarget`, `tracker.updateMonthlyTarget`, `tracker.getMonthlyTargets`, `tracker.getRecruiterMonthlyPerformance` — **stop exposing write actions / return `FEATURE_RETIRED`, while keeping `Daily_Targets` and `Monthly_Targets` sheet tabs intact and preserving migration backfill so historical rows are never altered or deleted.**
- **Tests (`tests/phase1MultiTenantAuth.test.ts`):** Update target-related assertions when the endpoints are retired.

---

## 8. Proposed Next Cleanup Changes (Pending Your Approval)

1. **Immediate safe commit after review (already done locally):** The 5 documentation updates + `docs/PHASE0_BASELINE_AUDIT.md` + `docs/PHASE1_STAGING_PREPARATION.md`.
2. **After confirming Cloudflare build command & Netlify retirement:** Remove `netlify.toml`, remove unused lockfile (`bun.lock` recommended), update `package.json` name/version.
3. **After copying live `Code.gs` from Apps Script Editor:** Sanitize and commit `docs/Code.gs` to GitHub.
4. **Target-retirement PR:** Retire remaining Target routes/types/context/API methods while preserving historical `Daily_Targets` & `Monthly_Targets` tabs.
5. **Security-hardening PR (before external onboarding):** Remove hardcoded production URL fallbacks in `server.ts` / `src/config/registrationSchema.ts` so misconfigured environments fail closed instead of hitting production.
