# Credence TA360 — Phase 1 Multi-Tenant Migration & Rollback Runbook

> **Mandatory Upgrade Order (Phase 1):** Deploy **Google Apps Script first**, run backup + dry-run + migration + bootstrap verification, **then** deploy the **Render Express backend** (interim only; scheduled for eventual removal after safe migration to Cloudflare + Apps Script + Sheets + Drive), and finally deploy **Cloudflare Worker** (only if changed). Do **not** deploy Express before Apps Script, because Express now fails closed (`AUTH_COMPANY_MISSING`) if `tracker.authMe` omits `companyId`.
>
> **Staging First:** Before touching production, follow **`docs/PHASE1_STAGING_PREPARATION.md`** in a completely isolated staging spreadsheet, Drive folder, and Apps Script project.

---

## 1. Pre-Flight Checklist

1. **Restrict project access:** Confirm only the platform owner has Apps Script Editor / Log Viewer access before running migration or bootstrap.
2. **Verify `doPost(e)` routing in production `Code.gs`:** Production `Code.gs` is not currently tracked in this repository. Open your live `Code.gs` in Apps Script and confirm it parses the JSON payload and calls `dispatchTrackerAction_(payload)` **before** legacy candidate registration handlers so all Phase 1 actions (`tracker.bootstrapSuperAdmin*`, `tracker.company.*`, `tracker.settings.get`, `tracker.settings.upsert`) are routed.
3. **Verify Script Properties** (Apps Script > Project Settings > Script Properties):
   - `TRACKER_SHEET_ID` (required if not container-bound)
   - `SUPER_ADMIN_EMAIL` = `jacoban335@gmail.com`
   - `AUTH_HMAC_SECRET` (auto-generated on first run if omitted; >= 32 chars)
   - `GEMINI_API_KEY` (if using Apps Script AI fallback)
   - `RESUME_FOLDER_ID` or `PROFILE_RESUMES_DRIVE_FOLDER_ID`
4. **Update Apps Script files** (do not deploy yet until review):
   - `Tracker.gs` <- `docs/Code.tracker.gs`
   - `ProfileSubmissions.gs` <- `docs/Code.profileSubmissions.gs`
   - `OffersOnboarding.gs` <- `docs/Code.offersOnboarding.gs`
   - `InterviewAutomation.gs` <- `docs/Code.interviewAutomation.gs`
5. **Confirm `DriveApp` authorization:** The first time `createPreMigrationSheetBackup_()` runs, Google Apps Script prompts once to authorize Drive file copy access.
6. **Confirm Render instance count (interim):** Keep Render scaled to a **single instance** while Calendar OAuth uses in-memory pending state (`pendingCalendarOAuthMap`).

---

## 2. Backup & Read-Only Dry-Run (Mandatory Before Any Write)

1. Run **`createPreMigrationSheetBackup_({ recordInProperties: true })`** from Apps Script.
   - Record the returned `backupFileId`, `backupFileName`, and `backupUrl` in a private location.
   - Also note the current **Google Sheets Version History** timestamp (File > Version history > See version history) as an in-place rollback point.
2. Run **`dryRunPhase1Migration_()`** (100% read-only; makes zero sheet or property edits).
3. Verify **all** of the following in the dry-run report before proceeding:
   - `readyToMigrate === true`
   - `headerMismatches` is `{}` (empty)
   - `duplicateUserEmails` is `[]` (empty)
   - `backupRecorded === true`
   - `preservedUnmodifiedTabs` counts match expected production row counts for `Profile_Submissions`, `Offers`, `Interview_Schedules`, etc.
   - Review `activeCompDefaultAdminsAfterBootstrap` and plan to create/designate a dedicated `COMP-DEFAULT` Company Admin if `jacoban335@gmail.com` is currently the sole Active Admin.

---

## 3. Execute Phase 1 Migration & Deploy Apps Script

1. Run:
   ```javascript
   migratePhase1MultiTenant_({ backupFileId: '<BACKUP_FILE_ID_FROM_STEP_2>' })
   ```
   - Aborts automatically with `MIGRATION_BACKUP_REQUIRED` if no backup is provided/recorded.
   - Aborts automatically with `SCHEMA_MISMATCH` if any existing tab header order differs from `TRACKER_HEADERS`.
   - Aborts automatically with `DUPLICATE_EMAIL` if `Tracker_Users` contains duplicate emails.
   - Uses **bulk column writes** (one `setValues()` per modified column) and is **100% idempotent**.
   - Does **not** grant `SUPER_ADMIN` automatically and does **not** touch Phase 2 / candidate registration tabs.
2. Verify the returned `verification` report shows:
   - `rowsToBackfillToDefaultCompany` is `0` for every tab.
   - `missingSheetsToCreate` is `[]`.
   - All `preservedUnmodifiedTabs` row counts are unchanged.
