# Credence TA360 — Phase C Staging Readiness Plan (Reconciled & Corrected)

**Status:** Verified Operational Plan. **No external staging resources have been created, and no migration or deployment functions have been executed.**

---

## 1. Executive Summary & Critical Discrepancy Reconciliation

During final verification against the latest repository Apps Script source files (`docs/Code.tracker.gs`, `docs/Code.profileSubmissions.gs`, `docs/Code.offersOnboarding.gs`, `docs/Code.interviewAutomation.gs`, and `docs/Code.gs`), three critical discrepancies in earlier staging documentation were identified and reconciled:

1. **`Tracker_Users` Schema (10 Columns, Not 9):**
   - **Correct Header Order:** `[0: userId, 1: name, 2: email, 3: role, 4: status, 5: createdAt, 6: companyId, 7: managerId, 8: updatedAt, 9: createdBy]`.
   - `companyId` is positioned at **column index 6 (Column G)**, with `managerId` at index 7, `updatedAt` at 8, and `createdBy` at index 9.
2. **`Daily_Submissions` vs. `Candidates` Resolution:**
   - **`Daily_Submissions`** (`TRACKER_HEADERS.SUBMISSIONS` in `docs/Code.tracker.gs`) is an internal **recruiter daily metrics sheet** having **8 columns**: `[0: submissionId, 1: submissionDate, 2: recruiterId, 3: requirementId, 4: profilesSubmitted, 5: notes, 6: updatedAt, 7: companyId]`.
   - **`Candidates`** (`CANDIDATES_SHEET_NAME` in `docs/Code.gs`) is the separate **candidate registration sheet** containing the strictly preserved **14 columns (A–N)**: `[A: Date, B: Time, C: Candidate Name, D: Contact Number, E: Email, F: Total Experience, G: Applied Role, H: Current Company, I: Current CTC, J: Expected CTC, K: Notice Period, L: Source, M: Resume File Name, N: Resume URL]`.
3. **`Offers` Schema (30 Columns, Not 22):**
   - **Correct Header Order:** `OO_HEADERS.OFFERS` in `docs/Code.offersOnboarding.gs` defines **30 columns**, ending with Column AD (`companyId` at index 29).
   - Columns include versioning, candidate details, salary structure, approval timestamps, PDF links, and audit metadata.

---

## 2. Complete Sheet-by-Sheet Schema Verification Table

This table accounts for all 20 active operational sheets plus the 3 excluded standalone sheets across the application.

