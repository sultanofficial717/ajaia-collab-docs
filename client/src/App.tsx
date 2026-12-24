import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock3, FilePlus2, FileText, Files, LayoutGrid, List, Loader2, LogOut, Plus,
  Search, Share2, Trash2, UploadCloud, Users, X,
} from 'lucide-react';
import { api, initials, relativeTime, type DocumentSummary, type PublicUser } from './lib/api';
const EditorPage = lazy(() => import('./components/Editor').then((m) => ({ default: m.EditorPage })));

type Filter = 'recent' | 'mine' | 'shared';
type Toast = { id: number; message: string; kind: 'success' | 'error' };

const DEMO = [
  { name: 'Talha Rehman', email: 'talha@ajaia.demo', note: 'Owner of the launch brief' },
  { name: 'Ayesha Khan', email: 'ayesha@ajaia.demo', note: 'Editor on Talha’s brief' },
  { name: 'Omar Farooq', email: 'omar@ajaia.demo', note: 'Viewer on Talha’s brief' },
];

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const match = hash.match(/^#\/doc\/([\w-]+)/);
  return match ? match[1] : null;
}

export default function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const documentId = useHashRoute();

  const notify = useCallback((message: string, kind: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, message, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  useEffect(() => {
    api.me().then(({ user: me }) => setUser(me)).catch(() => setUser(null)).finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      window.location.hash = '#/';
      notify('Your session expired. Please sign in again.', 'error');
    };
    window.addEventListener('ajaia:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ajaia:unauthorized', onUnauthorized);
  }, [notify]);

  if (checking) return <div className="center-state"><Loader2 className="spin" size={28} /><p>Loading your workspace…</p></div>;

  return (
    <>
      {!user ? (
        <AuthScreen onSignedIn={setUser} notify={notify} />
      ) : documentId ? (
        <Suspense fallback={<div className="center-state"><Loader2 className="spin" size={28} /><p>Opening editor…</p></div>}>
        <EditorPage
          key={documentId}
          documentId={documentId}
          user={user}
          onBack={() => { window.location.hash = '#/'; }}
          notify={notify}
        />
        </Suspense>
      ) : (
        <Dashboard user={user} onSignedOut={() => setUser(null)} notify={notify} />
      )}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.message}</div>)}
      </div>
    </>
  );
}

/* --------------------------------- auth --------------------------------- */

