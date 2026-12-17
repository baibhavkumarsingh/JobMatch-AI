import type { DiscoveryMethod, ExtractedJobDetails, GenericMatchSummary } from './generic';

export type AtsPlatformId =
  | 'greenhouse'
  | 'lever'
  | 'smartrecruiters'
  | 'ashby'
  | 'workday'
  | 'generic'
  | 'unknown';

export type JobWorkArrangement = 'remote' | 'hybrid' | 'onsite' | 'unknown';

export type JobEmploymentType =
  | 'full-time'
  | 'internship'
  | 'contract'
  | 'part-time'
  | 'unknown';

export type JobCompletenessStatus = 'complete' | 'partial';

export interface DiscoveredJobRecord {
  id: string;
  scanId: string;
  companyName: string | null;
  title: string;
  originalUrl: string;
  canonicalUrl: string;
  location: string | null;
  country: string | null;
  workArrangement: JobWorkArrangement;
  employmentType: JobEmploymentType;
  department: string | null;
  description: string | null;
  publishedAt: string | null;
  sourceAts: AtsPlatformId;
  sourceRecordId: string | null;
  sourceMetadata: Record<string, string | number | boolean | null>;
  firstDiscoveredAt: string;
  lastSeenAt: string;
  completenessStatus: JobCompletenessStatus;
  retainedAfterFilter: boolean;
  filterExclusionReasons: string[];
  discoveryMethod?: DiscoveryMethod;
  extractedDetails?: ExtractedJobDetails;
  matchSummary?: GenericMatchSummary;
}
