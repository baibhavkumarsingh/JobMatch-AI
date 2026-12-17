import { sanitizeDisplayFileName } from '../utils/url-safety';
import {
  ACCEPTED_RESUME_EXTENSIONS,
  ACCEPTED_RESUME_MIME_TYPES,
  MAX_RESUME_FILE_SIZE_BYTES,
  type SupportedResumeFileType,
} from '../types/resume';

export interface ValidatedResumeFileMeta {
  fileName: string;
  fileType: SupportedResumeFileType;
  mimeType: string;
  fileSizeBytes: number;
}

export type FileValidationResult =
  | { ok: true; meta: ValidatedResumeFileMeta }
  | { ok: false; errorMessage: string };

export function validateResumeFileSelection(
  file: Pick<File, 'name' | 'type' | 'size'>,
  maxBytes: number = MAX_RESUME_FILE_SIZE_BYTES,
): FileValidationResult {
  const fileName = sanitizeDisplayFileName(file.name);
  if (!fileName) {
    return { ok: false, errorMessage: 'Selected file has no valid file name.' };
  }

  const lower = fileName.toLowerCase();
  const matchedExt = ACCEPTED_RESUME_EXTENSIONS.find((ext) => lower.endsWith(ext));
  if (!matchedExt) {
    return {
      ok: false,
      errorMessage: `Unsupported file format for "${fileName}". Only PDF (.pdf) and Word (.docx) resumes are supported.`,
    };
  }

  const fileType: SupportedResumeFileType = matchedExt === '.pdf' ? 'pdf' : 'docx';
  const mimeType = (file.type || '').toLowerCase().trim();

  if (mimeType) {
    const isPdfMime = mimeType === 'application/pdf';
    const isDocxMime =
      mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    if (fileType === 'pdf' && !isPdfMime) {
      return {
        ok: false,
        errorMessage: `Invalid MIME type "${file.type}" for a PDF file.`,
      };
    }
    if (fileType === 'docx' && !isDocxMime) {
      const acceptedList = ACCEPTED_RESUME_MIME_TYPES.join(', ');
      return {
        ok: false,
        errorMessage: `Invalid MIME type "${file.type}" for a DOCX file (expected ${acceptedList}).`,
      };
    }
  }

  if (file.size <= 0) {
    return {
      ok: false,
      errorMessage: `File "${fileName}" is empty (0 bytes).`,
    };
  }

  if (file.size > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return {
      ok: false,
      errorMessage: `File "${fileName}" exceeds the maximum allowed size of ${maxMb} MB.`,
    };
  }

  return {
    ok: true,
    meta: {
      fileName,
      fileType,
      mimeType:
        mimeType ||
        (fileType === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      fileSizeBytes: file.size,
    },
  };
}

/**
 * Verifies file header magic bytes before invoking binary parsers.
 */
export function verifyDocumentMagicBytes(
  buffer: ArrayBuffer,
  expectedType: SupportedResumeFileType,
): { ok: true } | { ok: false; errorMessage: string } {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 4) {
    return {
      ok: false,
      errorMessage: 'The uploaded file is too small or truncated to be a valid document.',
    };
  }

  if (expectedType === 'pdf') {
    // Allow minor leading whitespace/BOM before %PDF-
    const headerSlice = new TextDecoder('ascii').decode(bytes.slice(0, Math.min(32, bytes.length)));
    if (!headerSlice.includes('%PDF-')) {
      return {
        ok: false,
        errorMessage: 'The file does not contain a valid %PDF- signature and may be corrupted.',
      };
    }
    return { ok: true };
  }

  // DOCX files are ZIP containers starting with PK\x03\x04 (or empty ZIP PK\x05\x06)
  const isZip =
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06));

  if (!isZip) {
    return {
      ok: false,
      errorMessage:
        'The file does not have a valid DOCX (ZIP) header. Legacy .doc binary files are not supported.',
    };
  }

  return { ok: true };
}
