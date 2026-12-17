# JobMatch AI

**JobMatch AI** is a free, local-first, privacy-preserving Manifest V3 browser extension for **Google Chrome** and **Microsoft Edge**. It parses resumes locally, stores structured candidate profiles on-device, and will scan accessible company career portals and rank matching opportunities without paid APIs, subscriptions, cloud databases, or external servers.

> **Current Milestone: Phase 2 — Local Resume Parsing & Profile Storage**
> Phase 2 builds on the verified Phase 1 MV3 foundation to add local PDF/DOCX resume parsing inside the Offscreen Document, a 23-field provenance-aware Candidate Profile, a 4-category Skill Evidence Ledger, Dexie.js schema v2 migration, and an editable Resume Dashboard UI. Job crawling, JD extraction, job matching, and scoring are deferred to Phases 3–5.

---

## Technology Stack

- **WXT (`wxt` + `@wxt-dev/module-react`)** — Manifest V3 extension framework and multi-browser build pipeline (Chrome & Edge) powered by Vite.
- **React (`react`, `react-dom`)** — Side Panel user interface.
- **TypeScript (`typescript`)** — Strict static type checking across UI, background, offscreen, and storage layers.
- **Dexie.js (`dexie`)** — IndexedDB wrapper (schema **v2**) for local profile, document metadata, and skill evidence persistence.
- **PDF.js (`pdfjs-dist`)** — Local PDF text & coordinate extraction with a locally bundled Web Worker (no CDN).
- **Mammoth.js (`mammoth`)** — Local `.docx` OOXML extraction converted to text via detached `DOMParser` (never rendered as raw HTML).
- **Vitest + `happy-dom` + `fake-indexeddb` + `@testing-library/react`** — Unit, migration, failure-mode, and UI component testing.
- **Playwright (`playwright-core`)** — Automated Chromium MV3 runtime verification on `.output/chrome-mv3` and `.output/edge-mv3`.

---

## Phase 2 Architecture & Local Privacy Guarantees

### 4-Context Data Flow (Zero External Uploads)

```text
Side Panel UI (React)
  ├─ 1. Validates file extension, MIME, size (<= 10 MB)
  ├─ 2. Stages raw ArrayBuffer once in IndexedDB (`stagingUploads`)
  ├─ 3. Sends ENSURE_OFFSCREEN ──► Background Service Worker (never sees file bytes)
  └─ 4. Sends PARSE_RESUME (stagingId + metadata) ──► Offscreen Document
                                                       ├─ Reads & deletes staged bytes immediately
                                                       ├─ Parses PDF (`pdfjs-dist`) or DOCX (`mammoth`)
                                                       └─ Returns 23-field draft + Skill Evidence Ledger
  ├─ 5. User reviews, edits, verifies, or discards draft
  └─ 6. Saves confirmed profile atomically to IndexedDB (`jobmatch-ai-local-db`, schema v2)
```

### Privacy & Security Protections
- **100% Local Processing:** Resume files and extracted text never leave the browser extension origin and are never sent to external APIs, analytics, or websites.
- **Service Worker & Content Script Isolation:** Document parsing runs exclusively inside the **Offscreen Document**; the Background Service Worker never receives resume bytes, and no content scripts exist in Phase 2.
- **No Raw HTML Injection:** Mammoth's intermediate HTML is traversed offline inside a detached `DOMParser` tree in the Offscreen Document; React renders plain text only (`dangerouslySetInnerHTML` is never used).
- **Defense-in-Depth Validation:** Validates `.pdf`/`.docx` extension, MIME type, 10 MB limit, and header magic bytes (`%PDF-` for PDF; `PK\x03\x04` ZIP header for DOCX).
- **Safe Deletion:** **Delete Profile** clears candidate profile, resume metadata, extraction metadata, skill evidence, and any staged uploads while preserving Phase 1 `systemMetadata`.

---

## Supported File Types & Parsing Approach

| Format | Library | How It Works | Limitations |
| :--- | :--- | :--- | :--- |
| **PDF (`.pdf`)** | `pdfjs-dist` (local `pdf.worker.mjs`) | Extracts positioned text items across all pages, reconstructs lines by Y-coordinate, detects simple two-column vertical gutters, and preserves 1-based page numbers. | **Scanned / image-only PDFs** have no extractable text (OCR is not included in Phase 2; JobMatch AI flags them clearly with a warning). Highly complex multi-column or graphical layouts may need manual edits in the review form. |
| **Word (`.docx`)** | `mammoth` | Reads `ArrayBuffer` locally, preserves headings (`H1–H6`), paragraphs, lists, and table rows via detached `DOMParser`. | Legacy binary `.doc` files are rejected. Embedded images/charts are not OCR'd. |

