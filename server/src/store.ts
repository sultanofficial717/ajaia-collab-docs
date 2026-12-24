import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import type { CommentRecord, DocumentRecord, Share, SuggestionRecord, User, Version } from './types.js';

/**
 * Persistence boundary for the whole application.
 *
 * Two adapters implement the same contract:
 *  - PostgresStore: production. Normalised tables, JSONB for TipTap content.
 *  - FileStore: local development / reviewer runs with zero setup. One JSON
 *    file, written atomically (temp file + rename) and serialised through a
 *    promise queue so concurrent autosaves cannot interleave writes.
 *
 * Route handlers only depend on this interface, so swapping the local file
 * store for Postgres in production changes no business logic.
 */
export interface Store {
  init(): Promise<void>;
  getUserByEmail(email: string): Promise<User | null>;
  getUserById(id: string): Promise<User | null>;
  createUser(user: User): Promise<void>;
  searchUsers(query: string, excludeId: string): Promise<User[]>;
  listDocumentsForUser(userId: string): Promise<DocumentRecord[]>;
  getDocument(id: string): Promise<DocumentRecord | null>;
  createDocument(doc: DocumentRecord): Promise<void>;
  updateDocument(doc: DocumentRecord): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  listShares(documentId: string): Promise<Share[]>;
  listSharesForDocuments(documentIds: string[]): Promise<Share[]>;
  upsertShare(share: Share): Promise<void>;
  deleteShare(documentId: string, userId: string): Promise<void>;
  addVersion(version: Version): Promise<void>;
  listVersions(documentId: string): Promise<Version[]>;
  getVersion(documentId: string, versionId: string): Promise<Version | null>;
  pruneVersions(documentId: string, keep: number): Promise<void>;
  countUsers(): Promise<number>;
  listComments(documentId: string): Promise<CommentRecord[]>;
  addComment(comment: CommentRecord): Promise<void>;
  updateComment(comment: CommentRecord): Promise<void>;
  deleteComment(documentId: string, commentId: string): Promise<void>;
  listSuggestions(documentId: string): Promise<SuggestionRecord[]>;
  addSuggestion(suggestion: SuggestionRecord): Promise<void>;
  updateSuggestion(suggestion: SuggestionRecord): Promise<void>;
}

/* ------------------------------- File store ------------------------------ */

interface FileState {
  users: User[];
  documents: DocumentRecord[];
  shares: Share[];
  versions: Version[];
  comments: CommentRecord[];
  suggestions: SuggestionRecord[];
}

const emptyState = (): FileState => ({ users: [], documents: [], shares: [], versions: [], comments: [], suggestions: [] });

