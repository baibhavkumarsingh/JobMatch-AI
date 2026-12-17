import { describe, expect, it } from 'vitest';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';

describe('ATS Portal Detector', () => {
  it('detects all five supported ATS platforms from verified hostnames and paths', () => {
    const gh = detectAtsPortal({ url: 'https://boards.greenhouse.io/vaulttec/jobs/123' });
    expect(gh.platform).toBe('greenhouse');
    expect(gh.status).toBe('detected');
    expect(gh.boardToken).toBe('vaulttec');
    expect(gh.adapterAvailable).toBe(true);
    expect(gh.requiredOrigins).toContain('https://boards-api.greenhouse.io');

    const lever = detectAtsPortal({ url: 'https://jobs.lever.co/acme-corp' });
    expect(lever.platform).toBe('lever');
    expect(lever.boardToken).toBe('acme-corp');
    expect(lever.adapterAvailable).toBe(true);

    const sr = detectAtsPortal({ url: 'https://careers.smartrecruiters.com/ExampleCo' });
    expect(sr.platform).toBe('smartrecruiters');
    expect(sr.boardToken).toBe('ExampleCo');
    expect(sr.adapterAvailable).toBe(true);

    const ashby = detectAtsPortal({ url: 'https://jobs.ashbyhq.com/linear' });
    expect(ashby.platform).toBe('ashby');
    expect(ashby.boardToken).toBe('linear');
    expect(ashby.adapterAvailable).toBe(true);

    const wd = detectAtsPortal({
      url: 'https://acme.wd5.myworkdayjobs.com/en-US/ExternalCareers',
    });
    expect(wd.platform).toBe('workday');
    expect(wd.status).toBe('detected');
    expect(wd.adapterAvailable).toBe(true);
    expect(wd.workdayMeta).toEqual({
      tenant: 'acme',
      instance: 'wd5',
      site: 'ExternalCareers',
    });
  });

  it('marks incomplete ATS URLs as ambiguous and adapterAvailable = false', () => {
    const ambiguousGh = detectAtsPortal({ url: 'https://boards.greenhouse.io/' });
    expect(ambiguousGh.platform).toBe('greenhouse');
    expect(ambiguousGh.status).toBe('ambiguous');
    expect(ambiguousGh.adapterAvailable).toBe(false);

    const ambiguousWd = detectAtsPortal({ url: 'https://acme.wd5.myworkdayjobs.com/en-US/' });
    expect(ambiguousWd.platform).toBe('workday');
    expect(ambiguousWd.status).toBe('ambiguous');
    expect(ambiguousWd.adapterAvailable).toBe(false);
  });

  it('marks unknown company portals and invalid URLs as unsupported without guessing', () => {
    const customPortal = detectAtsPortal({ url: 'https://careers.example.com/jobs?q=greenhouse' });
    expect(customPortal.platform).toBe('unknown');
    expect(customPortal.status).toBe('unsupported');
    expect(customPortal.adapterAvailable).toBe(false);

    const badProtocol = detectAtsPortal({ url: 'chrome://extensions' });
    expect(badProtocol.platform).toBe('unknown');
    expect(badProtocol.status).toBe('unsupported');
    expect(badProtocol.requiredOrigins).toEqual([]);
  });
});
