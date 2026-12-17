import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResumeDashboard } from '../../src/components/resume/ResumeDashboard';
import * as transport from '../../src/core/messaging/transport';
import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import type { ParsedDocument } from '../../src/core/types/resume';
import * as repo from '../../src/storage/resume-repository';

function buildMockParsedPayload() {
  const doc: ParsedDocument = {
    fileType: 'pdf',
    parserEngine: 'pdfjs-dist',
    pageCount: 1,
    extractedCharCount: 300,
    isLikelyScanned: false,
    warnings: [],
    lines: [
      { text: 'Neha Singh', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'Education', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'B.Tech CS, VIT Vellore 2026 CGPA: 8.9/10', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'Skills', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'TypeScript, Docker', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'Projects', pageNumber: 1, location: 'PDF · Page 1' },
      { text: 'JobMatch Prep', pageNumber: 1, location: 'PDF · Page 1' },
      { text: '• Built parser using TypeScript.', pageNumber: 1, location: 'PDF · Page 1' },
    ],
  };
  const payload = extractCandidateProfileAndLedger(doc);
  payload.documentMeta.fileName = 'neha_resume.pdf';
  payload.documentMeta.fileSizeBytes = 2048;
  return payload;
}

describe('ResumeDashboard UI workflows', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects unsupported file formats with a clear validation error', async () => {
    vi.spyOn(repo, 'loadSavedProfileBundle').mockResolvedValue(null);

    render(<ResumeDashboard />);

    const input = screen.getByLabelText('Choose resume file');
    const badFile = new File(['hello'], 'resume.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [badFile] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Unsupported file format/i);
    });
  });

  it('uploads, parses locally, allows editing & saving, and supports deleting profile', async () => {
    const now = new Date().toISOString();
    const payload = buildMockParsedPayload();

    vi.spyOn(repo, 'loadSavedProfileBundle').mockResolvedValue(null);
    vi.spyOn(repo, 'stageUploadedResume').mockResolvedValue('stage-1');
    vi.spyOn(repo, 'deleteStagedResume').mockResolvedValue();

    const sendSpy = vi.spyOn(transport, 'sendExtensionMessage').mockImplementation(async (msg) => {
      if (msg.type === 'ENSURE_OFFSCREEN') {
        return { ok: true, respondedAt: now, data: { ready: true, created: false } };
      }
      if (msg.type === 'PARSE_RESUME') {
        return { ok: true, respondedAt: now, data: payload };
      }
      return {
        ok: false,
        respondedAt: now,
        error: { code: 'INVALID_MESSAGE', message: 'Unexpected', context: 'ui' },
      };
    });

    const saveSpy = vi.spyOn(repo, 'saveParsedProfileBundle').mockImplementation(async (input) => ({
      profile: {
        id: 'primary-candidate-profile',
        documentId: 'doc-1',
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now,
        fields: input.fields,
      },
      document: {
        id: 'doc-1',
        ...input.documentMeta,
        uploadedAt: now,
      },
      extraction: {
        id: 'ext-1',
        profileId: 'primary-candidate-profile',
        documentId: 'doc-1',
        parserEngine: input.parserEngine,
        warnings: input.warnings,
        extractedAt: now,
        lastReviewedAt: now,
        profileSchemaVersion: 1,
      },
      skillEvidence: input.skillEvidence.map((s) => ({
        ...s,
        profileId: 'primary-candidate-profile',
        updatedAt: now,
      })),
    }));

    const deleteSpy = vi.spyOn(repo, 'deleteSavedProfileBundle').mockResolvedValue();

    render(<ResumeDashboard />);

    const input = screen.getByLabelText('Choose resume file');
    const pdfBytes = new TextEncoder().encode('%PDF-1.4\n...');
    const file = new File([pdfBytes], 'neha_resume.pdf', { type: 'application/pdf' });
    // Ensure arrayBuffer() exists in happy-dom File
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => pdfBytes.buffer,
    });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText(/Review Extracted Profile/i)).toBeInTheDocument();
    });

    expect(sendSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Full Name')).toHaveValue('Neha Singh');

    // Edit Country field
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'India' } });

    // Confirm and save
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Save Profile' }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });
    expect(saveSpy.mock.calls[0]?.[0].fields.country.value).toBe('India');
    expect(screen.getByText(/Saved Candidate Profile/i)).toBeInTheDocument();

    // Delete stored profile
    fireEvent.click(screen.getByRole('button', { name: 'Delete Profile' }));
    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/Saved Candidate Profile/i)).not.toBeInTheDocument();
  });

  it('displays clear error state when Offscreen parsing fails or times out', async () => {
    const now = new Date().toISOString();
    vi.spyOn(repo, 'loadSavedProfileBundle').mockResolvedValue(null);
    vi.spyOn(repo, 'stageUploadedResume').mockResolvedValue('stage-2');
    const deleteStagedSpy = vi.spyOn(repo, 'deleteStagedResume').mockResolvedValue();

    vi.spyOn(transport, 'sendExtensionMessage').mockImplementation(async (msg) => {
      if (msg.type === 'ENSURE_OFFSCREEN') {
        return { ok: true, respondedAt: now, data: { ready: true, created: false } };
      }
      return {
        ok: false,
        respondedAt: now,
        error: {
          code: 'TIMEOUT',
          message: 'Timed out after 20000 ms waiting for offscreen response.',
          context: 'offscreen',
        },
      };
    });

    render(<ResumeDashboard />);

    const input = screen.getByLabelText('Choose resume file');
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'slow.pdf', {
      type: 'application/pdf',
    });
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer,
    });

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/\[TIMEOUT\]/);
    });
    expect(deleteStagedSpy).toHaveBeenCalledWith('stage-2');
  });
});
