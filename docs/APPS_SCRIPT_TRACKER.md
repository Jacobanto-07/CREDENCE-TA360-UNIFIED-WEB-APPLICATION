# Google Sheets & Apps Script Backend — Recruiter Daily Performance Tracker

All existing **Public Registration (`doGet ?action=companyDetails`, `doPost` candidate submission)**, **Columns A–N** on existing company registration spreadsheets, **Google Drive resume storage**, and **Android API contracts** remain completely untouched.

---

## 1. Ready-to-Deploy Apps Script Code

The complete, drop-in Google Apps Script module is saved at:
- **`docs/Code.tracker.gs`**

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

## 2. Five-Tab Google Sheets Schema (Auto-Created by `setupTrackerSheets`)

1. **`Tracker_Users`** (`A1:F1`):
   `userId | name | email | role | status | createdAt`
2. **`Requirements`** (`A1:O1`):
   `requirementId | jobTitle | department | location | openings | assignedRecruiterIds | priority | status | createdAt | updatedAt | companyName | experience | skills | jobDescription | jdSource`
3. **`Daily_Targets`** (`A1:G1`):
   `targetId | targetDate | recruiterId | requirementId | dailyTarget | updatedBy | updatedAt`
   - Keyed uniquely by `(targetDate, recruiterId, requirementId)` under `LockService`.
4. **`Monthly_Targets`** (`A1:H1`):
   `targetId | recruiterId | targetMonth | targetYear | monthlyTarget | createdAt | updatedAt | updatedBy`
   - Keyed uniquely by `(recruiterId, targetMonth, targetYear)` under `LockService`.
   - Separate from `Daily_Targets`; positive whole numbers (`>= 1`) enforced server-side.
5. **`Daily_Submissions`** (`A1:G1`):
   `submissionId | submissionDate | recruiterId | requirementId | profilesSubmitted | notes | updatedAt`
   - Keyed uniquely by `(submissionDate, recruiterId, requirementId)` under `LockService` — **repeated saves update the same dated row in place so counts never inflate**.

---

## 3. Authentication & Role-Based Access Control (Email OTP)

- **Registered Users Only:** Only emails present in `Tracker_Users` with `status === 'Active'` can request an OTP. Public self-registration is disabled.
- **Cryptographic 6-Digit OTP:** Generated via Java `SecureRandom` (`Utilities.getUuid()`) whitened with HMAC-SHA256 and unbiased rejection sampling, then emailed using `MailApp.sendEmail`.
- **Single-Use & Expiry:** OTP HMAC digests are stored exclusively in `CacheService.getScriptCache()` for **5 minutes (300s)** and deleted immediately upon successful verification. Never stored in Google Sheets or returned in API JSON.
- **Rate Limits & Lockouts:**
  - `60s` cooldown between resend requests per email.
  - Maximum `3` OTP requests per 15-minute window per email.
  - Maximum `5` failed verification attempts per OTP before invalidating the code and enforcing a 15-minute lockout.
- **Session Tokens & Revocation:** Successful verification returns an HMAC-SHA256 signed session token (`6h` TTL). Every tracker endpoint verifies signature, expiration, `CacheService` `jti` revocation (`tracker.authLogout`), and live `Tracker_Users` `Active` status + role.

---

## 4. Implemented Additive Backend Actions (`doPost`)

| Action | Access | Behavior & Response |
| :--- | :--- | :--- |
| `tracker.authRequestOtp` | Registered `Active` email | Sends single-use 6-digit OTP via `MailApp`; returns `{ email, expiresInSeconds, cooldownSeconds }` |
| `tracker.authVerifyOtp` | Registered `Active` email | Verifies OTP digest, invalidates OTP, returns `{ token, expiresAt, user }` |
| `tracker.authMe` | `Admin`, `Recruiter` | Validates active session token and returns `{ expiresAt, user }` |
| `tracker.authLogout` | Signed-in user | Revokes token `jti` in `CacheService` immediately; returns `{ loggedOut: true }` |
| `tracker.getState` | `Admin`, `Recruiter` | Returns full 4 tabs for `Admin`; scopes `users`, `requirements`, `targets`, and `submissions` to assigned records only for `Recruiter` |
| `tracker.upsertUser` | `Admin` only | Creates/updates staff accounts (`Admin` / `Recruiter`, `Active` / `Inactive`) |
| `tracker.upsertRequirement` | `Admin` only | Creates/updates hiring requirements, assigned recruiter IDs, and saved Job Descriptions (`companyName`, `experience`, `skills`, `jobDescription`, `jdSource`) |
| `tracker.generateJd` | `Admin` only | Optional Apps Script fallback for AI JD generation when `GEMINI_API_KEY` is configured in Script Properties |
| `tracker.setDailyTarget` | `Admin` only | Sets daily target per `(targetDate, recruiterId, requirementId)` |
| `tracker.setMonthlyTarget` | `Admin` only | Creates or updates a monthly target per `(recruiterId, targetMonth, targetYear)` (pass `createOnly: true` to reject duplicates) |
| `tracker.updateMonthlyTarget` | `Admin` only | Updates an existing `Monthly_Targets` record by `targetId` with duplicate-key protection |
| `tracker.getMonthlyTargets` | `Admin`, `Recruiter` | Lists monthly targets filtered by `recruiterId`, `targetMonth`, `targetYear` (scoped to self for `Recruiter`) |
| `tracker.getRecruiterMonthlyPerformance` | `Admin`, `Recruiter` | Calculates monthly target vs actual submitted profiles from deduplicated `Daily_Submissions` (scoped to self for `Recruiter`) |
| `tracker.upsertSubmission` | `Admin`, `Recruiter` | Recruiters can only submit for their own `userId` on assigned `Open` requirements |

