import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import express, { type NextFunction, type Response } from 'express';
import multer from 'multer';
import mammoth from 'mammoth';
import { z } from 'zod';
import { clearSession, DUMMY_PASSWORD_HASH, hashPassword, issueSession, requireAuth, verifyPassword, type AuthedRequest } from './auth.js';
import { docToMarkdown, emptyDoc, htmlToDoc, markdownToDoc, plainTextToDoc, previewText, starterDoc } from './content.js';
import { seedIfEmpty } from './seed.js';
import { docToDocx, docToPdf, docToPlainText } from './exporters.js';
import type { Store } from './store.js';
import { toPublicUser, type DocNode, type DocumentRecord, type Role, type Share, type User } from './types.js';

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const SUPPORTED_IMPORTS = ['.txt', '.md', '.markdown', '.docx'];

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
});
const registerSchema = credentialsSchema.extend({
  name: z.string().trim().min(1, 'Enter your name.').max(80),
});
const titleSchema = z.string().trim().min(1, 'Title cannot be empty.').max(120, 'Title must be 120 characters or fewer.');
const ALLOWED_NODES = new Set(['doc', 'paragraph', 'text', 'heading', 'bulletList', 'orderedList', 'listItem', 'hardBreak', 'blockquote', 'horizontalRule', 'codeBlock']);
const ALLOWED_MARKS = new Set(['bold', 'italic', 'underline', 'link', 'strike', 'code']);

function isSafeContent(node: unknown, depth = 0): boolean {
  if (depth > 12 || typeof node !== 'object' || node === null) return false;
  const n = node as { type?: unknown; content?: unknown; marks?: unknown; text?: unknown };
  if (typeof n.type !== 'string' || !ALLOWED_NODES.has(n.type)) return false;
  if (n.text !== undefined && typeof n.text !== 'string') return false;
  if (n.marks !== undefined) {
    if (!Array.isArray(n.marks)) return false;
    for (const mark of n.marks as Array<{ type?: unknown; attrs?: { href?: unknown } }>) {
      if (typeof mark?.type !== 'string' || !ALLOWED_MARKS.has(mark.type)) return false;
      if (mark.type === 'link') {
        const href = mark.attrs?.href;
        if (typeof href !== 'string' || !/^(https?:|mailto:)/i.test(href)) return false;
      }
    }
  }
  if (n.content !== undefined) {
    if (!Array.isArray(n.content) || n.content.length > 5000) return false;
    return n.content.every((child) => isSafeContent(child, depth + 1));
  }
  return true;
}

const contentSchema = z.object({
  type: z.literal('doc'),
  content: z.array(z.record(z.unknown())).optional(),
}).passthrough().refine((doc) => isSafeContent(doc), 'Document content contains unsupported elements.');

class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<void>) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => { fn(req, res).catch(next); };

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message ?? 'Invalid request.');
  return result.data;
}