| # | Sheet Name | Module | Total Cols | Origin | `companyId` Column | Exact Ordered Column Headers |
|---|---|---|:---:|---|:---:|---|
| 1 | **`Tracker_Companies`** | Core Tracker | 9 | Created by Setup/Migration (`ensureTrackerSheet_`) | Col A (Idx 0) | `companyId`, `companyName`, `status`, `primaryAdminEmail`, `domain`, `notes`, `createdAt`, `updatedAt`, `createdBy` |
| 2 | **`Platform_Settings`** | Core Tracker | 5 | Created by Setup/Migration (`ensureTrackerSheet_`) | N/A (Platform Global) | `settingKey`, `settingValue`, `description`, `updatedAt`, `updatedBy` |
| 3 | **`Tracker_Users`** | Core Tracker | 10 | Copied from Baseline (Backfilled in Phase 1) | Col G (Idx 6) | `userId`, `name`, `email`, `role`, `status`, `createdAt`, `companyId`, `managerId`, `updatedAt`, `createdBy` |
| 4 | **`Requirements`** | Core Tracker | 16 | Copied from Baseline (Backfilled in Phase 1) | Col P (Idx 15) | `requirementId`, `jobTitle`, `department`, `location`, `openings`, `assignedRecruiterIds`, `priority`, `status`, `createdAt`, `updatedAt`, `companyName`, `experience`, `skills`, `jobDescription`, `jdSource`, `companyId` |
| 5 | **`Daily_Submissions`** | Core Tracker | 8 | Copied from Baseline (Backfilled in Phase 1) | Col H (Idx 7) | `submissionId`, `submissionDate`, `recruiterId`, `requirementId`, `profilesSubmitted`, `notes`, `updatedAt`, `companyId` |
| 6 | **`Candidates`** | Candidate Registration | 14 | Copied from Baseline (Company Registration Sheet) | Managed via Central JSON Registry | `Date`, `Time`, `Candidate Name`, `Contact Number`, `Email`, `Total Experience`, `Applied Role`, `Current Company`, `Current CTC`, `Expected CTC`, `Notice Period`, `Source`, `Resume File Name`, `Resume URL` |
| 7 | **`Profile_Submissions`** | Profile Submissions | 26 | Copied from Baseline (Migrated in Phase 2) | Col Z (Idx 25) | `submissionId`, `requirementId`, `recruiterId`, `candidateName`, `mobile`, `email`, `totalExperience`, `currentCompany`, `currentCtc`, `expectedCtc`, `noticePeriod`, `resumeFileName`, `resumeFileId`, `resumeUrl`, `remarks`, `shortlistStatus`, `interviewStatus`, `selectionStatus`, `offerStatus`, `doj`, `sourceRegistrationId`, `createdAt`, `updatedAt`, `updatedBy`, `location`, `companyId` |
| 8 | **`Profile_Stage_History`** | Profile Submissions | 11 | Copied from Baseline (Migrated in Phase 2) | Col K (Idx 10) | `historyId`, `submissionId`, `requirementId`, `recruiterId`, `field`, `previousValue`, `newValue`, `changedAt`, `changedBy`, `notes`, `companyId` |
| 9 | **`Resume_Text_Cache`** | Profile Submissions | 10 | Auto-created by Module Cache (`ensureTrackerSheet_`) | Col J (Idx 9) | `resumeFileId`, `resumeFileName`, `mimeType`, `fileUpdatedAt`, `fileSizeBytes`, `extractedText`, `extractionStatus`, `extractionMessage`, `extractedAt`, `companyId` |
| 10 | **`Interviews`** | Offers & Onboarding | 14 | Copied from Baseline (Migrated in Phase 2) | Col N (Idx 13) | `interviewId`, `submissionId`, `requirementId`, `recruiterId`, `interviewRound`, `interviewDate`, `interviewer`, `interviewFeedback`, `interviewResult`, `overallSelectionStatus`, `createdAt`, `updatedAt`, `updatedBy`, `companyId` |
| 11 | **`Offers`** | Offers & Onboarding | 30 | Copied from Baseline (Migrated in Phase 2) | Col AD (Idx 29) | `offerId`, `offerNumber`, `submissionId`, `requirementId`, `recruiterId`, `offerVersion`, `candidateName`, `candidateEmail`, `candidatePhone`, `appliedPosition`, `designation`, `department`, `employmentType`, `offeredCtc`, `salaryStructure`, `joiningDate`, `offerStatus`, `candidateResponse`, `approvalNotes`, `approvedBy`, `approvedAt`, `sentAt`, `responseAt`, `pdfFileName`, `pdfFileId`, `pdfUrl`, `createdAt`, `updatedAt`, `updatedBy`, `companyId` |
| 12 | **`Offer_Audit_History`** | Offers & Onboarding | 11 | Copied from Baseline (Migrated in Phase 2) | Col K (Idx 10) | `historyId`, `offerId`, `submissionId`, `offerVersion`, `field`, `previousValue`, `newValue`, `changedAt`, `changedBy`, `notes`, `companyId` |
| 13 | **`Onboarding_Documents`** | Offers & Onboarding | 18 | Copied from Baseline (Migrated in Phase 2) | Col R (Idx 17) | `documentId`, `offerId`, `submissionId`, `recruiterId`, `documentType`, `documentLabel`, `status`, `fileName`, `fileId`, `fileUrl`, `mimeType`, `notes`, `verifiedBy`, `verifiedAt`, `uploadedAt`, `updatedAt`, `updatedBy`, `companyId` |
| 14 | **`Employee_Onboarding`** | Offers & Onboarding | 17 | Copied from Baseline (Migrated in Phase 2) | Col Q (Idx 16) | `onboardingId`, `offerId`, `submissionId`, `recruiterId`, `employeeName`, `employeeId`, `designation`, `department`, `reportingManager`, `joiningDate`, `actualJoiningDate`, `onboardingStatus`, `notes`, `createdAt`, `updatedAt`, `updatedBy`, `companyId` |
| 15 | **`Calendar_Connections_Meta`** | Interview Automation | 12 | Auto-created by Setup (`setupInterviewAutomationSheets_`) | Col L (Idx 11) | `connectionId`, `userId`, `userEmail`, `provider`, `accountEmail`, `displayName`, `status`, `scopes`, `tokenExpiresAt`, `connectedAt`, `updatedAt`, `companyId` |
| 16 | **`Interview_Schedules`** | Interview Automation | 31 | Copied from Baseline (Migrated in Phase 2) | Col AE (Idx 30) | `scheduleId`, `submissionId`, `requirementId`, `recruiterId`, `candidateName`, `candidateEmail`, `candidatePhone`, `roundName`, `roundNumber`, `startTimeIso`, `endTimeIso`, `timezone`, `calendarProvider`, `organizerEmail`, `interviewerName`, `interviewerEmail`, `attendeeEmails`, `externalEventId`, `calendarEventLink`, `meetingProvider`, `meetUrl`, `scheduleStatus`, `inviteSentAt`, `icsUid`, `icsSequence`, `notes`, `linkedInterviewId`, `createdAt`, `updatedAt`, `updatedBy`, `companyId` |
| 17 | **`Followup_Schedules`** | Interview Automation | 10 | Copied from Baseline (Migrated in Phase 2) | Col J (Idx 9) | `ruleId`, `stage`, `delayMinutes`, `channel`, `enabled`, `subjectTemplate`, `templateText`, `updatedAt`, `updatedBy`, `companyId` |
| 18 | **`Candidate_Consents`** | Interview Automation | 10 | Auto-created by Setup (`setupInterviewAutomationSheets_`) | Col J (Idx 9) | `submissionId`, `candidateEmail`, `candidatePhone`, `emailConsent`, `whatsappConsent`, `optedOutAt`, `optOutReason`, `source`, `updatedAt`, `companyId` |
| 19 | **`Followup_Conversations`** | Interview Automation | 17 | Auto-created by Setup (`setupInterviewAutomationSheets_`) | Col Q (Idx 16) | `conversationId`, `submissionId`, `requirementId`, `recruiterId`, `candidateName`, `candidateEmail`, `candidatePhone`, `currentStage`, `aiPaused`, `takenOverBy`, `escalated`, `escalationReason`, `lastChannel`, `lastInboundAt`, `lastOutboundAt`, `updatedAt`, `companyId` |
| 20 | **`Communication_Logs`** | Interview Automation | 17 | Auto-created by Setup (`setupInterviewAutomationSheets_`) | Col Q (Idx 16) | `messageId`, `conversationId`, `submissionId`, `stage`, `triggerKey`, `direction`, `channel`, `senderType`, `senderLabel`, `recipientAddress`, `subject`, `body`, `deliveryStatus`, `externalMessageId`, `errorMessage`, `createdAt`, `companyId` |
| — | **`Daily_Targets`** *(Excluded)* | Core Tracker (Standalone) | 8 | Standalone (Preserved in place) | Col H (Idx 7) | `targetId`, `targetDate`, `recruiterId`, `requirementId`, `dailyTarget`, `updatedBy`, `updatedAt`, `companyId` *(Excluded from Phase 2 migration & audits)* |
| — | **`Monthly_Targets`** *(Excluded)* | Core Tracker (Standalone) | 9 | Standalone (Preserved in place) | Col I (Idx 8) | `targetId`, `recruiterId`, `targetMonth`, `targetYear`, `monthlyTarget`, `createdAt`, `updatedAt`, `updatedBy`, `companyId` *(Excluded from Phase 2 migration & audits)* |
| — | **`Job_Distribution`** *(Excluded)* | Standalone Integration | N/A | Separate standalone service | N/A | Excluded completely; untouched. |

