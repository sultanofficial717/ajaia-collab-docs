import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/src/app.js';
import { FileStore } from '../server/src/store.js';
import { markdownToDoc, docToMarkdown, htmlToDoc } from '../server/src/content.js';
import { docToDocx, docToPdf, docToPlainText } from '../server/src/exporters.js';

/**
 * The behaviour this assignment lives or dies on: who can see and change a
 * document. These tests drive the real HTTP API with three seeded users.
 */
describe('document access control', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  let dir: string;
  let talha: string; // session cookie
  let ayesha: string;
  let omar: string;
  let docId: string;

  const login = async (email: string): Promise<string> => {
    const res = await request(app).post('/api/auth/login').send({ email, password: 'demo-password' });
    expect(res.status).toBe(200);
    const cookie = res.headers['set-cookie']?.[0];
    expect(cookie).toBeTruthy();
    return cookie.split(';')[0];
  };

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ajaia-test-'));
    app = await createApp(new FileStore(path.join(dir, 'db.json')));
    talha = await login('talha@ajaia.demo');
    ayesha = await login('ayesha@ajaia.demo');
    omar = await login('omar@ajaia.demo');
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('rejects unauthenticated requests and wrong passwords', async () => {
    expect((await request(app).get('/api/documents')).status).toBe(401);
    const bad = await request(app).post('/api/auth/login')
      .send({ email: 'talha@ajaia.demo', password: 'wrong-password' });
    expect(bad.status).toBe(401);
  });

  it('owner creates a document and it persists across requests', async () => {
    const created = await request(app).post('/api/documents').set('Cookie', talha).send({});
    expect(created.status).toBe(201);
    docId = created.body.document.id;

    const renamed = await request(app).patch(`/api/documents/${docId}`).set('Cookie', talha)
      .send({ title: 'Access control test', content: markdownToDoc('# Hello\n\n**Bold** plan') });
    expect(renamed.status).toBe(200);

    const reopened = await request(app).get(`/api/documents/${docId}`).set('Cookie', talha);
    expect(reopened.status).toBe(200);
    expect(reopened.body.document.title).toBe('Access control test');
    expect(JSON.stringify(reopened.body.document.content)).toContain('Bold');
  });

  it('blocks a user with no share, even with the document id', async () => {
    const res = await request(app).get(`/api/documents/${docId}`).set('Cookie', omar);
    expect(res.status).toBe(403);
    const list = await request(app).get('/api/documents').set('Cookie', omar);
    expect(list.body.documents.map((d: { id: string }) => d.id)).not.toContain(docId);
  });

  it('shares as viewer: can read, cannot edit; duplicate share is rejected', async () => {
    const shared = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', talha)
      .send({ email: 'omar@ajaia.demo', role: 'viewer' });
    expect(shared.status).toBe(201);

    const duplicate = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', talha)
      .send({ email: 'omar@ajaia.demo', role: 'viewer' });
    expect(duplicate.status).toBe(409);

    expect((await request(app).get(`/api/documents/${docId}`).set('Cookie', omar)).status).toBe(200);
    const edit = await request(app).patch(`/api/documents/${docId}`).set('Cookie', omar)
      .send({ title: 'Hijacked' });
    expect(edit.status).toBe(403);
  });

  it('promotes to editor, shared user edits, then revocation blocks access', async () => {
    const promoted = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', talha)
      .send({ email: 'omar@ajaia.demo', role: 'editor' });
    expect(promoted.status).toBe(200);

    const edit = await request(app).patch(`/api/documents/${docId}`).set('Cookie', omar)
      .send({ content: markdownToDoc('Edited by Omar') });
    expect(edit.status).toBe(200);

    const me = await request(app).get('/api/auth/me').set('Cookie', omar);
    const revoked = await request(app)
      .delete(`/api/documents/${docId}/share/${me.body.user.id}`).set('Cookie', talha);
    expect(revoked.status).toBe(200);
    expect((await request(app).get(`/api/documents/${docId}`).set('Cookie', omar)).status).toBe(403);
  });

  it('only the owner can share or delete; unknown emails are explained', async () => {
    const byEditor = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', ayesha)
      .send({ email: 'omar@ajaia.demo', role: 'editor' });
    expect(byEditor.status).toBe(403);

    const unknown = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', talha)
      .send({ email: 'nobody@example.com', role: 'editor' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toContain('register first');

    expect((await request(app).delete(`/api/documents/${docId}`).set('Cookie', ayesha)).status).toBe(403);
  });

  it('imports Markdown into an editable document and rejects bad files', async () => {
    const imported = await request(app).post('/api/documents/import').set('Cookie', talha)
      .attach('file', Buffer.from('# Imported notes\n\n- one\n- two\n'), 'imported-notes.md');
    expect(imported.status).toBe(201);
    const opened = await request(app).get(`/api/documents/${imported.body.document.id}`).set('Cookie', talha);
    expect(opened.body.document.title).toBe('imported notes');
    expect(JSON.stringify(opened.body.document.content)).toContain('bulletList');

    const bad = await request(app).post('/api/documents/import').set('Cookie', talha)
      .attach('file', Buffer.from('MZ'), 'malware.exe');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('Supported formats');
  });

  it('rejects unsafe link protocols in document content', async () => {
    const evil = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'click', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }],
    };
    const res = await request(app).patch(`/api/documents/${docId}`).set('Cookie', talha).send({ content: evil });
    expect(res.status).toBe(400);
  });

  it('keeps imported documents editable (horizontal rule round-trip)', async () => {
    const md = '# Imported\n\nBody text.\n\n---\n\n- one\n- two\n';
    const imported = await request(app).post('/api/documents/import').set('Cookie', talha)
      .attach('file', Buffer.from(md), 'editable.md');
    expect(imported.status).toBe(201);
    const id = imported.body.document.id;
    const opened = await request(app).get(`/api/documents/${id}`).set('Cookie', talha);
    const content = opened.body.document.content;
    content.content[1].content[0].text = 'Edited after import';
    const saved = await request(app).patch(`/api/documents/${id}`).set('Cookie', talha).send({ content });
    expect(saved.status).toBe(200);
    await request(app).delete(`/api/documents/${id}`).set('Cookie', talha);
  });

  it('sets security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('rate limits repeated login attempts', async () => {
    let status = 0;
    for (let i = 0; i < 25; i += 1) {
      const res = await request(app).post('/api/auth/login')
        .send({ email: 'bruteforce@example.com', password: 'wrong-password' });
      status = res.status;
    }
    expect(status).toBe(429);
  });

  it('commenter can comment and suggest but not edit; suggestion accept applies', async () => {
    // Omar is currently revoked from docId in earlier tests; share as commenter.
    const share = await request(app).post(`/api/documents/${docId}/share`).set('Cookie', talha)
      .send({ email: 'omar@ajaia.demo', role: 'commenter' });
    expect([200, 201]).toContain(share.status);

    const edit = await request(app).patch(`/api/documents/${docId}`).set('Cookie', omar).send({ title: 'Nope' });
    expect(edit.status).toBe(403);

    const comment = await request(app).post(`/api/documents/${docId}/comments`).set('Cookie', omar)
      .send({ body: 'Nice brief', quote: 'launch' });
    expect(comment.status).toBe(201);

    const list = await request(app).get(`/api/documents/${docId}/comments`).set('Cookie', talha);
    expect(list.body.comments.some((c: { body: string }) => c.body === 'Nice brief')).toBe(true);

    const resolved = await request(app)
      .patch(`/api/documents/${docId}/comments/${comment.body.comment.id}`).set('Cookie', talha)
      .send({ resolved: true });
    expect(resolved.status).toBe(200);
    expect(resolved.body.comment.resolved).toBe(true);

    const opened = await request(app).get(`/api/documents/${docId}`).set('Cookie', talha);
    const texts: string[] = [];
    const collect = (n: { type: string; text?: string; content?: unknown[] }) => {
      if (n.type === 'text' && n.text) texts.push(n.text);
      (n.content ?? []).forEach((c) => collect(c as never));
    };
    collect(opened.body.document.content);
    const quote = texts.find((t) => t.trim().length > 3)!.trim().split(/\s+/)[0];
    const suggestion = await request(app).post(`/api/documents/${docId}/suggestions`).set('Cookie', omar)
      .send({ quote, replacement: 'release' });
    expect(suggestion.status).toBe(201);

    const accept = await request(app)
      .post(`/api/documents/${docId}/suggestions/${suggestion.body.suggestion.id}/accept`)
      .set('Cookie', talha).send({});
    expect(accept.status).toBe(200);
    const after = await request(app).get(`/api/documents/${docId}`).set('Cookie', talha);
    expect(JSON.stringify(after.body.document.content)).toContain('release');
  });

  it('presence heartbeat shows collaborators in the document', async () => {
    await request(app).post(`/api/documents/${docId}/presence`).set('Cookie', talha).send({ editing: true });
    const res = await request(app).post(`/api/documents/${docId}/presence`).set('Cookie', omar).send({ editing: false });
    expect(res.status).toBe(200);
    const names = res.body.presence.map((p: { user: { name: string } }) => p.user.name);
    expect(names).toContain('Talha Rehman');
    expect(names).toContain('Omar Farooq');
  });

  it('validates titles and registration input', async () => {
    const empty = await request(app).patch(`/api/documents/${docId}`).set('Cookie', talha).send({ title: '   ' });
    expect(empty.status).toBe(400);
    const weak = await request(app).post('/api/auth/register')
      .send({ name: 'New User', email: 'new@example.com', password: 'short' });
    expect(weak.status).toBe(400);
  });
});

