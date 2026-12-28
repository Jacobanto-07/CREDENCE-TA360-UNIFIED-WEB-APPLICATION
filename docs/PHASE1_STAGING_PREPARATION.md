# Credence TA360 — Phase 1 Isolated Staging Preparation Guide

**Status:** Preparation guide only. **No external staging resources have been created, and no bootstrap/migration functions have been executed.**

Use this guide to validate Phase 1 multi-tenant authentication, migration idempotency, Super Admin OTP bootstrap, tenant isolation, RBAC, session security, and interim Express smoke tests **with zero risk to production**.

---

## 1. Staging Resource Checklist (Create Manually Only After Approval)

| Resource | Staging Name (Recommended) | Isolation Requirement | Status |
| :--- | :--- | :--- | :--- |
| **Google Sheet (Copy of Prod)** | `Credence TA360 — STAGING_PHASE1_COPY` | Created via **File → Make a copy** of the production tracker spreadsheet; **new Spreadsheet ID** | Not created |
| **Google Drive Folder** | `Credence_TA360_STAGING_PHASE1` | Dedicated empty folder for staging backup copies, staging resumes, offers, and docs | Not created |
| **Standalone Apps Script Project** | `Credence TA360 — STAGING Backend` | Brand-new **standalone** project at `script.google.com` (do **not** bind to prod sheet or reuse prod deployment) | Not created |
| **Staging Apps Script Web App URL** | New `/exec` URL | New deployment; **completely separate** from production `/exec` | Not created |
| **Staging Express Environment** | Local machine (`.env.staging`, untracked) or isolated preview | Must set `APPS_SCRIPT_URL` explicitly to **staging `/exec` URL**; **do NOT touch Render prod** | Not created |
| **Staging Test Accounts** | Owner email (`jacoban335@gmail.com`) + 2–3 test inboxes/aliases | E.g., `owner+compA-admin@domain`, `owner+compA-mgr@domain`, `owner+compA-rec@domain`, `owner+compB-admin@domain` (using real reachable email inboxes for OTP delivery) | Not created |

---

## 2. Production Dependencies Blocklist (Staging Must NEVER Use)

| Production Resource / Key | Identifier / Pattern | Rule |
| :--- | :--- | :--- |
| Production Tracker Spreadsheet | Production `TRACKER_SHEET_ID` | **BLOCKED** — use staging copy ID only |
| Production Apps Script Web App | `https://script.google.com/macros/s/AKfycbxXvuqMmpMlAhP-O9aExip-CBJyAfeu3L0edTyl1ICqd00cxLDIIM3PYyvEUOopuN9v8w/exec` | **BLOCKED** — staging Express & `curl` must override explicitly |
| Production `AUTH_HMAC_SECRET` | Prod secret | **BLOCKED** — generate a fresh staging secret |
| Production Drive Folders | Prod `RESUME_FOLDER_ID`, `PROFILE_RESUMES_DRIVE_FOLDER_ID`, `OFFER_LETTERS_DRIVE_FOLDER_ID`, `ONBOARDING_DOCS_DRIVE_FOLDER_ID` | **BLOCKED** — point all to staging subfolders |
| Production Render Service | `https://credence-ta360-api.onrender.com` | **BLOCKED** — run Express locally against staging `/exec` |
| Production Cloudflare Domain | `https://ta360.credencebrightlabs.in` | **BLOCKED** — do not point Cloudflare to staging |
| Production Bootstrap/Backup Props | Prod `SUPER_ADMIN_BOOTSTRAP_STATE`, `LAST_PHASE1_BACKUP_FILE_ID` | **BLOCKED** — separate project guarantees isolation |
| Standalone Job Distribution | `docs/job-distribution-apps-script/`, `Credence TA360 - Job Distribution` sheet, its Drive folder & `/exec` | **BLOCKED / OUT OF SCOPE** — do not touch |

> **Critical Warning:** Both `server.ts:31` and `src/config/registrationSchema.ts:12` contain a **hardcoded fallback to the production Apps Script `/exec` URL**. Whenever running staging Express or frontend locally, ALWAYS explicitly set `APPS_SCRIPT_URL`, `VITE_APPS_SCRIPT_URL`, and `VITE_COMPANY_DETAILS_URL` to the **staging `/exec` URL** and verify with a test request before authenticating.

---

## 3. Staging Script Properties & Secrets

Configure these in **Staging Apps Script → Project Settings → Script Properties** (never copy from production):