---

## Candidate Profile Schema (23 Top-Level Fields)

Defined in `src/core/types/resume.ts` (`CandidateProfileFields`). Every field stores `{ status: 'found' | 'unknown', value, provenance: { excerpt, pageNumber, location, confidence, reviewStatus } }`. Missing values remain **`unknown`** (`null`) rather than guessed.

1. `name` — Candidate full name
2. `country` — Country (only when explicitly supported)
3. `graduationYear` — Expected or completed graduation year
4. `degree` — Degree title (e.g., `B.Tech`, `M.S.`)
5. `branchOrSpecialization` — Academic major/branch
6. `university` — Institution/university name
7. `cgpaOrPercentage` — Numeric score & scale (`cgpa10`, `cgpa4`, `percentage`)
8. `totalProfessionalExperience` — Full-time duration (`excludesInternships: true`)
9. `fresherOrExperiencedStatus` — `'fresher'` | `'experienced'` | `unknown`
10. `programmingLanguages`
11. `frameworks`
12. `libraries`
13. `databases`
14. `developmentTools`
15. `cloudTechnologies`
16. `technicalSkills`
17. `projects` — Project titles
18. `projectDescriptions` — Project descriptions with page/excerpt provenance
19. `projectTechnologies` — Technologies identified per project
20. `internshipExperience` — Internship roles (tracked separately from full-time duration)
21. `professionalExperience` — Full-time work roles
22. `certifications`
23. `achievements`

---

## Skill Evidence Ledger

Every extracted skill is classified into one of four explicit categories (`src/core/types/resume.ts`):

1. **`claimed`** — Listed in a Skills section without concrete project or work evidence.
2. **`projectDemonstrated`** — Supported by an actual project description or implementation (with project name and supporting excerpt).
3. **`experienceDemonstrated`** — Supported by internship or professional experience descriptions.
4. **`unverified`** — Hedged/ambiguous mentions (e.g., *"Familiar with..."*, *"Exposure to..."*) or insufficiently supported mentions requiring manual review.

Users can reclassify any skill or click **Verify** in the Side Panel; manual changes persist in IndexedDB.

---

## Database Version 2 Migration (`src/storage/schema.ts`, `src/storage/database.ts`)

- Preserves `version(1)` (`systemMetadata`) verbatim and upgrades cleanly to `version(2)` (`DATABASE_VERSION = 2`), adding:
  - `candidateProfiles` (`&id, documentId, updatedAt, schemaVersion`)
  - `resumeDocuments` (`&id, uploadedAt, fileType`)
  - `skillEvidence` (`&id, profileId, category, normalizedSkill, verificationStatus`)
  - `extractionMetadata` (`&id, profileId, documentId, extractedAt`)
  - `stagingUploads` (`&id, createdAt`) — transient binary transfer buffer deleted immediately after parsing.
- Records `schema_v2_migrated_at` in `systemMetadata` without deleting or overwriting existing Phase 1 records.

---

## How to Upload and Review a Resume

1. Build and load the extension in Chrome or Edge (commands below), then open the **JobMatch AI** Side Panel.
2. Drag & drop a `.pdf` or `.docx` file onto **Resume Upload (Local Only)** or click **Choose PDF / DOCX**.
3. Wait for local Offscreen parsing to complete.
4. Review all extracted fields, check `Unknown` indicators and supporting excerpts, edit any inaccurate fields, and verify/reclassify entries in the **Skill Evidence Ledger**.
5. Click **Confirm & Save Profile** to persist locally in IndexedDB. Use **Delete Profile** at any time to wipe your resume profile locally.

---

## Windows 10/11 Setup, Build & Test Commands (PowerShell)

> **PowerShell Tip:** Always use **`npm.cmd`** and **`npx.cmd`** in Windows PowerShell to avoid `npm.ps1` execution policy blocks.

