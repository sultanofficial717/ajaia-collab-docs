import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor as TipTapEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import {
  ArrowLeft, Bold, Check, ChevronDown, Download, Eye, History, Italic, Link2, List,
  ListOrdered, ListTree, Loader2, MessageSquare, Redo2, Share2, TriangleAlert, Underline as UnderlineIcon, Undo2, X,
} from 'lucide-react';
import { api, initials, relativeTime, type DocComment, type DocSuggestion, type FullDocument, type PresenceEntry, type PublicUser, type VersionSummary } from '../lib/api';
import { ShareDialog } from './ShareDialog';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';

interface Props {
  documentId: string;
  user: PublicUser;
  onBack: () => void;
  notify: (message: string, kind?: 'success' | 'error') => void;
}

export function EditorPage({ documentId, user, onBack, notify }: Props) {
  const [doc, setDoc] = useState<FullDocument | null>(null);
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [shareOpen, setShareOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [headings, setHeadings] = useState<Array<{ level: number; text: string; pos: number }>>([]);
  const [presence, setPresence] = useState<PresenceEntry[]>([]);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<DocComment[]>([]);
  const [suggestions, setSuggestions] = useState<DocSuggestion[]>([]);
  const [commentBody, setCommentBody] = useState('');
  const [suggestionText, setSuggestionText] = useState('');
  const [versions, setVersions] = useState<VersionSummary[]>([]);
  const [remoteNotice, setRemoteNotice] = useState('');
  const dirtyRef = useRef(false);
  const suppressRef = useRef(true); // ignore onUpdate from programmatic setContent
  const timerRef = useRef<number | undefined>(undefined);
  const titleRef = useRef('');
  const docRef = useRef<FullDocument | null>(null);
  docRef.current = doc;
  titleRef.current = title;

  const readOnly = doc?.role === 'viewer' || doc?.role === 'commenter';
  const canComment = Boolean(doc && doc.role !== 'viewer');

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Underline,
      Link.configure({ openOnClick: false, autolink: true }),
      Placeholder.configure({ placeholder: 'Start writing…' }),
    ],
    content: undefined,
    editable: false,
    onUpdate: ({ editor: ed }) => {
      refreshHeadings(ed);
      if (suppressRef.current) return;
      dirtyRef.current = true;
      setSaveState('dirty');
      scheduleSave();
    },
  });

  const save = useCallback(async () => {
    const current = docRef.current;
    if (!current || !editor || current.role === 'viewer' || current.role === 'commenter') return;
    const cleanTitle = titleRef.current.trim();
    if (!cleanTitle) { setSaveState('error'); return; }
    setSaveState('saving');
    try {
      const result = await api.updateDocument(current.id, { title: cleanTitle, content: editor.getJSON() });
      dirtyRef.current = false;
      setSaveState('saved');
      setDoc((d) => (d ? { ...d, title: result.document.title, updatedAt: result.document.updatedAt } : d));
    } catch (err) {
      setSaveState('error');
      notify(err instanceof Error ? err.message : 'Autosave failed. Your changes are still in the editor.', 'error');
    }
  }, [editor, notify]);

  const scheduleSave = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void save(); }, 900);
  }, [save]);

  const refreshHeadings = useCallback((ed: TipTapEditor) => {
    const found: Array<{ level: number; text: string; pos: number }> = [];
    ed.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        found.push({ level: Number(node.attrs.level ?? 1), text: node.textContent || 'Untitled heading', pos });
      }
    });
    setHeadings(found);
  }, []);

  const insertTableOfContents = useCallback(() => {
    if (!editor || !headings.length) return;
    const items = headings.map((h) => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: `${'  '.repeat(h.level - 1)}${h.text}` }] }],
    }));
    editor.chain().focus().insertContentAt(0, [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Table of contents' }] },
      { type: 'bulletList', content: items },
      { type: 'paragraph' },
    ]).run();
  }, [editor, headings]);

  // Initial load.
  useEffect(() => {
    let cancelled = false;
    api.document(documentId)
      .then(({ document }) => {
        if (cancelled) return;
        setDoc(document);
        setTitle(document.title);
      })
      .catch((err: Error) => { if (!cancelled) setLoadError(err.message); });
    return () => { cancelled = true; };
  }, [documentId]);

  // Push loaded content into TipTap once both exist.
  const loadedIdRef = useRef('');
  useEffect(() => {
    if (doc && editor && loadedIdRef.current !== doc.id) {
      loadedIdRef.current = doc.id;
      editor.commands.setContent(doc.content as never, false);
      refreshHeadings(editor);
      editor.setEditable(doc.role === 'owner' || doc.role === 'editor');
      suppressRef.current = false;
      dirtyRef.current = false;
      setSaveState('saved');
    }
  }, [doc, editor, refreshHeadings]);

  // Warn before leaving with unsaved changes; flush on unmount.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.clearTimeout(timerRef.current);
      if (dirtyRef.current) void save();
    };
  }, [save]);

  // Ctrl/Cmd+S saves immediately instead of opening the browser dialog.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        window.clearTimeout(timerRef.current);
        void save();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [save]);

  // Lightweight collaboration awareness: poll for remote edits. If the user
  // has no unsaved changes we refresh silently; otherwise we say so instead
  // of overwriting their typing. (True realtime co-editing is out of scope.)
  useEffect(() => {
    const interval = window.setInterval(async () => {
      const current = docRef.current;
      if (!current || document.hidden) return;
      try {
        const { document: fresh } = await api.document(current.id);
        if (fresh.updatedAt !== current.updatedAt) {
          if (!dirtyRef.current && editor) {
            suppressRef.current = true;
            editor.commands.setContent(fresh.content as never, false);
            suppressRef.current = false;
            setDoc(fresh);
            setTitle(fresh.title);
            setRemoteNotice('Updated with the latest changes from a collaborator.');
          } else {
            setRemoteNotice('A collaborator saved changes. Your unsaved edits are kept; saving will overwrite theirs.');
          }
        }
      } catch { /* polling is best-effort */ }
    }, 15000);
    return () => window.clearInterval(interval);
  }, [editor]);

  // Real-time presence: heartbeat every 5s, others show as live avatars.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    const beat = async () => {
      try {
        const { presence: active } = await api.presence(doc.id, dirtyRef.current);
        if (!cancelled) setPresence(active);
      } catch { /* presence is best-effort */ }
    };
    void beat();
    const interval = window.setInterval(() => { if (!document.hidden) void beat(); }, 5000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [doc?.id]);

  const loadComments = useCallback(async () => {
    if (!docRef.current) return;
    try {
      const [{ comments: c }, { suggestions: x }] = await Promise.all([
        api.comments(docRef.current.id), api.suggestions(docRef.current.id),
      ]);
      setComments(c);
      setSuggestions(x);
    } catch { /* panel is best-effort */ }
  }, []);

  useEffect(() => {
    if (!commentsOpen) return;
    void loadComments();
    const interval = window.setInterval(() => { if (!document.hidden) void loadComments(); }, 10000);
    return () => window.clearInterval(interval);
  }, [commentsOpen, loadComments]);

  const selectedText = (): string => {
    if (!editor) return '';
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, ' ').trim().slice(0, 500);
  };

  useEffect(() => {
    if (!historyOpen || !doc) return;
    api.versions(doc.id).then(({ versions: v }) => setVersions(v)).catch(() => setVersions([]));
  }, [historyOpen, doc]);

  if (loadError) {
    return (
      <div className="center-state">
        <TriangleAlert size={28} />
        <h2>We could not open this document</h2>
        <p>{loadError}</p>
        <button className="btn primary" onClick={onBack}><ArrowLeft size={16} /> Back to workspace</button>
      </div>
    );
  }
  if (!doc || !editor) {
    return <div className="center-state"><Loader2 className="spin" size={28} /><p>Opening document…</p></div>;
  }

  const words = editor.getText().trim() ? editor.getText().trim().split(/\s+/).length : 0;
  const people = [doc.owner, ...doc.collaborators.map((c) => c.user)].filter(Boolean) as PublicUser[];

  const setLink = () => {
    const previous = editor.getAttributes('link').href as string | undefined;
    const url = window.prompt('Link URL', previous ?? 'https://');
    if (url === null) return;
    if (!url.trim()) editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
  };

  return (
    <div className="editor-shell">
      <header className="editor-header">
        <button className="icon-btn" onClick={() => { if (dirtyRef.current) void save(); onBack(); }} aria-label="Back to workspace">
          <ArrowLeft size={18} />
        </button>
        <div className="editor-title-wrap">
          <input
            className="editor-title"
            value={title}
            disabled={readOnly}
            maxLength={120}
            aria-label="Document title"
            onChange={(e) => { setTitle(e.target.value); dirtyRef.current = true; setSaveState('dirty'); scheduleSave(); }}
            onBlur={() => { if (!title.trim()) setTitle(doc.title); }}
          />
          <span className={`save-state ${saveState}`} aria-live="polite">
            {saveState === 'saving' && <><Loader2 size={13} className="spin" /> Saving…</>}
            {saveState === 'dirty' && 'Unsaved changes'}
            {saveState === 'saved' && <><Check size={13} /> Saved · {relativeTime(doc.updatedAt)}</>}
            {saveState === 'error' && <><TriangleAlert size={13} /> Could not save — check the title and retry</>}
          </span>
        </div>

        <div className="avatars" title={people.map((p) => p.name).join(', ')}>
          {people.slice(0, 4).map((p) => (
            <span key={p.id} className={`avatar ${p.id === user.id ? 'me' : ''}`}>{initials(p.name)}</span>
          ))}
          {people.length > 4 && <span className="avatar more">+{people.length - 4}</span>}
        </div>

        <span className={`role-chip ${doc.role}`}>{doc.role === 'owner' ? 'Owner' : doc.role === 'editor' ? 'Can edit' : doc.role === 'commenter' ? 'Can comment' : 'View only'}</span>
        {presence.filter((p) => !p.you).length > 0 && (
          <span className="presence-live" title={presence.filter((p) => !p.you).map((p) => `${p.user.name} (${p.role}${p.editing ? ', editing' : ''})`).join(', ')}>
            <span className="presence-dot" />
            {presence.filter((p) => !p.you).map((p) => p.user.name.split(' ')[0]).join(', ')}
            {presence.some((p) => !p.you && p.editing) ? ' editing now' : ' here now'}
          </span>
        )}
        <button className="btn ghost" onClick={() => setCommentsOpen((v) => !v)}>
          <MessageSquare size={16} /> Comments{suggestions.some((x) => x.status === 'pending') ? ` (${suggestions.filter((x) => x.status === 'pending').length})` : ''}
        </button>
        <button className="btn ghost" onClick={() => setTocOpen((v) => !v)}><ListTree size={16} /> Contents</button>
        <button className="btn ghost" onClick={() => setHistoryOpen((v) => !v)}><History size={16} /> History</button>
        <div className="export-menu-wrap">
          <button className="btn ghost" onClick={() => setExportOpen((v) => !v)} aria-haspopup="menu" aria-expanded={exportOpen}>
            <Download size={16} /> Export
          </button>
          {exportOpen && (
            <div className="export-menu" role="menu">
              <a role="menuitem" href={`/api/documents/${doc.id}/export.docx`} onClick={() => setExportOpen(false)}>Word (.docx)</a>
              <a role="menuitem" href={`/api/documents/${doc.id}/export.pdf`} onClick={() => setExportOpen(false)}>PDF (.pdf)</a>
              <a role="menuitem" href={`/api/documents/${doc.id}/export.txt`} onClick={() => setExportOpen(false)}>Plain text (.txt)</a>
              <a role="menuitem" href={`/api/documents/${doc.id}/export.md`} onClick={() => setExportOpen(false)}>Markdown (.md)</a>
            </div>
          )}
        </div>
        <button className="btn primary" onClick={() => setShareOpen(true)}><Share2 size={16} /> Share</button>
      </header>

      {readOnly && (
        <div className="banner"><Eye size={15} /> You have view-only access. Ask {doc.owner?.name ?? 'the owner'} for editor access to make changes.</div>
      )}
      {remoteNotice && (
        <div className="banner info">{remoteNotice}<button className="icon-btn small" onClick={() => setRemoteNotice('')} aria-label="Dismiss"><X size={14} /></button></div>
      )}

      {!readOnly && <Toolbar editor={editor} onLink={setLink} />}

      <main className="editor-main">
        <div className="page">
          <EditorContent editor={editor} />
        </div>
        <p className="editor-meta">{words} words · Created {new Date(doc.createdAt).toLocaleDateString()} · Owner {doc.owner?.name}</p>
      </main>

      {commentsOpen && (
        <aside className="history-panel comments-panel" aria-label="Comments and suggestions">
          <div className="panel-head">
            <h3>Comments &amp; suggestions</h3>
            <button className="icon-btn small" onClick={() => setCommentsOpen(false)} aria-label="Close comments"><X size={16} /></button>
          </div>

          {canComment ? (
            <div className="comment-form">
              <textarea
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Add a comment (selected text is attached as a quote)…"
                aria-label="Comment text"
                rows={3}
              />
              <button
                className="btn primary small"
                disabled={!commentBody.trim()}
                onClick={async () => {
                  try {
                    await api.addComment(doc.id, commentBody.trim(), selectedText());
                    setCommentBody('');
                    void loadComments();
                  } catch (err) { notify(err instanceof Error ? err.message : 'Comment failed.', 'error'); }
                }}
              >Comment</button>
              <textarea
                value={suggestionText}
                onChange={(e) => setSuggestionText(e.target.value)}
                placeholder="Suggest replacement for the selected text…"
                aria-label="Suggested replacement"
                rows={2}
              />
              <button
                className="btn ghost small"
                disabled={!suggestionText.trim()}
                onClick={async () => {
                  const quote = selectedText();
                  if (!quote) { notify('Select the text you want to change first.', 'error'); return; }
                  try {
                    await api.addSuggestion(doc.id, quote, suggestionText.trim());
                    setSuggestionText('');
                    notify('Suggestion sent for review.');
                    void loadComments();
                  } catch (err) { notify(err instanceof Error ? err.message : 'Suggestion failed.', 'error'); }
                }}
              >Suggest edit</button>
            </div>
          ) : (
            <p className="panel-note">You have view-only access. Ask the owner for commenter access to join the discussion.</p>
          )}

          {suggestions.filter((x) => x.status === 'pending').map((x) => (
            <div key={x.id} className="version-row suggestion-row">
              <div>
                <strong>{x.author?.name ?? 'Someone'} suggests</strong>
                <span>{relativeTime(x.createdAt)}</span>
                <p><s>{x.quote}</s> → {x.replacement}</p>
              </div>
              {!readOnly && (
                <span className="suggestion-actions">
                  <button className="btn ghost small" onClick={async () => {
                    try { await api.actOnSuggestion(doc.id, x.id, 'accept'); notify('Suggestion accepted.'); window.location.reload(); }
                    catch (err) { notify(err instanceof Error ? err.message : 'Accept failed.', 'error'); }
                  }}>Accept</button>
                  <button className="btn ghost small" onClick={async () => {
                    try { await api.actOnSuggestion(doc.id, x.id, 'reject'); void loadComments(); }
                    catch (err) { notify(err instanceof Error ? err.message : 'Reject failed.', 'error'); }
                  }}>Reject</button>
                </span>
              )}
            </div>
          ))}

          {comments.length === 0 && <p className="empty-note">No comments yet.</p>}
          {comments.map((c) => (
            <div key={c.id} className={`version-row ${c.resolved ? 'resolved' : ''}`}>
              <div>
                <strong>{c.author?.name ?? 'Someone'}</strong>
                <span>{relativeTime(c.createdAt)}{c.resolved ? ' · resolved' : ''}</span>
                {c.quote && <p className="comment-quote">“{c.quote}”</p>}
                <p>{c.body}</p>
              </div>
              {canComment && (
                <button className="btn ghost small" onClick={async () => {
                  try { await api.resolveComment(doc.id, c.id, !c.resolved); void loadComments(); }
                  catch (err) { notify(err instanceof Error ? err.message : 'Update failed.', 'error'); }
                }}>{c.resolved ? 'Reopen' : 'Resolve'}</button>
              )}
            </div>
          ))}
        </aside>
      )}

      {tocOpen && (
        <aside className="history-panel toc-panel" aria-label="Table of contents">
          <div className="panel-head">
            <h3>Table of contents</h3>
            <button className="icon-btn small" onClick={() => setTocOpen(false)} aria-label="Close contents"><X size={16} /></button>
          </div>
          <p className="panel-note">Updates live as you write headings. Click an entry to jump to it.</p>
          {headings.length === 0 ? (
            <p className="empty-note">No headings yet. Add a Heading 1–3 and it will appear here instantly.</p>
          ) : (
            <>
              <nav className="toc-list">
                {headings.map((h, i) => (
                  <button
                    key={`${h.pos}-${i}`}
                    className={`toc-item level-${h.level}`}
                    onClick={() => {
                      editor.chain().focus().setTextSelection(h.pos + 1).scrollIntoView().run();
                    }}
                  >{h.text}</button>
                ))}
              </nav>
              {!readOnly && (
                <button className="btn ghost toc-insert" onClick={insertTableOfContents}>
                  <ListTree size={15} /> Insert contents at top
                </button>
              )}
            </>
          )}
        </aside>
      )}

      {historyOpen && (
        <aside className="history-panel" aria-label="Version history">
          <div className="panel-head">
            <h3>Version history</h3>
            <button className="icon-btn small" onClick={() => setHistoryOpen(false)} aria-label="Close history"><X size={16} /></button>
          </div>
          <p className="panel-note">Snapshots are taken automatically while you edit (at most once a minute, last 20 kept).</p>
          {versions.length === 0 && <p className="empty-note">No snapshots yet. Keep writing and one will appear here.</p>}
          {versions.map((v) => (
            <div key={v.id} className="version-row">
              <div>
                <strong>{v.title}</strong>
                <span>{relativeTime(v.createdAt)} · {v.createdBy?.name ?? 'Unknown'}</span>
                {v.preview && <p>{v.preview}</p>}
              </div>
              {!readOnly && (
                <button
                  className="btn ghost small"
                  onClick={async () => {
                    try {
                      const { document: restored } = await api.restoreVersion(doc.id, v.id);
                      loadedIdRef.current = '';
                      setDoc(restored);
                      setTitle(restored.title);
                      suppressRef.current = true;
                      editor.commands.setContent(restored.content as never, false);
                      suppressRef.current = false;
                      dirtyRef.current = false;
                      setSaveState('saved');
                      loadedIdRef.current = restored.id;
                      setHistoryOpen(false);
                      notify('Version restored. The previous state was snapshotted first.');
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Restore failed.', 'error');
                    }
                  }}
                >Restore</button>
              )}
            </div>
          ))}
        </aside>
      )}

      {shareOpen && (
        <ShareDialog
          doc={doc}
          user={user}
          onClose={() => setShareOpen(false)}
          notify={notify}
          onChange={(owner, collaborators) => setDoc((d) => (d ? { ...d, owner, collaborators } : d))}
        />
      )}
    </div>
  );
}

