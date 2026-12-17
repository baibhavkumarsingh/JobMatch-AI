export const MAX_RESUME_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export type SupportedResumeFileType = 'pdf' | 'docx';

export const ACCEPTED_RESUME_EXTENSIONS = ['.pdf', '.docx'] as const;

export const ACCEPTED_RESUME_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
] as const;

export type FieldStatus = 'found' | 'unknown';
export type ExtractionConfidence = 'high' | 'medium' | 'low' | 'none';
export type FieldReviewStatus =
  | 'auto_extracted'
  | 'uncertain'
  | 'user_verified'
  | 'user_edited';

export interface FieldProvenance {
  excerpt: string | null;
  pageNumber: number | null;
  location: string | null;
  confidence: ExtractionConfidence;
  reviewStatus: FieldReviewStatus;
}

export interface ExtractedField<T> {
  status: FieldStatus;
  value: T | null;
  provenance: FieldProvenance;
}

export interface AcademicScoreValue {
  raw: string;
  numericValue: number;
  scale: 'cgpa10' | 'cgpa4' | 'percentage' | 'unknown';
}

export interface ExperienceDurationValue {
  months: number;
  formatted: string;
  excludesInternships: boolean;
}

export interface ProjectTitleEntry {
  id: string;
  title: string;
}

export interface ProjectDescriptionEntry {
  projectId: string;
  title: string;
  description: string;
  pageNumber: number | null;
  excerpt: string;
}

export interface ProjectTechnologiesEntry {
  projectId: string;
  title: string;
  technologies: string[];
}

export interface ExperienceEntry {
  id: string;
  role: string;
  organization: string;
  durationText: string;
  months: number | null;
  bullets: string[];
  technologies: string[];
  pageNumber: number | null;
  excerpt: string;
}

/**
 * Strictly 23 top-level candidate profile fields aligned with Deliverable 1 PRD.
 * Every field preserves extracted value, found/unknown status, source excerpt,
 * page/document location, and confidence/review status.
 */
export interface CandidateProfileFields {
  name: ExtractedField<string>;
  country: ExtractedField<string>;
  graduationYear: ExtractedField<number>;
  degree: ExtractedField<string>;
  branchOrSpecialization: ExtractedField<string>;
  university: ExtractedField<string>;
  cgpaOrPercentage: ExtractedField<AcademicScoreValue>;
  totalProfessionalExperience: ExtractedField<ExperienceDurationValue>;
  fresherOrExperiencedStatus: ExtractedField<'fresher' | 'experienced'>;
  programmingLanguages: ExtractedField<string[]>;
  frameworks: ExtractedField<string[]>;
  libraries: ExtractedField<string[]>;
  databases: ExtractedField<string[]>;
  developmentTools: ExtractedField<string[]>;
  cloudTechnologies: ExtractedField<string[]>;
  technicalSkills: ExtractedField<string[]>;
  projects: ExtractedField<ProjectTitleEntry[]>;
  projectDescriptions: ExtractedField<ProjectDescriptionEntry[]>;
  projectTechnologies: ExtractedField<ProjectTechnologiesEntry[]>;
  internshipExperience: ExtractedField<ExperienceEntry[]>;
  professionalExperience: ExtractedField<ExperienceEntry[]>;
  certifications: ExtractedField<string[]>;
  achievements: ExtractedField<string[]>;
}

export const CANDIDATE_PROFILE_FIELD_KEYS: readonly (keyof CandidateProfileFields)[] = [
  'name',
  'country',
  'graduationYear',
  'degree',
  'branchOrSpecialization',
  'university',
  'cgpaOrPercentage',
  'totalProfessionalExperience',
  'fresherOrExperiencedStatus',
  'programmingLanguages',
  'frameworks',
  'libraries',
  'databases',
  'developmentTools',
  'cloudTechnologies',
  'technicalSkills',
  'projects',
  'projectDescriptions',
  'projectTechnologies',
  'internshipExperience',
  'professionalExperience',
  'certifications',
  'achievements',
] as const;

export type SkillEvidenceCategory =
  | 'claimed'
  | 'projectDemonstrated'
  | 'experienceDemonstrated'
  | 'unverified';

export type SkillVerificationStatus =
  | 'auto_classified'
  | 'user_verified'
  | 'user_reclassified';

export interface SkillEvidenceEntry {
  id: string;
  profileId: string;
  normalizedSkill: string;
  originalWording: string;
  category: SkillEvidenceCategory;
  supportingExcerpt: string;
  sourceSection: string;
  pageNumber: number | null;
  verificationStatus: SkillVerificationStatus;
  updatedAt: string;
}

export interface ResumeDocumentMetadata {
  id: string;
  fileName: string;
  fileType: SupportedResumeFileType;
  mimeType: string;
  fileSizeBytes: number;
  pageCount: number;
  extractedCharCount: number;
  isLikelyScanned: boolean;
  uploadedAt: string;
}

export interface ExtractionMetadata {
  id: string;
  profileId: string;
  documentId: string;
  parserEngine: 'pdfjs-dist' | 'mammoth';
  warnings: string[];
  extractedAt: string;
  lastReviewedAt: string | null;
  profileSchemaVersion: number;
}

export interface CandidateProfileRecord {
  id: string;
  documentId: string;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
  fields: CandidateProfileFields;
}

export interface StagedUploadRecord {
  id: string;
  fileName: string;
  fileType: SupportedResumeFileType;
  mimeType: string;
  fileSizeBytes: number;
  buffer: ArrayBuffer;
  createdAt: string;
}

export interface ParsedLine {
  text: string;
  pageNumber: number | null;
  location: string;
  isHeading?: boolean;
}

export interface ParsedDocument {
  fileType: SupportedResumeFileType;
  parserEngine: 'pdfjs-dist' | 'mammoth';
  pageCount: number;
  extractedCharCount: number;
  isLikelyScanned: boolean;
  warnings: string[];
  lines: ParsedLine[];
}

export interface ResumeParsePayload {
  documentMeta: Omit<ResumeDocumentMetadata, 'id' | 'uploadedAt'>;
  warnings: string[];
  parserEngine: 'pdfjs-dist' | 'mammoth';
  fields: CandidateProfileFields;
  skillEvidence: Omit<SkillEvidenceEntry, 'profileId' | 'updatedAt'>[];
}

export interface CandidateProfileBundle {
  profile: CandidateProfileRecord;
  document: ResumeDocumentMetadata;
  extraction: ExtractionMetadata;
  skillEvidence: SkillEvidenceEntry[];
}
