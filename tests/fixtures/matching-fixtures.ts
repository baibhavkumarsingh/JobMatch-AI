import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import type { CandidateProfileBundle, ParsedDocument } from '../../src/core/types/resume';

export function buildJuniorCandidateBundle(options?: {
  omitCgpa?: boolean;
}): CandidateProfileBundle {
  const now = '2026-12-17T10:00:00.000Z';
  const lines = [
    { text: 'Ananya Verma', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Bengaluru, India', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Education', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: options?.omitCgpa
        ? 'B.Tech Computer Science, IIIT Hyderabad, Graduation 2026'
        : 'B.Tech Computer Science, IIIT Hyderabad, Graduation 2026, CGPA: 8.4/10',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    { text: 'Technical Skills', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: 'Python, SQL, SQLite, FastAPI, PostgreSQL, Docker',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    { text: 'Familiar with Rust', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Projects', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'QueryPulse', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: '• Built a database optimization project using Python, SQLite and composite indexes to improve query performance.',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    { text: 'Internship Experience', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: 'Backend Intern | FinStack | 2 months',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    {
      text: '• Built backend REST APIs using FastAPI and PostgreSQL.',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    { text: 'Certifications', pageNumber: 1, location: 'PDF · Page 1' },
    { text: '• AWS Certified Cloud Practitioner', pageNumber: 1, location: 'PDF · Page 1' },
  ];

  const doc: ParsedDocument = {
    fileType: 'pdf',
    parserEngine: 'pdfjs-dist',
    pageCount: 1,
    extractedCharCount: lines.map((l) => l.text).join(' ').length,
    isLikelyScanned: false,
    warnings: [],
    lines,
  };

  const payload = extractCandidateProfileAndLedger(doc);
  const profileId = 'fixture-profile-1';
  const documentId = 'fixture-doc-1';

  return {
    profile: {
      id: profileId,
      documentId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
      fields: payload.fields,
    },
    document: {
      id: documentId,
      fileName: 'ananya_resume.pdf',
      fileType: 'pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 24576,
      pageCount: 1,
      extractedCharCount: doc.extractedCharCount,
      isLikelyScanned: false,
      uploadedAt: now,
    },
    extraction: {
      id: 'fixture-ext-1',
      profileId,
      documentId,
      parserEngine: 'pdfjs-dist',
      warnings: [],
      extractedAt: now,
      lastReviewedAt: now,
      profileSchemaVersion: 1,
    },
    skillEvidence: payload.skillEvidence.map((s) => ({
      ...s,
      profileId,
      updatedAt: now,
    })),
  };
}
