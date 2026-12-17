# Microsoft Edge Add-ons Listing — JobMatch AI

## 1. Extension Name
JobMatch AI

## 2. Short Description (85 characters)
Free, local-first career portal scanner and resume matcher for Chrome and Microsoft Edge.

## 3. Detailed Description
JobMatch AI helps job seekers inspect public company career portals, extract accessible job openings, and compare job descriptions against a locally uploaded resume right inside Microsoft Edge's Side Panel — with zero subscriptions, zero paid APIs, zero cloud databases, and zero telemetry.

Upload a PDF or DOCX resume once on your device. JobMatch AI extracts text locally inside a sandboxed extension Offscreen Document, populates an editable 23-field candidate profile and a 4-tier Skill Evidence Ledger (`Claimed`, `Project Demonstrated`, `Experience Demonstrated`, `Unverified`), and evaluates jobs deterministically offline.

When you open a public company career page and click **Start Scan**, Microsoft Edge requests per-origin access permission (`optional_host_permissions`) for that portal only. JobMatch AI enumerates accessible listings, keeps Technical Match % visibly separate from independent Eligibility evaluations, and lets you bookmark roles, compare 2 to 4 jobs side by side, and manage your own 8-stage application tracker.

**Honesty & Scope Notice:** JobMatch AI relies on deterministic lexical, taxonomy, and BM25 text matching — not generative AI — and never submits job applications automatically.

## 4. Main Features
- **Local PDF & DOCX Resume Parsing:** Parses resumes completely on-device without uploading documents anywhere.
- **Evidence-Weighted Matching + Project Attribution:** Distinguishes unverified/listed skills from skills backed by projects (`0.90`) or internships/jobs (`1.00`), showing exact resume excerpts behind every match.
- **6 Independent Eligibility Gates:** Checks experience, degree, graduation year, CGPA/percentage, location/work authorization, and employment type separately from technical match scores.
- **Public ATS Adapters & Generic Portal Discovery:** Supports Greenhouse, Lever, SmartRecruiters, Ashby, standard `*.myworkdayjobs.com` tenants, plus bounded `robots.txt`, sitemap, JSON-LD `JobPosting`, and on-demand DOM listing discovery.
- **Candidate Preferences & Local Recalculation:** Configure optional work arrangement, country, skill priority/avoidance, experience range, and compensation filters; flags outdated evaluations after profile/preference edits and recalculates offline.
- **Saved Jobs, Comparison & Application Lifecycle:** Save roles independently of scans, compare up to 4 postings side by side, and track applications across 8 manual stages (`Not Applied` through `Withdrawn`) with notes and next-action dates.

## 5. Intended Audience
Students, recent graduates, entry-level developers, and active job seekers using Microsoft Edge who want private, explainable resume-to-job comparison directly on company career pages.

## 6. Supported Browsers
Microsoft Edge (Desktop, Chromium-based version 114 or newer, Manifest V3).

## 7. Permissions Justification
- **`sidePanel`:** Renders the JobMatch AI workspace inside Microsoft Edge's Side Panel alongside browsed career pages.
- **`offscreen`:** Runs local PDF (`pdfjs-dist`), DOCX (`mammoth`), XML sitemap, and HTML job-detail parsing safely in an internal offscreen document.
- **`storage`:** Stores extension health/startup timestamps in `browser.storage.local`; structured resumes, jobs, and tracking records reside in IndexedDB.
- **`tabs`:** Reads the active tab URL only on explicit user action (**Detect Active Tab** / **Start Scan**) to check portal compatibility and message the on-demand tab script during generic scans.
- **`alarms`:** Supports MV3 service-worker upkeep tasks where needed.
- **`scripting`:** Injects the isolated page-reading script on demand strictly after the user starts a generic scan for an approved portal origin.
- **`optional_host_permissions` (`https://*/*`, `http://*/*`):** Requests permission at runtime **only** for the specific career portal origin being scanned; broad install-time access (`<all_urls>`) is not used.

## 8. Privacy Summary
Your resume, extracted profile, preferences, match results, bookmarks, and application notes never leave your browser. No data is collected by JobMatch AI, no analytics or cloud sync are used, and external requests use `credentials: 'omit'` solely against public career portals you choose to scan. Full details appear in `release/store/privacy-policy.md`.

## 9. Known Limitations
- Matching is deterministic (lexical, alias taxonomy, and BM25), not semantic AI comprehension.
- Discovery is limited to accessible public job feeds and pages; portals with login walls, CAPTCHAs, WAF blocks, or restrictive `robots.txt` rules are respected and not bypassed.
- Non-standard or client-heavy pages may return incomplete job details (`Insufficient Data` / `Needs Review`).
- Image-only scanned PDFs without embedded selectable text are detected and flagged cleanly rather than guessed.
- Manual testing on live branded Microsoft Edge Add-ons/desktop UI is pending final interactive sign-off (`0.9.0-rc.1`).

## 10. Support Instructions
Use the Support URL configured in Microsoft Partner Center and include the extension version from `edge://extensions`, browser version, target career website domain, and visible error status—without including personal resume documents.

## 11. Version & Release Notes
- **Package Version (`manifest.json`):** `0.9.0` (`version_name: 0.9.0-rc.1`, `"author": "JobMatch AI"`)
- **Release Notes (`0.9.0-rc.1`):**
  - Initial Microsoft Edge Add-ons release candidate built for Edge MV3 (`edge-mv3`).
  - Delivers full local resume parsing, deterministic matching & eligibility evaluation, ATS & generic discovery, preferences/recalculation, saved jobs, comparison, 8-stage application tracking, and hardened sender/URL security.
