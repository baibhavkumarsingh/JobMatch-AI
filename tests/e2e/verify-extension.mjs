import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();

function findPlaywrightChromiumExecutable() {
  if (process.env.CHROME_E2E_EXE && fs.existsSync(process.env.CHROME_E2E_EXE)) {
    return process.env.CHROME_E2E_EXE;
  }

  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
  const pwRoot = path.join(localAppData, 'ms-playwright');
  if (!fs.existsSync(pwRoot)) {
    return undefined;
  }

  const chromiumDirs = fs
    .readdirSync(pwRoot)
    .filter((d) => d.startsWith('chromium-'))
    .sort()
    .reverse();

  for (const dir of chromiumDirs) {
    const winExe = path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(winExe)) {
      return winExe;
    }
  }
  return undefined;
}

function buildMinimalE2ePdfBuffer() {
  const lines = [
    'BT /F1 11 Tf 1 0 0 1 50 740 Tm (Ananya Verma) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 720 Tm (Hyderabad, India) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 695 Tm (Education) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 675 Tm (B.Tech Computer Science, IIIT Hyderabad 2026 CGPA: 8.7/10) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 650 Tm (Technical Skills) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 630 Tm (Python, SQL, SQLite, FastAPI, PostgreSQL, Docker) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 605 Tm (Projects) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 585 Tm (QueryPulse: Built Python analytics using SQLite composite indexes to optimize database queries.) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 560 Tm (Internship Experience) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 540 Tm (Backend Intern | FinStack | 2 months) Tj ET',
    'BT /F1 11 Tf 1 0 0 1 50 520 Tm (Built REST APIs using FastAPI and PostgreSQL.) Tj ET',
  ].join('\n');

  const encoder = new TextEncoder();
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [5 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `4 0 obj\n<< /Length ${encoder.encode(lines).byteLength} >>\nstream\n${lines}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 4 0 R >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(encoder.encode(pdf).byteLength);
    pdf += obj;
  }
  const xref = encoder.encode(pdf).byteLength;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1');
}

async function verifyBundleInChromium({ label, distDir, userDataDir, executablePath }) {
  console.log(`\n=== Verifying ${label} (${distDir}) ===`);

  if (!fs.existsSync(path.join(distDir, 'manifest.json'))) {
    throw new Error(`Missing manifest.json in ${distDir}. Run the build first.`);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
  if (manifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3 in ${label}, got ${manifest.manifest_version}`);
  }
  if (manifest.host_permissions?.includes('<all_urls>')) {
    throw new Error(`Unexpected <all_urls> host permission in ${label} manifest.`);
  }
  if (!manifest.permissions?.includes('scripting')) {
    throw new Error(`Missing on-demand 'scripting' permission in Phase 5 ${label} manifest.`);
  }
  if (Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0) {
    throw new Error(`Unexpected static content_scripts registration in Phase 5 ${label} manifest.`);
  }
  if (!manifest.side_panel?.default_path) {
    throw new Error(`Missing side_panel.default_path in ${label} manifest.`);
  }

  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.mkdirSync(userDataDir, { recursive: true });

    const consoleErrors = [];
    const pageErrors = [];
    let allowExpectedBoundaryError = false;

    const context = await chromium.launchPersistentContext(userDataDir, {
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: false,
      args: [
        '--headless=new',
        `--disable-extensions-except=${distDir}`,
        `--load-extension=${distDir}`,
        '--no-first-run',
        '--no-default-browser-check',
      ],
    });

    try {
      let [serviceWorker] = context.serviceWorkers();
      if (!serviceWorker) {
        serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
      }

      const swUrl = serviceWorker.url();
      const extensionId = new URL(swUrl).host;
      console.log(`[${label}] Service worker active: ${swUrl}`);

      const page = await context.newPage();
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          if (allowExpectedBoundaryError) {
            return;
          }
          consoleErrors.push(msg.text());
        }
      });
      page.on('pageerror', (err) => {
        if (allowExpectedBoundaryError) {
          return;
        }
        pageErrors.push(err.message);
      });

    const sidePanelUrl = `chrome-extension://${extensionId}/${manifest.side_panel.default_path}`;
    await page.goto(sidePanelUrl, { waitUntil: 'domcontentloaded' });

    const overallBadge = page.getByTestId('overall-status');
    await overallBadge.waitFor({ state: 'visible', timeout: 10000 });

    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="overall-status"]');
        return (
          el &&
          el.textContent &&
          !el.textContent.includes('Checking') &&
          !el.textContent.includes('Idle')
        );
      },
      { timeout: 15000 },
    );

    const overallText = await overallBadge.textContent();
    if (overallText?.trim() !== 'System Ready') {
      const bodyText = await page.locator('main').innerText();
      throw new Error(`[${label}] Expected 'System Ready', got '${overallText}'. Body:\n${bodyText}`);
    }

    // Navigate to Settings & System Health to verify all 4 healthy badges & re-run health check
    await page.getByRole('button', { name: 'Settings & System Health' }).click();

    // Sidebar overall badge + Settings overall badge + 3 component badges = 5
    const connectedCount = await page.locator('.badge-healthy').count();
    if (connectedCount !== 5) {
      const bodyText = await page.locator('main').innerText();
      throw new Error(`[${label}] Expected 5 healthy badges, found ${connectedCount}.\n${bodyText}`);
    }

    // Verify manual re-trigger via Run Health Check button
    await page.getByRole('button', { name: 'Run Health Check' }).click();
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="overall-status"]')?.textContent?.trim() ===
        'System Ready',
      { timeout: 15000 },
    );

    const swHealthSummary = await serviceWorker.evaluate(async () => {
      const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
      return {
        offscreenCount: contexts.length,
        offscreenUrl: contexts[0]?.documentUrl ?? null,
      };
    });

    if (swHealthSummary.offscreenCount !== 1) {
      throw new Error(
        `[${label}] Expected 1 offscreen document context, found ${swHealthSummary.offscreenCount}`,
      );
    }

    // Phase 2 E2E: Navigate to My Resume -> Upload real PDF -> Offscreen pdfjs-dist worker parse -> Review -> Save
    await page.getByRole('button', { name: 'My Resume' }).click();
    const fileInput = page.getByLabel('Choose resume file');
    await fileInput.setInputFiles({
      name: 'e2e_resume.pdf',
      mimeType: 'application/pdf',
      buffer: buildMinimalE2ePdfBuffer(),
    });

    await page.getByText('Review Extracted Profile (Unsaved Draft)').waitFor({
      state: 'visible',
      timeout: 15000,
    });

    const nameVal = await page.getByLabel('Full Name').inputValue();
    if (nameVal !== 'Ananya Verma') {
      throw new Error(`[${label}] Expected parsed Full Name 'Ananya Verma', got '${nameVal}'`);
    }

    await page.getByRole('button', { name: 'Confirm & Save Profile' }).click();
    await page.getByText('Saved Candidate Profile').waitFor({ state: 'visible', timeout: 10000 });

    // Phase 3 E2E: Open Settings -> Advanced / Developer Tools -> Refresh stored profile & evaluate Sample Junior Backend
    await page.getByRole('button', { name: 'Settings & System Health' }).click();
    await page.getByText('Advanced / Developer Tools — Matching Test Workbench').click();
    await page.getByRole('button', { name: 'Refresh Profile' }).click();
    await page.getByRole('button', { name: 'Load Sample: Junior Backend' }).click();
    await page.getByRole('button', { name: 'Run Match Evaluation' }).click();
    await page.getByTestId('match-results').waitFor({ state: 'visible', timeout: 10000 });
    const e2eCategory = await page.getByTestId('result-category').textContent();
    if (e2eCategory?.trim() !== 'Strong Match') {
      throw new Error(`[${label}] Expected Phase 3 E2E category 'Strong Match', got '${e2eCategory}'`);
    }

    // Phase 4 & 5 E2E: Navigate to Find Jobs -> Career Scanner ATS & Generic portal URL detection
    await page.getByRole('button', { name: /^Find Jobs \(\d+\)$/ }).click();
    await page.getByLabel('Career Portal URL').fill('https://boards.greenhouse.io/vaulttec');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="detected-ats"]')
          ?.textContent?.includes('greenhouse (detected)'),
      { timeout: 5000 },
    );
    const permText = await page.getByTestId('permission-status').textContent();
    if (permText?.trim() !== 'Permission Required') {
      throw new Error(`[${label}] Expected 'Permission Required' before user grant, got '${permText}'`);
    }

    // Phase 5 E2E: Generic portal URL detection & per-origin optional permission check
    await page.getByLabel('Career Portal URL').fill('https://careers.company.example/jobs');
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="detected-ats"]')
          ?.textContent?.includes('unknown (unsupported)'),
      { timeout: 5000 },
    );
    const genericPermText = await page.getByTestId('permission-status').textContent();
    if (genericPermText?.trim() !== 'Permission Required') {
      throw new Error(
        `[${label}] Expected 'Permission Required' for generic portal before grant, got '${genericPermText}'`,
      );
    }

    // Phase 6 & 6.1 E2E: Seed realistic discovered jobs + scan history into IndexedDB, then exercise Overview, Find Jobs, Saved, Applications, Comparison, Detail & Scan History
    await page.getByRole('button', { name: 'Overview' }).click();
    await page.getByTestId('dashboard-kpi-grid').waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('jobmatch-ai-local-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const now = new Date().toISOString();
          const tx = db.transaction(['scanSessions', 'discoveredJobs'], 'readwrite');
          tx.objectStore('scanSessions').put({
            scanId: 'scan-e2e-1',
            portalOrigin: 'https://careers.e2e.example',
            portalUrl: 'https://careers.e2e.example/jobs',
            atsDetection: {
              platform: 'greenhouse',
              confidence: 'high',
              status: 'detected',
              evidence: ['E2E Seed'],
              boardToken: 'e2e',
              adapterAvailable: true,
              requiredOrigins: ['https://careers.e2e.example'],
            },
            filters: { country: 'Worldwide', employmentTypes: ['full-time', 'internship'], scopeMode: 'current_filters' },
            startedAt: now,
            finishedAt: now,
            updatedAt: now,
            state: 'completed',
            statusMessage: 'Completed 3 jobs',
            jobsDiscovered: 3,
            jobsRetained: 3,
            duplicateCount: 0,
            failedRequestCount: 0,
            descriptionsExtracted: 3,
            incompleteDescriptions: 0,
            matchedJobsCount: 3,
            sourcesAttempted: ['Greenhouse'],
            sourcesCompleted: ['Greenhouse'],
            robotsStatus: 'allowed',
            stopReason: null,
            completenessStatus: 'complete',
            cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: 3 },
          });
          tx.objectStore('scanSessions').put({
            scanId: 'scan-e2e-2',
            portalOrigin: 'https://blocked.e2e.example',
            portalUrl: 'https://blocked.e2e.example/jobs',
            atsDetection: {
              platform: 'unknown',
              confidence: 'none',
              status: 'unsupported',
              evidence: [],
              boardToken: null,
              adapterAvailable: false,
              requiredOrigins: ['https://blocked.e2e.example'],
            },
            filters: { country: 'Worldwide', employmentTypes: ['full-time', 'internship'], scopeMode: 'current_filters' },
            startedAt: now,
            finishedAt: now,
            updatedAt: now,
            state: 'blocked',
            statusMessage: 'HTTP 403',
            jobsDiscovered: 0,
            jobsRetained: 0,
            duplicateCount: 0,
            failedRequestCount: 1,
            sourcesAttempted: ['Generic'],
            sourcesCompleted: [],
            robotsStatus: 'disallowed',
            stopReason: 'Robots disallow',
            completenessStatus: 'blocked',
            cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: 0 },
          });
          const jobs = [
            {
              id: 'e2e-job-1',
              scanId: 'scan-e2e-1',
              companyName: 'FinStack E2E',
              title: 'Junior Backend Developer',
              originalUrl: 'https://careers.e2e.example/jobs/junior-backend',
              canonicalUrl: 'https://careers.e2e.example/jobs/junior-backend',
              location: 'Bengaluru, India',
              country: 'India',
              workArrangement: 'hybrid',
              employmentType: 'full-time',
              department: 'Backend',
              description:
                'Responsibilities\nBuild FastAPI services and optimize SQLite composite indexes.\nRequirements\nRequired: Python, SQL, PostgreSQL. B.Tech Computer Science, CGPA 8.0, 2026 graduate. 0-1 years experience.\nPreferred\nFastAPI, Docker',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'E2E-1',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
            {
              id: 'e2e-job-2',
              scanId: 'scan-e2e-1',
              companyName: 'FinStack E2E',
              title: 'Software Engineering Intern',
              originalUrl: 'https://careers.e2e.example/jobs/intern',
              canonicalUrl: 'https://careers.e2e.example/jobs/intern',
              location: 'Remote, India',
              country: 'India',
              workArrangement: 'remote',
              employmentType: 'internship',
              department: 'Platform',
              description: 'Requirements\nPython, SQLite, REST APIs. Fresher / 2026 student.',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'E2E-2',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
            {
              id: 'e2e-job-3',
              scanId: 'scan-e2e-1',
              companyName: 'FinStack E2E',
              title: 'Principal Architect',
              originalUrl: 'https://careers.e2e.example/jobs/principal',
              canonicalUrl: 'https://careers.e2e.example/jobs/principal',
              location: 'Remote, United States',
              country: 'United States',
              workArrangement: 'remote',
              employmentType: 'full-time',
              department: 'Architecture',
              description: 'Requirements\n10+ years of professional architecture experience. Kubernetes, Go.',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'E2E-3',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
            {
              id: 'e2e-job-malicious',
              scanId: 'scan-e2e-1',
              companyName: 'Untrusted XSS Portal',
              title: 'Frontend Security Engineer',
              originalUrl: 'javascript:alert(document.cookie)',
              canonicalUrl: '',
              location: 'Remote',
              country: null,
              workArrangement: 'remote',
              employmentType: 'full-time',
              department: 'Security',
              description: 'Requirements\nTypeScript, React. 0-1 years experience.',
              publishedAt: null,
              sourceAts: 'generic',
              sourceRecordId: 'E2E-XSS',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
          ];
          for (const j of jobs) {
            tx.objectStore('discoveredJobs').put(j);
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });

    await page.getByRole('button', { name: 'Refresh Dashboard' }).click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="kpi-total-jobs"]')?.textContent?.includes('4'),
      { timeout: 10000 },
    );

    // Navigate to Find Jobs for Results, Malicious URL check, Saving & Tracking
    await page.getByRole('button', { name: /^Find Jobs \(\d+\)$/ }).click();

    // Phase 8 E2E: Verify malicious URL rejection across Results and Detail View
    const badUrlCard = page.getByTestId('job-card-e2e-job-malicious');
    await badUrlCard.getByText('Invalid job link').waitFor({ state: 'visible', timeout: 5000 });
    const unsafeHrefCountResults = await page.evaluate(
      () => document.querySelectorAll('a[href^="javascript:"], a[href^="data:"], a[href^="vbscript:"]').length,
    );
    if (unsafeHrefCountResults !== 0) {
      throw new Error(`[${label}] Found ${unsafeHrefCountResults} unsafe href anchor(s) in Results view`);
    }
    await badUrlCard.getByRole('button', { name: 'View Details' }).click();
    await page.getByTestId('job-detail-view').waitFor({ state: 'visible', timeout: 5000 });
    const unsafeHrefCountDetail = await page.evaluate(
      () => document.querySelectorAll('a[href^="javascript:"], a[href^="data:"], a[href^="vbscript:"]').length,
    );
    if (unsafeHrefCountDetail !== 0) {
      throw new Error(`[${label}] Found ${unsafeHrefCountDetail} unsafe href anchor(s) in Detail view`);
    }
    await page.getByTestId('job-detail-view').getByRole('button', { name: '← Back' }).click();

    // 1. Save 2 jobs & start tracking 1 job
    const card1 = page.getByTestId('job-card-e2e-job-1');
    const card2 = page.getByTestId('job-card-e2e-job-2');
    await card1.getByRole('button', { name: 'Save Job' }).click();
    await card2.getByRole('button', { name: 'Save Job' }).click();
    await page.waitForFunction(
      () => document.body.innerText.includes('Saved Jobs') && document.querySelector('[aria-label="Saved Jobs (2)"]'),
      { timeout: 5000 },
    );

    // Start Application Tracking on job 1 -> automatically routes to Applications -> transition Applied -> Interview
    await card1.getByRole('button', { name: 'Track Application' }).click();
    const appCard = page.getByTestId('application-card-e2e-job-1');
    await appCard.waitFor({ state: 'visible', timeout: 5000 });
    await appCard.getByLabel('Application Status').selectOption('applied');
    await appCard.getByLabel('Application Status').selectOption('interview');
    await appCard.getByLabel('Next-Action Date').fill('2026-12-24');
    await appCard.getByLabel('Personal Notes').fill('E2E interview prep note');
    await appCard.getByRole('button', { name: 'Save Tracking Details' }).click();

    // Verify Real Comparison Workflow (select 2 jobs -> open Compare -> table renders -> remove 1 -> placeholder returns)
    await page.getByRole('button', { name: /^Find Jobs \(\d+\)$/ }).click();
    await page.getByTestId('job-card-e2e-job-1').getByRole('button', { name: 'Compare' }).click();
    await page.getByTestId('job-card-e2e-job-3').getByRole('button', { name: 'Compare' }).click();
    await page.getByRole('button', { name: 'Open Compare (2)' }).click();
    await page.getByTestId('comparison-table-wrap').waitFor({ state: 'visible', timeout: 5000 });
    await page
      .getByTestId('comparison-table-wrap')
      .getByRole('button', { name: 'Remove Junior Backend Developer from comparison' })
      .click();
    await page.getByTestId('comparison-placeholder').waitFor({ state: 'visible', timeout: 5000 });

    // Verify Detailed Job View
    await page.getByRole('button', { name: /^Find Jobs \(\d+\)$/ }).click();
    await page.getByTestId('job-card-e2e-job-1').getByRole('button', { name: 'View Details' }).click();
    await page.getByTestId('job-detail-view').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('detail-formula-summary').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('detail-full-description').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('detail-eligibility-gates').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByTestId('job-detail-view').getByRole('button', { name: '← Back' }).click();

    // Phase 7 E2E: Save Candidate Preferences -> Stale Evaluation Detection -> Local Recalculation -> Alignment
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    await page.getByLabel('Preferred Countries').fill('India');
    await page.getByLabel('Skills to Avoid').fill('Kubernetes');
    await page.getByRole('button', { name: 'Save Preferences' }).click();
    await page.getByTestId('preferences-feedback').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('button', { name: 'Overview' }).click();
    await page.getByTestId('stale-evaluations-banner').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('button', { name: 'Recalculate Local Matches' }).click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="stale-evaluations-banner"]'),
      { timeout: 10000 },
    );
    await page.getByRole('button', { name: /^Find Jobs \(\d+\)$/ }).click();
    const prefText1 = await page
      .getByTestId('job-card-e2e-job-1')
      .getByTestId('card-preference-alignment')
      .textContent();
    if (!prefText1 || !prefText1.includes('Pref:')) {
      throw new Error(`[${label}] Expected refreshed preference alignment on job 1, got '${prefText1}'`);
    }

    // Phase 7 E2E: Editing saved resume marks evaluations stale -> local recalculation clears stale banner
    await page.getByRole('button', { name: 'My Resume' }).click();
    await page.getByLabel('Full Name').fill('Ananya Verma E2E');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await page.getByText('Profile changes saved locally in IndexedDB.').waitFor({
      state: 'visible',
      timeout: 10000,
    });
    await page.getByTestId('stale-evaluations-banner').waitFor({ state: 'visible', timeout: 10000 });
    await page.getByRole('button', { name: 'Recalculate Local Matches' }).click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="stale-evaluations-banner"]'),
      { timeout: 10000 },
    );

    // Phase 8 E2E: ErrorBoundary fault isolation and recovery without losing workspace data
    await page.getByRole('button', { name: 'Overview' }).click();
    allowExpectedBoundaryError = true;
    await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('jobmatch-ai-local-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const now = new Date().toISOString();
          const tx = db.transaction(['discoveredJobs'], 'readwrite');
          tx.objectStore('discoveredJobs').put({
            id: 'e2e-job-corrupt',
            scanId: 'scan-e2e-1',
            companyName: { corruptedRenderPayload: true },
            title: 'Corrupt Fault Record',
            originalUrl: 'https://careers.e2e.example/jobs/corrupt',
            canonicalUrl: 'https://careers.e2e.example/jobs/corrupt',
            location: null,
            country: null,
            workArrangement: 'unknown',
            employmentType: 'full-time',
            department: null,
            description: null,
            publishedAt: null,
            sourceAts: 'generic',
            sourceRecordId: 'CORRUPT-1',
            sourceMetadata: {},
            firstDiscoveredAt: now,
            lastSeenAt: now,
            completenessStatus: 'partial',
            retainedAfterFilter: true,
            filterExclusionReasons: [],
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
    await page.getByRole('button', { name: 'Refresh Dashboard' }).click();
    await page.getByTestId('ui-error-boundary').waitFor({ state: 'visible', timeout: 10000 });
    await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('jobmatch-ai-local-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['discoveredJobs'], 'readwrite');
          tx.objectStore('discoveredJobs').delete('e2e-job-corrupt');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });
    await page.getByRole('button', { name: 'Recover Workspace' }).click();
    await page.getByTestId('dashboard-kpi-grid').waitFor({ state: 'visible', timeout: 10000 });
    allowExpectedBoundaryError = false;

    // Verify Dedicated Scan History view & deleting the originating scan preserves saved + application records
    await page.getByRole('button', { name: /Scan History \(2\)/ }).click();
    await page.getByTestId('scan-history-item-scan-e2e-2').waitFor({ state: 'visible', timeout: 5000 });
    const originatingScanCard = page.getByTestId('scan-history-item-scan-e2e-1');
    await originatingScanCard.waitFor({ state: 'visible', timeout: 5000 });
    await originatingScanCard.getByRole('button', { name: 'Remove Scan Record' }).click();
    await originatingScanCard.getByRole('button', { name: 'Confirm Remove' }).click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="scan-history-item-scan-e2e-1"]'),
      { timeout: 5000 },
    );

    // Reload Side Panel and confirm IndexedDB v7 persistence (Overview KPIs + Edited Profile + Preferences + 2 Saved Jobs + Application Tracking + Remaining Scan)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () =>
        document.querySelector('[data-testid="kpi-saved-jobs"]')?.textContent?.includes('2') &&
        document.querySelector('[data-testid="kpi-submitted-apps"]')?.textContent?.includes('1'),
      { timeout: 10000 },
    );
    await page.getByRole('button', { name: 'My Resume' }).click();
    await page.getByText('Saved Candidate Profile').waitFor({ state: 'visible', timeout: 10000 });
    const reloadedName = await page.getByLabel('Full Name').inputValue();
    if (reloadedName !== 'Ananya Verma E2E') {
      throw new Error(`[${label}] Reloaded Full Name mismatch: '${reloadedName}'`);
    }
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    const reloadedPrefCountry = await page.getByLabel('Preferred Countries').inputValue();
    const reloadedPrefAvoid = await page.getByLabel('Skills to Avoid').inputValue();
    if (reloadedPrefCountry !== 'India' || reloadedPrefAvoid !== 'Kubernetes') {
      throw new Error(
        `[${label}] Reloaded preferences mismatch: countries='${reloadedPrefCountry}', avoid='${reloadedPrefAvoid}'`,
      );
    }
    await page.getByRole('button', { name: /Applications \(1\)/ }).click();
    const persistedAppCard = page.getByTestId('application-card-e2e-job-1');
    const persistedNotes = await persistedAppCard.getByLabel('Personal Notes').inputValue();
    if (persistedNotes !== 'E2E interview prep note') {
      throw new Error(`[${label}] Reloaded application notes mismatch: '${persistedNotes}'`);
    }

    // Clean delete profile in My Resume
    await page.getByRole('button', { name: 'My Resume' }).click();
    await page.getByRole('button', { name: 'Delete Profile' }).click();
    await page.getByText('Stored candidate profile and resume data deleted locally.').waitFor({
      state: 'visible',
      timeout: 10000,
    });

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(
        `[${label}] Console/Page errors detected:\nConsole: ${consoleErrors.join('; ')}\nPage: ${pageErrors.join('; ')}`,
      );
    }

    console.log(
      `[${label}] PASS — Phases 1–8.1 (health, PDF offscreen, matching, portal URL detection, 8-status app tracking, comparison, job details, scan history, preferences/stale recalc, ErrorBoundary recovery, malicious URL rejection & v7 persistence) succeeded with 0 unexpected console errors.`,
    );
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function main() {
  const executablePath = findPlaywrightChromiumExecutable();
  if (!executablePath) {
    throw new Error(
      'Playwright Chromium executable was not found in %LOCALAPPDATA%\\ms-playwright. Set CHROME_E2E_EXE or install Chromium for Testing.',
    );
  }
  console.log(`Using Chromium executable: ${executablePath}`);

  const targets = [
    {
      label: 'chrome-mv3 bundle',
      distDir: path.join(ROOT, '.output', 'chrome-mv3'),
      userDataDir: path.join(ROOT, '.test-profile-chrome'),
      executablePath,
    },
    {
      label: 'edge-mv3 bundle',
      distDir: path.join(ROOT, '.output', 'edge-mv3'),
      userDataDir: path.join(ROOT, '.test-profile-edge'),
      executablePath,
    },
  ];

  for (const target of targets) {
    await verifyBundleInChromium(target);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