```powershell
# Install dependencies
npm.cmd install

# TypeScript strict check
npm.cmd run typecheck

# Run all Phase 1 & Phase 2 Vitest tests (PDF, DOCX, Extractor, Ledger, Dexie v2, UI)
npm.cmd test

# Build for Google Chrome (.output\chrome-mv3) and Microsoft Edge (.output\edge-mv3)
npm.cmd run build
npm.cmd run build:edge

# Run Chromium MV3 E2E verification on both builds
npm.cmd run test:e2e

# Development hot-reload
npm.cmd run dev        # Chrome
npm.cmd run dev:edge   # Edge
```

### Load Unpacked in Developer Mode
- **Google Chrome:** `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `.output\chrome-mv3`.
- **Microsoft Edge:** `edge://extensions` → enable **Developer mode** → **Load unpacked** → select `.output\edge-mv3`.

---

## Next Phase (Phase 3)
Phase 3 will implement the **Deterministic Job Matching & Scoring Engine** (local skill taxonomy normalization, evidence-weighted technical match calculation, project citation linking, and independent 6-gate eligibility evaluation)—still without external AI APIs or portal crawling.

---

## Phase 5: Generic Career Portal DOM Discovery & Job Description Extraction

Phase 5 extends JobMatch AI beyond supported structured ATS boards (`Greenhouse`, `Lever`, `SmartRecruiters`, `Ashby`, `*.myworkdayjobs.com`) to inspect any accessible public career portal after explicit user initiation and per-origin permission grant:

- **Evidence-first Discovery Chain**:
  1. `robots.txt` check & `Sitemap:` extraction (`src/core/crawler/generic/sitemap-parser.ts`).
  2. Schema.org `JobPosting` JSON-LD extraction supporting single objects, arrays, `@graph`, and relative URLs (`src/core/crawler/generic/jsonld-parser.ts`).
  3. On-demand isolated content-script DOM listing discovery (`entrypoints/content.ts`, `src/core/crawler/dom/dom-job-discovery.ts`) registered with `registration: 'runtime'`, `noScriptStartedPostMessage: true`, injected via `chrome.scripting` only on user scan start for the active portal origin.
  4. Bounded pagination (`rel="next"`, numbered pagination, Next/Prev links, safe Load More clicking, bounded infinite scroll with no-growth stop streaks) (`src/core/crawler/dom/pagination-driver.ts`).
- **26-Field Extraction & Offscreen Document Delegation**:
  - Because MV3 Service Workers lack `DOMParser`, XML sitemaps (`PARSE_SITEMAP_XML`), paginated listing HTML (`PARSE_LISTING_HTML`), and detail-page HTML (`EXTRACT_JOB_DETAIL_HTML`) delegate safely to `entrypoints/offscreen/main.ts` (`src/core/offscreen/handler.ts`).
  - `src/core/crawler/generic/jd-extractor.ts` sanitizes untrusted HTML (never rendering scraped HTML in React) and extracts 26 typed fields with provenance, confidence, and `explicit` / `needsReview` flags without inferring experience from titles or skills from company boilerplate.
- **Phase 3 Matching & Dexie Schema v4**:
  - Extracted details feed cleanly into `evaluateJobMatchWithContext` without modifying Phase 3 scoring formulas or eligibility gates.
  - Dexie schema v4 preserves all Phase 1–4 data, adds `discoveryMethod` indexing on `scanSessions`, deduplicates by `canonicalUrl`, and never overwrites a previously `complete` description with an empty/partial stub.

---

## Phase 6: Ranked Job Results, Saved Jobs, Comparison & Application Tracking

Phase 6 delivers the complete, reactive local workspace inside the Chrome and Edge Side Panel (`entrypoints/sidepanel/App.tsx`):

- **Live Overview Dashboard (`src/components/dashboard/MainDashboardSummary.tsx`)**:
  - Displays real IndexedDB KPIs: Total Discovered Jobs, Strong Matches, Potential Matches, Eligibility Review, Not Eligible, Insufficient Data, Saved Jobs, Applications in Progress, and Last Scan status/timestamp.
  - Subscribes to local storage mutations (`src/storage/data-events.ts`) so KPIs and rankings refresh immediately when scans finish, bookmarks change, application statuses update, or the candidate profile is edited/saved/deleted.
