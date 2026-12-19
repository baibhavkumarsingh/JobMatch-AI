import type { AtsPlatformId, DiscoveredJobRecord, JobEmploymentType, JobWorkArrangement } from '../crawler/types/job';
import type { ExtractedJobDetails } from '../crawler/types/generic';
import type {
  JobMatchEvaluation,
  OverallEligibilityStatus,
  PreferenceAlignmentResult,
  ResultCategory,
  SearchExperienceBand,
} from '../matching/types/matching';

export const APPLICATION_STATUSES = [
  'not_applied',
  'preparing',
  'applied',
  'assessment',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const APPLICATION_STATUS_LABELS: Readonly<Record<ApplicationStatus, string>> = {
  not_applied: 'Not Applied',
  preparing: 'Preparing',
  applied: 'Applied',
  assessment: 'Assessment',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export const SUBMITTED_APPLICATION_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'applied',
  'assessment',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
]);

export const IN_PROGRESS_APPLICATION_STATUSES: ReadonlySet<ApplicationStatus> = new Set([
  'applied',
  'assessment',
  'interview',
]);

export interface ApplicationStatusTransition {
  previousStatus: ApplicationStatus | null;
  newStatus: ApplicationStatus;
  timestamp: string;
}

export interface ApplicationRecord {
  jobId: string;
  canonicalUrl: string;
  originalUrl: string;
  scanId: string;
  title: string;
  companyName: string | null;
  location: string | null;
  country: string | null;
  workArrangement: JobWorkArrangement;
  employmentType: JobEmploymentType;
  sourceAts: AtsPlatformId;
  status: ApplicationStatus;
  appliedAt: string | null;
  nextActionDate: string | null;
  externalApplicationUrl: string | null;
  notes: string;
  statusHistory: ApplicationStatusTransition[];
  createdAt: string;
  updatedAt: string;
  manualTrackingDisclaimer: string;
}

/**
 * Pure saved-job bookmark record (strictly separate from ApplicationRecord tracking).
 * Legacy optional fields from Dexie v5 are preserved untouched on upgrade and never
 * silently converted during migration.
 */
export interface SavedJobRecord {
  jobId: string;
  canonicalUrl: string;
  originalUrl: string;
  scanId: string;
  title: string;
  companyName: string | null;
  location: string | null;
  country: string | null;
  workArrangement: JobWorkArrangement;
  employmentType: JobEmploymentType;
  sourceAts: AtsPlatformId;
  savedAt: string;
  updatedAt: string;
  snapshotMatchScore: number | null;
  snapshotEligibilityStatus: OverallEligibilityStatus | null;
  snapshotCategory: ResultCategory | null;
  // Legacy v5 optional properties preserved read-only if upgraded from v5 without silent conversion
  applicationStatus?: string;
  notes?: string;
  appliedAt?: string | null;
}

export interface StoredJobEvaluationRecord {
  jobId: string;
  scanId: string;
  canonicalUrl: string;
  profileRevision: string;
  preferencesRevision: string;
  stale: boolean;
  staleReason: string | null;
  evaluation: JobMatchEvaluation;
  preferenceAlignment: PreferenceAlignmentResult;
  matchedSkills: string[];
  missingSkills: string[];
  relevantProjects: Array<{
    projectTitle: string;
    excerpt: string;
    skills: string[];
  }>;
  experienceRequirementText: string | null;
  evaluatedAt: string;
}

export interface EvaluatedJobItem {
  job: DiscoveredJobRecord;
  extractedDetails: ExtractedJobDetails | null;
  evaluation: JobMatchEvaluation | null;
  preferenceAlignment: PreferenceAlignmentResult | null;
  isStale?: boolean;
  staleReason?: string | null;
  evaluatedProfileRevision?: string | null;
  savedRecord: SavedJobRecord | null;
  applicationRecord: ApplicationRecord | null;
  matchedSkills: string[];
  missingSkills: string[];
  relevantProjects: Array<{
    projectTitle: string;
    excerpt: string;
    skills: string[];
  }>;
  experienceRequirementText: string | null;
  missingFromLatestScan?: boolean;
}

export type ExperienceFilterOption =
  | 'all'
  | 'fresher_0_2'
  | 'mid_3_plus'
  | 'unspecified';

export interface ResultsFilterCriteria {
  searchQuery: string;
  country: string;
  employmentType: 'all' | JobEmploymentType;
  workArrangement: 'all' | JobWorkArrangement;
  minMatchScore: number;
  experienceFilter: ExperienceFilterOption;
  experienceBands?: SearchExperienceBand[];
  eligibilityFilter: 'all' | OverallEligibilityStatus;
  scanIdFilter: string;
}

export const DEFAULT_RESULTS_FILTER_CRITERIA: ResultsFilterCriteria = {
  searchQuery: '',
  country: 'All',
  employmentType: 'all',
  workArrangement: 'all',
  minMatchScore: 0,
  experienceFilter: 'all',
  experienceBands: [],
  eligibilityFilter: 'all',
  scanIdFilter: 'all',
};

export interface ResultsBuckets {
  strongMatches: EvaluatedJobItem[];
  potentialMatches: EvaluatedJobItem[];
  notEligibleOrPoor: EvaluatedJobItem[];
  insufficientData: EvaluatedJobItem[];
  unscored: EvaluatedJobItem[];
}

export interface DashboardMetrics {
  totalDiscoveredJobs: number;
  strongMatches: number;
  potentialMatches: number;
  needsReviewCount: number;
  notEligibleCount: number;
  insufficientDataCount: number;
  savedJobsCount: number;
  applicationsSubmittedCount: number;
  applicationsInProgressCount: number;
  lastScanStatus: string | null;
  lastScanTimestamp: string | null;
  lastScanOrigin: string | null;
}

export interface ComparisonRow {
  attribute: string;
  values: string[];
}
