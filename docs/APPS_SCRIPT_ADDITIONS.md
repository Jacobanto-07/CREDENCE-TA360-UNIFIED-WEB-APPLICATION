# Additive Google Apps Script Changes & Deployment Guide

This standalone web registration portal uses your existing Google Apps Script Web App (`doPost` / `doGet`), Google Sheets, and Google Drive backend without creating a new database or changing your Android candidate data structure.

---

## 1. Required Additive Google Apps Script Changes

Keep all existing Android `doGet` / `doPost` handlers, Sheet columns, and Drive folder logic untouched. Add **only** the following additive branches if they are not already present in your script:

### A. Additive `doGet(e)` Company-Details JSON Branch

Update or add your `handleGetCompanyDetails_` function in `Code.gs` to return `interviewDateTime` and `companyWebsite` (ensuring missing values return empty strings or `null`):

```javascript
function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  var companyId = (e && e.parameter && e.parameter.companyId) || '';

  if (action === 'companyDetails') {
    return handleGetCompanyDetails_(companyId);
  }

  // ...existing Android doGet logic remains unchanged...
}

function handleGetCompanyDetails_(companyId) {
  if (!companyId) {
    return jsonResponse_({
      success: false,
      code: 'MISSING_COMPANY_ID',
      message: 'companyId query parameter is required.'
    });
  }

  // Look up companyId in your existing Companies/Settings sheet or JSON registry
  var company = findCompanyById_(companyId);
  if (!company) {
    return jsonResponse_({
      success: false,
      code: 'COMPANY_NOT_FOUND',
      message: 'Company not found for the provided companyId.'
    });
  }

  // Retrieve logo, interview schedule, and website with safe fallbacks to empty strings / null
  var logoDataUri = (typeof loadCompanyLogoDataUri_ === 'function' ? loadCompanyLogoDataUri_(company) : null) || company.logoDataUri || company.logoUrl || null;
  var interviewDateTime = company.interviewDateTime || company.interview_date_time || company.interviewSchedule || company.interview || '';
  var companyWebsite = company.companyWebsite || company.website || company.websiteUrl || '';

  return jsonResponse_({
    success: true,
    companyId: companyId,
    companyName: company.companyName || company.name || '',
    recruiterName: company.recruiterName || company.recruiter_name || '',
    recruiterRole: company.recruiterRole || company.recruiter_role || '',
    logoDataUri: logoDataUri,
    interviewDateTime: interviewDateTime,
    companyWebsite: companyWebsite
  });
}

function jsonResponse_(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
```

### B. Updating Company Save / Update Logic (`doPost` / Company Settings)

If your Android app allows recruiters to update company settings or save company profiles to your Google Sheet / storage, ensure your save/update handler reads and writes `interviewDateTime` and `companyWebsite`:

```javascript
// Example helper when saving/updating company profile from Android or admin panel:
function saveOrUpdateCompanyProfile_(data) {
  var companyId = data.companyId;
  var companyName = data.companyName;
  var recruiterName = data.recruiterName || '';
  var recruiterRole = data.recruiterRole || '';
  var interviewDateTime = data.interviewDateTime || data.interview_date_time || '';
  var companyWebsite = data.companyWebsite || data.website || '';

  // Store these fields in your existing Google Sheet columns or Credence_TA360_Companies table/json
  // ... existing storage logic ...
}
```

---

## 2. Matching Your Existing Android Field Keys

The candidate registration fields (9 profile fields + mandatory resume upload) and validation rules are isolated in `src/config/registrationSchema.ts`. Review `REGISTRATION_FIELDS` and verify that each `payloadKey` matches your existing Google Apps Script `doPost(e)` handler and Sheet columns.

---

## 3. Cloudflare Workers Deployment & Versioning

1. In the Google Apps Script editor, click **Deploy > Manage deployments > Edit (pencil icon) > Version: New version > Deploy** so the live `/exec` endpoint serves the updated `companyDetails` response.
2. In **Cloudflare Workers Dashboard -> Settings -> Builds -> Build variables**, ensure `VITE_APPS_SCRIPT_URL` and `VITE_COMPANY_DETAILS_URL` point to your `/exec` deployment URL.
3. Share candidate registration links using `?companyId=<COMPANY_ID>&interview=...&website=...` or configured directly in your backend.
*(Note: `netlify.toml` is a legacy config slated for removal after confirming no active Netlify site remains; see `docs/PHASE0_BASELINE_AUDIT.md`.)*