- **Ranked Job Results & Multi-Facet Filters (`src/components/dashboard/JobResultsDashboard.tsx`, `src/core/matching/job-evaluation-service.ts`, `src/core/results/results-filter.ts`)**:
  - Evaluates both Phase 4 ATS and Phase 5 generic discovered jobs through the single Phase 3 engine (`evaluateJobMatchWithContext` + `rankJobEvaluations`).
  - Groups results into **Strong Matches**, **Potential Opportunities**, **Not Eligible or Poor Matches**, and **Insufficient Data**, keeping technical score and eligibility status visibly separate and surfacing matched/missing skills, relevant resume projects with excerpts, and original `http(s)` application links.
  - Filters across role/company/skill search, country, employment type, work arrangement, experience range, eligibility status, minimum match %, and past scan session.
- **Saved Jobs, Application Tracking & Side-by-Side Comparison (`src/storage/saved-jobs-repository.ts`, `src/components/dashboard/SavedJobsSection.tsx`, `src/components/dashboard/JobComparisonSection.tsx`)**:
  - Dexie schema v5 (`DATABASE_VERSION = 5`) adds the `savedJobs` store while preserving all Phase 1–5 records.
  - Supports bookmarking, tracking application status (`saved`, `applied`, `interviewing`, `offer`, `rejected`, `withdrawn`), persisting personal notes, revisiting previous scans, and comparing 2–4 selected jobs side by side (`buildComparisonMatrix`).

---

## Phase 7: Matching Quality, Explainability & Personalization

- **Candidate Preferences & Preference Alignment (`src/core/matching/preferences/preference-matching.ts`, `src/storage/preferences-repository.ts`, `src/components/dashboard/PreferencesSection.tsx`)**:
  - Supports optional preferred countries, cities/regions, work arrangements, employment types, departments, preferred skills, avoided skills, experience range, and compensation minimum.
  - Evaluated transparently and independently from Technical Match % and mandatory Eligibility; unknown job fields stay `unknown` and are never counted as matches or mismatches.
- **Improved Explanations & Conservative Extraction (`src/core/matching/scoring/match-explanation.ts`, `src/core/matching/extraction/requirement-classifier.ts`, `src/core/crawler/generic/jd-extractor.ts`)**:
  - Distinguishes `Exact Match`, `Taxonomy Alias`, conservative one-way `Parent Inference` (e.g., `PostgreSQL`/`SQLite` -> `SQL`, never inferring `Database Administration` or reverse directions), `Unverified Claim`, and `Missing Skill`, plus explicit lexical + BM25 formula summaries.
  - Excludes benefits/EEO/culture/marketing sections from requirement extraction, extracts explicit employment types carefully, and routes ambiguous clauses (`or equivalent practical experience`, `recent graduate`) to `needs_review`.
- **Dexie v7 Stale Evaluation Freshness (`src/storage/evaluations-repository.ts`)**:
  - Stores profile/preference-revisioned evaluations in `jobEvaluations` (`DATABASE_VERSION = 7`), detects & marks stale evaluations whenever the candidate profile or preferences change without silently showing stale results as current, and recalculates locally with zero network requests while preserving `savedJobs`, `applicationRecords`, and original `discoveredJobs` discovery metadata.

---

## Phase 8 & 8.1: Production Hardening, Security, Privacy, Accessibility & Release Readiness

- **Runtime Messaging Trust Model (`src/core/messaging/validator.ts`, `entrypoints/background.ts`, `entrypoints/offscreen/main.ts`, `entrypoints/content.ts`)**:
  - **No External or Webpage Channels:** Neither `browser.runtime.onMessageExternal` nor `window.addEventListener('message', ...)` is registered; `content.ts` sets `noScriptStartedPostMessage: true` and runs only via on-demand `chrome.scripting` registration.
  - **Sender Context Enforcement:** Because injected content scripts share our extension ID (`sender.id`), sender ID alone is insufficient. `entrypoints/background.ts` and `entrypoints/offscreen/main.ts` enforce `isTrustedInternalExtensionSender(sender, browser.runtime?.id)` (requiring matching extension ID/origin and allowing `sender.tab` only if the tab URL uses our extension origin, such as `chrome-extension://<id>/sidepanel.html`), rejecting all web-page content scripts.
  - **Stricter Non-Tab Context Enforcement:** `entrypoints/content.ts` and `OFFSCREEN_READY` in `entrypoints/background.ts` enforce `isTrustedNonTabExtensionSender(sender, browser.runtime?.id)`, rejecting any sender that has `sender.tab !== undefined`.
  - **Strict Schema & Size Bounds:** `isExtensionMessage` bounds string lengths (`2_048` chars for IDs/URLs, `512` chars for filenames), resume byte limits (`10 MB`), and offscreen XML/HTML strings (`5_000_000` chars), returning explicit `INVALID_MESSAGE` errors for malformed or oversized payloads.

