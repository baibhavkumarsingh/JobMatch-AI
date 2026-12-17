import type { DiscoveredJobRecord } from '../types/job';
import type { ScanFilters } from '../types/scan';

export interface FilterApplicationResult {
  jobs: DiscoveredJobRecord[];
  retainedCount: number;
  excludedCount: number;
}

/**
 * Applies explicit user-selected filters SEPARATELY from discovery.
 * Critical invariants:
 * - Never filters by job title (e.g. never excludes senior titles by title alone).
 * - Preserves jobs with 'unknown' employment type or unclear experience so Phase 3 eligibility decides.
 * - Records explicit exclusion reasons when an active filter excludes a job.
 */
export function applyJobFilters(
  jobs: readonly DiscoveredJobRecord[],
  filters: ScanFilters,
): FilterApplicationResult {
  let retainedCount = 0;
  let excludedCount = 0;

  if (filters.scopeMode === 'entire_accessible_portal') {
    const out = jobs.map((job) => ({
      ...job,
      retainedAfterFilter: true,
      filterExclusionReasons: [],
    }));
    return {
      jobs: out,
      retainedCount: out.length,
      excludedCount: 0,
    };
  }

  const targetCountry = filters.country.trim().toLowerCase();
  const isWorldwide = !targetCountry || targetCountry === 'worldwide';
  const allowedEmploymentTypes = new Set<string>(filters.employmentTypes);

  const processed = jobs.map((job) => {
    const reasons: string[] = [];

    // 1. Country filter (Worldwide accepts all; specific country keeps matching country or remote worldwide/unknown)
    if (!isWorldwide) {
      const jobCountry = job.country?.trim().toLowerCase() ?? null;
      if (jobCountry && jobCountry !== targetCountry) {
        reasons.push(`Excluded by country filter (job is in ${job.country}; filter is ${filters.country}).`);
      }
    }

    // 2. Employment type filter (never exclude 'unknown' employment type)
    if (allowedEmploymentTypes.size > 0 && job.employmentType !== 'unknown') {
      if (!allowedEmploymentTypes.has(job.employmentType)) {
        reasons.push(
          `Excluded by employment type filter (${job.employmentType} not in [${filters.employmentTypes.join(', ')}]).`,
        );
      }
    }

    const retained = reasons.length === 0;
    if (retained) {
      retainedCount++;
    } else {
      excludedCount++;
    }

    return {
      ...job,
      retainedAfterFilter: retained,
      filterExclusionReasons: reasons,
    };
  });

  return {
    jobs: processed,
    retainedCount,
    excludedCount,
  };
}
