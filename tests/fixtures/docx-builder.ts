import JSZip from 'jszip';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface DocxFixtureOptions {
  headings?: Array<{ text: string; level?: 1 | 2 }>;
  paragraphs?: string[];
  tableRows?: string[][];
}

/**
 * Generates a valid OOXML .docx ArrayBuffer in memory using JSZip
 * for testing Mammoth.js extraction locally.
 */
export async function buildTestDocxBuffer(options: DocxFixtureOptions): Promise<ArrayBuffer> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`,
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
</w:styles>`,
  );

  const bodyParts: string[] = [];

  for (const h of options.headings ?? []) {
    const styleId = h.level === 2 ? 'Heading2' : 'Heading1';
    bodyParts.push(
      `<w:p><w:pPr><w:pStyle w:val="${styleId}"/></w:pPr><w:r><w:t>${escapeXml(h.text)}</w:t></w:r></w:p>`,
    );
  }

  for (const p of options.paragraphs ?? []) {
    bodyParts.push(`<w:p><w:r><w:t>${escapeXml(p)}</w:t></w:r></w:p>`);
  }

  if (options.tableRows && options.tableRows.length > 0) {
    const rowsXml = options.tableRows
      .map(
        (cells) =>
          `<w:tr>${cells
            .map(
              (cell) =>
                `<w:tc><w:p><w:r><w:t>${escapeXml(cell)}</w:t></w:r></w:p></w:tc>`,
            )
            .join('')}</w:tr>`,
      )
      .join('');
    bodyParts.push(`<w:tbl>${rowsXml}</w:tbl>`);
  }

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyParts.join('')}</w:body>
</w:document>`,
  );

  return zip.generateAsync({ type: 'arraybuffer' });
}