function AuthScreen({ onSignedIn, notify }: { onSignedIn: (u: PublicUser) => void; notify: (m: string, k?: 'success' | 'error') => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = mode === 'login'
        ? await api.login(email, password)
        : await api.register(name, email, password);
      onSignedIn(user);
      notify(`Welcome${mode === 'register' ? '' : ' back'}, ${user.name.split(' ')[0]}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const demoLogin = async (demoEmail: string) => {
    setBusy(true);
    setError('');
    try {
      const { user } = await api.login(demoEmail, 'demo-password');
      onSignedIn(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-shell">
      <section className="auth-intro">
        <div className="brand"><span className="brand-mark">A</span> Ajaia Docs</div>
        <h1>Shared documents,<br />without the friction.</h1>
        <p>Create, format, import and share documents with your team. Autosave keeps every change safe, and access is explicit: owner, editors and viewers.</p>
        <ul className="auth-points">
          <li><FileText size={17} /> Rich text with headings, lists and links</li>
          <li><UploadCloud size={17} /> Import .txt, .md and .docx files</li>
          <li><Users size={17} /> Editor and viewer sharing, enforced on the server</li>
        </ul>
      </section>

      <section className="auth-card">
        <h2>{mode === 'login' ? 'Sign in' : 'Create your account'}</h2>
        <p className="auth-sub">{mode === 'login' ? 'Use a demo account below or your own credentials.' : 'Free for this workspace demo. No card required.'}</p>

        <div className="demo-accounts">
          {DEMO.map((d) => (
            <button key={d.email} className="demo-account" disabled={busy} onClick={() => void demoLogin(d.email)}>
              <span className="avatar">{initials(d.name)}</span>
              <span><strong>{d.name}</strong><small>{d.email} · {d.note}</small></span>
            </button>
          ))}
        </div>

        <div className="divider"><span>or with email</span></div>

        <form onSubmit={submit} className="auth-form">
          {mode === 'register' && (
            <label>Full name
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" required />
            </label>
          )}
          <label>Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" required />
          </label>
          <label>Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={8} />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="btn primary large" disabled={busy}>
            {busy ? <Loader2 size={17} className="spin" /> : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <p className="auth-switch">
          {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
          <button onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </section>
    </div>
  );
}

/* ------------------------------- dashboard ------------------------------ */

function Dashboard({ user, onSignedOut, notify }: { user: PublicUser; onSignedOut: () => void; notify: (m: string, k?: 'success' | 'error') => void }) {
  const [documents, setDocuments] = useState<DocumentSummary[] | null>(null);
  const [filter, setFilter] = useState<Filter>('recent');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [creating, setCreating] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DocumentSummary | null>(null);

  const load = useCallback(async () => {
    try {
      const { documents: docs } = await api.documents();
      setDocuments(docs);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load documents.', 'error');
      setDocuments([]);
    }
  }, [notify]);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    let docs = documents ?? [];
    if (filter === 'mine') docs = docs.filter((d) => d.role === 'owner');
    if (filter === 'shared') docs = docs.filter((d) => d.role !== 'owner');
    const q = query.trim().toLowerCase();
    if (q) docs = docs.filter((d) => d.title.toLowerCase().includes(q) || d.preview.toLowerCase().includes(q));
    return docs;
  }, [documents, filter, query]);

  const counts = useMemo(() => ({
    recent: documents?.length ?? 0,
    mine: documents?.filter((d) => d.role === 'owner').length ?? 0,
    shared: documents?.filter((d) => d.role !== 'owner').length ?? 0,
  }), [documents]);

  const create = async () => {
    setCreating(true);
    try {
      const { document } = await api.createDocument();
      window.location.hash = `#/doc/${document.id}`;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create a document.', 'error');
      setCreating(false);
    }
  };

  const signOut = async () => {
    await api.logout().catch(() => undefined);
    onSignedOut();
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">A</span> Ajaia Docs</div>
        <button className="btn primary new-doc" onClick={() => void create()} disabled={creating}>
          {creating ? <Loader2 size={17} className="spin" /> : <Plus size={17} />} New document
        </button>
        <button className="btn ghost import-btn" onClick={() => setImportOpen(true)}>
          <UploadCloud size={17} /> Import file
        </button>

        <nav className="side-nav" aria-label="Document filters">
          <button className={filter === 'recent' ? 'active' : ''} onClick={() => setFilter('recent')}>
            <Clock3 size={16} /> Recent <span>{counts.recent}</span>
          </button>
          <button className={filter === 'mine' ? 'active' : ''} onClick={() => setFilter('mine')}>
            <Files size={16} /> My documents <span>{counts.mine}</span>
          </button>
          <button className={filter === 'shared' ? 'active' : ''} onClick={() => setFilter('shared')}>
            <Share2 size={16} /> Shared with me <span>{counts.shared}</span>
          </button>
        </nav>

        <div className="side-user">
          <span className="avatar me">{initials(user.name)}</span>
          <span className="side-user-meta"><strong>{user.name}</strong><small>{user.email}</small></span>
          <button className="icon-btn" onClick={() => void signOut()} aria-label="Sign out" title="Sign out"><LogOut size={17} /></button>
        </div>
      </aside>

      <main className="dashboard">
        <header className="dashboard-head">
          <div>
            <h1>{filter === 'recent' ? 'Recent documents' : filter === 'mine' ? 'My documents' : 'Shared with me'}</h1>
            <p>{visible.length} {visible.length === 1 ? 'document' : 'documents'} · autosaved to the workspace</p>
          </div>
          <div className="dashboard-tools">
            <label className="search-box">
              <Search size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search documents" aria-label="Search documents" />
              {query && <button onClick={() => setQuery('')} aria-label="Clear search"><X size={14} /></button>}
            </label>
            <div className="view-toggle" role="group" aria-label="View mode">
              <button className={view === 'grid' ? 'active' : ''} onClick={() => setView('grid')} aria-label="Grid view"><LayoutGrid size={16} /></button>
              <button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')} aria-label="List view"><List size={16} /></button>
            </div>
          </div>
        </header>

        {documents === null ? (
          <div className="center-state"><Loader2 className="spin" size={26} /><p>Loading documents…</p></div>
        ) : visible.length === 0 ? (
          <div className="empty-state">
            <FilePlus2 size={30} />
            <h2>{query ? 'No documents match your search' : filter === 'shared' ? 'Nothing shared with you yet' : 'No documents yet'}</h2>
            <p>{query ? 'Try a different title or keyword.' : filter === 'shared' ? 'When a teammate shares a document with you, it will appear here.' : 'Create your first document, or import a .txt, .md or .docx file.'}</p>
            {!query && filter !== 'shared' && (
              <div className="empty-actions">
                <button className="btn primary" onClick={() => void create()}><Plus size={16} /> New document</button>
                <button className="btn ghost" onClick={() => setImportOpen(true)}><UploadCloud size={16} /> Import file</button>
              </div>
            )}
          </div>
        ) : (
          <div className={view === 'grid' ? 'doc-grid' : 'doc-list'}>
            {visible.map((doc) => (
              <article key={doc.id} className="doc-card" onClick={() => { window.location.hash = `#/doc/${doc.id}`; }}>
                <div className="doc-card-top">
                  <span className="doc-icon"><FileText size={18} /></span>
                  <span className={`role-chip ${doc.role}`}>
                    {doc.role === 'owner' ? 'Owned by you' : doc.role === 'editor' ? 'Shared · can edit' : doc.role === 'commenter' ? 'Shared · can comment' : 'Shared · view only'}
                  </span>
                  {doc.role === 'owner' && (
                    <button
                      className="icon-btn danger card-delete"
                      aria-label={`Delete ${doc.title}`}
                      onClick={(e) => { e.stopPropagation(); setDeleteTarget(doc); }}
                    ><Trash2 size={16} /></button>
                  )}
                </div>
                <h2>{doc.title}</h2>
                <p className="doc-preview">{doc.preview || 'No content yet.'}</p>
                <footer>
                  <span>{doc.role === 'owner' ? 'You' : doc.owner?.name} · edited {relativeTime(doc.updatedAt)}</span>
                  {doc.collaboratorCount > 0 && <span className="collab-count"><Users size={13} /> {doc.collaboratorCount}</span>}
                </footer>
              </article>
            ))}
          </div>
        )}
      </main>

      {importOpen && (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          notify={notify}
          onImported={(id) => { setImportOpen(false); window.location.hash = `#/doc/${id}`; }}
        />
      )}

      {deleteTarget && (
        <div className="modal-backdrop">
          <div className="modal small" role="dialog" aria-modal="true" aria-label="Delete document">
            <h2>Delete “{deleteTarget.title}”?</h2>
            <p className="field-note">This permanently deletes the document for you and everyone it is shared with.</p>
            <div className="modal-foot">
              <button className="btn ghost" onClick={() => setDeleteTarget(null)}>Cancel</button>
              <button
                className="btn danger"
                onClick={async () => {
                  try {
                    await api.deleteDocument(deleteTarget.id);
                    setDeleteTarget(null);
                    notify('Document deleted.');
                    void load();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Delete failed.', 'error');
                  }
                }}
              >Delete document</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- import -------------------------------- */

function ImportDialog({ onClose, onImported, notify }: {
  onClose: () => void;
  onImported: (id: string) => void;
  notify: (m: string, k?: 'success' | 'error') => void;
}) {
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handle = async (file: File | undefined) => {
    if (!file) return;
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['txt', 'md', 'markdown', 'docx'].includes(ext)) {
      notify(`Unsupported file type ".${ext}". Supported formats: .txt, .md and .docx.`, 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify('That file is larger than 2 MB. Import a smaller file.', 'error');
      return;
    }
    setBusy(true);
    try {
      const { document } = await api.importFile(file);
      notify(`Imported “${document.title}”.`);
      onImported(document.id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Import failed.', 'error');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Import a document">
        <div className="modal-head">
          <div><h2>Import a document</h2><p>Turn a file into an editable document.</p></div>
          <button className="icon-btn" onClick={onClose} aria-label="Close import dialog"><X size={18} /></button>
        </div>
        <button
          className={`dropzone ${dragging ? 'dragging' : ''}`}
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void handle(e.dataTransfer.files[0]); }}
        >
          {busy ? <Loader2 size={28} className="spin" /> : <UploadCloud size={28} />}
          <strong>{busy ? 'Importing…' : 'Drop a file here, or click to browse'}</strong>
          <span>Supported: .txt, .md, .docx · up to 2 MB · headings, lists and emphasis are preserved</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".txt,.md,.markdown,.docx"
          hidden
          aria-label="Choose a file to import"
          onChange={(e) => void handle(e.target.files?.[0])}
        />
      </div>
    </div>
  );
}
