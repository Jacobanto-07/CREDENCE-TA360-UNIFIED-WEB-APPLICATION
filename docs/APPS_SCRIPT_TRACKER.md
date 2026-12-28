# Google Sheets & Apps Script Backend — Recruiter Daily Performance Tracker

All existing **Public Registration (`doGet ?action=companyDetails`, `doPost` candidate submission)**, **Columns A–N** on existing company registration spreadsheets, **Google Drive resume storage**, and **Android API contracts** remain completely untouched.

---

## 1. Ready-to-Deploy Apps Script Code

The complete, drop-in Google Apps Script module is saved at:
- **`docs/Code.tracker.gs`**
- **Phase 1 Multi-Tenant Migration & Rollback Runbook:** **`docs/PHASE1_MIGRATION_RUNBOOK.md`**

### Deployment Steps (Google Apps Script Editor)
1. Open your existing Google Apps Script project (deployed at your `/exec` URL).
2. Click **Files (`+`) > Script**, name it `Tracker`, and paste the full contents of **`docs/Code.tracker.gs`**.
3. Open **Project Settings > Script Properties** and configure:
   - **`TRACKER_SHEET_ID`** = `<Your Tracker Google Spreadsheet ID>` *(omit if container-bound to the spreadsheet)*.
   - **`INITIAL_ADMIN_EMAIL`** = `<Your Admin Work Email>` *(seeded into `Tracker_Users` so you receive the first Email OTP)*.
   - **`AUTH_HMAC_SECRET`** = *(optional; automatically generated using 256-bit cryptographic hashing on first run and stored only in Script Properties)*.
   - **`GEMINI_API_KEY`** = `<Your Gemini API Key>` *(required for AI Job Description generation via `tracker.generateJd` when hosted on Cloudflare Workers Static Assets without the Express proxy; keep server-side only)*.
   - **`GEMINI_MODEL`** = *(optional; defaults to `gemini-2.5-flash`)*.
4. In the Apps Script editor toolbar, select **`setupTrackerSheets`** and click **Run** once to create the 4 tabs (`Tracker_Users`, `Requirements`, `Daily_Targets`, `Daily_Submissions`), seed the initial `Admin` row, and grant Spreadsheet + `MailApp` email-sending permissions.
5. In your existing **`doPost(e)`** function in `Code.gs`, right after parsing your JSON request body (`var payload = JSON.parse(e.postData.contents);`), add these two lines **before** your candidate registration logic:

```javascript
var trackerResponse = dispatchTrackerAction_(payload);
if (trackerResponse) return trackerResponse;
```

6. Click **Deploy > Manage deployments > Edit (pencil icon) > Version: New version > Deploy** so your live `/exec` endpoint serves the tracker actions alongside existing registration & Android handlers.

---

## 2. Phase 1 Multi-Tenant Google Sheets Schema (`docs/Code.tracker.gs`)

> **Migration note:** Existing single-tenant deployments should follow **`docs/PHASE1_MIGRATION_RUNBOOK.md`** (and **`docs/PHASE1_STAGING_PREPARATION.md`** first). Existing columns remain in their original positions; Phase 1 appends trailing multi-tenant columns safely.

1. **`Tracker_Companies`** (`A1:I1`):
   `companyId | companyName | status | primaryAdminEmail | domain | notes | createdAt | updatedAt | createdBy`
   - Seeds `COMP-DEFAULT` for existing records without breaking legacy workflows.
2. **`Platform_Settings`** (`A1:E1`):
   `settingKey | settingValue | description | updatedAt | updatedBy`
3. **`Tracker_Users`** (`A1:J1`, legacy `A1:F1` preserved):
   `userId | name | email | role | status | createdAt | companyId | managerId | updatedAt | createdBy`
   - Supports 4 roles: `SUPER_ADMIN` (`companyId = PLATFORM`), `Admin` (displayed as **Company Admin**), `Manager`, and `Recruiter`.
