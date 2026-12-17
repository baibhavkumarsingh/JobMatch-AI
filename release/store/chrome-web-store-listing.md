# Chrome Web Store Listing — JobMatch AI

## 1. Extension Name
JobMatch AI

## 2. Short Description (85 / 132 characters)
Free, local-first career portal scanner and resume matcher for Chrome and Microsoft Edge.

## 3. Detailed Description
JobMatch AI helps job seekers inspect public company career portals, extract accessible job descriptions, and evaluate them against a locally stored resume inside the Chrome Side Panel — with zero paid APIs, zero external AI calls, and zero cloud accounts.

Upload your PDF or DOCX resume once on your device. JobMatch AI parses your document locally using Chrome's Offscreen Document, builds an editable 23-field candidate profile plus a 4-category Skill Evidence Ledger (`Claimed`, `Project Demonstrated`, `Experience Demonstrated`, `Unverified`), and evaluates jobs deterministically without sending your resume to any external service.

When you visit a supported career portal and explicitly start a scan, Chrome prompts for per-origin permission (`optional_host_permissions`) for that portal only. JobMatch AI discovers publicly accessible job openings, keeps Technical Match % strictly separate from independent Eligibility checks, and lets you bookmark roles, compare 2 to 4 jobs side by side, and manually track your application progress across 8 stages.

**Important:** JobMatch AI uses deterministic lexical, taxonomy, and BM25 text matching — not conceptual AI understanding — and does not automatically submit job applications on your behalf.

## 4. Main Features
- **100% Local Resume Intelligence:** Locally parses `.pdf` and `.docx` resumes in Chrome's Offscreen Document and stores a reviewable 23-field profile + Skill Evidence Ledger in IndexedDB (Dexie.js).
- **Evidence-Weighted Deterministic Matching:** Distinguishes skills only listed in a skills section (`0.35`), certifications (`0.55`), project-demonstrated skills (`0.90`), and internship/work experience (`1.00`), alongside project BM25 relevance.
- **6 Independent Eligibility Gates:** Evaluates experience, degree, graduation year, CGPA/percentage, location/work authorization, and employment type separately so high technical scores never hide a failed requirement (`Eligible`, `Needs Review`, `Not Eligible`).
- **Supported ATS & Bounded Generic Discovery:**
  - Verified public board discovery for **Greenhouse**, **Lever**, **SmartRecruiters**, **Ashby**, and standard **Workday (`*.myworkdayjobs.com`)** portals.
  - Bounded public discovery fallback via `robots.txt`, sitemaps, Schema.org `JobPosting` JSON-LD, and on-demand DOM inspection after explicit permission grant.
- **Optional Candidate Preferences & Freshness:** Configure preferred countries, cities, work arrangements, employment types, departments, skills to prioritize/avoid, experience range, and minimum compensation; detects stale evaluations when your profile or preferences change and recalculates offline.
- **Saved Jobs, Comparison & 8-Stage Application Tracker:** Bookmark roles independently of scan history, compare up to 4 jobs side by side, and manually track statuses from `Not Applied` through `Offer` or `Withdrawn` with notes and next-action dates.

## 5. Intended Audience
Students, recent graduates, early-career engineers, and job seekers looking for a private, transparent way to compare public career portal listings against their resume inside Google Chrome.

## 6. Supported Browsers
Google Chrome (Desktop, version 114 or newer, Manifest V3).

## 7. Permissions Justification (Single Purpose & Least Privilege)
- **Single Purpose:** Scan user-selected public company career portals, extract accessible job descriptions, and deterministically match them against a locally stored resume in the Side Panel.
- **`sidePanel`:** Displays the workspace UI alongside open career portal tabs without altering the website itself.
- **`offscreen`:** Runs local PDF (`pdfjs-dist`), DOCX (`mammoth`), XML sitemap, and HTML job-detail parsing safely in a hidden extension document (`DOMParser` / worker context unavailable in MV3 service workers).
- **`storage`:** Stores lightweight extension health timestamps (`chrome.storage.local`); resume profiles, jobs, preferences, and tracking records live locally in IndexedDB.
- **`tabs`:** Reads the active tab's URL only when the user clicks **Detect Active Tab** or starts a scan, and communicates with the on-demand tab script during an active generic scan.
- **`alarms`:** Schedules internal extension background upkeep/recovery where needed under MV3 lifecycle constraints.
- **`scripting`:** Registers and injects the isolated DOM extraction script on demand strictly after the user starts a generic portal scan on an approved origin (no install-time content script injection).
- **`optional_host_permissions` (`https://*/*`, `http://*/*`):** Grants network read access **only** to the specific career portal origin chosen by the user at scan time (never `<all_urls>` at install).

## 8. Privacy Summary
All resume parsing, skill evidence analysis, preference storage, matching, comparison, and application tracking run locally in your browser. JobMatch AI never transmits your resume, contact details, candidate profile, preferences, or notes to third-party servers, analytics services, or external AI APIs. Network requests are sent solely to the public career portal origin you authorize (using `credentials: 'omit'`) to retrieve public job listings and `robots.txt`. You can delete stored data at any time inside the extension or by uninstalling it. See `release/store/privacy-policy.md`.

## 9. Known Limitations
- Matching uses deterministic keyword/alias taxonomy and lexical BM25 scoring, not semantic or LLM reasoning.
- Career portal discovery covers verified public ATS APIs (`Greenhouse`, `Lever`, `SmartRecruiters`, `Ashby`, standard `*.myworkdayjobs.com`) and accessible public HTML/JSON-LD/sitemaps; portals protected by login walls, CAPTCHAs, WAF blocks, or `robots.txt` restrictions are never bypassed and will pause or stop cleanly.
- Some heavily client-rendered or non-standard career websites may yield partial or incomplete descriptions, which are surfaced transparently as `Insufficient Data` or `Needs Review`.
- Scanned image-only PDFs without embedded selectable text cannot be parsed without OCR.
- Does not submit applications automatically; users review and apply manually via original posting links.
- Branded Chrome Web Store interactive verification against live desktop Chrome is pending final manual sign-off (`0.9.0-rc.1`).

## 10. Support Instructions
To report issues, share reproduction steps (career portal domain, extension version shown on `chrome://extensions`, and any status message shown in the Health Check or Scan History view) via the project's support contact channel configured on the Chrome Web Store developer dashboard. Avoid attaching personal resume files when reporting bugs.

## 11. Version & Release Notes
- **Package Version (`manifest.json`):** `0.9.0` (`version_name: 0.9.0-rc.1`)
- **Release Notes (`0.9.0-rc.1`):**
  - Initial Chrome Web Store release candidate packaging Phases 1–8.1.
  - Includes local PDF/DOCX parsing, 23-field profile + Skill Evidence Ledger, deterministic matching + 6 eligibility gates, ATS & bounded generic portal scanning, preferences & stale evaluation recalculation, saved jobs, 2–4 job comparison, 8-stage application tracking, strict internal runtime sender guards, and protocol sanitization.