| Property Key | Required | Staging Value | Notes |
| :--- | :---: | :--- | :--- |
| `TRACKER_SHEET_ID` | Yes | `<STAGING_COPY_SPREADSHEET_ID>` | Verify it is NOT the production sheet ID |
| `SUPER_ADMIN_EMAIL` | Yes | `jacoban335@gmail.com` *(or dedicated staging owner inbox)* | Must be an inbox you can open for OTP verification |
| `AUTH_HMAC_SECRET` | Recommended | Generate fresh 48+ char random string *(or leave blank to auto-generate)* | Never reuse production secret |
| `RESUME_FOLDER_ID` | Optional | `<STAGING_RESUMES_SUBFOLDER_ID>` | Inside `Credence_TA360_STAGING_PHASE1` |
| `PROFILE_RESUMES_DRIVE_FOLDER_ID` | Optional | `<STAGING_RESUMES_SUBFOLDER_ID>` | Same staging subfolder |
| `OFFER_LETTERS_DRIVE_FOLDER_ID` | Optional | `<STAGING_OFFERS_SUBFOLDER_ID>` | Inside `Credence_TA360_STAGING_PHASE1` |
| `ONBOARDING_DOCS_DRIVE_FOLDER_ID` | Optional | `<STAGING_ONBOARDING_SUBFOLDER_ID>` | Inside `Credence_TA360_STAGING_PHASE1` |
| `GEMINI_API_KEY` | Optional | Separate restricted key or leave blank for non-AI tests | Do not risk prod quota during testing |
| `GEMINI_MODEL` | Optional | `gemini-2.5-flash` | Matches Apps Script default |
| `INITIAL_ADMIN_EMAIL` | Not needed on copy | *(omit — copy already contains `Tracker_Users`)* | Verify staging copy has an Active `COMP-DEFAULT` Admin before testing |
| `SUPER_ADMIN_BOOTSTRAP_STATE` | Auto | *(do not set manually)* | Created by `prepareSuperAdminBootstrap_()` |
| `LAST_PHASE1_BACKUP_FILE_ID` | Auto | *(do not set manually)* | Recorded by `createPreMigrationSheetBackup_({ recordInProperties: true })` |

---

## 4. Exact Manual Setup Instructions (When You Approve Execution)

1. **Create staging Drive folder:** `Credence_TA360_STAGING_PHASE1` with subfolders `Resumes`, `Offers`, `Onboarding_Documents`.
2. **Create staging spreadsheet copy:** Open production tracker spreadsheet → **File → Make a copy** → name it `Credence TA360 — STAGING_PHASE1_COPY` → place inside `Credence_TA360_STAGING_PHASE1`. Copy its Spreadsheet ID.
   - Record an initial **Google Sheets Version History** label (`pre-staging-migration`).
3. **Create standalone staging Apps Script project:** Go to `script.google.com` → **New project** → name it `Credence TA360 — STAGING Backend`.
4. **Copy source files into the staging project:**
   - `Code.gs`: Copy from the live production Apps Script Editor (**read-only copy; do not edit production!**). Verify `doPost(e)` calls `dispatchTrackerAction_(payload)` **before** legacy registration handlers:
     ```javascript
     var payload = JSON.parse(e.postData.contents);
     var trackerResponse = dispatchTrackerAction_(payload);
     if (trackerResponse) return trackerResponse;
     ```
     *(If `Code.gs` has any hardcoded production Spreadsheet IDs or Drive folder IDs, replace them with Script Property reads in staging ONLY.)*
   - `Tracker.gs` ← `docs/Code.tracker.gs`
   - `ProfileSubmissions.gs` ← `docs/Code.profileSubmissions.gs`
   - `OffersOnboarding.gs` ← `docs/Code.offersOnboarding.gs`
   - `InterviewAutomation.gs` ← `docs/Code.interviewAutomation.gs`
5. **Configure staging Script Properties** from Section 3 (double-check `TRACKER_SHEET_ID` ≠ production!).
6. **Deploy staging Web App:** **Deploy → New deployment → Web app** (`Execute as: Me`, `Who has access: Anyone`). Save the new staging `/exec` URL (`<STAGING_EXEC_URL>`).
7. **Sanity-check staging routing (no writes yet):**
   - `GET <STAGING_EXEC_URL>?action=companyDetails&companyId=<VALID_ID>` → verify JSON response.
   - `POST <STAGING_EXEC_URL>` with `{"action":"tracker.authMe","token":"invalid"}` → must return `{ "success": false, "code": "UNAUTHORIZED" }` (proves `doPost(e)` routes `tracker.*` actions correctly before legacy registration).

---

## 5. Staging Backup & Read-Only Dry-Run Procedure