4. **`Requirements`** (`A1:P1`, legacy `A1:O1` preserved):
   `requirementId | jobTitle | department | location | openings | assignedRecruiterIds | priority | status | createdAt | updatedAt | companyName | experience | skills | jobDescription | jdSource | companyId`
5. **`Daily_Targets`** (`A1:H1`, legacy `A1:G1` preserved — **product feature retired; historical data preserved**):
   `targetId | targetDate | recruiterId | requirementId | dailyTarget | updatedBy | updatedAt | companyId`
6. **`Monthly_Targets`** (`A1:I1`, legacy `A1:H1` preserved — **product feature retired; historical data preserved**):
   `targetId | recruiterId | targetMonth | targetYear | monthlyTarget | createdAt | updatedAt | updatedBy | companyId`
7. **`Daily_Submissions`** (`A1:H1`, legacy `A1:G1` preserved):
   `submissionId | submissionDate | recruiterId | requirementId | profilesSubmitted | notes | updatedAt | companyId`
   - Keyed uniquely by `(submissionDate, recruiterId, requirementId)` under `LockService` — **repeated saves update the same dated row in place so counts never inflate**.

---

## 3. Authentication & Role-Based Access Control (Email OTP)

- **Registered Users Only:** Only emails present in `Tracker_Users` with `status === 'Active'` can request an OTP. Public self-registration is disabled.
- **One-Time Super Admin Bootstrap:** `SUPER_ADMIN` privileges are never granted from an unverified email alone; bootstrap requires `prepareSuperAdminBootstrap_()` plus `setupSecret` and Email OTP verification (`tracker.bootstrapSuperAdminRequestOtp` / `tracker.bootstrapSuperAdminVerify`).
- **Cryptographic 6-Digit OTP:** Generated via Java `SecureRandom` (`Utilities.getUuid()`) whitened with HMAC-SHA256 and unbiased rejection sampling, then emailed using `MailApp.sendEmail`.
- **Single-Use & Expiry:** OTP HMAC digests are stored exclusively in `CacheService.getScriptCache()` for **5 minutes (300s)** and deleted immediately upon successful verification. Never stored in Google Sheets or returned in API JSON.
- **Rate Limits & Lockouts:**
  - `60s` cooldown between resend requests per email.
  - Maximum `3` OTP requests per 15-minute window per email.
  - Maximum `5` failed verification attempts per OTP before invalidating the code and enforcing a 15-minute lockout.
  - Bootstrap `setupSecret`: 5 invalid attempts trigger a 15-minute lockout.
- **Session Tokens & Durable Revocation:** Successful verification returns an HMAC-SHA256 signed session token (`6h` TTL) bound to `jti`, `cid` (`companyId`), and `role`. Every tracker endpoint verifies signature, expiration, **durable per-JTI revocation (`rev_jti_<jti>`) in `PropertiesService.getScriptProperties()`** (fail-closed if revocation read fails), `cid`/`role` claim match, company status (`Active`), and live `Tracker_Users` `Active` status + role.

---

## 4. Implemented Additive Backend Actions (`doPost`)

