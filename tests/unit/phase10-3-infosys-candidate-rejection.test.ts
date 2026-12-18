import { describe, expect, it } from 'vitest';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { extractSnapshotWithReadinessWait } from '../../src/core/crawler/dom/dom-readiness';
import { detectPaginationControl } from '../../src/core/crawler/dom/pagination-driver';

describe('Phase 10.3: Infosys DOM candidate rejection & loading indicator fixes', () => {
  it('1. Valid job cards with mat-card-title / plain div titles inside job-filters-layout are extracted accurately', () => {
    document.body.innerHTML = `
      <main class="job-filters-layout">
        <mat-card class="job-card" data-job-id="INFY-301">
          <mat-card-title>QlikSense Developer</mat-card-title>
          <div class="company-name">Infosys Limited</div>
          <div class="location">Bengaluru, India</div>
          <div class="work-experience">Work Experience of 3 Years to 5 Years</div>
          <div class="skills">QlikSense, SQL</div>
          <button type="button">Apply</button>
        </mat-card>
        <div class="job-card" data-job-id="INFY-302">
          <div>Astronomer (CI/CD, Terraform)</div>
          <div class="company-name">Infosys Limited</div>
          <div class="location">Pune, India</div>
          <div class="work-experience">Work Experience of 2 Years to 4 Years</div>
          <div class="skills">Terraform, CI/CD</div>
          <button type="button">Apply</button>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.candidates).toHaveLength(2);
    expect(snap.candidates[0]?.title).toBe('QlikSense Developer');
    expect(snap.candidates[0]?.companyHint).toBe('Infosys Limited');
    expect(snap.candidates[0]?.locationHint).toBe('Bengaluru, India');
    expect(snap.candidates[0]?.experienceHint).toContain('3 Years to 5 Years');
    expect(snap.candidates[0]?.verifiedJobId).toBe('INFY-301');
    expect(snap.candidates[0]?.urlKind).toBe('listing_page_fallback');

    expect(snap.candidates[1]?.title).toBe('Astronomer (CI/CD, Terraform)');
    expect(snap.candidates[1]?.verifiedJobId).toBe('INFY-302');
    expect(snap.diagnostics?.acceptedCount).toBe(2);
  });

  it('2. Nested wrapper elements holding multiple job cards are rejected as nested_wrapper without inflating count', () => {
    document.body.innerHTML = `
      <main>
        <div class="job-listing-wrapper">
          <div class="job-card">
            <h3>Backend Java Engineer</h3>
            <div class="location">Chennai, India</div>
            <div class="work-experience">2 - 4 Years</div>
            <button>Apply</button>
          </div>
          <div class="job-card">
            <h3>Frontend Angular Engineer</h3>
            <div class="location">Hyderabad, India</div>
            <div class="work-experience">1 - 3 Years</div>
            <button>Apply</button>
          </div>
          <div class="job-card">
            <h3>Cloud DevOps Engineer</h3>
            <div class="location">Pune, India</div>
            <div class="work-experience">3 - 5 Years</div>
            <button>Apply</button>
          </div>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    expect(snap.candidates).toHaveLength(3);
    expect(snap.diagnostics?.rejectedByReason.nested_wrapper).toBeGreaterThanOrEqual(1);
  });

  it('3. Missing-title elements are recorded in rejectedByReason.missing_title', () => {
    document.body.innerHTML = `
      <main>
        <div class="job-card">
          <div class="location">Bengaluru, India</div>
          <div class="work-experience">3 - 5 Years</div>
          <button type="button">Apply</button>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    expect(snap.candidates).toHaveLength(0);
    expect(snap.diagnostics?.rejectedByReason.missing_title).toBe(1);
  });

  it('4. Navigation, footer, and filter-sidebar elements are rejected as in_nav_or_footer', () => {
    document.body.innerHTML = `
      <header><nav><ul><li>Jobs</li><li>About</li></ul></nav></header>
      <aside class="filter-sidebar"><ul><li class="job-filter">India</li></ul></aside>
      <footer><ul><li>Privacy</li><li>Terms</li></ul></footer>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    expect(snap.candidates).toHaveLength(0);
    expect(snap.diagnostics?.rejectedByReason.in_nav_or_footer).toBeGreaterThanOrEqual(5);
  });

  it('5. Hidden or permanently mounted spinner does NOT trigger pageAppearsLoading', async () => {
    document.body.innerHTML = `
      <main class="lazy-loading-container">
        <mat-spinner style="display: none"></mat-spinner>
        <div class="loading-overlay" aria-hidden="true">Loading...</div>
        <div class="spinner-wrapper" hidden></div>
        <mat-card class="job-card" data-job-id="INFY-401">
          <h3>Data Platform Engineer</h3>
          <div class="company-name">Infosys Limited</div>
          <div class="location">Bengaluru, India</div>
          <button>Apply</button>
        </mat-card>
      </main>
    `;

    const res = await extractSnapshotWithReadinessWait(
      document,
      'https://career.infosys.com/jobs?countrycode=IN',
      { maxWaitMs: 300, pollIntervalMs: 25 },
    );

    expect(res.snapshot.candidates).toHaveLength(1);
    expect(res.snapshot.diagnostics?.pageAppearsLoading).toBe(false);
    expect(res.snapshot.diagnostics?.waitCyclesMs).toBe(0);
  });

  it('6. Active visible loading spinner with 0 cards triggers pageAppearsLoading', () => {
    document.body.innerHTML = `
      <app-root>
        <mat-spinner role="progressbar"></mat-spinner>
      </app-root>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    expect(snap.candidates).toHaveLength(0);
    expect(snap.diagnostics?.pageAppearsLoading).toBe(true);
  });

  it('7. Pagination controls are detected accurately alongside job cards', () => {
    document.body.innerHTML = `
      <main>
        <mat-card class="job-card" data-job-id="INFY-501">
          <h3>Security Analyst</h3>
          <div class="location">Pune, India</div>
          <button>Apply</button>
        </mat-card>
        <mat-paginator>
          <button type="button" aria-label="Next page">Next</button>
        </mat-paginator>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    const pag = detectPaginationControl(document, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.diagnostics?.paginationControlCount).toBeGreaterThanOrEqual(1);
    expect(pag.kind).toBe('next_link');
  });

  it('8. Expanded/mat-expansion-panel cards are not skipped by exp selector and duplicate cards deduplicate', () => {
    document.body.innerHTML = `
      <main>
        <mat-expansion-panel class="job-card expanded" data-job-id="INFY-601">
          <mat-panel-title>Full Stack TypeScript Engineer</mat-panel-title>
          <div class="company-name">Infosys Limited</div>
          <div class="location">Bengaluru, India</div>
          <div class="work-experience">2 - 4 Years</div>
          <button>Apply</button>
        </mat-expansion-panel>
        <mat-expansion-panel class="job-card expanded" data-job-id="INFY-601">
          <mat-panel-title>Full Stack TypeScript Engineer</mat-panel-title>
          <div class="company-name">Infosys Limited</div>
          <div class="location">Bengaluru, India</div>
          <div class="work-experience">2 - 4 Years</div>
          <button>Apply</button>
        </mat-expansion-panel>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    expect(snap.candidates).toHaveLength(1);
    expect(snap.candidates[0]?.title).toBe('Full Stack TypeScript Engineer');
    expect(snap.candidates[0]?.verifiedJobId).toBe('INFY-601');
  });
});
