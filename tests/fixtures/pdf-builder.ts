function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export interface PdfTextDrawOp {
  text: string;
  x: number;
  y: number;
}

/**
 * Generates a minimal standards-compliant PDF 1.4 ArrayBuffer in memory
 * for testing pdfjs-dist parsing without external binaries.
 */
export function buildTestPdfBuffer(pages: PdfTextDrawOp[][]): ArrayBuffer {
  const encoder = new TextEncoder();
  const objects: string[] = [];

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('');
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');

  const pageObjNumbers: number[] = [];
  let nextObjNum = 4;

  for (const ops of pages) {
    const contentStreamLines = ops
      .map(
        (op) =>
          `BT /F1 11 Tf 1 0 0 1 ${op.x} ${op.y} Tm (${escapePdfText(op.text)}) Tj ET`,
      )
      .join('\n');

    const streamObjNum = nextObjNum++;
    const pageObjNum = nextObjNum++;
    pageObjNumbers.push(pageObjNum);

    const streamLen = encoder.encode(contentStreamLines).byteLength;
    objects.push(
      `${streamObjNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${contentStreamLines}\nendstream\nendobj\n`,
    );

    objects.push(
      `${pageObjNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamObjNum} 0 R >>\nendobj\n`,
    );
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNumbers.length} >>\nendobj\n`;

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];

  for (const objStr of objects) {
    offsets.push(encoder.encode(pdf).byteLength);
    pdf += objStr;
  }

  const xrefOffset = encoder.encode(pdf).byteLength;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    const offset = String(offsets[i] ?? 0).padStart(10, '0');
    pdf += `${offset} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  const encoded = encoder.encode(pdf);
  return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
}