| Action | Access | Behavior & Response |
| :--- | :--- | :--- |
| `tracker.bootstrapSuperAdminRequestOtp` | One-time `setupSecret` + target email | Sends 6-digit bootstrap OTP via `MailApp` (locks permanently after completion) |
| `tracker.bootstrapSuperAdminVerify` | One-time `setupSecret` + valid OTP | Grants `SUPER_ADMIN` (`companyId = PLATFORM`, `createdBy = OTP_BOOTSTRAP`) and consumes bootstrap state |
| `tracker.authRequestOtp` | Registered `Active` email | Sends single-use 6-digit OTP via `MailApp`; returns `{ email, expiresInSeconds, cooldownSeconds }` |
| `tracker.authVerifyOtp` | Registered `Active` email | Verifies OTP digest, invalidates OTP, returns `{ token, expiresAt, user }` |
| `tracker.authMe` | `SUPER_ADMIN`, `Admin`, `Manager`, `Recruiter` | Validates active session token and returns `{ expiresAt, user }` (includes `companyId`, `companyName`, `displayRole`, `managerId`) |
| `tracker.authLogout` | Signed-in user | Persists durable `rev_jti_<jti>` revocation immediately; returns `{ loggedOut: true }` |
| `tracker.getState` | `SUPER_ADMIN`, `Admin`, `Manager`, `Recruiter` | Strictly tenant-scoped; Managers see assigned recruiters' data; Recruiters see self/assigned records only |
| `tracker.upsertUser` | `SUPER_ADMIN`, `Admin` | Manages users within authorized scope (duplicate-email protection, sole-Admin guard, Manager orphan guard) |
| `tracker.upsertRequirement` | `SUPER_ADMIN`, `Admin`, `Manager` | Creates/updates hiring requirements, assigned recruiter IDs, and saved Job Descriptions within tenant/Manager scope |
| `tracker.deleteRequirement` | `SUPER_ADMIN`, `Admin` | Deletes a requirement within authorized tenant scope |
| `tracker.generateJd` | `SUPER_ADMIN`, `Admin`, `Manager` | Apps Script AI JD generation using `GEMINI_API_KEY` Script Property |
| `tracker.setDailyTarget` | *(Legacy — slated for retirement)* | Preserved temporarily for backward compatibility; UI removed; historical `Daily_Targets` tab preserved |
| `tracker.setMonthlyTarget` | *(Legacy — slated for retirement)* | Preserved temporarily for backward compatibility; UI removed; historical `Monthly_Targets` tab preserved |
| `tracker.updateMonthlyTarget` | *(Legacy — slated for retirement)* | Preserved temporarily for backward compatibility; UI removed; historical `Monthly_Targets` tab preserved |
| `tracker.getMonthlyTargets` | *(Legacy — slated for retirement)* | Preserved temporarily for backward compatibility; UI removed; historical `Monthly_Targets` tab preserved |
| `tracker.getRecruiterMonthlyPerformance` | *(Legacy — slated for retirement)* | Preserved temporarily for backward compatibility; uniform `FORBIDDEN` on unauthorized lookups |
| `tracker.upsertSubmission` | `SUPER_ADMIN`, `Admin`, `Manager`, `Recruiter` | Server-generated `submissionId`; Recruiters can only submit for their own `userId` on assigned `Open` requirements |
| `tracker.company.list` | `SUPER_ADMIN` | Lists client companies in `Tracker_Companies` |
| `tracker.company.upsert` | `SUPER_ADMIN` | Creates/updates client company records and status |
| `tracker.settings.get` | `SUPER_ADMIN` | Reads platform-wide settings from `Platform_Settings` |
| `tracker.settings.upsert` | `SUPER_ADMIN` | Creates/updates platform-wide settings in `Platform_Settings` |

---

## 5. Profile Submission Management Module (`docs/Code.profileSubmissions.gs`)

Save `docs/Code.profileSubmissions.gs` as a new Apps Script file named **`ProfileSubmissions`** in the same project. Re-run `setupTrackerSheets()` once to auto-create these tabs and append the optional `location` column on existing `Profile_Submissions` sheets (existing rows remain untouched):

> **Phase 1 safety gate:** Until Phase 2 adds `companyId` to these tabs, non-`COMP-DEFAULT` users and `Manager` accounts receive `PHASE2_MIGRATION_PENDING`.

1. **`Profile_Submissions`** (`A1:Y1`):
   `submissionId | requirementId | recruiterId | candidateName | mobile | email | totalExperience | currentCompany | currentCtc | expectedCtc | noticePeriod | resumeFileName | resumeFileId | resumeUrl | remarks | shortlistStatus | interviewStatus | selectionStatus | offerStatus | doj | sourceRegistrationId | createdAt | updatedAt | updatedBy | location`
