import type { SkillCategoryKey } from '../../resume/skill-catalog';

export type RequirementType =
  | 'skill'
  | 'experience'
  | 'education'
  | 'graduation_year'
  | 'cgpa'
  | 'location_work_auth'
  | 'employment_type'
  | 'responsibility'
  | 'other_condition';

export type RequirementClassification = 'required' | 'preferred' | 'uncertain';

export interface JobRequirement {
  id: string;
  originalText: string;
  normalizedValue: string | null;
  requirementType: RequirementType;
  classification: RequirementClassification;
  isMandatory: boolean;
  sourceExcerpt: string;
  confidence: 'high' | 'medium' | 'low';
  reviewStatus: 'auto_classified' | 'needs_review';
}

export type EmploymentTypeOption =
  | 'full-time'
  | 'internship'
  | 'contract'
  | 'part-time'
  | 'unknown';

export type RemoteScopeOption = 'worldwide' | 'country_specific' | 'unknown';

export interface JobDescriptionInput {
  id?: string;
  title: string;
  company?: string;
  url?: string;
  location?: string;
  country?: string;
  isRemote?: boolean;
  remoteScope?: RemoteScopeOption;
  employmentType?: EmploymentTypeOption;
  requiredSkills?: string[];
  preferredSkills?: string[];
  requiredExperienceText?: string;
  educationText?: string;
  graduationYearText?: string;
  cgpaText?: string;
  workAuthorizationText?: string;
  responsibilities?: string[];
  otherMandatoryConditions?: string[];
  rawText?: string;
}

export interface CandidateMatchPreferences {
  preferredEmploymentTypes?: Array<'full-time' | 'internship' | 'contract' | 'part-time'>;
  authorizedCountries?: string[];
  willingToRelocate?: boolean;
}

export interface TaxonomySkillEntry {
  canonical: string;
  category: SkillCategoryKey;
  aliases: readonly string[];
  /**
   * Explicit one-way parent concepts supported by this skill.
   * Example: PostgreSQL/SQLite support 'SQL' and 'Database Fundamentals',
   * while 'SQL' does NOT imply 'SQLite' or 'PostgreSQL'.
   */
  supportsParents?: readonly string[];
}

export type MatchEvidenceTier =
  | 'professional_experience'
  | 'internship_experience'
  | 'project_demonstrated'
  | 'certification'
  | 'claimed_only'
  | 'unverified'
  | 'missing';

export type MatchMechanism =
  | 'exact'
  | 'alias'
  | 'parent_inference'
  | 'unverified'
  | 'missing';

export interface RequirementMatchExplanation {
  requirementId: string;
  originalRequirement: string;
  normalizedSkill: string | null;
  classification: RequirementClassification;
  matched: boolean;
  matchMechanism?: MatchMechanism;
  viaChildSkill?: string | null;
  evidenceCategory: MatchEvidenceTier;
  evidenceWeight: number;
  supportingExcerpt: string | null;
  sourceSection: string | null;
  pageNumber: number | null;
  requirementConfidence?: 'high' | 'medium' | 'low';
  requirementReviewStatus?: 'auto_classified' | 'needs_review';
  requirementSourceExcerpt?: string;
  explanation: string;
}

export type EligibilityGateId =
  | 'experience'
  | 'degree'
  | 'graduation_year'
  | 'cgpa'
  | 'location_work_auth'
  | 'employment_type';

export type EligibilityCheckStatus = 'pass' | 'fail' | 'needs_review' | 'not_applicable';

export interface EligibilityCheckResult {
  gate: EligibilityGateId;
  label: string;
  status: EligibilityCheckStatus;
  mandatory: boolean;
  reason: string;
  jdExcerpt: string | null;
  candidateExcerpt: string | null;
}

export type OverallEligibilityStatus = 'Eligible' | 'Needs Review' | 'Not Eligible';

export type ResultCategory =
  | 'Strong Match'
  | 'Potential Match'
  | 'Not Eligible / Poor Match'
  | 'Insufficient Data';

export interface TechnicalMatchResult {
  status: 'computed' | 'insufficient_data';
  insufficientDataReason: string | null;
  score: number | null;
  sReq: number | null;
  sPref: number | null;
  usedNoPreferredFormula: boolean;
  projectScore: number | null;
  bm25Raw: number;
  matchedRequiredCount: number;
  requiredCount: number;
  matchedPreferredCount: number;
  preferredCount: number;
  requirementExplanations: RequirementMatchExplanation[];
  scoreFormulaSummary?: string;
}

export type PreferredWorkArrangement = 'remote' | 'hybrid' | 'onsite' | 'flexible';

export type SearchExperienceBand = 'graduate_fresher' | 'zero_to_two' | 'two_plus';

export interface CandidatePreferencesRecord {
  id: string;
  preferredCountries: string[];
  preferredCitiesOrRegions: string[];
  workArrangements: PreferredWorkArrangement[];
  employmentTypes: Array<'full-time' | 'internship' | 'contract' | 'part-time'>;
  preferredDepartmentsOrCategories: string[];
  preferredSkills: string[];
  avoidedSkills: string[];
  preferredExperienceMinYears: number | null;
  preferredExperienceMaxYears: number | null;
  minimumCompensation: number | null;
  compensationCurrency: string | null;
  searchExperienceBands?: SearchExperienceBand[];
  updatedAt: string;
}

export type PreferenceCheckDimension =
  | 'countries'
  | 'cities'
  | 'work_arrangement'
  | 'employment_type'
  | 'department'
  | 'preferred_skills'
  | 'avoided_skills'
  | 'experience_range'
  | 'compensation';

export type PreferenceCheckStatus = 'aligned' | 'partial' | 'mismatch' | 'unknown';

export interface PreferenceCheckDetail {
  dimension: PreferenceCheckDimension;
  label: string;
  status: PreferenceCheckStatus;
  preferenceValue: string;
  jobValue: string;
  reason: string;
}

export interface PreferenceAlignmentResult {
  status: 'computed' | 'no_preferences_configured' | 'insufficient_job_data';
  score: number | null;
  alignedCount: number;
  mismatchCount: number;
  unknownCount: number;
  avoidedSkillConflicts: string[];
  checks: PreferenceCheckDetail[];
  formulaNote: string;
}

export interface JobMatchEvaluation {
  jobId: string;
  jobTitle: string;
  company: string;
  jobUrl: string;
  technicalMatch: TechnicalMatchResult;
  eligibility: {
    status: OverallEligibilityStatus;
    checks: EligibilityCheckResult[];
  };
  category: ResultCategory;
  extractedRequirements: JobRequirement[];
  evidenceQualityScore: number;
  dataCompletenessScore: number;
  evaluatedAt: string;
}
