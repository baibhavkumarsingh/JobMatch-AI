import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import type { ParsedDocument, ParsedLine } from '../types/resume';
import { verifyDocumentMagicBytes } from './file-validator';

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_READABLE_CHARS_TOTAL = 40;
const Y_LINE_TOLERANCE = 3.5;

function configurePdfWorker(): void {
  const g = globalThis as unknown as {
    pdfjsWorker?: { WorkerMessageHandler?: unknown };
  };
  if (g.pdfjsWorker?.WorkerMessageHandler) {
    return;
  }

  if (pdfjsLib.GlobalWorkerOptions.workerSrc !== pdfWorkerUrl) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }
}

function groupItemsIntoLines(items: PositionedTextItem[]): string[] {
  if (items.length === 0) {
    return [];
  }

  const sorted = [...items].sort((a, b) => {
    const dy = b.y - a.y;
    if (Math.abs(dy) > Y_LINE_TOLERANCE) {
      return dy;
    }
    return a.x - b.x;
  });

  const rows: PositionedTextItem[][] = [];
  for (const item of sorted) {
    const lastRow = rows[rows.length - 1];
    const anchor = lastRow?.[0];
    if (lastRow && anchor && Math.abs(anchor.y - item.y) <= Y_LINE_TOLERANCE) {
      lastRow.push(item);
    } else {
      rows.push([item]);
    }
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEndX: number | null = null;

    for (const token of row) {
      const text = token.str;
      if (!text) continue;
      if (prevEndX !== null) {
        const gap = token.x - prevEndX;
        if (gap > 2.0 && !lineText.endsWith(' ') && !text.startsWith(' ')) {
          lineText += ' ';
        }
      }
      lineText += text;
      prevEndX = token.x + Math.max(token.width, 0);
    }

    const cleaned = lineText.replace(/\s+/g, ' ').trim();
    if (cleaned.length > 0) {
      lines.push(cleaned);
    }
  }

  return lines;
}

/**
 * Reconstructs reading order for single-column and simple two-column pages.
 * If text items split cleanly across a mid-page vertical gutter with substantial content
 * on both sides, reads left column top-to-bottom then right column top-to-bottom.
 */
function reconstructPageLines(items: PositionedTextItem[], pageWidth: number): string[] {
  const nonEmpty = items.filter((i) => i.str.trim().length > 0);
  if (nonEmpty.length === 0) {
    return [];
  }

  const effectiveWidth =
    pageWidth > 0 ? pageWidth : Math.max(...nonEmpty.map((i) => i.x + i.width), 600);
  const midX = effectiveWidth * 0.48;
  const gutterHalfWidth = effectiveWidth * 0.03;

  const leftItems: PositionedTextItem[] = [];
  const rightItems: PositionedTextItem[] = [];
  let spanningCount = 0;

  for (const item of nonEmpty) {
    const endX = item.x + item.width;
    if (item.x < midX - gutterHalfWidth && endX > midX + gutterHalfWidth) {
      spanningCount++;
    } else if (endX <= midX + gutterHalfWidth) {
      leftItems.push(item);
    } else {
      rightItems.push(item);
    }
  }

  // Only treat as two-column if both columns hold substantial independent items and few lines span across.
  const looksTwoColumn =
    leftItems.length >= 8 &&
    rightItems.length >= 8 &&
    spanningCount <= Math.max(3, Math.floor(nonEmpty.length * 0.12));

  if (!looksTwoColumn) {
    return groupItemsIntoLines(nonEmpty);
  }

  const topHeaderItems = nonEmpty.filter(
    (item) => item.x < midX && item.x + item.width > midX,
  );
  const headerLines = groupItemsIntoLines(topHeaderItems);
  const leftLines = groupItemsIntoLines(leftItems);
  const rightLines = groupItemsIntoLines(rightItems);

  return [...headerLines, ...leftLines, ...rightLines];
}

export async function parsePdfBuffer(buffer: ArrayBuffer): Promise<ParsedDocument> {
  const magicCheck = verifyDocumentMagicBytes(buffer, 'pdf');
  if (!magicCheck.ok) {
    throw new Error(magicCheck.errorMessage);
  }

  configurePdfWorker();

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    verbosity: 0,
  });

  let pdfDoc: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    pdfDoc = await loadingTask.promise;
    const pageCount = pdfDoc.numPages;

    if (pageCount <= 0) {
      throw new Error('The PDF contains zero pages.');
    }

    const allLines: ParsedLine[] = [];
    const warnings: string[] = [];
    let totalChars = 0;

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();

      const positioned: PositionedTextItem[] = [];
      for (const rawItem of textContent.items) {
        if ('str' in rawItem && typeof rawItem.str === 'string') {
          const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
          const x = typeof transform[4] === 'number' ? transform[4] : 0;
          const y = typeof transform[5] === 'number' ? transform[5] : 0;
          positioned.push({
            str: rawItem.str,
            x,
            y,
            width: typeof rawItem.width === 'number' ? rawItem.width : 0,
            height: typeof rawItem.height === 'number' ? rawItem.height : 10,
          });
        }
      }

      const pageLines = reconstructPageLines(positioned, viewport.width);
      for (const line of pageLines) {
        totalChars += line.replace(/\s+/g, '').length;
        allLines.push({
          text: line,
          pageNumber: pageNum,
          location: `PDF · Page ${pageNum}`,
        });
      }
    }

    const isLikelyScanned = totalChars < MIN_READABLE_CHARS_TOTAL;
    if (isLikelyScanned) {
      warnings.push(
        totalChars === 0
          ? 'No extractable text was found in this PDF. It appears to be a scanned or image-only PDF. OCR is not enabled in Phase 2; please upload a text-based PDF or DOCX resume.'
          : `Only ${totalChars} readable characters were extracted across ${pageCount} page(s). This PDF may be scanned/image-only or heavily graphical; please review carefully or upload a text-based PDF or DOCX.`,
      );
    }

    return {
      fileType: 'pdf',
      parserEngine: 'pdfjs-dist',
      pageCount,
      extractedCharCount: totalChars,
      isLikelyScanned,
      warnings,
      lines: allLines,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse PDF document: ${msg}`);
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    }
  }
}
