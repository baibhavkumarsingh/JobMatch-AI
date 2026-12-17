import { createRequestId } from '../core/messaging/validator';
import type {
  CandidateProfileBundle,
  CandidateProfileFields,
  CandidateProfileRecord,
  ExtractionMetadata,
  ResumeDocumentMetadata,
  ResumeParsePayload,
  SkillEvidenceEntry,
  StagedUploadRecord,
  SupportedResumeFileType,
} from '../core/types/resume';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';
import { markAllEvaluationsStale } from './evaluations-repository';
import { PROFILE_SCHEMA_VERSION } from './schema';

const DEFAULT_PROFILE_ID = 'primary-candidate-profile';

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

export async function purgeExpiredStagedUploads(
  maxAgeMs: number = 15 * 60 * 1000,
  db: JobMatchDatabase = getDatabase(),
): Promise<number> {
  await ensureOpen(db);
  const cutoffIso = new Date(Date.now() - maxAgeMs).toISOString();
  const expired = await db.stagingUploads.where('createdAt').below(cutoffIso).toArray();
  if (expired.length === 0) return 0;
  await db.stagingUploads.bulkDelete(expired.map((r) => r.id));
  return expired.length;
}

/**
 * Stages raw uploaded resume bytes transiently in IndexedDB so the Offscreen Document
 * can read them directly without serializing multi-MB files through runtime messages.
 */
