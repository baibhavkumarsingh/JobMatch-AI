import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();
const SCREENSHOTS_DIR = path.join(ROOT, 'release', 'store', 'screenshots');
const GRAPHICS_DIR = path.join(ROOT, 'release', 'store', 'graphics');

function findPlaywrightChromiumExecutable() {
  if (process.env.CHROME_E2E_EXE && fs.existsSync(process.env.CHROME_E2E_EXE)) {
    return process.env.CHROME_E2E_EXE;
  }
  const msPlaywrightDir = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  if (fs.existsSync(msPlaywrightDir)) {
    const entries = fs
      .readdirSync(msPlaywrightDir)
      .filter((d) => d.startsWith('chromium-'))
      .sort()
      .reverse();
    for (const dir of entries) {
      const candidate = path.join(msPlaywrightDir, dir, 'chrome-win64', 'chrome.exe');
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function buildMinimalPdfBuffer() {
  const textContent = [
    'BT',
    '/F1 11 Tf',
    '50 750 Td',
    '(Ananya Verma) Tj',
    '0 -16 Td',
    '(India) Tj',
    '0 -16 Td',
    '(Education) Tj',
    '0 -16 Td',
    '(B.Tech in Computer Science and Engineering, VIT University, 2026) Tj',
    '0 -16 Td',
    '(CGPA: 8.75 / 10) Tj',
    '0 -16 Td',
    '(Technical Skills) Tj',
    '0 -16 Td',
    '(Python, TypeScript, SQL, PostgreSQL, SQLite, React, FastAPI, Docker, Git) Tj',
    '0 -16 Td',
    '(Projects) Tj',
    '0 -16 Td',
    '(QueryPulse Engine - Built SQLite composite indexes and REST APIs in Python and FastAPI) Tj',
    '0 -16 Td',
    '(Internships) Tj',
    '0 -16 Td',
    '(Software Engineering Intern - FinStack Cloud (Jun 2025 - Aug 2025)) Tj',
    '0 -16 Td',
    '(Built PostgreSQL backend APIs with Docker.) Tj',
    'ET',
  ].join('\n');

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${Buffer.byteLength(textContent, 'utf8')} >> stream\n${textContent}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];

  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += `${obj}\n`;
  }
  const xrefStart = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

function convertPngTo24BitRgb(pngPath) {
  // Pure Python 3 PNG RGBA (color type 6) -> 24-bit opaque RGB (color type 2) converter
  execFileSync(
    'python',
    [
      '-c',
      `
import struct, zlib, sys
from pathlib import Path

p = Path(sys.argv[1])
raw = p.read_bytes()
assert raw[:8] == b'\\x89PNG\\r\\n\\x1a\\n'
pos = 8
ihdr = None
idat = bytearray()
while pos < len(raw):
    length = struct.unpack('>I', raw[pos:pos+4])[0]
    ctype = raw[pos+4:pos+8]
    data = raw[pos+8:pos+8+length]
    pos += 12 + length
    if ctype == b'IHDR':
        ihdr = struct.unpack('>IIBBBBB', data)
    elif ctype == b'IDAT':
        idat.extend(data)
    elif ctype == b'IEND':
        break

w, h, bit_depth, color_type, comp, flt, interlace = ihdr
if color_type == 2 and bit_depth == 8:
    sys.exit(0)
assert color_type == 6 and bit_depth == 8 and interlace == 0, f'Unsupported PNG format: {ihdr}'

decompressed = zlib.decompress(bytes(idat))
bpp = 4
stride = w * bpp
recon = bytearray(h * stride)
idx = 0
for y in range(h):
    f = decompressed[idx]
    idx += 1
    row = decompressed[idx:idx+stride]
    idx += stride
    out_off = y * stride
    prev_off = (y - 1) * stride
    for x in range(stride):
        a = recon[out_off + x - bpp] if x >= bpp else 0
        b = recon[prev_off + x] if y > 0 else 0
        c = recon[prev_off + x - bpp] if (y > 0 and x >= bpp) else 0
        val = row[x]
        if f == 0:
            r = val
        elif f == 1:
            r = (val + a) & 0xff
        elif f == 2:
            r = (val + b) & 0xff
        elif f == 3:
            r = (val + ((a + b) >> 1)) & 0xff
        elif f == 4:
            pa = abs(b - c)
            pb = abs(a - c)
            pc = abs(a + b - 2 * c)
            pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
            r = (val + pr) & 0xff
        else:
            raise ValueError(f'Unknown filter {f}')
        recon[out_off + x] = r

rgb_rows = bytearray()
for y in range(h):
    rgb_rows.append(0)
    off = y * stride
    for x in range(w):
        px = off + x * 4
        rgb_rows.extend(recon[px:px+3])

def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

new_ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
new_idat = zlib.compress(bytes(rgb_rows), 9)
p.write_bytes(b'\\x89PNG\\r\\n\\x1a\\n' + chunk(b'IHDR', new_ihdr) + chunk(b'IDAT', new_idat) + chunk(b'IEND', b''))
`,
      pngPath,
    ],
    { stdio: 'pipe' },
  );
}

async function capture24BitScreenshot(page, fileName) {
  const outPath = path.join(SCREENSHOTS_DIR, fileName);
  await page.screenshot({ path: outPath, type: 'png', fullPage: false });
  convertPngTo24BitRgb(outPath);
  console.log(`[Screenshot] Captured 1280x800 24-bit RGB PNG -> ${path.relative(ROOT, outPath)}`);
}

async function main() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.mkdirSync(GRAPHICS_DIR, { recursive: true });

  const executablePath = findPlaywrightChromiumExecutable();
  if (!executablePath) {
    throw new Error('Playwright Chromium executable not found.');
  }

  const chromeDistDir = path.join(ROOT, '.output', 'chrome-mv3');
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobmatch-screenshots-'));

  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath,
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [
      '--headless=new',
      `--disable-extensions-except=${chromeDistDir}`,
      `--load-extension=${chromeDistDir}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  try {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extensionId = new URL(serviceWorker.url()).host;

    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });

    // Generate clean 300x300 Edge Store logo from the real 128x128 extension icon + copy 128x128 Chrome icon
    fs.copyFileSync(
      path.join(ROOT, 'public', 'icons', 'icon-128.png'),
      path.join(GRAPHICS_DIR, 'chrome-store-icon-128x128.png'),
    );

    const iconPage = await context.newPage();
    await iconPage.setViewportSize({ width: 300, height: 300 });
    await iconPage.setContent(`
      <html><body style="margin:0;padding:0;width:300px;height:300px;background:transparent;display:flex;align-items:center;justify-content:center;">
        <img src="chrome-extension://${extensionId}/icons/icon-128.png" width="300" height="300" style="display:block;" />
      </body></html>
    `);
    await iconPage.screenshot({
      path: path.join(GRAPHICS_DIR, 'edge-store-logo-300x300.png'),
      type: 'png',
      omitBackground: true,
    });
    await iconPage.close();
    console.log('[Graphics] Prepared 128x128 Chrome icon and 300x300 Edge store logo PNGs.');

    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });

    await page.waitForFunction(
      () => document.querySelector('[data-testid="overall-status"]')?.textContent?.trim() === 'System Ready',
      { timeout: 15000 },
    );

    // Enable Wide View for crisp 1280x800 store screenshots
    await page.getByRole('button', { name: 'Wide View' }).click();

    // Parse & save real PDF resume locally
    await page.getByLabel('Choose resume file').setInputFiles({
      name: 'Ananya_Verma_Resume.pdf',
      mimeType: 'application/pdf',
      buffer: buildMinimalPdfBuffer(),
    });
    await page.getByText('Review Extracted Profile (Unsaved Draft)').waitFor({
      state: 'visible',
      timeout: 15000,
    });
    await page.getByRole('button', { name: 'Confirm & Save Profile' }).click();
    await page.getByText('Saved Candidate Profile').waitFor({ state: 'visible', timeout: 10000 });

    // Seed sample public job records for realistic workspace screenshots
    await page.evaluate(async () => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('jobmatch-ai-local-db');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const now = new Date().toISOString();
          const tx = db.transaction(['scanSessions', 'discoveredJobs'], 'readwrite');
          tx.objectStore('scanSessions').put({
            scanId: 'scan-showcase-1',
            portalOrigin: 'https://careers.example.com',
            portalUrl: 'https://careers.example.com/jobs',
            atsDetection: {
              platform: 'greenhouse',
              confidence: 'high',
              status: 'detected',
              evidence: ['Public job board feed'],
              boardToken: 'example',
              adapterAvailable: true,
              requiredOrigins: ['https://careers.example.com'],
            },
            filters: {
              country: 'Worldwide',
              employmentTypes: ['full-time', 'internship'],
              scopeMode: 'current_filters',
            },
            startedAt: now,
            finishedAt: now,
            updatedAt: now,
            state: 'completed',
            statusMessage: 'Completed 3 accessible jobs',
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

          const jobs = [
            {
              id: 'showcase-job-1',
              scanId: 'scan-showcase-1',
              companyName: 'CloudScale Systems',
              title: 'Junior Backend Developer',
              originalUrl: 'https://careers.example.com/jobs/junior-backend',
              canonicalUrl: 'https://careers.example.com/jobs/junior-backend',
              location: 'Bengaluru, India',
              country: 'India',
              workArrangement: 'hybrid',
              employmentType: 'full-time',
              department: 'Backend Engineering',
              description:
                'Responsibilities\nBuild FastAPI microservices and optimize SQLite composite indexes.\nRequirements\nRequired: Python, SQL, PostgreSQL, REST APIs. B.Tech Computer Science, CGPA 8.0, 2026 graduate. 0-1 years experience.\nPreferred\nFastAPI, Docker',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'CS-101',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
            {
              id: 'showcase-job-2',
              scanId: 'scan-showcase-1',
              companyName: 'CloudScale Systems',
              title: 'Software Engineering Intern',
              originalUrl: 'https://careers.example.com/jobs/swe-intern',
              canonicalUrl: 'https://careers.example.com/jobs/swe-intern',
              location: 'Remote, India',
              country: 'India',
              workArrangement: 'remote',
              employmentType: 'internship',
              department: 'Platform',
              description:
                'Requirements\nPython, SQLite, TypeScript, REST APIs. Fresher / 2026 student.',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'CS-102',
              sourceMetadata: {},
              firstDiscoveredAt: now,
              lastSeenAt: now,
              completenessStatus: 'complete',
              retainedAfterFilter: true,
              filterExclusionReasons: [],
            },
            {
              id: 'showcase-job-3',
              scanId: 'scan-showcase-1',
              companyName: 'CloudScale Systems',
              title: 'Principal Infrastructure Architect',
              originalUrl: 'https://careers.example.com/jobs/principal-arch',
              canonicalUrl: 'https://careers.example.com/jobs/principal-arch',
              location: 'Remote, United States',
              country: 'United States',
              workArrangement: 'remote',
              employmentType: 'full-time',
              department: 'Architecture',
              description:
                'Requirements\n10+ years of professional systems architecture experience. Kubernetes, Go, Terraform.',
              publishedAt: null,
              sourceAts: 'greenhouse',
              sourceRecordId: 'CS-103',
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
      () => document.querySelector('[data-testid="kpi-total-jobs"]')?.textContent?.includes('3'),
      { timeout: 10000 },
    );

    // Save preferences & recalculate so alignment pills show cleanly
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    await page.getByLabel('Preferred Countries').fill('India');
    await page.getByLabel('Skills to Avoid').fill('Kubernetes');
    await page.getByRole('button', { name: 'Save Preferences' }).click();
    await page.getByTestId('preferences-feedback').waitFor({ state: 'visible', timeout: 5000 });
    await page.getByRole('button', { name: 'All' }).click();
    await page.getByRole('button', { name: 'Recalculate Local Matches' }).click();
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="stale-evaluations-banner"]'),
      { timeout: 10000 },
    );

    // Save two jobs & track one application
    await page.getByTestId('job-card-showcase-job-1').getByRole('button', { name: 'Save Job' }).click();
    await page.getByTestId('job-card-showcase-job-2').getByRole('button', { name: 'Save Job' }).click();
    await page.getByTestId('job-card-showcase-job-1').getByRole('button', { name: 'Track Application' }).click();
    const appCard = page.getByTestId('application-card-showcase-job-1');
    await appCard.waitFor({ state: 'visible', timeout: 5000 });
    await appCard.getByLabel('Application Status').selectOption('applied');
    await appCard.getByLabel('Next-Action Date').fill('2026-12-24');
    await appCard.getByLabel('Personal Notes').fill('Applied via official career portal; review SQLite indexing project before interview.');
    await appCard.getByRole('button', { name: 'Save Tracking Details' }).click();

    // 1. Overview Dashboard
    await page.getByRole('button', { name: 'All' }).click();
    await page.getByTestId('dashboard-kpi-grid').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture24BitScreenshot(page, '01-sidepanel-overview-dashboard.png');

    const scrollToNavTop = () =>
      page.evaluate(() => {
        const nav = document.querySelector('.nav-filter-bar');
        if (nav) {
          window.scrollTo(0, nav.getBoundingClientRect().top + window.scrollY - 12);
        }
      });

    // 2. Resume Profile & Skill Evidence Ledger
    await page.getByRole('button', { name: 'Resume', exact: true }).click();
    await page.getByText('Skill Evidence Ledger').scrollIntoViewIfNeeded();
    await page.evaluate(() => {
      const ledger = Array.from(document.querySelectorAll('h2')).find((el) =>
        el.textContent?.includes('Skill Evidence Ledger'),
      );
      if (ledger) {
        window.scrollTo(0, ledger.getBoundingClientRect().top + window.scrollY - 16);
      }
    });
    await capture24BitScreenshot(page, '02-resume-profile-skill-ledger.png');

    // 3. Ranked Job Results & Matching Explanations
    await page.getByRole('button', { name: /Results \(/ }).click();
    await page.getByTestId('job-card-showcase-job-1').waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(() => {
      const card = document.querySelector('[data-testid="job-card-showcase-job-1"]');
      if (card) {
        window.scrollTo(0, card.getBoundingClientRect().top + window.scrollY - 90);
      }
    });
    await capture24BitScreenshot(page, '03-job-results-and-matching.png');

    // 4. Candidate Preferences
    await page.getByRole('button', { name: 'Preferences', exact: true }).click();
    await scrollToNavTop();
    await capture24BitScreenshot(page, '04-candidate-preferences.png');

    // 5. Saved Jobs & Application Tracking
    await page.getByRole('button', { name: /Applications \(/ }).click();
    await scrollToNavTop();
    await capture24BitScreenshot(page, '05-application-tracking.png');

    // 6. Side-by-Side Comparison
    await page.getByRole('button', { name: /Results \(/ }).click();
    await page.getByTestId('job-card-showcase-job-1').getByRole('button', { name: 'Compare' }).click();
    await page.getByTestId('job-card-showcase-job-2').getByRole('button', { name: 'Compare' }).click();
    await page.getByRole('button', { name: 'Open Compare (2)' }).click();
    await page.getByTestId('comparison-table-wrap').waitFor({ state: 'visible', timeout: 5000 });
    await scrollToNavTop();
    await capture24BitScreenshot(page, '06-job-comparison.png');

    // 7. Detailed Job View
    await page.getByRole('button', { name: /Results \(/ }).click();
    await page.getByTestId('job-card-showcase-job-1').getByRole('button', { name: 'View Details' }).click();
    await page.getByTestId('job-detail-view').waitFor({ state: 'visible', timeout: 5000 });
    await page.evaluate(() => {
      const detail = document.querySelector('[data-testid="job-detail-view"]');
      if (detail) {
        window.scrollTo(0, detail.getBoundingClientRect().top + window.scrollY - 12);
      }
    });
    await capture24BitScreenshot(page, '07-job-detail-view.png');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
