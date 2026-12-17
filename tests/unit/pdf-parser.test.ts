import { describe, expect, it } from 'vitest';
import { parsePdfBuffer } from '../../src/core/resume/pdf-extractor';
import { buildTestPdfBuffer } from '../fixtures/pdf-builder';

describe('PDF resume extractor (pdfjs-dist)', () => {
  it('extracts text and page numbers from a valid one-page PDF', async () => {
    const pdfBuf = buildTestPdfBuffer([
      [
        { text: 'Aarav Sharma', x: 50, y: 740 },
        { text: 'Bengaluru, India', x: 50, y: 722 },
        { text: 'Education', x: 50, y: 690 },
        { text: 'B.Tech Computer Science and Engineering, NIT Surathkal (2026) CGPA: 8.6/10', x: 50, y: 672 },
      ],
    ]);

    const parsed = await parsePdfBuffer(pdfBuf);
    expect(parsed.fileType).toBe('pdf');
    expect(parsed.parserEngine).toBe('pdfjs-dist');
    expect(parsed.pageCount).toBe(1);
    expect(parsed.isLikelyScanned).toBe(false);
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.lines.some((l) => l.text.includes('Aarav Sharma') && l.pageNumber === 1)).toBe(
      true,
    );
  });

  it('extracts multi-page PDFs and preserves page provenance', async () => {
    const pdfBuf = buildTestPdfBuffer([
      [
        { text: 'Priya Nair', x: 50, y: 740 },
        { text: 'Projects: Built QueryPulse with SQLite composite indexes to optimize queries.', x: 50, y: 700 },
      ],
      [
        { text: 'Certifications', x: 50, y: 740 },
        { text: 'AWS Certified Cloud Practitioner (2025)', x: 50, y: 720 },
      ],
    ]);

    const parsed = await parsePdfBuffer(pdfBuf);
    expect(parsed.pageCount).toBe(2);
    expect(parsed.isLikelyScanned).toBe(false);
    expect(parsed.lines.some((l) => l.pageNumber === 1 && l.text.includes('QueryPulse'))).toBe(true);
    expect(parsed.lines.some((l) => l.pageNumber === 2 && l.text.includes('AWS'))).toBe(true);
  });

  it('reads two-column PDFs left column before right column without interleaving', async () => {
    const leftOps = Array.from({ length: 10 }, (_, idx) => ({
      text: `LeftLine${idx + 1}`,
      x: 40,
      y: 700 - idx * 20,
    }));
    const rightOps = Array.from({ length: 10 }, (_, idx) => ({
      text: `RightLine${idx + 1}`,
      x: 340,
      y: 700 - idx * 20,
    }));

    const pdfBuf = buildTestPdfBuffer([[...leftOps, ...rightOps]]);
    const parsed = await parsePdfBuffer(pdfBuf);
    const texts = parsed.lines.map((l) => l.text);

    const lastLeftIndex = texts.indexOf('LeftLine10');
    const firstRightIndex = texts.indexOf('RightLine1');
    expect(lastLeftIndex).toBeGreaterThan(-1);
    expect(firstRightIndex).toBeGreaterThan(lastLeftIndex);
  });

  it('flags empty or image-only PDFs with no extractable text as likely scanned', async () => {
    const emptyPdf = buildTestPdfBuffer([[]]);
    const parsed = await parsePdfBuffer(emptyPdf);

    expect(parsed.pageCount).toBe(1);
    expect(parsed.extractedCharCount).toBe(0);
    expect(parsed.isLikelyScanned).toBe(true);
    expect(parsed.warnings[0]).toMatch(/scanned or image-only/i);
  });

  it('rejects malformed or corrupted PDF bytes cleanly', async () => {
    const malformed = new TextEncoder().encode('NOT-A-PDF-CORRUPT-BYTES').buffer;
    await expect(parsePdfBuffer(malformed)).rejects.toThrow(/%PDF- signature/i);

    const brokenPdfBody = new TextEncoder().encode('%PDF-1.4\nbroken-xref-body').buffer;
    await expect(parsePdfBuffer(brokenPdfBody)).rejects.toThrow(/Failed to parse PDF document/i);
  });
});
