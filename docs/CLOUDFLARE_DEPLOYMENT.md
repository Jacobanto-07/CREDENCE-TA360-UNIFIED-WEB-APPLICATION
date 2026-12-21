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
| `GEMINI_API_KEY` | **Secret (server-side only)** | **Google Apps Script → Project Settings → Script Properties** *(and local/AI Studio server secrets if running `server.ts`)* | `docs/Code.tracker.gs` (`tracker.generateJd`), `server.ts` (`/api/tracker/generate-jd`) | **Never** prefix with `VITE_` and never place in `wrangler.jsonc` `vars` or frontend code. On static Cloudflare Workers hosting, `/api/tracker/generate-jd` falls through to `index.html`, and `trackerApi.ts` automatically calls `tracker.generateJd` on Apps Script. |

---

## 2. Cloudflare Workers Configuration Checklist

- **Build command:** `bun run build`
- **Build output directory:** `dist`
- **SPA routing (`wrangler.jsonc` in `Jacobanto-07/credence-ta360`):**
  ```jsonc
  {
    "assets": {
      "directory": "./dist",
      "not_found_handling": "single-page-application"
    }
  }
  ```
- **No `public/_redirects` file:** Deleted to avoid Cloudflare error `100324` (infinite loop on `/* /index.html 200`).
- **Keep `netlify.toml` only if maintaining Netlify as a backup;** Cloudflare ignores it.

> **Important:** Build-time `VITE_*` variables are baked into `dist/` during `bun run build`. Set them under Cloudflare **Build variables** (not only runtime Worker `vars`).

---

## 3. Verification & Remaining Manual Steps

1. Confirm `wrangler.jsonc` in `Jacobanto-07/credence-ta360` contains:
   - `"directory": "./dist"`
   - `"not_found_handling": "single-page-application"`
2. In Cloudflare Workers Dashboard → **Settings → Builds**:
   - Set **Build command** to `bun run build`.
   - Add **Build variables**: `VITE_APPS_SCRIPT_URL`, `VITE_COMPANY_DETAILS_URL`, and `VITE_DEFAULT_COMPANY_ID`.
   - Do **not** add `GEMINI_API_KEY` as a `VITE_*` build variable.
3. In **Google Apps Script**:
   - Ensure `docs/Code.tracker.gs` is pasted into `Tracker.gs`.
   - Add **`GEMINI_API_KEY`** under **Project Settings → Script Properties**.
   - Run `setupTrackerSheets` once if upgrading from an older version (migrates `Requirements` `K1:O1` headers without touching existing rows).
   - Deploy a **New version** of the existing Web App `/exec` deployment.
4. Push the updated files (`public/_redirects` deleted, `.env.example`, `docs/APPS_SCRIPT_TRACKER.md`, `docs/CLOUDFLARE_DEPLOYMENT.md`, `src/pages/PublicRegistrationPage.tsx`) to `Jacobanto-07/credence-ta360` and trigger a Cloudflare deployment.
5. Smoke-test after deploy:
   - `/` redirects to `/login`, `/login` OTP works, `/admin/requirements` shows `Company Name`, `Experience`, `Skills`, `Manual JD`, and `AI JD`.
   - `/register` and `/?companyId=6ceb9f13-e0a2-441c-928a-4adb21ad7b60` load **Credence Bright Labs** branding and logo.
   - AI **Generate JD** succeeds via Apps Script `tracker.generateJd`.
