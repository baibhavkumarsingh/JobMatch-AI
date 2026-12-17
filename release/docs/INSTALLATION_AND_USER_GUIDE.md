# JobMatch AI — Installation & User Guide (`v0.9.0` / `0.9.0-rc.1`)

## 1. Recommended Public Installation (Store Releases)

> **Release Status:** Release Candidate `0.9.0-rc.1` is packaged and verified locally (`release/chrome/jobmatch-ai-chrome.zip` and `release/edge/jobmatch-ai-edge.zip`), but has **not yet been submitted or published** to either store. Once published:

### Google Chrome (Chrome Web Store)
1. Open the official **JobMatch AI** Chrome Web Store listing link (available after publication).
2. Review the requested permissions and click **Add to Chrome** -> **Add extension**.
3. Click the **Extensions** puzzle icon in Chrome's toolbar, pin **JobMatch AI**, and click its icon to open the **Side Panel**.

### Microsoft Edge (Microsoft Edge Add-ons)
1. Open the official **JobMatch AI** Microsoft Edge Add-ons listing link (available after publication).
2. Click **Get** -> **Add extension**.
3. Click the **JobMatch AI** toolbar button to open the workspace in Microsoft Edge's Side Panel.

---

## 2. How to Use JobMatch AI

### Step 1: Verify Extension Health
- When you open the Side Panel, the top status bar runs an automatic local check across the **Background Service Worker**, **Offscreen Document**, and **Local IndexedDB**. All three should read **System Ready**.

### Step 2: Upload & Review Your Resume (100% Local)
1. Navigate to the **Resume** section.
2. Drag and drop or select a **PDF (`.pdf`)** or **Word (`.docx`)** resume (up to 10 MB).
3. Wait for local parsing inside Chrome/Edge's Offscreen Document (no file is uploaded externally).
4. Review the 23 extracted profile fields and **Skill Evidence Ledger**:
   - **Claimed:** Skills listed without concrete project/work examples (`0.35` weight).
   - **Project Demonstrated:** Skills backed by project excerpts (`0.90` weight).
   - **Experience Demonstrated:** Skills backed by internship or work experience (`1.00` weight).
   - **Unverified:** Ambiguous mentions awaiting review.
5. Edit any fields or evidence classifications and click **Confirm & Save Profile**.

### Step 3: Grant Website Access & Scan a Career Portal
1. Open a public company career page in your active browser tab (for example, a Greenhouse, Lever, SmartRecruiters, Ashby, or standard `*.myworkdayjobs.com` portal, or a supported public company career page).
2. In the **Scanner** section, click **Detect Active Tab** (or enter a portal URL).
3. Review the filters (**Country**, **Full-time**, **Internships**, and **Current Filters** vs. **Entire Accessible Portal**) and click **Start Scan**.
4. Your browser will prompt you to grant site access **for that portal's origin only**. Accept to let JobMatch AI fetch publicly accessible job listings (`credentials: 'omit'`).
5. Use **Pause**, **Resume**, or **Cancel** anytime. Scan progress persists locally in IndexedDB.

### Step 4: Interpret Match Score & Independent Eligibility
- Open **All** or **Results** to inspect ranked openings across **Strong Matches**, **Potential Opportunities**, **Not Eligible or Poor Matches**, and **Insufficient Data**.
- **Technical Match %** and **Eligibility Status (`Eligible`, `Needs Review`, `Not Eligible`)** are kept strictly independent:
  - A strong technical score never hides a failed mandatory gate (experience duration, degree, graduation year, CGPA/percentage, location/work authorization, or employment type).
  - Match percentages measure deterministic lexical/taxonomy & BM25 alignment and **do not** predict hiring probability.
- Click **View Details** on any card to inspect requirement-by-requirement matching evidence, supporting resume excerpts, formula breakdowns, and the extracted description.

### Step 5: Configure Optional Candidate Preferences
1. Open **Preferences** to specify optional preferred countries, cities/regions, work arrangements (`remote`, `hybrid`, `onsite`, `flexible`), employment types, departments, prioritized technical skills, skills to avoid, preferred experience bounds, or minimum compensation.
2. Unknown job fields remain `unknown` and are never guessed.
3. Whenever you edit your resume or preferences, existing evaluations are marked **Stale**; click **Recalculate Local Matches** to refresh rankings locally with zero network calls.

### Step 6: Save Jobs, Compare, and Track Applications
- Click **Save Job** on any result to bookmark it in **Saved Jobs** (preserved even if you delete scan logs or run new scans).
- Select **Compare** on 2 to 4 jobs and click **Open Compare** to view a side-by-side matrix.
- Click **Track Application** to manually track status across 8 stages (`Not Applied`, `Preparing`, `Applied`, `Assessment`, `Interview`, `Offer`, `Rejected`, `Withdrawn`), record Next-Action dates and personal notes, and open original posting links (**JobMatch AI never submits applications automatically**).

### Step 7: Delete Local Data
- Click **Delete Profile** in **Resume** to erase your stored resume profile, document metadata, and Skill Evidence Ledger.
- Click **Clear Preferences** in **Preferences** or **Remove Scan Record** in **Scan History**.
- Uninstalling JobMatch AI from Chrome/Edge deletes all remaining extension storage and IndexedDB databases.

### Step 8: Troubleshooting Unsupported or Restricted Portals
- If a portal reports **Blocked** (`HTTP 401/403`, CAPTCHA, login wall, or `robots.txt` restriction), JobMatch AI intentionally stops rather than bypassing access controls. Use the portal directly in your browser and track the application manually.
- If descriptions come back **Partial** or **Insufficient JD data**, the site likely relies on authenticated endpoints or unsupported client rendering; you can still paste a job description into **Match Test** to evaluate it deterministically against your saved profile.
- If a scanned PDF reports minimal extracted text, convert it to selectable text PDF or `.docx` and upload again.

---

## 3. Temporary Manual Testing Only (Developer Mode / Load Unpacked)

> Use this method **only** for local pre-release QA before installing from the Chrome Web Store or Microsoft Edge Add-ons. Never confuse unpacked QA builds with official store auto-updating installs.

### Test Extracted Chrome ZIP in Google Chrome
1. Extract `release/chrome/jobmatch-ai-chrome.zip` into a clean folder (confirm `manifest.json` is at the root of that folder).
2. Open `chrome://extensions` in Google Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.
4. Pin **JobMatch AI** and click its toolbar icon to open the Side Panel.

### Test Extracted Edge ZIP in Microsoft Edge
1. Extract `release/edge/jobmatch-ai-edge.zip` into a clean folder (confirm `manifest.json` is at the root of that folder).
2. Open `edge://extensions` in Microsoft Edge and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder.
4. Click **JobMatch AI** in the toolbar to open the Side Panel.
