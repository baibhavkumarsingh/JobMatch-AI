import { describe, expect, it } from 'vitest';
import { validateResumeFileSelection } from '../../src/core/resume/file-validator';
import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import {
  CANDIDATE_PROFILE_FIELD_KEYS,
  type ParsedDocument,
} from '../../src/core/types/resume';

describe('Resume profile extractor & Skill Evidence Ledger', () => {
  it('validates file extensions, MIME types, and size limits', () => {
    expect(
      validateResumeFileSelection({
        name: 'resume.pdf',
        type: 'application/pdf',
        size: 1024,
      }).ok,
    ).toBe(true);

    expect(
      validateResumeFileSelection({
        name: 'resume.docx',
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 2048,
      }).ok,
    ).toBe(true);

    const unsupported = validateResumeFileSelection({
      name: 'resume.doc',
      type: 'application/msword',
      size: 1024,
    });
    expect(unsupported.ok).toBe(false);

    const tooLarge = validateResumeFileSelection({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: 12 * 1024 * 1024,
    });
    expect(tooLarge.ok).toBe(false);
  });

  it('extracts exactly 23 top-level fields and separates Skill Evidence Ledger categories accurately', () => {
    const doc: ParsedDocument = {
      fileType: 'pdf',
      parserEngine: 'pdfjs-dist',
      pageCount: 1,
      extractedCharCount: 650,
      isLikelyScanned: false,
      warnings: [],
      lines: [
        { text: 'Ananya Verma', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Hyderabad, India', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Education', pageNumber: 1, location: 'PDF · Page 1' },
        {
          text: 'B.Tech in Computer Science and Engineering, IIIT Hyderabad, Graduation 2026, CGPA: 8.7/10',
          pageNumber: 1,
          location: 'PDF · Page 1',
        },
        { text: 'Technical Skills', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Python, TypeScript, Docker, SQLite, FastAPI, PostgreSQL', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Familiar with Rust and GraphQL', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Projects', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'QueryPulse', pageNumber: 1, location: 'PDF · Page 1' },
        {
          text: '• Built local analytics tool using SQLite composite indexes to optimize database queries in Python.',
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
          text: '• Developed REST APIs with FastAPI and PostgreSQL.',
          pageNumber: 1,
          location: 'PDF · Page 1',
        },
        { text: 'Certifications', pageNumber: 1, location: 'PDF · Page 1' },
        { text: '• AWS Certified Cloud Practitioner', pageNumber: 1, location: 'PDF · Page 1' },
      ],
    };

    const result = extractCandidateProfileAndLedger(doc);
    const fieldKeys = Object.keys(result.fields);
    expect(fieldKeys).toHaveLength(23);
    expect(fieldKeys.sort()).toEqual([...CANDIDATE_PROFILE_FIELD_KEYS].sort());

    expect(result.fields.name.value).toBe('Ananya Verma');
    expect(result.fields.country.value).toBe('India');
    expect(result.fields.graduationYear.value).toBe(2026);
    expect(result.fields.degree.value).toMatch(/B\.Tech/i);
    expect(result.fields.branchOrSpecialization.value).toMatch(/Computer Science/i);
    expect(result.fields.university.value).toMatch(/IIIT Hyderabad/i);
    expect(result.fields.cgpaOrPercentage.value?.numericValue).toBe(8.7);

    // Internship must not count as full-time professional experience duration.
    expect(result.fields.internshipExperience.value).toHaveLength(1);
    expect(result.fields.professionalExperience.status).toBe('unknown');
    expect(result.fields.totalProfessionalExperience.value?.months).toBe(0);
    expect(result.fields.totalProfessionalExperience.value?.excludesInternships).toBe(true);
    expect(result.fields.fresherOrExperiencedStatus.value).toBe('fresher');

    // Achievements absent -> remains unknown (not fabricated)
    expect(result.fields.achievements.status).toBe('unknown');
    expect(result.fields.achievements.value).toBeNull();

    // Skill Evidence Ledger verification
    const findSkill = (name: string) =>
      result.skillEvidence.find((s) => s.normalizedSkill === name);

    // Docker only appeared in Skills -> claimed
    expect(findSkill('Docker')?.category).toBe('claimed');
    expect(findSkill('Docker')?.supportingExcerpt).toContain('Docker');

    // SQLite & Database Optimization appeared in QueryPulse project -> projectDemonstrated
    expect(findSkill('SQLite')?.category).toBe('projectDemonstrated');
    expect(findSkill('SQLite')?.supportingExcerpt).toContain('SQLite composite indexes');
    expect(findSkill('Database Optimization')?.category).toBe('projectDemonstrated');

    // FastAPI & PostgreSQL appeared in Internship -> experienceDemonstrated
    expect(findSkill('FastAPI')?.category).toBe('experienceDemonstrated');
    expect(findSkill('PostgreSQL')?.category).toBe('experienceDemonstrated');

    // Rust & GraphQL were hedged with "Familiar with" -> unverified
    expect(findSkill('Rust')?.category).toBe('unverified');
    expect(findSkill('GraphQL')?.category).toBe('unverified');
  });

  it('leaves missing fields as unknown when resume contains minimal unstructured text', () => {
    const sparseDoc: ParsedDocument = {
      fileType: 'pdf',
      parserEngine: 'pdfjs-dist',
      pageCount: 1,
      extractedCharCount: 45,
      isLikelyScanned: false,
      warnings: [],
      lines: [{ text: 'Looking for opportunities in software.', pageNumber: 1, location: 'PDF · Page 1' }],
    };

    const result = extractCandidateProfileAndLedger(sparseDoc);
    expect(result.fields.name.status).toBe('unknown');
    expect(result.fields.university.status).toBe('unknown');
    expect(result.fields.cgpaOrPercentage.status).toBe('unknown');
    expect(result.fields.graduationYear.status).toBe('unknown');
    expect(result.fields.projects.status).toBe('unknown');
  });
});