---

## Phase 9: Production Packaging, Versioning & Store Preparation

- **Semantic Versioning & Compatibility (`package.json`, `wxt.config.ts`):**
  - Current Release Candidate version is **`0.9.0`** (`version_name: '0.9.0-rc.1'`) across both Chrome MV3 and Edge MV3 builds.
  - Because Chrome Web Store and Microsoft Edge Add-ons require `manifest.json` `version` to use 1–4 dot-separated integers, pre-1.0 / prerelease labels use `version_name` (`0.9.0-rc.1`) while keeping `version` strictly numeric (`0.9.0`). Dexie schema versioning (`DATABASE_VERSION = 7`, `PROFILE_SCHEMA_VERSION`) is independent of extension version numbers, so upgrades preserve all local data cleanly.
  - **Future increment policy (`MAJOR.MINOR.PATCH`):**
    - `PATCH` (`0.9.1` / `1.0.1`): Bug fixes, security patches, taxonomy refinements without breaking storage.
    - `MINOR` (`1.1.0`): Backward-compatible features, new verified ATS adapters, UI views.
    - `MAJOR` (`1.0.0` initial GA promotion after manual Chrome & Edge verification passes; `2.0.0` only for breaking changes).
- **Reproducible Packaging & Verification (`scripts/package-release.py`, `scripts/verify-release.mjs`):**
  - Chrome package: `release/chrome/jobmatch-ai-chrome.zip` (packaged strictly from `.output/chrome-mv3`).
  - Edge package: `release/edge/jobmatch-ai-edge.zip` (packaged strictly from `.output/edge-mv3`).
  - Integrity manifest: `release/release-manifest.json` (SHA-256, byte counts, manifest constraints).
  - Run `npm.cmd run verify:release` to extract both ZIPs cleanly, audit zero dev/source/test artifacts, verify MV3 manifests and zero `<all_urls>`, and boot both extracted bundles in Chromium.
- **Store Listings, Privacy & User Docs (`release/`):**
  - Listings: `release/store/chrome-web-store-listing.md`, `release/store/edge-addons-listing.md`
  - Privacy Policy & Disclosures: `release/store/privacy-policy.md`, `release/store/store-privacy-disclosures.md` (drafted locally; host at a public HTTPS URL prior to store submission)
  - Store Screenshots & Graphics Guide: `release/store/screenshots/`, `release/store/graphics/`, `release/store/store-graphics-guide.md`
  - Installation & User Guide: `release/docs/INSTALLATION_AND_USER_GUIDE.md`

- **Protocol & Input Hardening (`src/core/utils/url-safety.ts`, `src/core/crawler/normalization/normalize-job.ts`, `src/core/resume/file-validator.ts`)**:
  - External links are validated through `sanitizeExternalHttpUrl` (strictly `http:`/`https:`, rejecting `javascript:`, `data:`, `vbscript:`, and `file:` URLs at both normalization and UI link rendering).
  - Resume filenames strip directory traversal segments and control characters via `sanitizeDisplayFileName`.
  - Raw scraped HTML passed to `stripHtmlToPlainText` is bounded to `MAX_HTML_EXTRACT_CHARS = 500_000`.
- **Transient Staging Purge (`src/storage/resume-repository.ts`, `entrypoints/background.ts`)**:
  - Expired temporary `stagingUploads` buffers (> 15 minutes old) are automatically purged via `purgeExpiredStagedUploads()` on extension startup and before staging new uploads.
- **UI Fault Isolation & Keyboard Accessibility (`src/components/common/ErrorBoundary.tsx`, `entrypoints/sidepanel/App.tsx`, `src/styles/sidepanel.css`)**:
  - Top-level Side Panel views are wrapped in `<ErrorBoundary>` with safe state recovery (`Recover Workspace`) and zero sensitive state logged to the console.
  - Primary navigation sets `aria-current="page"` on active views and `sidepanel.css` defines `:focus-visible` keyboard focus outlines across controls.