1. In Staging Apps Script Editor, run **`createPreMigrationSheetBackup_({ recordInProperties: true })`**.
   - Approve Google Drive permission prompt on first run.
   - Confirm backup copy is created inside Drive and save `backupFileId`, `backupFileName`, and `backupUrl`.
2. Run **`dryRunPhase1Migration_()`** (100% read-only).
3. Verify ALL checks in the returned JSON report:
   - `mode === "DRY_RUN_READ_ONLY"`
   - `readyToMigrate === true`
   - `headerMismatches` is `{}` (empty)
   - `duplicateUserEmails` is `[]` (empty)
   - `backupRecorded === true`
   - `scriptPropertiesStatus.TRACKER_SHEET_ID === true`
   - `scriptPropertiesStatus.SUPER_ADMIN_EMAIL === true`
   - `preservedUnmodifiedTabs` row counts match your staging copy baseline for `Profile_Submissions`, `Profile_Stage_History`, `Offers`, `Interviews`, `Interview_Schedules`, etc.
   - Check `superAdminExistingRow` and ensure at least one Active `COMP-DEFAULT` Admin remains after bootstrap (or note to create one right after bootstrap).

---

## 6. Staging Test Plan

### A. Migration & Idempotency Tests
1. Run `migratePhase1MultiTenant_()` **without** a backup ID (and after temporarily testing with cleared `LAST_PHASE1_BACKUP_FILE_ID` on a throwaway state) → expect `MIGRATION_BACKUP_REQUIRED`. *(Optional if automated test already verified.)*
2. Run `migratePhase1MultiTenant_({ backupFileId: '<STAGING_BACKUP_FILE_ID>' })`.
   - Confirm `Tracker_Companies` has `COMP-DEFAULT`, `Platform_Settings` exists, and trailing `companyId` columns were appended without moving legacy columns.
   - Confirm `preservedUnmodifiedTabs` row counts are unchanged.
3. Re-run `migratePhase1MultiTenant_({ backupFileId: '<STAGING_BACKUP_FILE_ID>' })` a second time.
   - Confirm `backfilledRows` / `rowsToBackfillToDefaultCompany` are `0` for every tab (100% idempotent).

### B. Super Admin Bootstrap Tests
1. Run `prepareSuperAdminBootstrap_('<STAGING_SUPER_ADMIN_EMAIL>')` privately (capture return value `setupSecret`; confirm it is NOT printed to `Logger.log`).
2. Test invalid `setupSecret` 5 times → confirm 15-minute lockout error.
3. Call `tracker.bootstrapSuperAdminRequestOtp` with valid `setupSecret` → verify 6-digit OTP email arrives.
4. Call `tracker.bootstrapSuperAdminVerify` with wrong OTP → fails; then valid OTP → succeeds!
5. Confirm `SUPER_ADMIN_BOOTSTRAP_STATE.consumed === true` and `Tracker_Users` row has `role = SUPER_ADMIN`, `companyId = PLATFORM`, `createdBy = OTP_BOOTSTRAP`, `status = Active`.
6. Retry `tracker.bootstrapSuperAdminRequestOtp` → must return `BOOTSTRAP_LOCKED`.
7. Never grant `SUPER_ADMIN` from unverified email alone.

### C. Tenant Isolation & Phase 1 Safety Gate Tests
1. As `SUPER_ADMIN`, create two test companies: `COMP-TEST-A` and `COMP-TEST-B` (`tracker.company.upsert`).
2. Create Company Admin A (`COMP-TEST-A`), Manager A (`COMP-TEST-A`), Recruiter A1 (assigned to Manager A), Recruiter A2 (unassigned), and Company Admin B (`COMP-TEST-B`).
3. Verify **cross-company isolation**:
   - Admin A calling `tracker.getState` never sees `COMP-TEST-B` or `COMP-DEFAULT` users, requirements, or submissions.
   - Admin A cannot edit/assign users or requirements belonging to `COMP-TEST-B`.
   - `tracker.company.list`, `tracker.company.upsert`, `tracker.settings.get`, `tracker.settings.upsert` reject Admin A, Manager A, and Recruiter A1 with `FORBIDDEN`.
4. Verify **Phase 1 safety gate**:
   - Admin A, Manager A, and Recruiter A1 calling `tracker.profile.list`, `tracker.offer.getWorkspace`, `tracker.schedule.list` all return `PHASE2_MIGRATION_PENDING`.

