# Privacy Policy — JobMatch AI

**Version covered:** `0.9.0` (`0.9.0-rc.1`)  
**Last updated:** December 17, 2026  

> **Publication Notice:** This Privacy Policy draft is stored locally in `release/store/privacy-policy.md` for your review. Both the Google Chrome Web Store and Microsoft Edge Add-ons require a publicly reachable HTTPS Privacy Policy URL on the store dashboard when submitting an extension that processes personal user files or browsing-adjacent data. This document has **not** been published online yet.

---

## 1. Overview
JobMatch AI is a local-first Chrome and Microsoft Edge browser extension that parses a user's resume on-device, inspects publicly accessible job listings on company career portals explicitly chosen by the user, and evaluates resume-to-job alignment deterministically inside the browser.

JobMatch AI operates with **no developer-operated backend servers, no cloud databases, no analytics/telemetry services, no advertising SDKs, and no external AI APIs**.

---

## 2. Information Processed Locally by JobMatch AI

When you actively use JobMatch AI features, the extension processes the following data **exclusively on your device**:

1. **Uploaded Resume Documents (`.pdf`, `.docx`):**
   - Parsed locally in your browser's Offscreen Document using bundled `pdfjs-dist` and `mammoth`.
   - Raw binary uploads are temporarily staged in local IndexedDB (`stagingUploads`) strictly to pass bytes safely between the Side Panel and Offscreen Document, deleted immediately in `finally` upon parse completion, and automatically purged after 15 minutes if an interruption leaves any orphaned staging record.
2. **Extracted Candidate Profile & Skill Evidence Ledger:**
   - 23 structured profile fields (identity/contact information if present in your resume, education, projects, experience, skills, certifications, achievements) plus supporting excerpts from your resume, editable directly by you.
3. **Optional Candidate Preferences:**
   - Preferred countries, cities/regions, work arrangements, employment types, departments, prioritized/avoided technical skills, experience bounds, and optional compensation threshold.
4. **Discovered Job Data, Match Evaluations, Bookmarks & Application Records:**
   - Public job listing metadata extracted from scanned career portals, local match/eligibility explanations, bookmarked jobs, scan session logs, and manual application tracking fields (status, dates, external application URL, personal notes).
5. **Lightweight Extension Health Metadata:**
   - Service-worker startup and offscreen-ready timestamps stored locally via Chrome/Edge `storage.local`.

---

## 3. Why Data Is Processed and Where It Is Stored
- **Purpose:** Exclusively to extract structured candidate qualifications from your chosen resume file, compare them deterministically against publicly fetched job descriptions, and let you organize your personal job search.
- **Storage Location:** All candidate profiles, skill evidence ledgers, preferences, discovered jobs, evaluations, saved bookmarks, scan history, and application tracking records are stored locally inside your browser's **IndexedDB** (`jobmatch-ai-local-db`) via Dexie.js, with health-check lifecycle timestamps stored in `browser.storage.local`.

---

## 4. Network Behavior & Distinction Between Local vs. External Requests

### A. Information **Never** Transmitted Externally
JobMatch AI **never** uploads, transmits, logs, or shares:
- Uploaded PDF or DOCX resume files
- Extracted candidate profiles, names, emails, CGPA, projects, or Skill Evidence Ledgers
- Candidate preferences
- Match scores, eligibility evaluations, saved job bookmarks, or personal application notes

### B. External Website Requests Needed for Public Job Discovery
External HTTPS/HTTP requests are initiated **only** when you explicitly click **Start Scan** or **Resume Scan** for a selected company career portal and **only** after your browser grants per-origin optional host permission:
- Requests fetch publicly accessible career board feeds (`Greenhouse`, `Lever`, `SmartRecruiters`, `Ashby`, standard `*.myworkdayjobs.com`), `robots.txt`, public sitemaps, and public job-detail pages on that portal.
- All automated crawler `fetch` calls use `credentials: 'omit'`, meaning your browser cookies, login sessions, and HTTP authentication credentials for those sites are **not** attached.
- Content script DOM extraction (when used for generic career portals) only reads public job listings from the active portal DOM and sends sanitized listing links back inside the extension; it has zero access to your resume, profile, or preferences.

### C. Developer Collection & Telemetry
JobMatch AI's developer collects **zero** user data, usage analytics, crash reports, IP addresses, or telemetry. No data is sold, rented, or transferred to third parties.

---

## 5. Browser Permissions Requested
- `sidePanel`, `offscreen`, `storage`, `alarms`: Core extension UI rendering, sandboxed local document parsing, health metadata persistence, and MV3 lifecycle handling.
- `tabs`: Reads the active tab's URL only on explicit user click (**Detect Active Tab** / **Start Scan**) to detect supported career boards and message the on-demand page reader during a generic scan.
- `scripting`: Injects an isolated DOM reader on demand strictly when scanning an approved generic career portal origin.
- `optional_host_permissions` (`https://*/*`, `http://*/*`): Prompts at scan time solely for the active career portal's origin (`https://<portal-host>/*`)—never `<all_urls>` at installation.

---

## 6. Third-Party Career Websites
When JobMatch AI fetches public job listings from a company career portal (such as Greenhouse, Lever, SmartRecruiters, Ashby, Workday, or a company website), or when you click an **Open Original Link** anchor to open a job posting in your browser tab, that third-party website's own privacy policy and server logs (e.g., standard HTTP IP/user-agent access logs) apply to those public page requests.

---

## 7. Data Retention & How to Delete Your Data
Your local data stays in your browser until you delete it:
- **Delete Profile & Resume Data:** Click **Delete Profile** in the Resume Dashboard to delete your candidate profile, document metadata, extraction metadata, Skill Evidence Ledger, and any remaining temporary staged uploads.
- **Clear Preferences:** Click **Clear Preferences** in the Preferences view.
- **Delete Scan History Logs:** Use **Remove Scan Record** inside the Scan History view.
- **Complete Removal:** Uninstalling JobMatch AI from Chrome (`chrome://extensions`) or Microsoft Edge (`edge://extensions`) permanently removes the extension and clears its local `IndexedDB` and `browser.storage.local` data, or you can clear site/extension data via browser settings.

---

## 8. Contact
Provide your public support email or repository issue tracker URL here before hosting this policy on a public HTTPS URL for Chrome Web Store and Microsoft Edge Add-ons submission.
