import { describe, expect, it } from 'vitest';
import {
  detectDomAuthOrCaptchaWall,
  extractPageDomSnapshot,
} from '../../src/core/crawler/dom/dom-job-discovery';
import {
  advancePaginationSafely,
  detectPaginationControl,
} from '../../src/core/crawler/dom/pagination-driver';

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('DOM Listing Discovery (Phase 5)', () => {
  const pageUrl = 'https://careers.example.com/openings';

  it('extracts job listing candidates with confidence/evidence while ignoring nav, login, and blog links', () => {
    const doc = makeDoc(`
      <html>
        <head><title>Example Careers</title></head>
        <body>
          <header>
            <nav>
              <a href="/jobs/featured-header-link">Jobs</a>
              <a href="/about-us">About Us</a>
              <a href="/blog/news">Blog</a>
              <a href="/login">Sign In</a>
            </nav>
          </header>
          <main>
            <ul class="job-list">
              <li class="job-card" data-job-id="101">
                <h3><a href="/jobs/software-engineer-101">Associate Software Engineer</a></h3>
                <span class="job-location">Bengaluru, India</span>
              </li>
              <li class="job-card" data-job-id="102">
                <h3><a href="/jobs/backend-intern-102">Backend Engineering Intern</a></h3>
                <span class="job-location">Remote</span>
              </li>
              <li class="job-card">
                <a href="/jobs/empty-title-103"> </a>
              </li>
              <li class="job-card">
                <a>Missing href element</a>
              </li>
              <li class="job-card">
                <a href="/jobs/software-engineer-101?ref=list">Associate Software Engineer</a>
              </li>
            </ul>
            <a href="/privacy">Privacy Policy</a>
            <a href="/engineering/overview">Engineering Culture Overview</a>
          </main>
        </body>
      </html>
    `);

    const snap = extractPageDomSnapshot(doc, pageUrl);
    expect(snap.blockedByWall).toBeNull();
    expect(snap.candidates.map((c) => c.canonicalUrl)).toEqual([
      'https://careers.example.com/jobs/software-engineer-101',
      'https://careers.example.com/jobs/backend-intern-102',
      'https://careers.example.com/jobs/empty-title-103',
    ]);
    expect(snap.candidates[0]!.confidence).toBeGreaterThanOrEqual(0.6);
    expect(snap.candidates[0]!.locationHint).toBe('Bengaluru, India');
    expect(snap.candidates[0]!.evidence.length).toBeGreaterThan(0);
    // Missing title link preserves candidate URL with null title rather than fabricating one
    expect(snap.candidates[2]!.title).toBeNull();
    // Nav/footer/privacy/blog links were filtered out cleanly; low-confidence general links are below threshold
    expect(
      snap.candidates.some(
        (c) =>
          c.url.includes('/blog') ||
          c.url.includes('/login') ||
          c.url.includes('/privacy') ||
          c.url.includes('/engineering/overview'),
      ),
    ).toBe(false);
  });

  it('detects CAPTCHA widgets and login password walls cleanly', () => {
    const captchaDoc = makeDoc('<div class="cf-turnstile"></div><p>Please verify you are human</p>');
    expect(detectDomAuthOrCaptchaWall(captchaDoc)).toContain('CAPTCHA');

    const loginDoc = makeDoc('<form><h2>Sign In</h2><input type="password" /></form>');
    expect(detectDomAuthOrCaptchaWall(loginDoc)).toContain('sign-in');
  });
});

describe('Bounded Pagination & Safe Control Interaction (Phase 5)', () => {
  const pageUrl = 'https://careers.example.com/jobs?page=1';

  it('detects rel=next and numbered pagination controls accurately', () => {
    const relDoc = makeDoc(`
      <html>
        <head><link rel="next" href="/jobs?page=2" /></head>
        <body></body>
      </html>
    `);
    const rel = detectPaginationControl(relDoc, pageUrl);
    expect(rel.kind).toBe('rel_next');
    expect(rel.nextPageUrl).toBe('https://careers.example.com/jobs?page=2');

    const numberedDoc = makeDoc(`
      <nav aria-label="Pagination">
        <a aria-current="page" href="/jobs?page=1">1</a>
        <a href="/jobs?page=2">2</a>
        <a href="/jobs?page=3">3</a>
      </nav>
    `);
    const num = detectPaginationControl(numberedDoc, pageUrl);
    expect(num.kind).toBe('numbered');
    expect(num.nextPageUrl).toBe('https://careers.example.com/jobs?page=2');
  });

  it('never clicks unrelated Application/Submit/Filter buttons and detects zero-growth Load More', async () => {
    let applyClicked = false;
    let loadMoreClicks = 0;

    const doc = makeDoc(`
      <main>
        <div class="job-card"><a href="/jobs/dev-1">Junior Backend Engineer</a></div>
        <button id="apply-btn" type="button">Apply Now</button>
        <button id="filter-btn" type="button">Clear Filters</button>
        <button id="load-more" type="button">Load More Jobs</button>
      </main>
    `);

    doc.getElementById('apply-btn')?.addEventListener('click', () => {
      applyClicked = true;
    });
    doc.getElementById('load-more')?.addEventListener('click', () => {
      loadMoreClicks++;
      if (loadMoreClicks === 1) {
        const div = doc.createElement('div');
        div.className = 'job-card';
        div.innerHTML = '<a href="/jobs/dev-2">Full Stack Intern</a>';
        doc.querySelector('main')?.appendChild(div);
      }
    });

    const first = await advancePaginationSafely({ doc, pageUrl, waitMs: 0 });
    expect(applyClicked).toBe(false);
    expect(loadMoreClicks).toBe(1);
    expect(first.action).toBe('dom_updated');
    expect(first.newCandidateCount).toBe(1);

    // Second click adds no new listings -> detects plateau
    const second = await advancePaginationSafely({ doc, pageUrl, waitMs: 0 });
    expect(second.action).toBe('no_new_results');
    expect(second.newCandidateCount).toBe(0);
  });

  it('supports bounded infinite scroll and stops when wall appears', async () => {
    const doc = makeDoc(`
      <div class="job-results-list" data-infinite-scroll="true">
        <div class="job-card"><a href="/jobs/dev-1">Software Engineer</a></div>
      </div>
    `);

    let scrolledY: number | null = null;
    const outcome = await advancePaginationSafely({
      doc,
      pageUrl,
      waitMs: 0,
      scrollFn: (y) => {
        scrolledY = y;
      },
    });

    expect(scrolledY).not.toBeNull();
    expect(outcome.action).toBe('no_new_results');

    const wallDoc = makeDoc('<div class="g-recaptcha"></div><button>Load More</button>');
    const wallOutcome = await advancePaginationSafely({ doc: wallDoc, pageUrl, waitMs: 0 });
    expect(wallOutcome.action).toBe('stopped_wall');
  });
});
