# Store Dashboard Privacy Disclosures — JobMatch AI

Use these verified answers when completing the **Privacy practices** tab in the Chrome Web Store Developer Dashboard and the **Privacy information** section in Microsoft Partner Center (Edge Add-ons).

> **Required Action Before Submission:** Host `release/store/privacy-policy.md` at a live public HTTPS URL (for example via GitHub Pages or a dedicated project site) and enter that URL in both store dashboards. Do **not** submit with a placeholder URL.

---

## Single Purpose Statement
JobMatch AI scans user-selected public company career portals, extracts publicly accessible job descriptions, and deterministically compares them against a resume stored locally on the user's device inside the browser Side Panel.

---

## Data Handling Certification Checklist

- **Personal / Sensitive User Data Handled Locally:** Yes — the user can optionally upload a `.pdf` or `.docx` resume and record job preferences or personal application notes. All such data is parsed and stored **strictly locally** inside the user's browser (`IndexedDB` via Dexie.js).
- **Is any personal data transmitted off the user's device?** **No.** Resume files, candidate profile fields, Skill Evidence Ledgers, preferences, evaluations, and notes are **never** sent to any remote server, developer backend, or third-party AI API.
- **Remote Code Usage:** **No.** All JavaScript, CSS, Web Workers (`pdf.worker-*.mjs`), and libraries (`pdfjs-dist`, `mammoth`, `dexie`, `react`) are bundled cleanly inside the extension package, enforced by `content_security_policy.extension_pages: "script-src 'self'; object-src 'self';"`.
- **Analytics / Ads / Sale of Data:** **No.** Zero telemetry, zero tracking pixels, zero data sharing, and zero monetization/sale of data.
- **Website Content Access:** Public job-board APIs and public job pages are fetched on demand using `credentials: 'omit'` solely for the specific career portal origin authorized via `optional_host_permissions` when the user starts a scan.

---

## Chrome Web Store — Data Usage Checkboxes
Select **"No"** / do **not** declare off-device collection unless store policy asks about strictly on-device user-supplied content:
- **Does your extension collect user data?** Explain cleanly in the Privacy Practices disclosure: JobMatch AI does not collect or transmit any user data to developer or third-party servers. User-uploaded resumes and personal tracking notes remain exclusively inside local browser storage (`IndexedDB`) on the user's device.
- **Certifications to check:**
  - I do not sell or transfer user data to third parties, outside of the approved use cases.
  - I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
  - I do not use or transfer user data to determine creditworthiness or for lending purposes.

---

## Permission Justifications (Copy/Paste Reference)

| Permission | Concise Store Dashboard Justification |
|---|---|
| `sidePanel` | Displays the JobMatch AI dashboard, resume profile review, scanner, job results, comparison, and application tracker inside the browser Side Panel alongside career portals. |
| `offscreen` | Executes local PDF/DOCX resume parsing and XML/HTML job description extraction cleanly inside a sandboxed extension Offscreen Document where Web Workers and `DOMParser` are supported under MV3. |
| `storage` | Persists minimal extension service-worker lifecycle timestamps in `browser.storage.local` (candidate profiles and jobs are persisted locally in IndexedDB). |
| `tabs` | Reads the active tab URL solely when the user clicks "Detect Active Tab" or starts a portal scan, and coordinates on-demand page DOM inspection during an active generic scan. |
| `alarms` | Supports reliable MV3 background lifecycle scheduling and recovery without holding persistent service-worker memory. |
| `scripting` | Injects the isolated generic job-listing DOM extractor on demand strictly after the user grants host permission and initiates a generic career portal scan. |
| `optional_host_permissions` (`https://*/*`, `http://*/*`) | Requests read access at runtime only for the exact career portal origin the user chooses to scan (avoiding install-time `<all_urls>` access). |
