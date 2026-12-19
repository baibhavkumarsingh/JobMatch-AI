import type { ScanSessionRecord } from '../crawler/types/scan';
import { extractStructuredExperience } from '../matching/extraction/experience-intelligence';
import type { SearchExperienceBand } from '../matching/types/matching';
import {
  APPLICATION_STATUS_LABELS,
  IN_PROGRESS_APPLICATION_STATUSES,
  SUBMITTED_APPLICATION_STATUSES,
  type ApplicationRecord,
  type ComparisonRow,
  type DashboardMetrics,
  type EvaluatedJobItem,
  type ResultsBuckets,
  type ResultsFilterCriteria,
  type SavedJobRecord,
} from './types';

function matchesExperienceBands(
  item: EvaluatedJobItem,
  bands: readonly SearchExperienceBand[],
): boolean {
  if (bands.length === 0) return true;

  const rawExp = item.experienceRequirementText ?? '';
  const structured =
    item.extractedDetails?.experienceIntelligence ??
    (rawExp ? extractStructuredExperience([rawExp]) : null);

  const minY =
    structured?.overallMinYears ?? item.extractedDetails?.minimumExperienceYears.value ?? null;
  const acceptsFresher =
    structured?.acceptsFresherOrGraduate === true ||
    item.job.employmentType === 'internship' ||
    /\b(fresher|fresh\s+graduates?|recent\s+graduates?|new\s+grad(?:uate)?s?|no\s+prior\s+experience|graduate\s+engineer\s+trainee|graduate\s+programme?|campus\s+hiring)\b/i.test(
      rawExp,
    );

  return bands.some((band) => {
    switch (band) {
      case 'graduate_fresher':
        // Must have explicit graduate/fresher acceptance and must not require 3+ years overall.
        return acceptsFresher && (minY === null || minY <= 2);
      case 'zero_to_two':
        return (minY !== null && minY <= 2) || (minY === null && acceptsFresher);
      case 'two_plus':
        return minY !== null && minY >= 2;
    }
  });
}

function matchesExperienceFilter(
  item: EvaluatedJobItem,
  filter: ResultsFilterCriteria['experienceFilter'],
): boolean {
  if (filter === 'all') return true;

  const minY = item.extractedDetails?.minimumExperienceYears.value ?? null;
  const maxY = item.extractedDetails?.maximumExperienceYears.value ?? null;
  const rawExp = (item.experienceRequirementText ?? '').toLowerCase();

  if (filter === 'unspecified') {
    return minY === null && maxY === null && !rawExp;
  }

  if (filter === 'fresher_0_2') {
    if (/\b(fresher|fresh\s+graduate|entry[\s-]level|intern(ship)?|graduate)\b/i.test(rawExp)) {
      return true;
    }
    if (minY !== null) {
      return minY <= 2;
    }
    return minY === null && !rawExp;
  }

  if (minY !== null) {
    return minY >= 3;
  }
  return /\b([3-9]|1\d)\+?\s*(years?|yrs?)\b/i.test(rawExp);
}

/**
 * Deterministically filters evaluated jobs across search, country, employment type,
 * work arrangement, minimum technical match percentage, experience, eligibility, and scan ID.
 */