export class FileStore implements Store {
  private state: FileState = emptyState();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async init(): Promise<void> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<FileState>;
      this.state = { ...emptyState(), ...parsed };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      await this.persist();
    }
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.queue = this.queue.then(async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, this.filePath);
    });
    return this.queue;
  }

  async getUserByEmail(email: string) {
    return this.state.users.find((u) => u.email === email.toLowerCase()) ?? null;
  }
  async getUserById(id: string) {
    return this.state.users.find((u) => u.id === id) ?? null;
  }
  async createUser(user: User) {
    this.state.users.push(user);
    await this.persist();
  }
  async searchUsers(query: string, excludeId: string) {
    const q = query.toLowerCase();
    return this.state.users
      .filter((u) => u.id !== excludeId && (u.email.includes(q) || u.name.toLowerCase().includes(q)))
      .slice(0, 8);
  }
  async listDocumentsForUser(userId: string) {
    const sharedIds = new Set(this.state.shares.filter((s) => s.userId === userId).map((s) => s.documentId));
    return this.state.documents
      .filter((d) => d.ownerId === userId || sharedIds.has(d.id))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  async getDocument(id: string) {
    return this.state.documents.find((d) => d.id === id) ?? null;
  }
  async createDocument(doc: DocumentRecord) {
    this.state.documents.push(doc);
    await this.persist();
  }
  async updateDocument(doc: DocumentRecord) {
    const i = this.state.documents.findIndex((d) => d.id === doc.id);
    if (i >= 0) this.state.documents[i] = doc;
    await this.persist();
  }
  async deleteDocument(id: string) {
    this.state.documents = this.state.documents.filter((d) => d.id !== id);
    this.state.shares = this.state.shares.filter((s) => s.documentId !== id);
    this.state.versions = this.state.versions.filter((v) => v.documentId !== id);
    await this.persist();
  }
  async listShares(documentId: string) {
    return this.state.shares.filter((s) => s.documentId === documentId);
  }
  async listSharesForDocuments(documentIds: string[]) {
    const set = new Set(documentIds);
    return this.state.shares.filter((s) => set.has(s.documentId));
  }
  async upsertShare(share: Share) {
    const i = this.state.shares.findIndex((s) => s.documentId === share.documentId && s.userId === share.userId);
    if (i >= 0) this.state.shares[i] = share;
    else this.state.shares.push(share);
    await this.persist();
  }
  async deleteShare(documentId: string, userId: string) {
    this.state.shares = this.state.shares.filter((s) => !(s.documentId === documentId && s.userId === userId));
    await this.persist();
  }
  async addVersion(version: Version) {
    this.state.versions.push(version);
    await this.persist();
  }
  async listVersions(documentId: string) {
    return this.state.versions
      .filter((v) => v.documentId === documentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async getVersion(documentId: string, versionId: string) {
    return this.state.versions.find((v) => v.documentId === documentId && v.id === versionId) ?? null;
  }
  async pruneVersions(documentId: string, keep: number) {
    const mine = await this.listVersions(documentId);
    const drop = new Set(mine.slice(keep).map((v) => v.id));
    if (drop.size) {
      this.state.versions = this.state.versions.filter((v) => !drop.has(v.id));
      await this.persist();
    }
  }
  async countUsers() {
    return this.state.users.length;
  }
  async listComments(documentId: string) {
    return this.state.comments.filter((c) => c.documentId === documentId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async addComment(comment: CommentRecord) { this.state.comments.push(comment); await this.persist(); }
  async updateComment(comment: CommentRecord) {
    const i = this.state.comments.findIndex((c) => c.id === comment.id);
    if (i >= 0) this.state.comments[i] = comment;
    await this.persist();
  }
  async deleteComment(documentId: string, commentId: string) {
    this.state.comments = this.state.comments.filter((c) => !(c.documentId === documentId && c.id === commentId));
    await this.persist();
  }
  async listSuggestions(documentId: string) {
    return this.state.suggestions.filter((x) => x.documentId === documentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async addSuggestion(suggestion: SuggestionRecord) { this.state.suggestions.push(suggestion); await this.persist(); }
  async updateSuggestion(suggestion: SuggestionRecord) {
    const i = this.state.suggestions.findIndex((x) => x.id === suggestion.id);
    if (i >= 0) this.state.suggestions[i] = suggestion;
    await this.persist();
  }
}

/* ----------------------------- Postgres store ---------------------------- */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  last_edited_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS shares (
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('editor','commenter','viewer')),
  created_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (document_id, user_id)
);
CREATE TABLE IF NOT EXISTS versions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(owner_id);
CREATE INDEX IF NOT EXISTS idx_shares_user ON shares(user_id);
CREATE INDEX IF NOT EXISTS idx_versions_document ON versions(document_id, created_at DESC);
ALTER TABLE shares DROP CONSTRAINT IF EXISTS shares_role_check;
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  quote TEXT NOT NULL DEFAULT '',
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS suggestions (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quote TEXT NOT NULL,
  replacement TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected')),
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_document ON comments(document_id, created_at);
CREATE INDEX IF NOT EXISTS idx_suggestions_document ON suggestions(document_id, created_at DESC);
`;

type Row = Record<string, unknown>;
const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const rowToUser = (r: Row): User => ({
  id: String(r.id), name: String(r.name), email: String(r.email),
  passwordHash: String(r.password_hash), createdAt: iso(r.created_at),
});
const rowToDoc = (r: Row): DocumentRecord => ({
  id: String(r.id), ownerId: String(r.owner_id), title: String(r.title),
  content: r.content as DocumentRecord['content'],
  createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), lastEditedBy: String(r.last_edited_by),
});
const rowToShare = (r: Row): Share => ({
  documentId: String(r.document_id), userId: String(r.user_id),
  role: r.role as Share['role'], createdAt: iso(r.created_at),
});
const rowToComment = (r: Row): CommentRecord => ({
  id: String(r.id), documentId: String(r.document_id), authorId: String(r.author_id),
  body: String(r.body), quote: String(r.quote ?? ''), resolved: Boolean(r.resolved), createdAt: iso(r.created_at),
});
const rowToSuggestion = (r: Row): SuggestionRecord => ({
  id: String(r.id), documentId: String(r.document_id), authorId: String(r.author_id),
  quote: String(r.quote), replacement: String(r.replacement),
  status: r.status as SuggestionRecord['status'], createdAt: iso(r.created_at),
});
const rowToVersion = (r: Row): Version => ({
  id: String(r.id), documentId: String(r.document_id), title: String(r.title),
  content: r.content as Version['content'], createdBy: String(r.created_by), createdAt: iso(r.created_at),
});

export class PostgresStore implements Store {
  private pool: pg.Pool;

  constructor(connectionString: string, pool?: pg.Pool) {
    this.pool = pool ?? new pg.Pool({
      connectionString,
      // Cap per-instance connections: serverless can spin up many instances
      // against one database. Use the provider's pooled URL in production.
      max: process.env.VERCEL ? 3 : 10,
      ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: true },
    });
  }

  async init(): Promise<void> {
    await this.pool.query(SCHEMA);
  }

  private async one<T>(sql: string, params: unknown[], map: (r: Row) => T): Promise<T | null> {
    const { rows } = await this.pool.query(sql, params as never[]);
    return rows[0] ? map(rows[0] as Row) : null;
  }
  private async many<T>(sql: string, params: unknown[], map: (r: Row) => T): Promise<T[]> {
    const { rows } = await this.pool.query(sql, params as never[]);
    return rows.map((r) => map(r as Row));
  }

  getUserByEmail(email: string) {
    return this.one('SELECT * FROM users WHERE email = $1', [email.toLowerCase()], rowToUser);
  }
  getUserById(id: string) {
    return this.one('SELECT * FROM users WHERE id = $1', [id], rowToUser);
  }
  async createUser(u: User) {
    await this.pool.query(
      'INSERT INTO users (id,name,email,password_hash,created_at) VALUES ($1,$2,$3,$4,$5)',
      [u.id, u.name, u.email, u.passwordHash, u.createdAt],
    );
  }
  searchUsers(query: string, excludeId: string) {
    const escaped = query.replace(/[\\%_]/g, '\\$&');
    return this.many(
      "SELECT * FROM users WHERE id <> $1 AND (email ILIKE $2 ESCAPE '\\' OR name ILIKE $2 ESCAPE '\\') ORDER BY name LIMIT 8",
      [excludeId, `%${escaped}%`], rowToUser,
    );
  }
  listDocumentsForUser(userId: string) {
    return this.many(
      `SELECT DISTINCT d.* FROM documents d
       LEFT JOIN shares s ON s.document_id = d.id AND s.user_id = $1
       WHERE d.owner_id = $1 OR s.user_id IS NOT NULL
       ORDER BY d.updated_at DESC`,
      [userId], rowToDoc,
    );
  }
  getDocument(id: string) {
    return this.one('SELECT * FROM documents WHERE id = $1', [id], rowToDoc);
  }
  async createDocument(d: DocumentRecord) {
    await this.pool.query(
      'INSERT INTO documents (id,owner_id,title,content,created_at,updated_at,last_edited_by) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [d.id, d.ownerId, d.title, JSON.stringify(d.content), d.createdAt, d.updatedAt, d.lastEditedBy],
    );
  }
  async updateDocument(d: DocumentRecord) {
    await this.pool.query(
      'UPDATE documents SET title=$2, content=$3, updated_at=$4, last_edited_by=$5 WHERE id=$1',
      [d.id, d.title, JSON.stringify(d.content), d.updatedAt, d.lastEditedBy],
    );
  }
  async deleteDocument(id: string) {
    await this.pool.query('DELETE FROM documents WHERE id = $1', [id]);
  }
  listShares(documentId: string) {
    return this.many('SELECT * FROM shares WHERE document_id = $1 ORDER BY created_at', [documentId], rowToShare);
  }
  listSharesForDocuments(documentIds: string[]) {
    if (!documentIds.length) return Promise.resolve([]);
    return this.many('SELECT * FROM shares WHERE document_id = ANY($1)', [documentIds], rowToShare);
  }
  async upsertShare(s: Share) {
    await this.pool.query(
      `INSERT INTO shares (document_id,user_id,role,created_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT (document_id,user_id) DO UPDATE SET role = EXCLUDED.role`,
      [s.documentId, s.userId, s.role, s.createdAt],
    );
  }
  async deleteShare(documentId: string, userId: string) {
    await this.pool.query('DELETE FROM shares WHERE document_id=$1 AND user_id=$2', [documentId, userId]);
  }
  async addVersion(v: Version) {
    await this.pool.query(
      'INSERT INTO versions (id,document_id,title,content,created_by,created_at) VALUES ($1,$2,$3,$4,$5,$6)',
      [v.id, v.documentId, v.title, JSON.stringify(v.content), v.createdBy, v.createdAt],
    );
  }
  listVersions(documentId: string) {
    return this.many('SELECT * FROM versions WHERE document_id=$1 ORDER BY created_at DESC', [documentId], rowToVersion);
  }
  getVersion(documentId: string, versionId: string) {
    return this.one('SELECT * FROM versions WHERE document_id=$1 AND id=$2', [documentId, versionId], rowToVersion);
  }
  async pruneVersions(documentId: string, keep: number) {
    await this.pool.query(
      `DELETE FROM versions WHERE document_id=$1 AND id NOT IN
       (SELECT id FROM versions WHERE document_id=$1 ORDER BY created_at DESC LIMIT $2)`,
      [documentId, keep],
    );
  }
  async countUsers() {
    const { rows } = await this.pool.query('SELECT COUNT(*)::int AS n FROM users');
    return Number((rows[0] as Row).n);
  }
  listComments(documentId: string) {
    return this.many('SELECT * FROM comments WHERE document_id=$1 ORDER BY created_at', [documentId], rowToComment);
  }
  async addComment(c: CommentRecord) {
    await this.pool.query(
      'INSERT INTO comments (id,document_id,author_id,body,quote,resolved,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [c.id, c.documentId, c.authorId, c.body, c.quote, c.resolved, c.createdAt],
    );
  }
  async updateComment(c: CommentRecord) {
    await this.pool.query('UPDATE comments SET body=$2, resolved=$3 WHERE id=$1', [c.id, c.body, c.resolved]);
  }
  async deleteComment(documentId: string, commentId: string) {
    await this.pool.query('DELETE FROM comments WHERE document_id=$1 AND id=$2', [documentId, commentId]);
  }
  listSuggestions(documentId: string) {
    return this.many('SELECT * FROM suggestions WHERE document_id=$1 ORDER BY created_at DESC', [documentId], rowToSuggestion);
  }
  async addSuggestion(x: SuggestionRecord) {
    await this.pool.query(
      'INSERT INTO suggestions (id,document_id,author_id,quote,replacement,status,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [x.id, x.documentId, x.authorId, x.quote, x.replacement, x.status, x.createdAt],
    );
  }
  async updateSuggestion(x: SuggestionRecord) {
    await this.pool.query('UPDATE suggestions SET status=$2 WHERE id=$1', [x.id, x.status]);
  }
}

export function createStoreFromEnv(): Store {
  if (process.env.DATABASE_URL) return new PostgresStore(process.env.DATABASE_URL);
  // Serverless filesystems are read-only outside /tmp. This fallback keeps a
  // misconfigured deployment alive for a demo, but data will not persist
  // across cold starts — set DATABASE_URL (Postgres) in production.
  const fallback = process.env.VERCEL ? '/tmp/ajaia-db.json' : path.resolve(process.cwd(), 'data/db.json');
  const file = process.env.DATA_FILE ?? fallback;
  return new FileStore(file);
}
