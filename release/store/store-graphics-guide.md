# Store Graphics & Screenshots Manifest — JobMatch AI

## 1. Required Extension Icons (Prepared)
- `public/icons/icon-16.png` (`16x16` PNG) — Bundled inside Chrome & Edge MV3 ZIPs
- `public/icons/icon-32.png` (`32x32` PNG) — Bundled inside Chrome & Edge MV3 ZIPs
- `public/icons/icon-48.png` (`48x48` PNG) — Bundled inside Chrome & Edge MV3 ZIPs
- `public/icons/icon-128.png` (`128x128` PNG) — Bundled inside Chrome & Edge MV3 ZIPs
- `release/store/graphics/chrome-store-icon-128x128.png` (`128x128` PNG RGBA) — Chrome Web Store listing icon (upload in **Store listing -> Graphic assets -> Store icon**).
- `release/store/graphics/edge-store-logo-300x300.png` (`300x300` PNG RGBA) — Microsoft Edge Add-ons Partner Center store logo (mandatory `300x300`).

---

## 2. Store UI Screenshots (`1280x800` 24-bit Opaque RGB PNGs, Zero Alpha Channel — Captured)
All 7 screenshots were captured directly from the built `.output/chrome-mv3` extension UI inside headless Chromium using `scripts/capture-store-screenshots.mjs`:

1. `release/store/screenshots/01-sidepanel-overview-dashboard.png` (`1280x800`) — Main Side Panel header, live health status, and Overview Dashboard KPIs.
2. `release/store/screenshots/02-resume-profile-skill-ledger.png` (`1280x800`) — Local PDF/DOCX resume upload, editable 23-field profile, and 4-category Skill Evidence Ledger.
3. `release/store/screenshots/03-job-results-and-matching.png` (`1280x800`) — Ranked job cards displaying independent Technical Match %, Eligibility status, Preference alignment, and explainable matched/missing skills.
4. `release/store/screenshots/04-candidate-preferences.png` (`1280x800`) — Candidate Preferences view.
5. `release/store/screenshots/05-application-tracking.png` (`1280x800`) — 8-status Application Tracker with notes and next-action dates.
6. `release/store/screenshots/06-job-comparison.png` (`1280x800`) — Side-by-Side Comparison matrix across selected jobs.
7. `release/store/screenshots/07-job-detail-view.png` (`1280x800`) — Detailed Job View showing full description, scoring formula breakdown, evidence excerpts, and 6 eligibility gates.

- **Chrome Web Store limit:** Up to **5** screenshots (`1280x800`). Recommended set: `01`, `02`, `03`, `05`, `07` (or `06`).
- **Microsoft Edge Add-ons limit:** Up to **6** screenshots (`1280x800`). Recommended set: `01`, `02`, `03`, `04`, `05`, `06` (or `07`).

---

## 3. Optional Promotional Tiles (`NOT CREATED`)
- **Chrome Small Promo Tile (`440x280` JPEG or 24-bit PNG):** **NOT CREATED** (optional for basic Chrome Web Store publishing; required only for curated promotional discovery placement).
- **Chrome Marquee Promo Tile (`1400x560` JPEG or 24-bit PNG):** **NOT CREATED** (optional; required only if applying for featured Chrome Web Store placement).
- **How to capture/create manually if needed later:** Export a clean brand banner with zero blurred/pixelated upscaling, 24-bit RGB PNG (no alpha) or high-quality JPEG matching `440x280` / `1400x560`.
