import type { JobEmploymentType, JobWorkArrangement } from './job';
import type { StructuredExperienceIntelligence } from '../../matching/extraction/experience-intelligence';

export type DiscoveryMethod =
  | 'ats_api'
  | 'json_ld'
  | 'sitemap'
  | 'dom_listings'
  | 'hybrid_generic';

export type ExtractedFieldConfidence = 'high' | 'medium' | 'low' | 'none';

export interface ExtractedJdField<T> {
  value: T | null;
  provenance: string | null;
  confidence: ExtractedFieldConfidence;
  explicit: boolean;
  needsReview: boolean;
}

/**
 * 26 structured fields extracted from accessible job detail pages / JobPosting JSON-LD.
 */
export interface ExtractedJobDetails {
  jobTitle: ExtractedJdField<string>;
  companyName: ExtractedJdField<string>;
  department: ExtractedJdField<string>;
  employmentType: ExtractedJdField<JobEmploymentType>;
  workArrangement: ExtractedJdField<JobWorkArrangement>;
  jobLocation: ExtractedJdField<string>;
  country: ExtractedJdField<string>;
  salary: ExtractedJdField<string>;
  experienceRequirement: ExtractedJdField<string>;
  minimumExperienceYears: ExtractedJdField<number>;
  maximumExperienceYears: ExtractedJdField<number>;
  educationRequirement: ExtractedJdField<string>;
  degreeRequirement: ExtractedJdField<string>;
  graduationYearRequirement: ExtractedJdField<string>;
  cgpaOrPercentageRequirement: ExtractedJdField<string>;
  requiredTechnicalSkills: ExtractedJdField<string[]>;
  preferredTechnicalSkills: ExtractedJdField<string[]>;
  programmingLanguages: ExtractedJdField<string[]>;
  frameworksAndLibraries: ExtractedJdField<string[]>;
  databasesAndDataTech: ExtractedJdField<string[]>;
  cloudAndInfraTech: ExtractedJdField<string[]>;
  responsibilities: ExtractedJdField<string[]>;
  qualifications: ExtractedJdField<string[]>;
  certifications: ExtractedJdField<string[]>;
  descriptionText: ExtractedJdField<string>;
  applicationDeadline: ExtractedJdField<string>;
  experienceIntelligence?: StructuredExperienceIntelligence;
}

export interface JsonLdJobPosting {
  title: string | null;
  descriptionHtmlOrText: string | null;
  identifier: string | null;
  url: string | null;
  datePosted: string | null;
  validThrough: string | null;
  employmentType: string | null;
  hiringOrganizationName: string | null;
  department: string | null;
  location: string | null;
  country: string | null;
  applicantLocationRequirements: string | null;
  jobLocationType: string | null;
  baseSalary: string | null;
  experienceRequirements: string | null;
  educationRequirements: string | null;
  qualifications: string | null;
  responsibilities: string | null;
  skills: string | null;
}

export interface DomJobCandidate {
  url: string;
  canonicalUrl: string;
  urlKind?: 'job_detail' | 'listing_page_fallback';
  verifiedJobId?: string | null;
  cardKey?: string | null;
  title: string | null;
  companyHint?: string | null;
  locationHint: string | null;
  experienceHint?: string | null;
  skillsHint?: string[];
  descriptionHint?: string | null;
  confidence: number;
  evidence: string[];
}

export type PaginationControlKind =
  | 'numbered'
  | 'next_link'
  | 'rel_next'
  | 'load_more'
  | 'infinite_scroll'
  | 'none';

export interface PaginationDetection {
  kind: PaginationControlKind;
  label: string | null;
  nextPageUrl: string | null;
  confidence: number;
  evidence: string[];
}

export interface SitemapDiscoveryLimits {
  maxDepth: number;
  maxSitemapFiles: number;
  maxUrlsInspected: number;
  maxResponseBytes: number;
  maxScanDurationMs: number;
}

export const DEFAULT_SITEMAP_LIMITS: SitemapDiscoveryLimits = {
  maxDepth: 2,
  maxSitemapFiles: 8,
  maxUrlsInspected: 250,
  maxResponseBytes: 2 * 1024 * 1024, // 2 MB per response
  maxScanDurationMs: 45_000,
};

export interface GenericInteractionLimits {
  maxPaginationPages: number;
  maxLoadMoreClicks: number;
  maxScrollAttempts: number;
  maxScrollNoGrowthStreak: number;
  maxDetailPagesPerScan: number;
  maxDetailResponseBytes: number;
  initialDetailBatchSize: number;
  consumerSliceSize: number;
  maxPendingDetailBacklog: number;
  lowPendingDetailWatermark: number;
}

export const DEFAULT_GENERIC_LIMITS: GenericInteractionLimits = {
  maxPaginationPages: 15,
  maxLoadMoreClicks: 10,
  maxScrollAttempts: 12,
  maxScrollNoGrowthStreak: 2,
  maxDetailPagesPerScan: 120,
  maxDetailResponseBytes: 2 * 1024 * 1024,
  initialDetailBatchSize: 30,
  consumerSliceSize: 10,
  maxPendingDetailBacklog: 60,
  lowPendingDetailWatermark: 15,
};

export interface DomRejectionSample {
  reason: string;
  tag: string;
  classes: string;
  textPreview: string;
}

export interface DomDiscoveryDiagnostics {
  readyState: string;
  pageUrl: string;
  snapshotTimestamp: string;
  visibleCardCandidates: number;
  selectorMatches: number;
  acceptedCount: number;
  rejectedByReason: Record<string, number>;
  rejectionSamples?: DomRejectionSample[];
  paginationControlCount: number;
  pagesActuallyInspected: number;
  domChangesObserved: number;
  waitCyclesMs: number;
  pageAppearsLoading: boolean;
  pageAppearsEmpty: boolean;
}

export interface GenericMatchSummary {
  status: 'computed' | 'insufficient_data';
  score: number | null;
  eligibilityStatus: 'Eligible' | 'Needs Review' | 'Not Eligible';
  category: 'Strong Match' | 'Potential Match' | 'Not Eligible / Poor Match' | 'Insufficient Data';
  matchedSkillCount: number;
  missingSkillCount: number;
}
