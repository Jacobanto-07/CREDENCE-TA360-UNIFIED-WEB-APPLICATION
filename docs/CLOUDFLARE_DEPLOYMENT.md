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
| `EXPRESS_BACKEND_URL` | Worker runtime variable *(or Build variable fallback)* | Cloudflare Dashboard → **Settings → Variables and Secrets** *(or **Settings → Builds → Build variables**)* | `src/worker.ts`, `vite.config.ts` | Public `https://` origin of your running Express backend (`server.ts`). Required for Cloudflare Worker to proxy `/api/calendar/*` (`/oauth/config`, `/oauth/authorize-url`, `/oauth/callback`, `/connection-status`) and `/api/interview-automation/*`. `wrangler.jsonc` sets `"keep_vars": true` so Dashboard variables survive deploys, and `vite.config.ts` also emits a protected `__ta360_worker_env.json` fallback if set in Build variables. |
| `APP_URL` | Server-side (Express `server.ts`) | Express runtime environment *(and optional Worker fallback)* | `server.ts` | Public base URL used by `server.ts` to construct OAuth `redirect_uri` (`${APP_URL}/api/calendar/oauth/callback`). |
| `GEMINI_API_KEY` | **Secret (server-side only)** | **Google Apps Script → Project Settings → Script Properties** *(and local/AI Studio server secrets if running `server.ts`)* | `docs/Code.tracker.gs` (`tracker.generateJd`), `server.ts` (`/api/tracker/generate-jd`) | **Never** prefix with `VITE_` and never place in `wrangler.jsonc` `vars` or frontend code. On Cloudflare Workers Static Assets hosting without `EXPRESS_BACKEND_URL`, `/api/tracker/generate-jd` returns 404 JSON, and `trackerApi.ts` automatically falls back to `tracker.generateJd` on Apps Script. |

---

## 2. Cloudflare Workers Configuration Checklist

- **Build command:** `bun run build`
- **Build output directory:** `dist`
- **Worker entrypoint & SPA routing (`wrangler.jsonc`):**
  - `"name": "credence-ta360-unified-web-application"` *(must match the deployed Worker in Cloudflare Dashboard so variables/secrets are bound to the active Worker)*
  - `"main": "./src/worker.ts"`
  - `"keep_vars": true` *(prevents Wrangler deploys from clearing Dashboard runtime variables like `EXPRESS_BACKEND_URL`)*
  - `"assets": { "directory": "./dist", "binding": "ASSETS", "not_found_handling": "single-page-application", "run_worker_first": [...] }`
  - `src/worker.ts` dynamically serves:
    - `GET /robots.txt` disallowing private Admin, Recruiter, Login, Registration, and `/api/` routes.
    - `/api/*` proxying to `EXPRESS_BACKEND_URL` (checking runtime Worker `env` first, then protected build-time `__ta360_worker_env.json` from `ASSETS`), routing `/api/calendar/oauth/config`, `/api/calendar/connection-status`, `/api/calendar/oauth/authorize-url`, and `/api/calendar/oauth/callback` cleanly to `server.ts`.
    - `X-Robots-Tag: noindex, nofollow` headers on private, auth, registration, and API routes (paired with `public/_headers` and `<meta name="robots" content="noindex, nofollow" />`).
- **No `public/_redirects` file:** Omitted to avoid Cloudflare error `100324` (infinite loop on `/* /index.html 200`).

> **Important:** Build-time `VITE_*` variables are baked into `dist/` during `bun run build`. When `EXPRESS_BACKEND_URL` is placed in **Variables and Secrets**, `"keep_vars": true` in `wrangler.jsonc` preserves it on deploy; when placed in **Build variables**, `vite.config.ts` writes a non-public `dist/__ta360_worker_env.json` fallback (blocked externally with 404 by `src/worker.ts`).

---

## 3. Verification & Remaining Manual Steps

1. Confirm `wrangler.jsonc` contains:
   - `"name": "credence-ta360-unified-web-application"`
   - `"main": "./src/worker.ts"`
   - `"keep_vars": true`
   - `"directory": "./dist"`
   - `"binding": "ASSETS"`
   - `"not_found_handling": "single-page-application"`
2. In Cloudflare Workers Dashboard → **Settings → Builds**:
   - Set **Build command** to `bun run build`.
   - Add **Build variables**: `VITE_APPS_SCRIPT_URL`, `VITE_COMPANY_DETAILS_URL`, and `VITE_DEFAULT_COMPANY_ID`.
   - Do **not** add `GEMINI_API_KEY` or OAuth secrets as `VITE_*` build variables.
3. In Cloudflare Workers Dashboard → **Workers & Pages → `credence-ta360-unified-web-application` → Settings → Variables and Secrets**:
   - Verify `EXPRESS_BACKEND_URL` is configured on **`credence-ta360-unified-web-application`** (not on an unused `credence-ta360` Worker) with your hosted Express backend origin (`https://...`).
4. In Express (`server.ts`) environment:
   - Set `APP_URL`, `GOOGLE_CALENDAR_CLIENT_ID`, and `GOOGLE_CALENDAR_CLIENT_SECRET` (and optional Microsoft / WhatsApp / Gemini credentials).
5. In **Google Apps Script**:
   - Ensure `docs/Code.tracker.gs`, `docs/Code.profileSubmissions.gs`, and `docs/Code.interviewAutomation.gs` are deployed.
6. After deploying via Cloudflare CI, verify deployment logs and production domain:
   - Confirm the Wrangler deploy binding summary lists `EXPRESS_BACKEND_URL` alongside `ASSETS`.
   - `GET https://ta360.credencebrightlabs.in/api/calendar/oauth/config` returns `200` JSON with `{ success: true, data: { googleConfigured, ... } }`.
   - `GET https://ta360.credencebrightlabs.in/api/calendar/connection-status` without a token returns `401` JSON (not `404`).
   - `/login`, `/register`, `/admin`, and `/recruiter` return `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow" />`.

---

## 4. Render Free Web Service Setup (`render.yaml`)

1. Push the repository (including `render.yaml`, `.node-version`, and `package.json`) to GitHub.
2. In **Render Dashboard**, click **New + → Blueprint** (or **New + → Web Service**) and select `Jacobanto-07/credence-ta360`.
   - Runtime: `Node` (`22.24.0` via `.node-version` and `engines.node`)
   - Plan: `Free`
   - Build Command: `npm install --include=dev && npm run build`
   - Start Command: `npm start` (`node server.ts`)
   - Health Check Path: `/api/health`
3. Fill in the prompt/Environment Variables on Render:
   - `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`
   - `APP_URL`: `https://ta360.credencebrightlabs.in`
   - `APPS_SCRIPT_URL`: your Apps Script `/exec` URL
   - `OAUTH_STATE_SECRET`: auto-generated by `render.yaml` (`generateValue: true`)
   - Optional: `GEMINI_API_KEY`, `MICROSOFT_OAUTH_CLIENT_ID`, `MICROSOFT_OAUTH_CLIENT_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`
4. Verify `GET https://<your-render-service>.onrender.com/api/health` returns `200` JSON (`status: "ok"`) and `GET https://<your-render-service>.onrender.com/api/calendar/oauth/config` returns `200` JSON (`googleConfigured: true`).
5. Copy `https://<your-render-service>.onrender.com` into Cloudflare Dashboard → **Workers & Pages → `credence-ta360-unified-web-application` → Settings → Variables and Secrets → `EXPRESS_BACKEND_URL`**.