2. **`Profile_Stage_History`** (`A1:J1`):
   `historyId | submissionId | requirementId | recruiterId | field | previousValue | newValue | changedAt | changedBy | notes`
3. **`Resume_Text_Cache`** (`A1:I1`):
   `resumeFileId | resumeFileName | mimeType | fileUpdatedAt | fileSizeBytes | extractedText | extractionStatus | extractionMessage | extractedAt`

Optional Script Properties & Services:
- `PROFILE_RESUMES_DRIVE_FOLDER_ID` (reuses `RESUME_FOLDER_ID` if set, or auto-creates `Credence_TA360_Profile_Resumes`).
- **Google Drive API (Advanced Service)** in Apps Script (`Services +` → `Drive API`): optional for **PDF** text extraction (DOCX extraction uses built-in `Utilities.unzip` and needs no extra service). Unreadable or missing files are gracefully marked in `Resume_Text_Cache` without failing searches.
- `GEMINI_API_KEY` (and optional `GEMINI_MODEL`, default `gemini-2.5-flash`): required for direct Apps Script AI matching.

| Action | Access | Behavior |
| :--- | :--- | :--- |
| `tracker.profile.create` | `Admin`, `Recruiter` | Validates fields, checks duplicate email/mobile per requirement, uploads optional PDF (≤ 1 MB), accepts optional `location`, forces `recruiterId` from session for Recruiters, initializes all stages to `Pending` |
| `tracker.profile.update` | `Admin`, `Recruiter` | Updates permitted candidate fields (including optional `location`) & optional resume while preserving `createdAt`, `submissionId`, `requirementId`, `recruiterId`, and stage statuses |
| `tracker.profile.list` | `Admin`, `Recruiter` | Lists filtered profiles (`recruiterId`, `requirementId`, `dateFrom`, `dateTo`, `location`, `stageField`, `stageValue`, `search`); strictly self-scoped for `Recruiter` |
| `tracker.profile.getById` | `Admin`, `Recruiter` | Returns profile record and stage history (owner-only for `Recruiter`) |
| `tracker.profile.listByRequirement` | `Admin`, `Recruiter` | Returns stage counts and profiles for a requirement (Recruiter must be assigned and only sees own submissions) |
| `tracker.profile.updateStage` | `Admin`, `Recruiter` | Independently updates `shortlistStatus`, `interviewStatus`, `selectionStatus`, `offerStatus`, and `doj`, logging one immutable row per changed field in `Profile_Stage_History` |
| `tracker.profile.getStageHistory` | `Admin`, `Recruiter` | Returns chronological stage change history for a submission (owner-only for `Recruiter`) |
| `tracker.profile.getSummary` | `Admin`, `Recruiter` | Returns aggregated stage totals, recruiter-wise counts, requirement-wise counts, and compact date+recruiter tracking rows |
| `tracker.profile.getResumeCorpus` | `Admin`, `Recruiter` (scoped) | Returns submitted candidate profiles with cached/extracted PDF & DOCX resume text (re-extracting only when Drive `lastUpdated` or `sizeBytes` changes) and an extraction coverage summary |
| `tracker.profile.matchCandidates` | `Admin`, `Recruiter` (scoped) | Direct Apps Script Gemini matching using `GEMINI_API_KEY` Script Property; verifies every returned match against authoritative Sheet records |
| `tracker.profile.parseResume` | Authenticated | Parses an uploaded resume via Gemini REST API (never auto-fills CTC or Notice Period) |

---

## 6. Product Scope Note — Out-of-Scope Modules

- **Job Distribution** has been **removed from the Credence TA360 product scope and architecture**. Its previously created standalone Apps Script project, spreadsheet, and Drive folder remain untouched and outside TA360.
- **Daily/Monthly Targets** are **slated for retirement from TA360 product UI and APIs**; historical `Daily_Targets` and `Monthly_Targets` tabs are preserved read-only.