### D. Role Permissions (RBAC) & Manager Scope Tests
1. Manager A sees **only** Recruiter A1 (not A2, not other companies).
2. Manager A can create/update requirements assigned to A1; cannot assign to A2 or Company B.
3. Manager A cannot call `tracker.upsertUser` to create/edit Admin or Manager accounts.
4. Manager A calling unauthorized monthly performance lookups receives uniform `FORBIDDEN`.
5. Sole-Admin protection: attempting to deactivate/demote/move the only Active Company Admin of a company fails cleanly.
6. Orphan check: attempting to deactivate/move Manager A while A1 is still assigned fails cleanly (or enforces reassignment).

### E. Session Security Tests
1. Call `tracker.authMe` with valid token → returns `{ expiresAt, user: { ..., companyId, companyName, displayRole } }`.
2. Call `tracker.authLogout` → confirm `rev_jti_<jti>` is persisted in `PropertiesService`.
3. Reuse logged-out token on `tracker.authMe` and `tracker.getState` → must return `SESSION_REVOKED`.
4. Mutate a user's `companyId` or `role` in staging Sheet → previous session token fails due to `cid`/`role` claim mismatch.
5. Set a company's status to `Inactive` → tokens for users in that company are rejected immediately.

### F. Existing `COMP-DEFAULT` Backward Compatibility Tests
1. `COMP-DEFAULT` Admin OTP login succeeds and loads existing requirements/users/submissions.
2. `COMP-DEFAULT` Admin can access `tracker.profile.list`, `tracker.offer.getWorkspace`, and `tracker.schedule.list` without hitting `PHASE2_MIGRATION_PENDING`.
3. `COMP-DEFAULT` Recruiter OTP login succeeds and sees only assigned requirements & own submissions.
4. Public candidate registration (`GET ?action=companyDetails`, `POST` test submission) continues working against the staging copy.

---

## 7. Express Staging Smoke Tests (Local Only — Never Render Prod)

Create a temporary untracked `.env.staging` pointing strictly to `<STAGING_EXEC_URL>`:
```env
PORT=3001
APPS_SCRIPT_URL=<STAGING_EXEC_URL>
VITE_APPS_SCRIPT_URL=<STAGING_EXEC_URL>
APP_URL=http://localhost:3001
OAUTH_STATE_SECRET=<FRESH_LOCAL_RANDOM_SECRET>
```

Run locally with `npx tsx --env-file=.env.staging server.ts` (stop after testing) and execute these checks:
1. `GET http://localhost:3001/api/health` → `200 { status: "ok" }`.
2. `GET http://localhost:3001/api/calendar/oauth/config` → `200` JSON.
3. `GET http://localhost:3001/api/calendar/connection-status` (no Bearer token) → `401 UNAUTHORIZED`.
4. `GET http://localhost:3001/api/calendar/connection-status` with **COMP-DEFAULT Admin** staging token → `200`.
5. `GET http://localhost:3001/api/calendar/connection-status` with **COMP-TEST-A Admin** or **Manager A** staging token → `403 PHASE2_MIGRATION_PENDING`.
6. `POST http://localhost:3001/api/tracker/match-candidates` with **Manager A** or **COMP-TEST-A** token → `403 PHASE2_MIGRATION_PENDING`.
7. `POST http://localhost:3001/api/tracker/generate-jd` rate-limit test (21 requests in 15 min) → 21st returns `429 RATE_LIMITED` (if `GEMINI_API_KEY` is configured).
8. Verify logs never print OTPs, tokens, or `setupSecret`.

---

## 8. Rollback & Staging Teardown Plan

### If Staging Test Fails
1. **Option A — Re-run from Version History:** In `Credence TA360 — STAGING_PHASE1_COPY`, open **File → Version history** and restore `pre-staging-migration`. Delete `SUPER_ADMIN_BOOTSTRAP_STATE`, `SUPER_ADMIN_USER_ID`, `LAST_PHASE1_BACKUP_FILE_ID`, `LAST_PHASE1_BACKUP_AT`, and any `rev_jti_*` staging properties.
2. **Option B — Switch to Backup Copy:** Point staging `TRACKER_SHEET_ID` to `backupFileId` returned in Section 5.
3. **Production impact:** **ZERO** (staging shares no Sheet ID, Drive folder, Script Properties, `/exec` URL, or Render/Cloudflare config with production).

### Staging Teardown (After Sign-Off)
1. Archive/disable the staging Web App deployment (**Deploy → Manage deployments → Archive**).
2. Delete temporary local `.env.staging`.
3. Optionally delete or retain `Credence_TA360_STAGING_PHASE1` folder and staging copy sheet in Drive for audit evidence.