export async function createApp(store: Store): Promise<express.Express> {
  await store.init();
  await seedIfEmpty(store);

  const app = express();
  app.disable('x-powered-by');
  if (process.env.VERCEL) app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  const auth = requireAuth(store);

  /* ------------------------------ helpers ------------------------------ */

  async function roleFor(doc: DocumentRecord, userId: string): Promise<Role | null> {
    if (doc.ownerId === userId) return 'owner';
    const share = (await store.listShares(doc.id)).find((s) => s.userId === userId);
    return share?.role ?? null;
  }

  /** Loads a document and proves the caller may access it. Every document
   *  route goes through here — the frontend is never trusted for access. */
  async function loadAccessible(req: AuthedRequest, minimum: 'viewer' | 'editor' | 'owner') {
    const doc = await store.getDocument(req.params.id);
    if (!doc) throw new HttpError(404, 'Document not found.');
    const role = await roleFor(doc, req.user!.id);
    if (!role) throw new HttpError(403, 'You do not have access to this document.');
    if (minimum === 'owner' && role !== 'owner') {
      throw new HttpError(403, 'Only the document owner can do that.');
    }
    if (minimum === 'editor' && role === 'viewer') {
      throw new HttpError(403, 'You have view-only access to this document.');
    }
    return { doc, role };
  }

  async function collaborators(doc: DocumentRecord) {
    const shares = await store.listShares(doc.id);
    const people = await Promise.all(shares.map(async (s) => {
      const user = await store.getUserById(s.userId);
      return user ? { user: toPublicUser(user), role: s.role, sharedAt: s.createdAt } : null;
    }));
    const owner = await store.getUserById(doc.ownerId);
    return {
      owner: owner ? toPublicUser(owner) : null,
      collaborators: people.filter((p): p is NonNullable<typeof p> => p !== null),
    };
  }

  async function documentSummary(doc: DocumentRecord, userId: string, shares: Share[]) {
    const role: Role = doc.ownerId === userId
      ? 'owner'
      : shares.find((s) => s.documentId === doc.id && s.userId === userId)?.role ?? 'viewer';
    const owner = await store.getUserById(doc.ownerId);
    const editor = await store.getUserById(doc.lastEditedBy);
    return {
      id: doc.id,
      title: doc.title,
      preview: previewText(doc.content, 160, doc.title),
      role,
      owner: owner ? toPublicUser(owner) : null,
      lastEditedBy: editor ? toPublicUser(editor) : null,
      collaboratorCount: shares.filter((s) => s.documentId === doc.id).length,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  }

  /* -------------------------------- auth ------------------------------- */

  // Brute-force brake for credential endpoints. In-memory, so on serverless
  // it is per-instance (partial) — a shared store would be the next step.
  const authAttempts = new Map<string, { count: number; resetAt: number }>();
  const authRateLimit = (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const key = `${req.ip ?? 'unknown'}:${String((req.body as { email?: unknown })?.email ?? '').toLowerCase()}`;
    const nowMs = Date.now();
    const entry = authAttempts.get(key);
    if (!entry || entry.resetAt < nowMs) {
      authAttempts.set(key, { count: 1, resetAt: nowMs + 15 * 60_000 });
      next();
      return;
    }
    entry.count += 1;
    if (entry.count > 20) {
      res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
      return;
    }
    next();
  };

  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });

  app.post('/api/auth/register', authRateLimit, wrap(async (req, res) => {
    const body = parseBody(registerSchema, req.body);
    if (await store.getUserByEmail(body.email)) {
      throw new HttpError(409, 'An account with this email already exists. Try signing in.');
    }
    const user: User = {
      id: id(), name: body.name, email: body.email,
      passwordHash: hashPassword(body.password), createdAt: now(),
    };
    await store.createUser(user);
    issueSession(res, user.id);
    res.status(201).json({ user: toPublicUser(user) });
  }));

  app.post('/api/auth/login', authRateLimit, wrap(async (req, res) => {
    const body = parseBody(credentialsSchema, req.body);
    const user = await store.getUserByEmail(body.email);
    const passwordOk = verifyPassword(body.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !passwordOk) {
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    issueSession(res, user.id);
    res.json({ user: toPublicUser(user) });
  }));

  app.post('/api/auth/logout', (_req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', auth, wrap(async (req, res) => {
    res.json({ user: toPublicUser(req.user!) });
  }));

  app.get('/api/users/search', auth, wrap(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    if (q.length < 2) { res.json({ users: [] }); return; }
    const users = await store.searchUsers(q, req.user!.id);
    res.json({ users: users.map(toPublicUser) });
  }));

  /* ----------------------------- documents ----------------------------- */

  app.get('/api/documents', auth, wrap(async (req, res) => {
    const docs = await store.listDocumentsForUser(req.user!.id);
    const shares = await store.listSharesForDocuments(docs.map((d) => d.id));
    res.json({ documents: await Promise.all(docs.map((d) => documentSummary(d, req.user!.id, shares))) });
  }));

  app.post('/api/documents', auth, wrap(async (req, res) => {
    const title = req.body?.title ? parseBody(titleSchema, req.body.title) : 'Untitled document';
    const doc: DocumentRecord = {
      id: id(), ownerId: req.user!.id, title, content: starterDoc(),
      createdAt: now(), updatedAt: now(), lastEditedBy: req.user!.id,
    };
    await store.createDocument(doc);
    res.status(201).json({ document: { ...doc, role: 'owner' as Role, ...(await collaborators(doc)) } });
  }));

  app.get('/api/documents/:id', auth, wrap(async (req, res) => {
    const { doc, role } = await loadAccessible(req, 'viewer');
    res.json({ document: { ...doc, role, ...(await collaborators(doc)) } });
  }));

  app.patch('/api/documents/:id', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'editor');
    const patch = parseBody(z.object({
      title: titleSchema.optional(),
      content: contentSchema.optional(),
    }).refine((v) => v.title !== undefined || v.content !== undefined, 'Nothing to update.'), req.body);

    const contentChanged = patch.content !== undefined
      && JSON.stringify(patch.content) !== JSON.stringify(doc.content);

    // Snapshot the previous state at most once a minute so version history
    // stays meaningful instead of mirroring every autosave keystroke burst.
    if (contentChanged) {
      const [latest] = await store.listVersions(doc.id);
      const stale = !latest || Date.now() - new Date(latest.createdAt).getTime() > 60_000;
      if (stale) {
        await store.addVersion({
          id: id(), documentId: doc.id, title: doc.title, content: doc.content,
          createdBy: req.user!.id, createdAt: now(),
        });
        await store.pruneVersions(doc.id, 20);
      }
    }

    const updated: DocumentRecord = {
      ...doc,
      title: patch.title ?? doc.title,
      content: (patch.content as DocNode | undefined) ?? doc.content,
      updatedAt: now(),
      lastEditedBy: req.user!.id,
    };
    await store.updateDocument(updated);
    res.json({ document: { id: updated.id, title: updated.title, updatedAt: updated.updatedAt } });
  }));

  app.delete('/api/documents/:id', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'owner');
    await store.deleteDocument(doc.id);
    res.json({ ok: true });
  }));

  /* ------------------------------ sharing ------------------------------ */

  app.post('/api/documents/:id/share', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'owner');
    const body = parseBody(z.object({
      email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
      role: z.enum(['editor', 'viewer']).optional(),
    }), req.body);

    const role = body.role ?? 'editor';
    const target = await store.getUserByEmail(body.email);
    if (!target) {
      throw new HttpError(404, `No account exists for ${body.email}. Ask them to register first, then share again.`);
    }
    if (target.id === doc.ownerId) throw new HttpError(400, 'That person already owns this document.');
    const existing = (await store.listShares(doc.id)).find((s) => s.userId === target.id);
    if (existing && existing.role === role) {
      throw new HttpError(409, `${target.name} already has ${role} access.`);
    }
    await store.upsertShare({ documentId: doc.id, userId: target.id, role: role, createdAt: existing?.createdAt ?? now() });
    res.status(existing ? 200 : 201).json({
      message: existing ? `${target.name} is now a ${role}.` : `Shared with ${target.name} as ${role}.`,
      ...(await collaborators(doc)),
    });
  }));

  app.delete('/api/documents/:id/share/:userId', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'owner');
    await store.deleteShare(doc.id, req.params.userId);
    res.json({ ok: true, ...(await collaborators(doc)) });
  }));

  /* ------------------------------- import ------------------------------ */

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_IMPORT_BYTES, files: 1 } });

  app.post('/api/documents/import', auth, (req: AuthedRequest, res: Response, next: NextFunction) => {
    upload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const message = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE'
          ? 'That file is larger than 2 MB. Import a smaller file.'
          : 'The upload could not be read. Try again.';
        res.status(400).json({ error: message });
        return;
      }
      next();
    });
  }, wrap(async (req, res) => {
    const file = (req as AuthedRequest & { file?: Express.Multer.File }).file;
    if (!file) throw new HttpError(400, 'Choose a file to import.');
    const ext = path.extname(file.originalname).toLowerCase();
    if (!SUPPORTED_IMPORTS.includes(ext)) {
      throw new HttpError(400, `Unsupported file type "${ext || 'unknown'}". Supported formats: .txt, .md and .docx.`);
    }

    let content: DocNode;
    try {
      if (ext === '.docx') {
        const { value } = await mammoth.convertToHtml({ buffer: file.buffer });
        content = htmlToDoc(value);
      } else if (ext === '.md' || ext === '.markdown') {
        content = markdownToDoc(file.buffer.toString('utf8'));
      } else {
        content = plainTextToDoc(file.buffer.toString('utf8'));
      }
    } catch {
      throw new HttpError(400, 'That file could not be parsed. Check it is a valid document and try again.');
    }
    if (JSON.stringify(content) === JSON.stringify(emptyDoc())) {
      throw new HttpError(400, 'That file appears to be empty, so there was nothing to import.');
    }

    const title = path.basename(file.originalname, ext).replace(/[-_]+/g, ' ').trim().slice(0, 120) || 'Imported document';
    const doc: DocumentRecord = {
      id: id(), ownerId: req.user!.id, title, content,
      createdAt: now(), updatedAt: now(), lastEditedBy: req.user!.id,
    };
    await store.createDocument(doc);
    res.status(201).json({ document: { id: doc.id, title: doc.title } });
  }));

  /* ------------------------- versions & export ------------------------- */

  app.get('/api/documents/:id/versions', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'viewer');
    const versions = await store.listVersions(doc.id);
    res.json({
      versions: await Promise.all(versions.map(async (v) => ({
        id: v.id, title: v.title, createdAt: v.createdAt,
        preview: previewText(v.content, 120),
        createdBy: await store.getUserById(v.createdBy).then((u) => (u ? toPublicUser(u) : null)),
      }))),
    });
  }));

  app.post('/api/documents/:id/versions/:versionId/restore', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'editor');
    const version = await store.getVersion(doc.id, req.params.versionId);
    if (!version) throw new HttpError(404, 'That version no longer exists.');
    await store.addVersion({
      id: id(), documentId: doc.id, title: doc.title, content: doc.content,
      createdBy: req.user!.id, createdAt: now(),
    });
    const updated = { ...doc, title: version.title, content: version.content, updatedAt: now(), lastEditedBy: req.user!.id };
    await store.updateDocument(updated);
    await store.pruneVersions(doc.id, 20);
    res.json({ document: { ...updated, role: await roleFor(updated, req.user!.id), ...(await collaborators(updated)) } });
  }));

  app.get('/api/documents/:id/export.:format', auth, wrap(async (req, res) => {
    const { doc } = await loadAccessible(req, 'viewer');
    const base = doc.title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').toLowerCase() || 'document';
    const formats: Record<string, { type: string; body: string | Buffer }> = {
      md: { type: 'text/markdown; charset=utf-8', body: docToMarkdown(doc.title, doc.content) },
      txt: { type: 'text/plain; charset=utf-8', body: docToPlainText(doc.title, doc.content) },
      pdf: { type: 'application/pdf', body: docToPdf(doc.title, doc.content) },
      docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', body: docToDocx(doc.title, doc.content) },
    };
    const format = formats[req.params.format];
    if (!format) throw new HttpError(400, 'Export format must be md, txt, pdf or docx.');
    res.setHeader('Content-Type', format.type);
    res.setHeader('Content-Disposition', `attachment; filename="${base}.${req.params.format}"`);
    res.send(format.body);
  }));

  /* --------------------------- static client --------------------------- */

  const dist = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) { next(); return; }
      res.sendFile(path.join(dist, 'index.html'));
    });
  }

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found.' }); });

  app.use((err: unknown, _req: AuthedRequest, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    console.error('[api]', err);
    res.status(500).json({ error: 'Something went wrong on the server. Your work is safe; try again.' });
  });

  return app;
}
