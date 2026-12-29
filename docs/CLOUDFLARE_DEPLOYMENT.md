# Cloudflare Workers Static Assets Deployment Guide — Credence TA360

This project runs as a **React + TypeScript + Vite SPA** on **Cloudflare Workers with Static Assets**, backed directly by **Google Apps Script (`/exec`)**, **Google Sheets**, and **Google Drive** (no Express/Render backend).

---

## 1. Environment Variables & Secrets Matrix

| Variable | Scope | Where to Configure | Used By | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `VITE_APPS_SCRIPT_URL` | Frontend build-time | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/services/appsScriptApi.ts`, `src/services/trackerApi.ts` | Primary `/exec` URL for candidate registration, OTP auth, tracker CRUD, AI JD creation (`tracker.generateJd`), AI Resume Search (`tracker.profile.matchCandidates`), Offers & Onboarding, and Interview Scheduling/Follow-ups. |
| `VITE_COMPANY_DETAILS_URL` | Frontend build-time (optional) | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/services/appsScriptApi.ts` | Receives `GET ?action=companyDetails&companyId=...`. Falls back to `VITE_APPS_SCRIPT_URL` when omitted. |
| `VITE_DEFAULT_COMPANY_ID` | Frontend build-time | Cloudflare Dashboard → **Settings → Builds → Build variables** | `src/config/registrationSchema.ts`, `src/pages/PublicRegistrationPage.tsx`, `src/pages/LoginPage.tsx`, `src/utils/url.ts` | Default company UUID used when no `companyId` query param is supplied. |
| `GEMINI_API_KEY` | **Secret (Apps Script only)** | **Google Apps Script → Project Settings → Script Properties** | `docs/Code.tracker.gs` (`tracker.generateJd`), `docs/Code.profileSubmissions.gs` (`tracker.profile.matchCandidates`, `tracker.profile.parseResume`) | **Never** prefix with `VITE_` and never place in `wrangler.jsonc` or frontend bundles. |
| `AUTH_HMAC_SECRET` | **Secret (Apps Script only)** | **Google Apps Script → Project Settings → Script Properties** | `docs/Code.tracker.gs` | Signs and verifies recruiter/admin/manager session tokens. |
| `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET`, `MICROSOFT_OAUTH_CLIENT_ID` / `MICROSOFT_OAUTH_CLIENT_SECRET`, `OAUTH_STATE_SECRET` | **Secrets (Apps Script only)** | **Google Apps Script → Project Settings → Script Properties** | `docs/Code.interviewAutomation.gs` (`tracker.calendar.getAuthorizeUrl`, `tracker.calendar.exchangeCode`) | Calendar OAuth popups redirect to `https://<your-domain>/oauth/calendar/callback`, which forwards `{ code, state, returnOrigin }` to Apps Script via `tracker.calendar.exchangeCode`. |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | **Secrets (Apps Script only)** | **Google Apps Script → Project Settings → Script Properties** | `docs/Code.interviewAutomation.gs` | Enables WhatsApp Business Cloud API delivery for automated stage and direct recruiter follow-ups. |

---

## 2. Cloudflare Workers Configuration Checklist

- **Build command:** `npm run build` *(or `bun run build`)*
- **Build output directory:** `dist`
- **Worker entrypoint & SPA routing (`wrangler.jsonc`):**
  - `"name": "credence-ta360-unified-web-application"`
  - `"main": "./src/worker.ts"`
  - `"keep_vars": true`
  - `"assets": { "directory": "./dist", "binding": "ASSETS", "not_found_handling": "single-page-application", "run_worker_first": [...] }`
  - `src/worker.ts` dynamically serves:
    - `GET /robots.txt` disallowing private Admin, Recruiter, Login, Registration, and `/api/` routes.
    - `/api/*` returns `404` JSON (`{ success: false, code: "NOT_FOUND" }`) with `X-Robots-Tag: noindex, nofollow`.
    - `X-Robots-Tag: noindex, nofollow` headers on private, auth, registration, and API routes (paired with `public/_headers` and `<meta name="robots" content="noindex, nofollow" />`).
- **No `public/_redirects` file:** Omitted to avoid Cloudflare error `100324`.

---

## 3. Verification Checklist

1. Confirm `wrangler.jsonc` uses `"main": "./src/worker.ts"` and `"not_found_handling": "single-page-application"`.
2. In Cloudflare Workers Dashboard → **Settings → Builds → Build variables**, verify `VITE_APPS_SCRIPT_URL`, `VITE_COMPANY_DETAILS_URL`, and `VITE_DEFAULT_COMPANY_ID`.
3. In **Google Apps Script**:
   - Ensure all five files (`Code.gs`, `Code.tracker.gs`, `Code.profileSubmissions.gs`, `Code.offersOnboarding.gs`, `Code.interviewAutomation.gs`) are deployed as a single Web App.
   - Verify `WORKSPACE_FOLDER_ID` (or `'Credence TA360'` folder discovery), `TRACKER_SHEET_ID`, `GEMINI_API_KEY`, `AUTH_HMAC_SECRET`, and OAuth/WhatsApp Script Properties are set.
4. In Google / Microsoft OAuth Consoles (if using calendar OAuth):
   - Add `https://<your-domain>/oauth/calendar/callback` as an authorized redirect URI.
5. Verify `/login`, `/register`, `/admin`, and `/recruiter` return `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow" />`.
