import type { DocNode } from './types.js';

/**
 * Conversions between imported files, TipTap JSON (the stored format) and
 * Markdown export. Keeping content as structured JSON — not HTML — means
 * formatting survives round-trips and the editor schema stays the source
 * of truth.
 */

export const emptyDoc = (): DocNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });

const text = (value: string, marks?: DocNode['marks']): DocNode =>
  marks?.length ? { type: 'text', text: value, marks } : { type: 'text', text: value };

const paragraph = (inline: DocNode[]): DocNode =>
  inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' };

/** Inline Markdown: **bold**, *italic*, `code`, [label](url), __bold__, _italic_. */
export function parseInline(input: string): DocNode[] {
  const nodes: DocNode[] = [];
  const pattern = /(\*\*|__)(.+?)\1|(\*|_)(.+?)\3|`([^`]+)`|\[([^\]]+)\]\((https?:[^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(input)) !== null) {
    if (m.index > last) nodes.push(text(input.slice(last, m.index)));
    if (m[2]) nodes.push(text(m[2], [{ type: 'bold' }]));
    else if (m[4]) nodes.push(text(m[4], [{ type: 'italic' }]));
    else if (m[5]) nodes.push(text(m[5], [{ type: 'code' }]));
    else if (m[6] && m[7]) nodes.push(text(m[6], [{ type: 'link', attrs: { href: m[7] } }]));
    last = pattern.lastIndex;
  }
  if (last < input.length) nodes.push(text(input.slice(last)));
  return nodes.filter((n) => n.text);
}

export function markdownToDoc(markdown: string): DocNode {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: DocNode[] = [];
  let list: { type: 'bulletList' | 'orderedList'; items: DocNode[] } | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) blocks.push(paragraph(parseInline(para.join(' ').trim())));
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: list.type, content: list.items });
    list = null;
  };
  const addItem = (type: 'bulletList' | 'orderedList', value: string) => {
    flushPara();
    if (!list || list.type !== type) {
      flushList();
      list = { type, items: [] };
    }
    list.items.push({ type: 'listItem', content: [paragraph(parseInline(value.trim()))] });
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const quote = line.match(/^>\s?(.*)$/);
    if (heading) {
      flushPara(); flushList();
      blocks.push({ type: 'heading', attrs: { level: heading[1].length }, content: parseInline(heading[2].trim()) });
    } else if (bullet) addItem('bulletList', bullet[1]);
    else if (ordered) addItem('orderedList', ordered[1]);
    else if (quote) {
      flushPara(); flushList();
      blocks.push({ type: 'blockquote', content: [paragraph(parseInline(quote[1].trim()))] });
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      flushPara(); flushList();
      blocks.push({ type: 'horizontalRule' });
    } else if (!line.trim()) {
      flushPara(); flushList();
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara(); flushList();
  return blocks.length ? { type: 'doc', content: blocks } : emptyDoc();
}

export function plainTextToDoc(value: string): DocNode {
  const chunks = value.replace(/\r\n/g, '\n').split(/\n{2,}/).map((c) => c.trim()).filter(Boolean);
  if (!chunks.length) return emptyDoc();
  return {
    type: 'doc',
    content: chunks.map((chunk) => paragraph([text(chunk.replace(/\n/g, ' '))])),
  };
}

const decodeEntities = (s: string): string =>
  s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ');

/** Minimal HTML (as produced by mammoth for .docx) → TipTap JSON. */
export function htmlToDoc(html: string): DocNode {
  const blocks: DocNode[] = [];
  const blockPattern = /<(h[1-6]|p|li|blockquote|pre)[^>]*>([\s\S]*?)<\/\1>|<(ul|ol)[^>]*>([\s\S]*?)<\/\3>|<table[^>]*>([\s\S]*?)<\/table>/gi;
  let m: RegExpExecArray | null;

  const inline = (fragment: string): DocNode[] => {
    const nodes: DocNode[] = [];
    const token = /<(strong|b|em|i|u|a)([^>]*)>([\s\S]*?)<\/\1>|([^<]+)/gi;
    let t: RegExpExecArray | null;
    while ((t = token.exec(fragment)) !== null) {
      if (t[4] !== undefined) {
        const value = decodeEntities(t[4]);
        if (value.trim() || nodes.length) nodes.push(text(value));
        continue;
      }
      const tag = t[1].toLowerCase();
      const inner = decodeEntities(t[3].replace(/<[^>]+>/g, ''));
      if (!inner) continue;
      if (tag === 'strong' || tag === 'b') nodes.push(text(inner, [{ type: 'bold' }]));
      else if (tag === 'em' || tag === 'i') nodes.push(text(inner, [{ type: 'italic' }]));
      else if (tag === 'u') nodes.push(text(inner, [{ type: 'underline' }]));
      else if (tag === 'a') {
        const href = t[2].match(/href="([^"]+)"/i)?.[1];
        nodes.push(href && /^https?:/i.test(href) ? text(inner, [{ type: 'link', attrs: { href } }]) : text(inner));
      }
    }
    return nodes;
  };

    while ((m = blockPattern.exec(html)) !== null) {
        if (m[5] !== undefined) {
      // Tables become editable paragraphs, one per row, cells separated.
      const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
      let row: RegExpExecArray | null;
      while ((row = rowPattern.exec(m[5])) !== null) {
        const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)]
          .map((c) => decodeEntities(c[1].replace(/<[^>]+>/g, '')).trim())
          .filter(Boolean);
        if (cells.length) blocks.push(paragraph([text(cells.join('  |  '))]));
      }
      continue;
    }
    if (m[3]) {
      const items: DocNode[] = [];
      const liPattern = /<li[^>]*>([\s\S]*?)<\/li>/gi;
      let li: RegExpExecArray | null;
      while ((li = liPattern.exec(m[4])) !== null) {
        items.push({ type: 'listItem', content: [paragraph(inline(li[1]))] });
      }
      if (items.length) blocks.push({ type: m[3].toLowerCase() === 'ol' ? 'orderedList' : 'bulletList', content: items });
      continue;
    }
    const tag = m[1].toLowerCase();
    const content = inline(m[2]);
    if (tag.startsWith('h')) {
      blocks.push({ type: 'heading', attrs: { level: Math.min(3, Number(tag[1])) }, content });
    } else if (tag === 'pre') {
      const value = decodeEntities(m[2].replace(/<[^>]+>/g, ''));
      if (value.trim()) blocks.push({ type: 'codeBlock', content: [text(value)] });
    } else if (tag === 'blockquote') {
      blocks.push({ type: 'blockquote', content: [paragraph(content)] });
    } else if (tag === 'p') {
      blocks.push(paragraph(content));
    }
    // Bare <li> outside a list is handled by the list branch above.
  }
  const meaningful = blocks.filter((b) => extractText(b).trim().length > 0);
  return meaningful.length ? { type: 'doc', content: meaningful } : emptyDoc();
}

export function extractText(node: DocNode): string {
  if (node.type === 'text') return node.text ?? '';
  const blockTypes = ['doc', 'bulletList', 'orderedList', 'listItem', 'blockquote'];
  const inner = (node.content ?? []).map(extractText).join(blockTypes.includes(node.type) ? '\n' : '');
  return inner;
}

export function previewText(doc: DocNode, max = 160, title?: string): string {
  let flat = extractText(doc).replace(/\s+/g, ' ').trim();
  // Seeded/imported documents often start with a heading equal to the title;
  // repeating it in the card preview wastes the most visible line.
  if (title && flat.toLowerCase().startsWith(title.toLowerCase())) {
    flat = flat.slice(title.length).trim();
  }
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function inlineToMarkdown(nodes: DocNode[] = []): string {
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '  \n';
    let value = n.text ?? '';
    for (const mark of n.marks ?? []) {
      if (mark.type === 'bold') value = `**${value}**`;
      else if (mark.type === 'italic') value = `*${value}*`;
      else if (mark.type === 'code') value = `\`${value}\``;
      else if (mark.type === 'link') value = `[${value}](${String(mark.attrs?.href ?? '')})`;
    }
    return value;
  }).join('');
}

export function docToMarkdown(title: string, doc: DocNode): string {
  const lines: string[] = [`# ${title}`, ''];
  for (const block of doc.content ?? []) {
    if (block.type === 'heading') lines.push(`${'#'.repeat(Number(block.attrs?.level ?? 1) + 1)} ${inlineToMarkdown(block.content)}`, '');
    else if (block.type === 'paragraph') lines.push(inlineToMarkdown(block.content), '');
    else if (block.type === 'blockquote') lines.push(`> ${inlineToMarkdown(block.content?.[0]?.content)}`, '');
    else if (block.type === 'horizontalRule') lines.push('---', '');
    else if (block.type === 'bulletList' || block.type === 'orderedList') {
      (block.content ?? []).forEach((item, i) => {
        const marker = block.type === 'orderedList' ? `${i + 1}.` : '-';
        lines.push(`${marker} ${inlineToMarkdown(item.content?.[0]?.content)}`);
      });
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}

/** Starter content for a brand-new document. */
export function starterDoc(): DocNode {
  return {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [text('Start writing')] },
      paragraph([text('This document autosaves as you type. Use the toolbar for headings, emphasis and lists, then share it with a teammate from the Share button.')]),
    ],
  };
}