---

## 3. Synthetic & Anonymised Staging Data Specification

To guarantee zero exposure of production PII, confidential compensation figures, or internal emails, staging must strictly use synthetic data.

### Multi-Tenant Synthetic Organizations & Accounts

```text
Platform Super Admin:
  Email: superadmin.staging@credence-qa.test
  Role: SUPER_ADMIN
  Company: PLATFORM

Tenant A (Alpha Corporation - Technology):
  Company ID: COMP-ALPHA
  Domain: alpha-tech.test
  Users:
    - admin@alpha-tech.test (Admin)
    - manager.eng@alpha-tech.test (Manager)
    - recruiter1@alpha-tech.test (Recruiter)

Tenant B (Beta Health Solutions - Healthcare):
  Company ID: COMP-BETA
  Domain: beta-health.test
  Users:
    - admin@beta-health.test (Admin)
    - manager.ops@beta-health.test (Manager)
    - recruiter1@beta-health.test (Recruiter)

Default Legacy Company:
  Company ID: COMP-DEFAULT
  Domain: default-tenant.test
  Users:
    - legacy.admin@default-tenant.test (Admin)
    - legacy.recruiter@default-tenant.test (Recruiter)
```

### Synthetic Test Scenarios to Pre-Seed in Staging Copy
1. **Clean Cross-Tenant Requirements & Submissions:**
   - `REQ-ALPHA-101` linked to `COMP-ALPHA`; `SUB-ALPHA-01` (Candidate: *Alex Carter*, mobile: `+1-555-0101`, email: `alex.carter@mockmail.test`).
   - `REQ-BETA-201` linked to `COMP-BETA`; `SUB-BETA-01` (Candidate: *Jordan Lee*, mobile: `+1-555-0201`, email: `jordan.lee@mockmail.test`).