function Toolbar({ editor, onLink }: { editor: TipTapEditor; onLink: () => void }) {
  const [, force] = useState(0);
  useEffect(() => {
    const update = () => force((n) => n + 1);
    editor.on('selectionUpdate', update);
    editor.on('transaction', update);
    return () => { editor.off('selectionUpdate', update); editor.off('transaction', update); };
  }, [editor]);

  const block = editor.isActive('heading', { level: 1 }) ? '1'
    : editor.isActive('heading', { level: 2 }) ? '2'
    : editor.isActive('heading', { level: 3 }) ? '3' : 'p';

  const btn = (active: boolean, label: string, onClick: () => void, children: React.ReactNode, disabled = false) => (
    <button
      type="button"
      className={`tool-btn ${active ? 'active' : ''}`}
      aria-label={label}
      title={label}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >{children}</button>
  );

  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      <label className="block-select">
        <select
          aria-label="Text style"
          value={block}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'p') editor.chain().focus().setParagraph().run();
            else editor.chain().focus().toggleHeading({ level: Number(v) as 1 | 2 | 3 }).run();
          }}
        >
          <option value="p">Normal text</option>
          <option value="1">Heading 1</option>
          <option value="2">Heading 2</option>
          <option value="3">Heading 3</option>
        </select>
        <ChevronDown size={14} />
      </label>
      <span className="tool-sep" />
      {btn(editor.isActive('bold'), 'Bold', () => editor.chain().focus().toggleBold().run(), <Bold size={16} />)}
      {btn(editor.isActive('italic'), 'Italic', () => editor.chain().focus().toggleItalic().run(), <Italic size={16} />)}
      {btn(editor.isActive('underline'), 'Underline', () => editor.chain().focus().toggleUnderline().run(), <UnderlineIcon size={16} />)}
      {btn(editor.isActive('link'), 'Insert link', onLink, <Link2 size={16} />)}
      <span className="tool-sep" />
      {btn(editor.isActive('bulletList'), 'Bulleted list', () => editor.chain().focus().toggleBulletList().run(), <List size={16} />)}
      {btn(editor.isActive('orderedList'), 'Numbered list', () => editor.chain().focus().toggleOrderedList().run(), <ListOrdered size={16} />)}
      <span className="tool-sep" />
      {btn(false, 'Undo', () => editor.chain().focus().undo().run(), <Undo2 size={16} />, !editor.can().undo())}
      {btn(false, 'Redo', () => editor.chain().focus().redo().run(), <Redo2 size={16} />, !editor.can().redo())}
    </div>
  );
}
