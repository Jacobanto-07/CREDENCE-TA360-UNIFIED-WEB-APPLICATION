# Credence TA360 — Independent Job Distribution Apps Script Deployment

This backend is **completely separate** from the existing TA360 Apps Script project.  
Do **not** copy these files into your existing TA360 project and do **not** modify your existing `Code.gs`, `Tracker.gs`, or tracker spreadsheet.

## Files in This Folder
1. `Code.gs` — Web App router (`doGet` health/public read, `doPost` CRUD & public read), input validation, and handlers.
2. `Spreadsheet.gs` — Independent setup & access for `"Credence TA360 - Job Distribution"` (`JOB_DISTRIBUTION_SHEET_ID`).
3. `Auth.gs` — Independent Admin verification via read-only server-to-server call to TA360's existing `tracker.authMe` endpoint.
4. `appsscript.json` — Optional manifest with least-privilege OAuth scopes (`spreadsheets`, `drive`, `script.external_request`).

---

## Step 1: Create a Brand-New Google Apps Script Project
1. Go to [https://script.google.com](https://script.google.com) and click **New project**.
2. Rename the project to **`Credence TA360 - Job Distribution Backend`**.
3. Create three script files and paste the contents from this folder:
   - Replace `Code.gs` with `docs/job-distribution-apps-script/Code.gs`
   - Add **`Spreadsheet.gs`** with `docs/job-distribution-apps-script/Spreadsheet.gs`
   - Add **`Auth.gs`** with `docs/job-distribution-apps-script/Auth.gs`
4. *(Optional)* In **Project Settings**, enable **Show "appsscript.json" manifest file in editor**, then replace it with `docs/job-distribution-apps-script/appsscript.json`.

---

## Step 2: Configure Script Properties
Open **Project Settings → Script Properties** and add:

| Property | Required | Value |
| :--- | :---: | :--- |
| `TA360_AUTH_ENDPOINT` | Yes | Existing TA360 Apps Script Web App URL ending in `/exec` (used read-only to call `tracker.authMe` for Admin verification) |
| `ALLOWED_ADMIN_EMAILS` | No | Comma-separated Admin emails permitted to manage Job Distribution (when omitted, any active TA360 `Admin` is authorized) |
| `JOB_DISTRIBUTION_SHEET_ID` | Auto | Created automatically when you run `setupJobDistributionSpreadsheet()` below (or paste an existing spreadsheet ID manually) |

> `TA360_AUTH_ENDPOINT` must match `https://script.google.com/macros/s/<ID>/exec`. No secrets or passwords are stored in frontend code.

---

## Step 3: Create & Authorize the Separate Spreadsheet
1. In the Apps Script editor, open `Spreadsheet.gs`.
2. Select **`setupJobDistributionSpreadsheet`** in the top toolbar and click **Run**.
3. Approve the Google permissions prompt (**Spreadsheets**, **Drive**, and **External Requests**).
4. Open the **Execution log** to confirm the created/reused spreadsheet name (`Credence TA360 - Job Distribution`), ID, and URL.
   - If a Google Sheet named `"Credence TA360 - Job Distribution"` already exists in Drive, it is reused (no duplicate created).
   - Otherwise, a brand-new file is created with the **`Job_Distribution`** tab (`A1:S1`) and frozen header row.
   - Its ID is automatically saved to **`JOB_DISTRIBUTION_SHEET_ID`**.

---

## Step 4: Deploy as a Separate Web App
1. Click **Deploy → New deployment**.
2. Choose type: **Web app**.
3. Configure:
   - **Description:** `Credence TA360 Job Distribution v1`
   - **Execute as:** `Me` (your account)
   - **Who has access:** `Anyone` *(required so public `/jobs/:slug` pages and CORS browser requests work; Admin actions are strictly protected by `verifyJobDistAdmin_`)*
4. Click **Deploy** and copy the **new** Web App URL ending in `/exec`.
5. Verify it works by opening in your browser:
   ```
   <NEW_WEB_APP_URL>/exec?action=health
   ```
   Expected response:
   ```json
   { "success": true, "service": "Credence TA360 - Job Distribution", "status": "ok" }
   ```

---

## Step 5: Connect the Frontend
Set the new environment variable (separate from `VITE_APPS_SCRIPT_URL`):

- **Cloudflare Workers Dashboard → Settings → Builds → Build variables:**
  ```
  VITE_JOB_DISTRIBUTION_API_URL="<NEW_WEB_APP_URL>/exec"
  ```
- **Local development (`.env`):**
  ```
  VITE_JOB_DISTRIBUTION_API_URL="<NEW_WEB_APP_URL>/exec"
  ```
- Redeploy the frontend (`bun run build`).

> **Strict isolation:** The frontend does **not** fall back to `VITE_APPS_SCRIPT_URL` for Job Distribution. If `VITE_JOB_DISTRIBUTION_API_URL` is unset, the Job Distribution page shows a setup notice while all existing TA360 modules continue working untouched.

---

## API Actions Summary

| Action | Method | Auth | Description |
| :--- | :--- | :--- | :--- |
| `health` | `GET` | Public | Returns service health JSON |
| `job.getPublic` | `GET` / `POST` | Public | Returns a single `Published` job by `slug` or `jobId` (`updatedBy` stripped; Draft/Unpublished return `NOT_FOUND`) |
| `job.list` | `POST` | Admin | Lists all Draft, Published, and Unpublished listings |
| `job.create` | `POST` | Admin | Creates a listing with unique `jobId` & URL-safe `slug` |
| `job.update` | `POST` | Admin | Updates listing fields while preserving `jobId`, `slug`, and `createdAt` |
| `job.setStatus` | `POST` | Admin | Publishes, unpublishes, or returns a listing to Draft |
| `job.delete` | `POST` | Admin | Permanently deletes a listing row from `Credence TA360 - Job Distribution` |
