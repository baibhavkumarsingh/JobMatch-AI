import { describe, expect, it } from 'vitest';
import { parseDocxBuffer } from '../../src/core/resume/docx-extractor';
import { buildTestDocxBuffer } from '../fixtures/docx-builder';

describe('DOCX resume extractor (mammoth)', () => {
  it('extracts headings, paragraphs, and tables from a valid DOCX', async () => {
    const docxBuf = await buildTestDocxBuffer({
      headings: [
        { text: 'Rohan Kulkarni', level: 1 },
        { text: 'Education', level: 2 },
      ],
      paragraphs: [
        'B.E. Information Technology, Pune University (2025) CGPA: 8.8/10',
        'Skills: TypeScript, React, PostgreSQL',
      ],
      tableRows: [
        ['Project', 'Stack'],
        ['TraceVault', 'Python, SQLite, Docker'],
      ],
    });

    const parsed = await parseDocxBuffer(docxBuf);
    expect(parsed.fileType).toBe('docx');
    expect(parsed.parserEngine).toBe('mammoth');
    expect(parsed.warnings).toHaveLength(0);

    expect(
      parsed.lines.some((l) => l.isHeading && l.text === 'Education'),
    ).toBe(true);
    expect(
      parsed.lines.some((l) => l.location === 'DOCX · Table' && l.text.includes('TraceVault | Python, SQLite, Docker')),
    ).toBe(true);
  });

  it('warns cleanly when a DOCX contains no readable text', async () => {
    const emptyDocx = await buildTestDocxBuffer({
      paragraphs: ['   '],
    });

    const parsed = await parseDocxBuffer(emptyDocx);
    expect(parsed.extractedCharCount).toBe(0);
    expect(parsed.warnings[0]).toMatch(/No readable text/i);
  });

  it('rejects malformed or non-DOCX files cleanly', async () => {
    const fakeDoc = new TextEncoder().encode('Legacy binary .doc content').buffer;
    await expect(parseDocxBuffer(fakeDoc)).rejects.toThrow(/valid DOCX \(ZIP\) header/i);

    // Valid PK signature but corrupted zip payload
    const corruptZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xff, 0x00]).buffer;
    await expect(parseDocxBuffer(corruptZip)).rejects.toThrow(/Failed to parse DOCX document/i);
  });
});