3. Deploy Apps Script: **Deploy > Manage deployments > Edit > Version: New version > Deploy** (keep the **same `/exec` URL**).
4. Smoke-test existing `COMP-DEFAULT` Admin & Recruiter OTP sign-in and core screens before bootstrapping `SUPER_ADMIN`.

---

## 4. One-Time Super Admin Bootstrap (`jacoban335@gmail.com`)

> **Secret-Handling Rule:** **Never** paste `setupSecret` or the 6-digit OTP into browser DevTools consoles, shared chats, screenshots, tickets, or third-party tools. Clear any terminal history after running bootstrap requests.

1. Run `prepareSuperAdminBootstrap_('jacoban335@gmail.com')` privately in Apps Script.
   - By default, `setupSecret` is **not** written to `Logger.log`; capture it from the function return value only (valid for 30 minutes, stored only as an HMAC digest).
   - *(If an operator runs interactively in the Apps Script editor with no return-value viewer, ensure editor access is strictly owner-only, clear execution logs immediately afterward, and delete `SUPER_ADMIN_BOOTSTRAP_STATE` if unauthorized access is suspected.)*
2. Call `POST <APPS_SCRIPT_EXEC_URL>` with:
   - `action: "tracker.bootstrapSuperAdminRequestOtp"`
   - `email: "jacoban335@gmail.com"`
   - `setupSecret: "<ONE_TIME_SECRET>"`
   *(5 invalid `setupSecret` attempts trigger a 15-minute lockout; max 3 OTP requests per 15 minutes.)*
3. Check email (`jacoban335@gmail.com`) for the 6-digit OTP (expires in 5 minutes).
4. Call `POST <APPS_SCRIPT_EXEC_URL>` with:
   - `action: "tracker.bootstrapSuperAdminVerify"`
   - `email: "jacoban335@gmail.com"`
   - `setupSecret: "<ONE_TIME_SECRET>"`
   - `otp: "<6_DIGIT_CODE>"`
5. **Post-bootstrap verification checklist:**
   - Confirm Script Property `SUPER_ADMIN_BOOTSTRAP_STATE` has `"consumed": true`.
   - Confirm `Tracker_Users` row for `jacoban335@gmail.com` has `role = SUPER_ADMIN`, `companyId = PLATFORM`, `createdBy = OTP_BOOTSTRAP`, `status = Active`.
   - Confirm `tracker.bootstrapSuperAdminRequestOtp` now returns `BOOTSTRAP_LOCKED`.
   - Confirm `COMP-DEFAULT` still has at least one Active Company Admin (create one via Super Admin if needed).

---

## 5. Deploy Express Backend (After Apps Script Is Verified)

1. Deploy the updated Render backend (same URL: `https://credence-ta360-api.onrender.com`).
2. Verify:
   - `GET /api/health` returns `200`.
   - `GET /api/calendar/oauth/config` returns `"googleConfigured": true`.
   - `COMP-DEFAULT` Admin & Recruiter can still access Profile Submissions, Offers & Onboarding, Interview Automation, AI Candidate Matching, and Calendar OAuth.
   - A `Manager` or non-`COMP-DEFAULT` test user receives `403 PHASE2_MIGRATION_PENDING` on all unmigrated modules.
   - `POST /api/tracker/generate-jd` enforces rate limits (`429 RATE_LIMITED` after 20/15m per user or 60/15m per company).

---

## 6. Rollback Plan

> **Important:** Simply deploying the prior Apps Script version does **not** remove newly created tabs (`Tracker_Companies`, `Platform_Settings`) or newly appended trailing columns.

### Option A — Code-only rollback (no data corruption)
1. Roll back Render deployment to the previous release.
2. In Apps Script, open **Deploy > Manage deployments > Edit** and select the prior deployment version.
3. Existing trailing `companyId` columns are ignored by legacy code and preserved intact.

### Option B — Full data rollback (preferred: in-place Version History)
1. Open the production spreadsheet -> **File > Version history > See version history**.
2. Restore the pre-migration snapshot recorded in Section 2 (keeps the **exact same Spreadsheet ID** so `TRACKER_SHEET_ID` and all integrations continue without reconfiguration).
3. Perform Option A code rollback.

### Option C — Full data rollback from `DriveApp` backup copy
1. `createPreMigrationSheetBackup_()` creates a **new spreadsheet file with a different Spreadsheet ID**.
2. To switch to that copy, update `TRACKER_SHEET_ID` in **Apps Script > Project Settings > Script Properties** to `backupFileId` (or copy the backed-up tabs back into the original spreadsheet).
3. Clear `LAST_PHASE1_BACKUP_FILE_ID` and `SUPER_ADMIN_BOOTSTRAP_STATE` only if rolling back before bootstrap completed.
4. Perform Option A code rollback and re-verify `COMP-DEFAULT` Admin & Recruiter login.
