import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const ROOT = process.cwd();

const EXPECTED_PERMISSIONS = [
  'sidePanel',
  'offscreen',
  'storage',
  'tabs',
  'alarms',
  'scripting',
];
const EXPECTED_OPTIONAL_HOSTS = ['https://*/*', 'http://*/*'];
const EXPECTED_CSP = "script-src 'self'; object-src 'self';";

const FORBIDDEN_PATTERNS = [
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /(^|\/)src(\/|$)/i,
  /(^|\/)tests(\/|$)/i,
  /(^|\/)scripts(\/|$)/i,
  /(^|\/)\.env/i,
  /\.map$/i,
  /\.ts$/i,
  /\.tsx$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.log$/i,
];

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

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function extractZipWithPython(zipPath, destDir) {
  execFileSync(
    'python',
    [
      '-c',
      [
        'import sys, zipfile, pathlib',
        'zf = zipfile.ZipFile(sys.argv[1], "r")',
        'bad = zf.testzip()',
        'assert bad is None, f"Corrupt zip member: {bad}"',
        'zf.extractall(sys.argv[2])',
      ].join('; '),
      zipPath,
      destDir,
    ],
    { stdio: 'pipe' },
  );
}

function walkRelativeFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkRelativeFiles(full, base));
    } else if (entry.isFile()) {
      out.push(path.relative(base, full).replace(/\\/g, '/'));
    }
  }
  return out.sort();
}

async function verifyExtractedExtensionBoots(extractedDir, manifest, label, executablePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `jobmatch-rel-e2e-${label}-`));
  const consoleErrors = [];
  const pageErrors = [];

  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath,
    headless: false,
    args: [
      '--headless=new',
      `--disable-extensions-except=${extractedDir}`,
      `--load-extension=${extractedDir}`,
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
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`chrome-extension://${extensionId}/${manifest.side_panel.default_path}`, {
      waitUntil: 'domcontentloaded',
    });

    await page.waitForFunction(
      () => document.querySelector('[data-testid="overall-status"]')?.textContent?.trim() === 'System Ready',
      { timeout: 15000 },
    );

    if (consoleErrors.length > 0 || pageErrors.length > 0) {
      throw new Error(
        `Extracted ${label} runtime errors: ${consoleErrors.join('; ')} | ${pageErrors.join('; ')}`,
      );
    }
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const releaseManifestPath = path.join(ROOT, 'release', 'release-manifest.json');
  const releaseManifest = JSON.parse(fs.readFileSync(releaseManifestPath, 'utf8'));
  const executablePath = findPlaywrightChromiumExecutable();
  if (!executablePath) {
    throw new Error('Playwright Chromium executable not found for extracted ZIP boot test.');
  }

  for (const browserKey of ['chrome', 'edge']) {
    const entry = releaseManifest.packages[browserKey];
    const zipPath = path.join(ROOT, entry.packageFilename);
    if (!fs.existsSync(zipPath)) {
      throw new Error(`Missing release ZIP: ${zipPath}`);
    }

    const actualSize = fs.statSync(zipPath).size;
    const actualSha = sha256File(zipPath);
    if (actualSize !== entry.packageSizeBytes) {
      throw new Error(`Size mismatch for ${browserKey}: expected ${entry.packageSizeBytes}, got ${actualSize}`);
    }
    if (actualSha !== entry.sha256) {
      throw new Error(`SHA-256 mismatch for ${browserKey}: expected ${entry.sha256}, got ${actualSha}`);
    }

    const tmpExtract = fs.mkdtempSync(path.join(os.tmpdir(), `jobmatch-extract-${browserKey}-`));
    try {
      extractZipWithPython(zipPath, tmpExtract);
      const files = walkRelativeFiles(tmpExtract);

      for (const rel of files) {
        if (FORBIDDEN_PATTERNS.some((re) => re.test(rel))) {
          throw new Error(`Forbidden file found inside ${browserKey} ZIP: ${rel}`);
        }
      }

      const requiredExact = [
        'manifest.json',
        'background.js',
        'sidepanel.html',
        'offscreen.html',
        'content-scripts/content.js',
        'icons/icon-16.png',
        'icons/icon-32.png',
        'icons/icon-48.png',
        'icons/icon-128.png',
      ];
      for (const reqFile of requiredExact) {
        if (!files.includes(reqFile)) {
          throw new Error(`Missing required file in ${browserKey} ZIP: ${reqFile}`);
        }
      }
      if (!files.some((f) => /^assets\/pdf\.worker-.*\.mjs$/.test(f))) {
        throw new Error(`Missing bundled pdf.worker-*.mjs in ${browserKey} ZIP`);
      }
      if (!files.some((f) => /^assets\/sidepanel-.*\.css$/.test(f))) {
        throw new Error(`Missing sidepanel CSS asset in ${browserKey} ZIP`);
      }

      const manifestRaw = fs.readFileSync(path.join(tmpExtract, 'manifest.json'), 'utf8');
      if (manifestRaw.includes('<all_urls>')) {
        throw new Error(`Manifest in ${browserKey} contains forbidden <all_urls>`);
      }

      const manifest = JSON.parse(manifestRaw);
      if (manifest.manifest_version !== 3) {
        throw new Error(`Expected manifest_version 3 in ${browserKey}, got ${manifest.manifest_version}`);
      }
      if (manifest.name !== 'JobMatch AI' || manifest.version !== pkg.version) {
        throw new Error(`Manifest name/version mismatch in ${browserKey}: ${manifest.name} ${manifest.version}`);
      }
      if (manifest.version_name !== releaseManifest.versionName) {
        throw new Error(`version_name mismatch in ${browserKey}: ${manifest.version_name}`);
      }
      if (JSON.stringify(manifest.permissions) !== JSON.stringify(EXPECTED_PERMISSIONS)) {
        throw new Error(`Unexpected permissions in ${browserKey}: ${JSON.stringify(manifest.permissions)}`);
      }
      if (JSON.stringify(manifest.optional_host_permissions) !== JSON.stringify(EXPECTED_OPTIONAL_HOSTS)) {
        throw new Error(`Unexpected optional_host_permissions in ${browserKey}`);
      }
      if (manifest.content_security_policy?.extension_pages !== EXPECTED_CSP) {
        throw new Error(`Unexpected CSP in ${browserKey}`);
      }
      if (manifest.side_panel?.default_path !== 'sidepanel.html') {
        throw new Error(`Unexpected side_panel.default_path in ${browserKey}`);
      }
      if (browserKey === 'edge' && manifest.author !== 'JobMatch AI') {
        throw new Error(`Edge manifest missing author field`);
      }

      await verifyExtractedExtensionBoots(tmpExtract, manifest, browserKey, executablePath);
      entry.buildVerificationStatus = 'VERIFIED_EXTRACTED_PACKAGE';
      console.log(
        `[Verify] ${browserKey} ZIP PASSED: ${files.length} files, MV3 v${manifest.version} (${manifest.version_name}), SHA-256 ${actualSha}`,
      );
    } finally {
      fs.rmSync(tmpExtract, { recursive: true, force: true });
    }
  }

  releaseManifest.packages.chrome.verifiedAtUtc = new Date().toISOString();
  releaseManifest.packages.edge.verifiedAtUtc = releaseManifest.packages.chrome.verifiedAtUtc;
  fs.writeFileSync(releaseManifestPath, JSON.stringify(releaseManifest, null, 2) + '\n', 'utf8');
  console.log('[Verify] Updated release/release-manifest.json with VERIFIED_EXTRACTED_PACKAGE status.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