---

## 5. Profile Submission Management Module (`docs/Code.profileSubmissions.gs`)

Save `docs/Code.profileSubmissions.gs` as a new Apps Script file named **`ProfileSubmissions`** in the same project. Re-run `setupTrackerSheets()` once to auto-create these tabs and append the optional `location` column on existing `Profile_Submissions` sheets (existing rows remain untouched):

1. **`Profile_Submissions`** (`A1:Y1`):
   `submissionId | requirementId | recruiterId | candidateName | mobile | email | totalExperience | currentCompany | currentCtc | expectedCtc | noticePeriod | resumeFileName | resumeFileId | resumeUrl | remarks | shortlistStatus | interviewStatus | selectionStatus | offerStatus | doj | sourceRegistrationId | createdAt | updatedAt | updatedBy | location`
2. **`Profile_Stage_History`** (`A1:J1`):
   `historyId | submissionId | requirementId | recruiterId | field | previousValue | newValue | changedAt | changedBy | notes`
3. **`Resume_Text_Cache`** (`A1:I1`):
   `resumeFileId | resumeFileName | mimeType | fileUpdatedAt | fileSizeBytes | extractedText | extractionStatus | extractionMessage | extractedAt`

Optional Script Properties & Services:
- `PROFILE_RESUMES_DRIVE_FOLDER_ID` (reuses `RESUME_FOLDER_ID` if set, or auto-creates `Credence_TA360_Profile_Resumes`).
- **Google Drive API (Advanced Service)** in Apps Script (`Services +` → `Drive API`): optional for **PDF** text extraction (DOCX extraction uses built-in `Utilities.unzip` and needs no extra service). Unreadable or missing files are gracefully marked in `Resume_Text_Cache` without failing searches.
- `GEMINI_API_KEY` (and optional `GEMINI_MODEL`, default `gemini-2.5-flash`): required only if running AI matching directly on Apps Script (static SPA deployments without the Express `/api/tracker/match-candidates` proxy).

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
| `tracker.profile.getResumeCorpus` | `Admin` | Returns submitted candidate profiles with cached/extracted PDF & DOCX resume text (re-extracting only when Drive `lastUpdated` or `sizeBytes` changes) and an extraction coverage summary |
| `tracker.profile.matchCandidates` | `Admin` | Direct Apps Script Gemini matching fallback for static deployments using `GEMINI_API_KEY` Script Property; verifies every returned match against authoritative Sheet records |

---

## 6. Job Distribution Module (Independent Apps Script Project)

The **Job Distribution** module does **not** live inside the existing TA360 Apps Script project and does **not** touch the existing tracker spreadsheet.

- **Separate backend source files:** `docs/job-distribution-apps-script/` (`Code.gs`, `Spreadsheet.gs`, `Auth.gs`, `appsscript.json`)
- **Separate Google Sheet:** `Credence TA360 - Job Distribution` (`JOB_DISTRIBUTION_SHEET_ID`)
- **Separate frontend endpoint env var:** `VITE_JOB_DISTRIBUTION_API_URL`
- **Deployment instructions:** See `docs/job-distribution-apps-script/DEPLOYMENT.md`

Admin authorization on the standalone Job Distribution backend verifies the signed-in TA360 Admin token via a read-only server-to-server call to this project's existing `tracker.authMe` endpoint — no modifications to `Code.gs` or `Tracker.gs` are required.
