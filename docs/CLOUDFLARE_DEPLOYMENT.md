# Cloudflare Workers Static Assets Deployment Guide — Credence TA360

This project runs as a **React + TypeScript + Vite SPA** on **Cloudflare Workers with Static Assets**, backed by your existing **Google Apps Script (`/exec`)**, **Google Sheets**, and **Google Drive** backend.

---

## 1. Environment Variables Matrix

| Variable | Scope | Where to Configure | Used By | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `APPS_SCRIPT_URL` | Server-side only | Local/Express `.env` (not needed for static-only Workers) | `server.ts` | Fallback when `VITE_APPS_SCRIPT_URL` is unset in `server.ts`. Value: `https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec` |
| `VITE_APPS_SCRIPT_URL` | Frontend build-time | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/services/appsScriptApi.ts`, `src/services/trackerApi.ts`, `server.ts` | Primary `/exec` URL for candidate registration, OTP auth, tracker CRUD, and `tracker.generateJd` fallback. Value: `https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec` |
| `VITE_COMPANY_DETAILS_URL` | Frontend build-time (optional) | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/services/appsScriptApi.ts` | Verified live (`GET ?action=companyDetails&companyId=...` returns `success`, `companyName`, `recruiterName`, `recruiterRole`, `logoDataUri`). Falls back to `VITE_APPS_SCRIPT_URL` when omitted, so setting it to the same `/exec` URL is safe and explicit. |
| `VITE_DEFAULT_COMPANY_ID` | Frontend build-time | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/pages/PublicRegistrationPage.tsx`, `src/pages/LoginPage.tsx`, `src/utils/url.ts` | Value: `6ceb9f13-e0a2-441c-928a-4adb21ad7b60` |
| `VITE_JOB_DISTRIBUTION_API_URL` | Frontend build-time *(and optional Worker runtime var)* | Cloudflare Dashboard → **Settings → Builds → Build variables** *(and/or **Variables and Secrets**)* | `src/config/jobDistributionConfig.ts`, `vite.config.ts`, `src/worker.ts` | Standalone `/exec` URL for the independent Job Distribution Apps Script backend. `src/worker.ts` uses it to call `action=job.listPublic` for `/sitemap.xml`. |
| `GEMINI_API_KEY` | **Secret (server-side only)** | **Google Apps Script → Project Settings → Script Properties** *(and local/AI Studio server secrets if running `server.ts`)* | `docs/Code.tracker.gs` (`tracker.generateJd`), `server.ts` (`/api/tracker/generate-jd`) | **Never** prefix with `VITE_` and never place in `wrangler.jsonc` `vars` or frontend code. On Cloudflare Workers Static Assets hosting, `/api/tracker/generate-jd` returns 404 JSON, and `trackerApi.ts` automatically falls back to `tracker.generateJd` on Apps Script. |

---

## 2. Cloudflare Workers Configuration Checklist

- **Build command:** `bun run build`
- **Build output directory:** `dist`
- **Worker entrypoint & SPA routing (`wrangler.jsonc`):**
  - `"main": "./src/worker.ts"`
  - `"assets": { "directory": "./dist", "binding": "ASSETS", "not_found_handling": "single-page-application", "run_worker_first": [...] }`
  - `src/worker.ts` dynamically serves:
    - `GET /sitemap.xml` from the independent Job Distribution backend (`action=job.listPublic`), returning only active, `Published`, non-expired `/jobs/:slug` canonical URLs under `https://ta360.credencebrightlabs.in`.
    - `GET /robots.txt` allowing `/jobs/` and disallowing private Admin, Recruiter, Login, Registration, and `/api/` routes.
    - `X-Robots-Tag: noindex, nofollow` headers on private, auth, registration, and API routes (paired with `public/_headers` and `<meta name="robots" content="noindex, nofollow" />`).
    - Canonical `<link rel="canonical">` and `index, follow` metadata for `/jobs/:slug` routes (while `PublicJobPage.tsx` marks unavailable or expired jobs `noindex, nofollow`).
- **No `public/_redirects` file:** Omitted to avoid Cloudflare error `100324` (infinite loop on `/* /index.html 200`).

> **Important:** Build-time `VITE_*` variables are baked into `dist/` during `bun run build` (including the Worker build fallback config `dist/__ta360_worker_env.json`, which `src/worker.ts` blocks from external access). Setting `VITE_JOB_DISTRIBUTION_API_URL` in **Build variables** (or **Variables and Secrets**) powers both the frontend and `/sitemap.xml`.

---

## 3. Verification & Remaining Manual Steps

1. Confirm `wrangler.jsonc` contains:
   - `"main": "./src/worker.ts"`
   - `"directory": "./dist"`
   - `"binding": "ASSETS"`
   - `"not_found_handling": "single-page-application"`
2. In Cloudflare Workers Dashboard → **Settings → Builds**:
   - Set **Build command** to `bun run build`.
   - Add **Build variables**: `VITE_APPS_SCRIPT_URL`, `VITE_COMPANY_DETAILS_URL`, `VITE_DEFAULT_COMPANY_ID`, and `VITE_JOB_DISTRIBUTION_API_URL`.
   - Do **not** add `GEMINI_API_KEY` as a `VITE_*` build variable.
3. In **Google Apps Script**:
   - Ensure `docs/Code.tracker.gs` is pasted into `Tracker.gs` with `GEMINI_API_KEY` in Script Properties.
   - Ensure the standalone Job Distribution Apps Script project has the updated `docs/job-distribution-apps-script/Code.gs` (including `job.listPublic`) deployed as a **New version**.
4. Push the updated files to `Jacobanto-07/credence-ta360` and deploy to Cloudflare Workers.
5. Smoke-test after deploy:
   - `https://ta360.credencebrightlabs.in/robots.txt` allows `/jobs/` and references `https://ta360.credencebrightlabs.in/sitemap.xml`.
   - `https://ta360.credencebrightlabs.in/sitemap.xml` returns `application/xml` containing only active `Published` jobs.
   - `/login`, `/register`, `/admin`, and `/recruiter` return `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow" />`.
