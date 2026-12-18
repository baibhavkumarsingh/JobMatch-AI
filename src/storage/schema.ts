export const DATABASE_NAME = 'jobmatch-ai-local-db';
export const DATABASE_VERSION = 8;
export const PROFILE_SCHEMA_VERSION = 1;

export interface SystemMetadataRecord {
  key: string;
  value: string | number | boolean;
  updatedAt: string;
  schemaVersion: number;
}

export const SCHEMA_V1_STORES = {
  systemMetadata: '&key, updatedAt, schemaVersion',
} as const;

export const SCHEMA_V2_STORES = {
  systemMetadata: '&key, updatedAt, schemaVersion',
  candidateProfiles: '&id, documentId, updatedAt, schemaVersion',
  resumeDocuments: '&id, uploadedAt, fileType',
  skillEvidence: '&id, profileId, category, normalizedSkill, verificationStatus',
  extractionMetadata: '&id, profileId, documentId, extractedAt',
  stagingUploads: '&id, createdAt',
} as const;

export const SCHEMA_V3_STORES = {
  ...SCHEMA_V2_STORES,
  discoveredJobs:
    '&id, scanId, canonicalUrl, sourceAts, sourceRecordId, companyName, employmentType, country, lastSeenAt, retainedAfterFilter',
  scanSessions: '&scanId, portalOrigin, state, startedAt, updatedAt',
} as const;

/**
 * Phase 5 schema store definitions.
 * Preserves all Phase 1–4 stores and indexes `discoveryMethod` on scanSessions.
 */
export const SCHEMA_V4_STORES = {
  ...SCHEMA_V3_STORES,
  scanSessions: '&scanId, portalOrigin, state, discoveryMethod, startedAt, updatedAt',
} as const;

/**
 * Phase 6 schema store definitions.
 * Preserves all Phase 1–5 stores and adds `savedJobs` for bookmarks & application tracking.
 */
export const SCHEMA_V5_STORES = {
  ...SCHEMA_V4_STORES,
  savedJobs: '&jobId, canonicalUrl, applicationStatus, savedAt, updatedAt, scanId',
} as const;

/**
 * Phase 6.1 schema store definitions.
 * Preserves all Phase 1–6 v5 stores untouched (without silently converting v5 savedJobs rows)
 * and adds an independent `applicationRecords` store for the 8-status application lifecycle.
 */
export const SCHEMA_V6_STORES = {
  ...SCHEMA_V5_STORES,
  applicationRecords: '&jobId, canonicalUrl, status, appliedAt, nextActionDate, updatedAt, scanId',
} as const;

/**
 * Phase 7 schema store definitions.
 * Preserves all Phase 1–6.1 stores and adds `candidatePreferences` + `jobEvaluations`
 * for preference alignment and profile-version stale evaluation detection.
 */
export const SCHEMA_V7_STORES = {
  ...SCHEMA_V6_STORES,
  candidatePreferences: '&id, updatedAt',
  jobEvaluations: '&jobId, scanId, canonicalUrl, profileRevision, preferencesRevision, stale, evaluatedAt',
} as const;

/**
 * Phase 10.6 schema store definitions.
 * Preserves all Phase 1–7 stores and adds `crawlQueue` + `rejectionRecords`
 * for MV3 persistent queue recovery, lease fencing, and bounded rejection diagnostics.
 */
export const SCHEMA_V8_STORES = {
  ...SCHEMA_V7_STORES,
  crawlQueue: '&taskId, &[scanId+kind+canonicalUrl], [scanId+status+nextAttemptAt], leaseExpiresAt',
  rejectionRecords: '&id, scanId, rejectedAt',
} as const;
