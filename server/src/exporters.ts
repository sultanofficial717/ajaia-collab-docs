import { extractText } from './content.js';
import type { DocNode } from './types.js';

/**
 * Export formats beyond Markdown, generated without extra dependencies:
 *  - plain text from the structured content
 *  - a minimal, valid PDF (Helvetica, wrapped text, paginated)
 *  - a minimal OOXML .docx (stored-zip) Word can open, with headings,
 *    bold/italic runs and list bullets preserved as editable text
 */

interface Block { kind: 'title' | 'heading' | 'paragraph' | 'list' | 'quote' | 'code' | 'rule'; level: number; runs: Array<{ text: string; bold?: boolean; italic?: boolean }> }

function runsOf(nodes: DocNode[] = []): Block['runs'] {
  return nodes.flatMap((n) => {
    if (n.type === 'hardBreak') return [{ text: '\n' }];
    const marks = n.marks ?? [];
    return [{
      text: n.text ?? '',
      bold: marks.some((m) => m.type === 'bold'),
      italic: marks.some((m) => m.type === 'italic'),
    }];
  }).filter((r) => r.text);
}

function blocksOf(title: string, doc: DocNode): Block[] {
  const blocks: Block[] = [{ kind: 'title', level: 0, runs: [{ text: title, bold: true }] }];
  for (const block of doc.content ?? []) {
    if (block.type === 'heading') {
      blocks.push({ kind: 'heading', level: Number(block.attrs?.level ?? 1), runs: runsOf(block.content) });
    } else if (block.type === 'paragraph') {
      blocks.push({ kind: 'paragraph', level: 0, runs: runsOf(block.content) });
    } else if (block.type === 'blockquote') {
      blocks.push({ kind: 'quote', level: 0, runs: runsOf(block.content?.[0]?.content) });
    } else if (block.type === 'codeBlock') {
      blocks.push({ kind: 'code', level: 0, runs: [{ text: extractText(block) }] });
    } else if (block.type === 'horizontalRule') {
      blocks.push({ kind: 'rule', level: 0, runs: [] });
    } else if (block.type === 'bulletList' || block.type === 'orderedList') {
      (block.content ?? []).forEach((item, i) => {
        const marker = block.type === 'orderedList' ? `${i + 1}. ` : '• ';
        blocks.push({ kind: 'list', level: 0, runs: [{ text: marker }, ...runsOf(item.content?.[0]?.content)] });
      });
    }
  }
  return blocks;
}

export function docToPlainText(title: string, doc: DocNode): string {
  return blocksOf(title, doc)
    .map((b) => (b.kind === 'rule' ? '---' : b.runs.map((r) => r.text).join('')))
    .join('\n\n') + '\n';
}

const pdfEscape = (s: string): string =>
  s.replace(/[^\x20-\x7E]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const part of text.split('\n')) {
    let line = '';
    for (const word of part.split(/\s+/).filter(Boolean)) {
      if ((line + ' ' + word).trim().length > width) { lines.push(line.trim()); line = word; }
      else line += ' ' + word;
    }
    lines.push(line.trim());
  }
  return lines;
}

export function docToPdf(title: string, doc: DocNode): Buffer {
  const rendered: Array<{ text: string; size: number; bold: boolean }> = [];
  for (const block of blocksOf(title, doc)) {
    const text = block.kind === 'rule' ? '----------------------------------------' : block.runs.map((r) => r.text).join('');
    const size = block.kind === 'title' ? 20 : block.kind === 'heading' ? 16 - block.level * 2 : 11;
    for (const line of wrap(text, block.kind === 'title' || block.kind === 'heading' ? 55 : 92)) {
      rendered.push({ text: line, size, bold: block.kind === 'title' || block.kind === 'heading' });
    }
    rendered.push({ text: '', size: 8, bold: false });
  }
  const perPage = 44;
  const pages: typeof rendered[] = [];
  for (let i = 0; i < rendered.length; i += perPage) pages.push(rendered.slice(i, i + perPage));
  if (!pages.length) pages.push([]);

  const objects: string[] = [];
  const add = (body: string): number => { objects.push(body); return objects.length; };
  const fontRegular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const fontBold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds: number[] = [];
  for (const page of pages) {
    let y = 760;
    const ops = page.map((line) => {
      const op = line.text
        ? `BT /${line.bold ? 'F2' : 'F1'} ${line.size} Tf 56 ${y} Td (${pdfEscape(line.text)}) Tj ET`
        : '';
      y -= line.size + 7;
      return op;
    }).filter(Boolean).join('\n');
    const streamId = add(`<< /Length ${Buffer.byteLength(ops)} >>\nstream\n${ops}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent PAGES /MediaBox [0 0 612 792] /Contents ${streamId} 0 R /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> >>`));
  }
  const pagesId = add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  for (const id of pageIds) objects[id - 1] = objects[id - 1].replace('PAGES', `${pagesId} 0 R`);

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipStore(files: Array<{ name: string; data: Buffer }>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, file.data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(file.data.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + file.data.length;
  }
  const centralSize = central.reduce((sum, b) => sum + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}

export function docToDocx(title: string, doc: DocNode): Buffer {
  const paragraphs = blocksOf(title, doc).map((block) => {
    if (block.kind === 'rule') return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr></w:pPr></w:p>';
    const style = block.kind === 'title'
      ? '<w:pStyle w:val="Title"/>'
      : block.kind === 'heading'
        ? `<w:pStyle w:val="Heading${Math.min(3, Math.max(1, block.level))}"/>`
        : '';
    const runs = block.runs.map((run) => {
      const props = `${run.bold ? '<w:b/>' : ''}${run.italic ? '<w:i/>' : ''}`;
      return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEscape(run.text)}</w:t></w:r>`;
    }).join('');
    return `<w:p>${style ? `<w:pPr>${style}</w:pPr>` : ''}${runs}</w:p>`;
  }).join('');

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
</w:styles>`;

  return zipStore([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rels, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(documentRels, 'utf8') },
    { name: 'word/styles.xml', data: Buffer.from(styles, 'utf8') },
  ]);
}