2. **Cross-Tenant Identical Rule ID Isolation Test:**
   - In `Followup_Schedules`, seed two rows with the exact same `ruleId = 'RULE-STAGE-OFFER'`:
     - Row 1: `companyId = 'COMP-ALPHA'`, `channel = 'email'`, `subjectTemplate = 'Alpha Offer Notice'`.
     - Row 2: `companyId = 'COMP-BETA'`, `channel = 'whatsapp'`, `subjectTemplate = 'Beta Offer Notice'`.
   - *Test Objective:* Verify Tenant A updating `RULE-STAGE-OFFER` cannot overwrite or read Tenant B's configuration.
3. **Safety Gate Verification (Ambiguous & Unresolvable Negative Test Rows):**
   - Seed 1 orphaned schedule row `SCH-ORPHAN` with non-existent `submissionId = 'SUB-DOES-NOT-EXIST'`.
   - Seed 1 custom follow-up rule `RULE-UNMIGRATED` with empty `companyId = ''`.
   - *Test Objective:* Confirm `dryRunPhase2Migration_()` flags these as `unresolvable` and halts migration rather than guessing `COMP-DEFAULT`.

---

## 4. Apps Script Web App Access Settings & Security Hardening

### Deployment Configuration Recommendation
- **Execute As:** `User accessing the web app` vs `Me (developer email)`:
  - **Selected Setting:** **`Execute as: Me`**
  - **Technical Justification:**
    1. Candidate registration forms and candidate consent updates must run without forcing external candidates to hold a corporate Google Workspace account.
    2. Background triggers (follow-up scheduler) and API actions writing to Google Drive folders require the project owner's service quotas and explicit folder permissions.
- **Who Has Access:**
  - **Selected Setting:** **`Anyone`**
  - **Technical Justification:** Required so that CORS-safe POST requests from local development, preview servers, and proxy backends reach `doPost(e)` without encountering Google's browser login redirect screen.

### Critical Security Compensating Controls
Because the web app URL is accessible, the following defense-in-depth safeguards are strictly enforced in code:
1. **Opaque Token Authentication:** All privileged `tracker.*` actions require a cryptographically signed HMAC SHA-256 session token passed in the request body. Unauthenticated requests immediately terminate with `{ success: false, code: "UNAUTHORIZED" }`.
2. **Staging-Isolated Secret:** `AUTH_HMAC_SECRET` must be a newly generated 64-character random string configured only in the staging Apps Script project properties (never copied from production).
3. **OTP Rate Limiting:** Super Admin OTP issuance is restricted to 3 requests per 15 minutes, with a 5-minute expiry and a 15-minute lockout after 5 consecutive failed verification attempts.
4. **OAuth Redirect Boundary:** Staging OAuth flows for Microsoft Graph and Google Calendar must configure redirect URIs pointing strictly to the staging backend proxy route (`https://<STAGING_HOST>/api/calendar/oauth/callback`) to isolate OAuth tokens from production accounts.

---

## 5. Actual Implemented Backup, Dry-Run, Migration & Verification Sequence

The sequence below directly invokes the concrete functions implemented in `docs/Code.tracker.gs` and `docs/Code.interviewAutomation.gs`.

```text
┌────────────────────────────────────────────────────────────────────────┐
│ 1. Read-Only Schema Audit: auditExistingCompanyIds_()                   │
│    (Validates dynamic header-name mapping across all 14 module sheets) │
└───────────────────────────────────┬────────────────────────────────────┘
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 2. Automated Drive Backup: createPreMigrationSheetBackup_()            │
│    (Creates Drive copy & writes LAST_PHASE2_BACKUP_FILE_ID property)   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 3. Read-Only Migration Preflight: dryRunPhase2Migration_()             │
│    (Validates zero header mismatches, 0 ambiguous, 0 unresolvable)     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 4. Atomic Execution: migratePhase2MultiTenant_()                       │
│    - Verifies backup evidence & presence of all 6 module handlers      │
│    - Migrates Profile Submissions → Offers → Interview Automation      │
│    - Flushes changes and verifies 0 missing companyId rows             │
│    - Sets PHASE2_MIGRATION_COMPLETE = 'true' in Script Properties      │
└───────────────────────────────────┬────────────────────────────────────┘
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ 5. Post-Migration Verification & Tenant Isolation Validation          │
│    - auditExistingCompanyIds_() returns passed: true                   │
│    - Verify Super Admin multi-company access & Manager/Recruiter RBAC  │
└────────────────────────────────────────────────────────────────────────┘
```

