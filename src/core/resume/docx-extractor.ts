import mammoth from 'mammoth';
import type { ParsedDocument, ParsedLine } from '../types/resume';
import { verifyDocumentMagicBytes } from './file-validator';

const MIN_DOCX_READABLE_CHARS = 20;

function extractStructuredLinesFromHtml(html: string): ParsedLine[] {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser is unavailable in this execution context.');
  }

  // Parse Mammoth's HTML offline into a detached DOM tree without ever mounting or executing it.
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const lines: ParsedLine[] = [];

  const walk = (root: Element): void => {
    for (const child of Array.from(root.children)) {
      const tag = child.tagName.toLowerCase();

      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text) {
          lines.push({
            text,
            pageNumber: null,
            location: `DOCX · Heading (${tag.toUpperCase()})`,
            isHeading: true,
          });
        }
        continue;
      }

      if (tag === 'table') {
        const rows = Array.from(child.querySelectorAll('tr'));
        for (const row of rows) {
          const cells = Array.from(row.querySelectorAll('th, td'))
            .map((cell) => (cell.textContent ?? '').replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          if (cells.length > 0) {
            lines.push({
              text: cells.join(' | '),
              pageNumber: null,
              location: 'DOCX · Table',
            });
          }
        }
        continue;
      }

      if (tag === 'ul' || tag === 'ol') {
        const items = Array.from(child.querySelectorAll(':scope > li'));
        for (const item of items) {
          const text = (item.textContent ?? '').replace(/\s+/g, ' ').trim();
          if (text) {
            lines.push({
              text: `• ${text}`,
              pageNumber: null,
              location: 'DOCX · List',
            });
          }
        }
        continue;
      }

      if (tag === 'p') {
        const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text) {
          lines.push({
            text,
            pageNumber: null,
            location: 'DOCX · Paragraph',
          });
        }
        continue;
      }

      walk(child);
    }
  };

  if (doc.body) {
    walk(doc.body);
  }

  return lines;
}

export async function parseDocxBuffer(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const magicCheck = verifyDocumentMagicBytes(buffer, 'docx');
  if (!magicCheck.ok) {
    throw new Error(magicCheck.errorMessage);
  }

  try {
    let result: { value: string };
    try {
      result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    } catch (innerErr) {
      const msg = innerErr instanceof Error ? innerErr.message : String(innerErr);
      const g = globalThis as unknown as { Buffer?: { from(data: ArrayBuffer): unknown } };
      if (msg.includes('Could not find file in options') && g.Buffer) {
        result = await mammoth.convertToHtml({ buffer: g.Buffer.from(buffer) as never });
      } else {
        throw innerErr;
      }
    }

    const lines = extractStructuredLinesFromHtml(result.value);
    const totalChars = lines.reduce(
      (sum, line) => sum + line.text.replace(/\s+/g, '').length,
      0,
    );

    const warnings: string[] = [];
    if (totalChars < MIN_DOCX_READABLE_CHARS) {
      warnings.push(
        totalChars === 0
          ? 'No readable text was found in this DOCX document.'
          : `Very little readable text (${totalChars} characters) was found in this DOCX document.`,
      );
    }

    return {
      fileType: 'docx',
      parserEngine: 'mammoth',
      pageCount: 1,
      extractedCharCount: totalChars,
      isLikelyScanned: false,
      warnings,
      lines,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse DOCX document: ${msg}`);
  }
}