export function filterEvaluatedJobs(
  items: readonly EvaluatedJobItem[],
  criteria: ResultsFilterCriteria,
): EvaluatedJobItem[] {
  const query = criteria.searchQuery.trim().toLowerCase();
  const countryFilter = criteria.country.trim().toLowerCase();

  return items.filter((item) => {
    if (criteria.scanIdFilter !== 'all' && item.job.scanId !== criteria.scanIdFilter) {
      return false;
    }

    if (query) {
      const haystack = [
        item.job.title,
        item.job.companyName ?? '',
        item.job.location ?? '',
        item.job.department ?? '',
        ...item.matchedSkills,
        ...item.missingSkills,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }

    if (countryFilter && countryFilter !== 'all' && countryFilter !== 'worldwide') {
      const jobCountry = (item.job.country ?? item.job.location ?? '').toLowerCase();
      if (!jobCountry.includes(countryFilter)) {
        return false;
      }
    }

    if (
      criteria.employmentType !== 'all' &&
      item.job.employmentType !== criteria.employmentType
    ) {
      return false;
    }

    if (
      criteria.workArrangement !== 'all' &&
      item.job.workArrangement !== criteria.workArrangement
    ) {
      return false;
    }

    if (criteria.eligibilityFilter !== 'all') {
      if (!item.evaluation || item.evaluation.eligibility.status !== criteria.eligibilityFilter) {
        return false;
      }
    }

    if (criteria.minMatchScore > 0) {
      const score = item.evaluation?.technicalMatch.score ?? null;
      if (score === null || score < criteria.minMatchScore) {
        return false;
      }
    }

    const bands = criteria.experienceBands ?? [];
    if (bands.length > 0) {
      if (!matchesExperienceBands(item, bands)) {
        return false;
      }
    } else if (!matchesExperienceFilter(item, criteria.experienceFilter)) {
      return false;
    }

    return true;
  });
}

export function bucketizeEvaluatedJobs(items: readonly EvaluatedJobItem[]): ResultsBuckets {
  const strongMatches: EvaluatedJobItem[] = [];
  const potentialMatches: EvaluatedJobItem[] = [];
  const notEligibleOrPoor: EvaluatedJobItem[] = [];
  const insufficientData: EvaluatedJobItem[] = [];
  const unscored: EvaluatedJobItem[] = [];

  for (const item of items) {
    if (!item.evaluation) {
      unscored.push(item);
      continue;
    }
    switch (item.evaluation.category) {
      case 'Strong Match':
        strongMatches.push(item);
        break;
      case 'Potential Match':
        potentialMatches.push(item);
        break;
      case 'Not Eligible / Poor Match':
        notEligibleOrPoor.push(item);
        break;
      case 'Insufficient Data':
        insufficientData.push(item);
        break;
    }
  }

  return {
    strongMatches,
    potentialMatches,
    notEligibleOrPoor,
    insufficientData,
    unscored,
  };
}

/**
 * Computes real-time KPI counts from IndexedDB records without conflating saved bookmarks
 * with submitted applications.
 */
export function computeDashboardMetrics(
  evaluatedJobs: readonly EvaluatedJobItem[],
  savedJobs: readonly SavedJobRecord[],
  applicationRecords: readonly ApplicationRecord[],
  scans: readonly ScanSessionRecord[],
): DashboardMetrics {
  const buckets = bucketizeEvaluatedJobs(evaluatedJobs);

  let needsReviewCount = 0;
  let notEligibleCount = 0;

  for (const item of evaluatedJobs) {
    const elig = item.evaluation?.eligibility.status;
    if (elig === 'Needs Review') needsReviewCount++;
    else if (elig === 'Not Eligible') notEligibleCount++;
  }

  const applicationsSubmittedCount = applicationRecords.filter((app) =>
    SUBMITTED_APPLICATION_STATUSES.has(app.status),
  ).length;

  const applicationsInProgressCount = applicationRecords.filter((app) =>
    IN_PROGRESS_APPLICATION_STATUSES.has(app.status),
  ).length;

  const sortedScans = [...scans].sort((a, b) =>
    (b.updatedAt || b.startedAt).localeCompare(a.updatedAt || a.startedAt),
  );
  const latestScan = sortedScans[0] ?? null;

  return {
    totalDiscoveredJobs: evaluatedJobs.length,
    strongMatches: buckets.strongMatches.length,
    potentialMatches: buckets.potentialMatches.length,
    needsReviewCount,
    notEligibleCount,
    insufficientDataCount: buckets.insufficientData.length,
    savedJobsCount: savedJobs.length,
    applicationsSubmittedCount,
    applicationsInProgressCount,
    lastScanStatus: latestScan ? `${latestScan.state} — ${latestScan.statusMessage}` : null,
    lastScanTimestamp: latestScan ? latestScan.finishedAt ?? latestScan.updatedAt : null,
    lastScanOrigin: latestScan?.portalOrigin ?? null,
  };
}

function formatRequirementSkills(
  item: EvaluatedJobItem,
  classification: 'required' | 'preferred',
): string {
  const explanations =
    item.evaluation?.technicalMatch.requirementExplanations.filter(
      (e) => e.classification === classification,
    ) ?? [];

  if (explanations.length > 0) {
    return explanations
      .map((e) => `${e.normalizedSkill ?? e.originalRequirement} (${e.matched ? 'matched' : 'missing'})`)
      .join(', ');
  }

  const extracted =
    classification === 'required'
      ? item.extractedDetails?.requiredTechnicalSkills.value
      : item.extractedDetails?.preferredTechnicalSkills.value;
  if (extracted && extracted.length > 0) {
    return extracted.join(', ');
  }
  return 'Unknown / Not specified';
}

/**
 * Builds an aligned side-by-side matrix comparing 2 to 4 selected jobs across
 * match score, eligibility, required/preferred skills, evidence quality, experience,
 * degree, CGPA, location, employment type, description completeness, and tracking status.
 */
export function buildComparisonMatrix(selectedItems: readonly EvaluatedJobItem[]): {
  ok: true;
  rows: ComparisonRow[];
} | {
  ok: false;
  reason: string;
} {
  if (selectedItems.length < 2) {
    return { ok: false, reason: 'Select at least 2 jobs to compare side by side.' };
  }
  if (selectedItems.length > 4) {
    return { ok: false, reason: 'You can compare up to 4 jobs at a time.' };
  }

  const formatScore = (item: EvaluatedJobItem): string => {
    if (!item.evaluation) return 'Profile required';
    if (item.evaluation.technicalMatch.status === 'insufficient_data') {
      return 'Insufficient data';
    }
    return `${item.evaluation.technicalMatch.score ?? 0}% (${item.evaluation.category})`;
  };

  const rows: ComparisonRow[] = [
    {
      attribute: 'Job Title',
      values: selectedItems.map((i) => i.job.title),
    },
    {
      attribute: 'Company',
      values: selectedItems.map((i) => i.job.companyName ?? 'Unknown'),
    },
    {
      attribute: 'Match Score',
      values: selectedItems.map(formatScore),
    },
    {
      attribute: 'Eligibility',
      values: selectedItems.map((i) => i.evaluation?.eligibility.status ?? 'Pending profile'),
    },
    {
      attribute: 'Preference Alignment',
      values: selectedItems.map((i) => {
        const p = i.preferenceAlignment;
        if (!p || p.status === 'no_preferences_configured') return 'No preferences set';
        if (p.status === 'insufficient_job_data') return 'Unknown job fields';
        const warn =
          p.avoidedSkillConflicts.length > 0
            ? ` (Avoid: ${p.avoidedSkillConflicts.join(', ')})`
            : '';
        return `${p.score}% aligned${warn}`;
      }),
    },
    {
      attribute: 'Required Skills',
      values: selectedItems.map((i) => formatRequirementSkills(i, 'required')),
    },
    {
      attribute: 'Preferred Skills',
      values: selectedItems.map((i) => formatRequirementSkills(i, 'preferred')),
    },
    {
      attribute: 'Evidence Quality',
      values: selectedItems.map((i) =>
        i.evaluation ? i.evaluation.evidenceQualityScore.toFixed(2) : 'Unknown (no profile)',
      ),
    },
    {
      attribute: 'Relevant Projects',
      values: selectedItems.map((i) =>
        i.relevantProjects.length > 0
          ? i.relevantProjects.map((p) => `${p.projectTitle} (${p.skills.join(', ')})`).join('; ')
          : 'None linked',
      ),
    },
    {
      attribute: 'Experience',
      values: selectedItems.map((i) => i.experienceRequirementText ?? 'Unknown / Not specified'),
    },
    {
      attribute: 'Degree',
      values: selectedItems.map(
        (i) =>
          i.extractedDetails?.degreeRequirement.value ??
          i.extractedDetails?.educationRequirement.value ??
          'Unknown / Not specified',
      ),
    },
    {
      attribute: 'CGPA',
      values: selectedItems.map(
        (i) => i.extractedDetails?.cgpaOrPercentageRequirement.value ?? 'Unknown / Not specified',
      ),
    },
    {
      attribute: 'Location & Arrangement',
      values: selectedItems.map(
        (i) => `${i.job.location ?? i.job.country ?? 'Unknown'} (${i.job.workArrangement})`,
      ),
    },
    {
      attribute: 'Employment Type',
      values: selectedItems.map((i) => i.job.employmentType),
    },
    {
      attribute: 'Description Completeness',
      values: selectedItems.map((i) =>
        i.job.completenessStatus === 'complete'
          ? 'Complete'
          : i.job.description
            ? 'Partial'
            : 'Partial / Missing description',
      ),
    },
    {
      attribute: 'Application Status',
      values: selectedItems.map((i) =>
        i.applicationRecord
          ? APPLICATION_STATUS_LABELS[i.applicationRecord.status]
          : i.savedRecord
            ? 'Not tracked (Saved bookmark only)'
            : 'Not tracked',
      ),
    },
    {
      attribute: 'Original URL',
      values: selectedItems.map((i) => `${i.job.sourceAts} — ${i.job.originalUrl}`),
    },
  ];

  return { ok: true, rows };
}

export interface ScanHistorySummary {
  hostname: string;
  platformLabel: string;
  jobsDiscovered: number;
  uniqueJobs: number;
  duplicateCount: number;
  filteredOutCount: number;
  completeDescriptions: number;
  incompleteDescriptions: number;
  evaluatedMatchesCount: number;
}

export function computeScanHistorySummary(
  scan: ScanSessionRecord,
  allEvaluatedJobs: readonly EvaluatedJobItem[],
): ScanHistorySummary {
  let hostname = scan.portalOrigin;
  try {
    hostname = new URL(scan.portalUrl).hostname;
  } catch {
    hostname = scan.portalOrigin;
  }

  const jobsInScan = allEvaluatedJobs.filter((i) => i.job.scanId === scan.scanId);
  const completeFromJobs = jobsInScan.filter((i) => i.job.completenessStatus === 'complete').length;
  const incompleteFromJobs = jobsInScan.length - completeFromJobs;
  const evaluatedFromJobs = jobsInScan.filter(
    (i) => i.evaluation?.technicalMatch.status === 'computed',
  ).length;

  const platformLabel = scan.atsDetection.adapterAvailable
    ? `ATS: ${scan.atsDetection.platform}`
    : `Generic (${scan.discoveryMethod ?? 'dom_listings'})`;

  const uniqueJobs = jobsInScan.length > 0 ? jobsInScan.length : scan.jobsDiscovered;
  const filteredOutCount = Math.max(0, scan.jobsDiscovered - scan.jobsRetained);

  return {
    hostname,
    platformLabel,
    jobsDiscovered: scan.jobsDiscovered,
    uniqueJobs,
    duplicateCount: scan.duplicateCount,
    filteredOutCount,
    completeDescriptions: scan.descriptionsExtracted ?? completeFromJobs,
    incompleteDescriptions: scan.incompleteDescriptions ?? incompleteFromJobs,
    evaluatedMatchesCount:
      evaluatedFromJobs > 0 ? evaluatedFromJobs : scan.matchedJobsCount ?? 0,
  };
}