### Exact Script Function Invocations

#### Step 1: Pre-Migration Read-Only Audit
```javascript
// Run in Apps Script Editor:
var audit = auditExistingCompanyIds_();
Logger.log('Audit passed: ' + audit.passed + ', Warnings: ' + JSON.stringify(audit.warnings));
```
- **Pass Criteria:** `audit.readOnly === true`, `audit.warnings.length === 0`, all 14 sheets recognized.

#### Step 2: Automated Sheet Backup
```javascript
// Run in Apps Script Editor:
var backup = createPreMigrationSheetBackup_({ recordInProperties: true });
Logger.log('Backup created: ' + backup.backupFileName + ' (ID: ' + backup.backupFileId + ')');
```
- **Pass Criteria:** Backup spreadsheet copy created in Staging Drive; `LAST_PHASE2_BACKUP_FILE_ID` recorded in Script Properties.

#### Step 3: Phase 2 Dry-Run Preflight
```javascript
// Run in Apps Script Editor:
var preflight = dryRunPhase2Migration_();
Logger.log('Preflight: headerOk=' + !preflight.hasHeaderMismatch + ', unresolvable=' + preflight.totalUnresolvable);
```
- **Pass Criteria:** `hasHeaderMismatch === false`, `totalAmbiguous === 0`, `totalUnresolvable === 0`.

#### Step 4: Execute Idempotent Phase 2 Migration
```javascript
// Run in Apps Script Editor:
var result = migratePhase2MultiTenant_({ confirmBackupCompleted: true });
Logger.log('Migration Complete: ' + result.phase2Complete + ' at ' + result.migratedAt);
```
- **Pass Criteria:** `result.phase2Complete === true`, `result.verification.totalMissingCompanyId === 0`, `PHASE2_MIGRATION_COMPLETE === 'true'`.

#### Step 5: Post-Migration Multi-Tenant Validation
1. Re-run `auditExistingCompanyIds_()`: verify `passed === true` and `totalFindings === 0`.
2. **Super Admin Scope:** Sign in as `superadmin.staging@credence-qa.test`; verify visibility into both `COMP-ALPHA` and `COMP-BETA`.
3. **Manager Scope:** Sign in as `manager.eng@alpha-tech.test`; verify access is strictly limited to `COMP-ALPHA`. Direct fetch of `SUB-BETA-01` must throw `403 FORBIDDEN`.
4. **Cross-Tenant Follow-up Rule Check:** Update `RULE-STAGE-OFFER` as Tenant A Admin; verify Tenant B's rule row remains completely unmodified.

---

## 6. Verified Rollback Procedure

The rollback process leverages the existing in-memory and sheet versioning safeguards built into Google Sheets and Apps Script.

### Rollback Option A: In-Place Version Restore (Preferred — Retains Spreadsheet ID & Webhooks)
1. Open the Staging Google Spreadsheet.
2. Navigate to **File → Version history → See version history**.
3. Select the `pre-phase-c-migration` version captured prior to Step 1.
4. Click **Restore this version**.
5. In Staging Apps Script Editor → **Project Settings → Script Properties**, execute:
   ```javascript
   PropertiesService.getScriptProperties().deleteProperty('PHASE2_MIGRATION_COMPLETE');
   PropertiesService.getScriptProperties().deleteProperty('PHASE2_MIGRATED_AT');
   ```
6. **Verification:** Confirm `isPhase2MigrationComplete_()` returns `false` and non-default tenants receive `403 PHASE2_MIGRATION_PENDING`.

### Rollback Option B: Complete Backup Spreadsheet Swap
1. If sheet corruption or accidental row deletion occurred, retrieve the `LAST_PHASE2_BACKUP_FILE_ID` recorded during Step 2.
2. In Staging Apps Script Editor → **Project Settings → Script Properties**:
   - Update `TRACKER_SHEET_ID` to the backup file ID.
   - Delete `PHASE2_MIGRATION_COMPLETE` and `PHASE2_MIGRATED_AT`.
3. Run `auditExistingCompanyIds_()` to verify baseline integrity.