export async function stageUploadedResume(
  input: {
    fileName: string;
    fileType: SupportedResumeFileType;
    mimeType: string;
    fileSizeBytes: number;
    buffer: ArrayBuffer;
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<string> {
  await ensureOpen(db);
  await purgeExpiredStagedUploads(15 * 60 * 1000, db).catch(() => 0);
  const stagingId = createRequestId();
  const record: StagedUploadRecord = {
    id: stagingId,
    fileName: input.fileName,
    fileType: input.fileType,
    mimeType: input.mimeType,
    fileSizeBytes: input.fileSizeBytes,
    buffer: input.buffer,
    createdAt: new Date().toISOString(),
  };
  await db.stagingUploads.put(record);
  return stagingId;
}

export async function readStagedResume(
  stagingId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<StagedUploadRecord | undefined> {
  await ensureOpen(db);
  return db.stagingUploads.get(stagingId);
}

export async function deleteStagedResume(
  stagingId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.stagingUploads.delete(stagingId);
}

/**
 * Saves or replaces the primary candidate profile, document metadata,
 * extraction metadata, and skill evidence entries atomically.
 * Does not touch Phase 1 `systemMetadata`.
 */
export async function saveParsedProfileBundle(
  payload: ResumeParsePayload,
  db: JobMatchDatabase = getDatabase(),
  profileId: string = DEFAULT_PROFILE_ID,
): Promise<CandidateProfileBundle> {
  await ensureOpen(db);
  const now = new Date().toISOString();
  const documentId = `doc_${createRequestId()}`;
  const extractionId = `ext_${createRequestId()}`;

  const existingProfile = await db.candidateProfiles.get(profileId);
  const createdAt = existingProfile?.createdAt ?? now;

  const document: ResumeDocumentMetadata = {
    id: documentId,
    ...payload.documentMeta,
    uploadedAt: now,
  };

  const profile: CandidateProfileRecord = {
    id: profileId,
    documentId,
    schemaVersion: PROFILE_SCHEMA_VERSION,
    createdAt,
    updatedAt: now,
    fields: payload.fields,
  };

  const extraction: ExtractionMetadata = {
    id: extractionId,
    profileId,
    documentId,
    parserEngine: payload.parserEngine,
    warnings: payload.warnings,
    extractedAt: now,
    lastReviewedAt: now,
    profileSchemaVersion: PROFILE_SCHEMA_VERSION,
  };

  const skillEvidence: SkillEvidenceEntry[] = payload.skillEvidence.map((entry) => ({
    ...entry,
    profileId,
    updatedAt: now,
  }));

  await db.transaction(
    'rw',
    [db.candidateProfiles, db.resumeDocuments, db.extractionMetadata, db.skillEvidence],
    async () => {
      // Clear previous resume documents/extractions/skills for this profile slot
      await db.skillEvidence.where('profileId').equals(profileId).delete();
      await db.extractionMetadata.where('profileId').equals(profileId).delete();
      if (existingProfile?.documentId) {
        await db.resumeDocuments.delete(existingProfile.documentId);
      }

      await db.resumeDocuments.put(document);
      await db.candidateProfiles.put(profile);
      await db.extractionMetadata.put(extraction);
      if (skillEvidence.length > 0) {
        await db.skillEvidence.bulkPut(skillEvidence);
      }
    },
  );

  await markAllEvaluationsStale(
    'Candidate resume was replaced or saved; recalculate to refresh match scores.',
    db,
  );
  emitDataChange('profile');
  return { profile, document, extraction, skillEvidence };
}

export async function updateSavedProfileBundle(
  input: {
    profileId?: string;
    fields: CandidateProfileFields;
    skillEvidence: SkillEvidenceEntry[];
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<CandidateProfileBundle> {
  await ensureOpen(db);
  const profileId = input.profileId ?? DEFAULT_PROFILE_ID;
  const now = new Date().toISOString();

  const existingProfile = await db.candidateProfiles.get(profileId);
  if (!existingProfile) {
    throw new Error('Cannot update profile: no stored candidate profile found.');
  }

  const document = await db.resumeDocuments.get(existingProfile.documentId);
  const extraction = await db.extractionMetadata.where('profileId').equals(profileId).first();
  if (!document || !extraction) {
    throw new Error('Stored document or extraction metadata is missing.');
  }

  const updatedProfile: CandidateProfileRecord = {
    ...existingProfile,
    updatedAt: now,
    fields: input.fields,
  };

  const updatedExtraction: ExtractionMetadata = {
    ...extraction,
    lastReviewedAt: now,
  };

  const updatedSkills: SkillEvidenceEntry[] = input.skillEvidence.map((item) => ({
    ...item,
    profileId,
    updatedAt: now,
  }));

  await db.transaction(
    'rw',
    [db.candidateProfiles, db.extractionMetadata, db.skillEvidence],
    async () => {
      await db.candidateProfiles.put(updatedProfile);
      await db.extractionMetadata.put(updatedExtraction);
      await db.skillEvidence.where('profileId').equals(profileId).delete();
      if (updatedSkills.length > 0) {
        await db.skillEvidence.bulkPut(updatedSkills);
      }
    },
  );

  await markAllEvaluationsStale(
    'Candidate profile fields or skill evidence were edited.',
    db,
  );
  emitDataChange('profile');
  return {
    profile: updatedProfile,
    document,
    extraction: updatedExtraction,
    skillEvidence: updatedSkills,
  };
}

export async function loadSavedProfileBundle(
  db: JobMatchDatabase = getDatabase(),
  profileId: string = DEFAULT_PROFILE_ID,
): Promise<CandidateProfileBundle | null> {
  await ensureOpen(db);
  const profile = await db.candidateProfiles.get(profileId);
  if (!profile) {
    return null;
  }

  const [document, extraction, skillEvidence] = await Promise.all([
    db.resumeDocuments.get(profile.documentId),
    db.extractionMetadata.where('profileId').equals(profileId).first(),
    db.skillEvidence.where('profileId').equals(profileId).toArray(),
  ]);

  if (!document || !extraction) {
    return null;
  }

  return {
    profile,
    document,
    extraction,
    skillEvidence,
  };
}

/**
 * Deletes only the candidate profile, resume metadata, extraction metadata,
 * skill evidence, and any staged uploads. Preserves Phase 1 `systemMetadata`.
 */
export async function deleteSavedProfileBundle(
  db: JobMatchDatabase = getDatabase(),
  profileId: string = DEFAULT_PROFILE_ID,
): Promise<void> {
  await ensureOpen(db);
  const existingProfile = await db.candidateProfiles.get(profileId);

  await db.transaction(
    'rw',
    [
      db.candidateProfiles,
      db.resumeDocuments,
      db.extractionMetadata,
      db.skillEvidence,
      db.stagingUploads,
    ],
    async () => {
      await db.skillEvidence.where('profileId').equals(profileId).delete();
      await db.extractionMetadata.where('profileId').equals(profileId).delete();
      if (existingProfile?.documentId) {
        await db.resumeDocuments.delete(existingProfile.documentId);
      }
      await db.candidateProfiles.delete(profileId);
      await db.stagingUploads.clear();
    },
  );
  await markAllEvaluationsStale(
    'Stored candidate profile was deleted.',
    db,
  );
  emitDataChange('profile');
}