describe('content conversion', () => {
  it('round-trips headings, emphasis and lists through Markdown', () => {
    const doc = markdownToDoc('# Title\n\nSome **bold** and *italic* text.\n\n- alpha\n- beta');
    const md = docToMarkdown('Doc', doc);
    expect(md).toContain('## Title');
    expect(md).toContain('**bold**');
    expect(md).toContain('- alpha');
  });

  it('preserves docx tables as editable rows', () => {
    const doc = htmlToDoc('<p>Intro</p><table><tr><th>Name</th><th>Role</th></tr><tr><td>Talha</td><td>Owner</td></tr></table>');
    const json = JSON.stringify(doc);
    expect(json).toContain('Name  |  Role');
    expect(json).toContain('Talha  |  Owner');
  });

  it('converts mammoth-style HTML (docx) into structured content', () => {
    const doc = htmlToDoc('<h1>Heading</h1><p>Some <strong>bold</strong> text</p><ul><li>one</li><li>two</li></ul>');
    const json = JSON.stringify(doc);
    expect(json).toContain('"heading"');
    expect(json).toContain('"bold"');
    expect(json).toContain('"bulletList"');
  });
});

describe('export formats', () => {
  const doc = markdownToDoc('# Heading\n\nSome **bold** text.\n\n- alpha\n- beta');

  it('exports plain text', () => {
    const txt = docToPlainText('My Doc', doc);
    expect(txt).toContain('My Doc');
    expect(txt).toContain('Some bold text.');
    expect(txt).toContain('• alpha');
  });

  it('exports a valid PDF', () => {
    const pdf = docToPdf('My Doc', doc);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('%%EOF');
    expect(pdf.toString('latin1')).toContain('(My Doc)');
  });

  it('exports a docx zip with editable document.xml', () => {
    const docx = docToDocx('My Doc', doc);
    expect(docx.subarray(0, 2).toString()).toBe('PK');
    const raw = docx.toString('utf8');
    expect(raw).toContain('word/document.xml');
    expect(raw).toContain('Heading');
    expect(raw).toContain('<w:b/>');
  });
});
