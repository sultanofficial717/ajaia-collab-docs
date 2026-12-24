import { useEffect, useState } from 'react';
import { Loader2, Trash2, X } from 'lucide-react';
import { api, initials, type Collaborator, type FullDocument, type PublicUser } from '../lib/api';

interface Props {
  doc: FullDocument;
  user: PublicUser;
  onClose: () => void;
  notify: (message: string, kind?: 'success' | 'error') => void;
  onChange: (owner: PublicUser | null, collaborators: Collaborator[]) => void;
}

export function ShareDialog({ doc, user, onClose, notify, onChange }: Props) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'editor' | 'commenter' | 'viewer'>('editor');
  const [busy, setBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<PublicUser[]>([]);
  const isOwner = doc.role === 'owner';

  useEffect(() => {
    const q = email.trim();
    if (q.length < 2) { setSuggestions([]); return; }
    const t = window.setTimeout(() => {
      api.searchUsers(q).then(({ users }) => setSuggestions(users)).catch(() => setSuggestions([]));
    }, 250);
    return () => window.clearTimeout(t);
  }, [email]);

  const share = async () => {
    if (!email.trim()) return;
    setBusy(true);
    try {
      const result = await api.share(doc.id, email.trim(), role);
      onChange(result.owner, result.collaborators);
      notify(result.message);
      setEmail('');
      setSuggestions([]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sharing failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (collaborator: Collaborator) => {
    try {
      const result = await api.revoke(doc.id, collaborator.user.id);
      onChange(result.owner, result.collaborators);
      notify(`Removed ${collaborator.user.name}'s access.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not revoke access.', 'error');
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={`Share ${doc.title}`}>
        <div className="modal-head">
          <div>
            <h2>Share document</h2>
            <p>{doc.title}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close share dialog"><X size={18} /></button>
        </div>

        {isOwner ? (
          <>
            <div className="share-form">
              <div className="share-input-wrap">
                <input
                  type="email"
                  placeholder="teammate@company.com"
                  value={email}
                  aria-label="Email address to share with"
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void share(); }}
                />
                {suggestions.length > 0 && (
                  <ul className="suggestions">
                    {suggestions.map((s) => (
                      <li key={s.id}>
                        <button onClick={() => { setEmail(s.email); setSuggestions([]); }}>
                          <span className="avatar">{initials(s.name)}</span>
                          <span><strong>{s.name}</strong><small>{s.email}</small></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <select value={role} onChange={(e) => setRole(e.target.value as 'editor' | 'commenter' | 'viewer')} aria-label="Access level">
                <option value="editor">Can edit</option>
                <option value="commenter">Can comment</option>
                <option value="viewer">Can view</option>
              </select>
              <button className="btn primary" onClick={() => void share()} disabled={busy || !email.trim()}>
                {busy ? <Loader2 size={16} className="spin" /> : 'Share'}
              </button>
            </div>
            <p className="field-note">The person needs an Ajaia Docs account first. Try ayesha@ajaia.demo or omar@ajaia.demo.</p>
          </>
        ) : (
          <p className="field-note">Only the owner ({doc.owner?.name}) can change who has access.</p>
        )}

        <h3 className="people-heading">People with access</h3>
        <ul className="people-list">
          {doc.owner && (
            <li>
              <span className="avatar">{initials(doc.owner.name)}</span>
              <span className="person"><strong>{doc.owner.name}{doc.owner.id === user.id ? ' (you)' : ''}</strong><small>{doc.owner.email}</small></span>
              <span className="role-chip owner">Owner</span>
            </li>
          )}
          {doc.collaborators.map((c) => (
            <li key={c.user.id}>
              <span className="avatar">{initials(c.user.name)}</span>
              <span className="person"><strong>{c.user.name}{c.user.id === user.id ? ' (you)' : ''}</strong><small>{c.user.email}</small></span>
              <span className={`role-chip ${c.role}`}>{c.role === 'editor' ? 'Can edit' : c.role === 'commenter' ? 'Can comment' : 'Can view'}</span>
              {isOwner && (
                <button className="icon-btn danger" onClick={() => void revoke(c)} aria-label={`Remove ${c.user.name}`}>
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
          {doc.collaborators.length === 0 && <li className="empty-note">Not shared with anyone yet.</li>}
        </ul>

        <div className="modal-foot">
          <button className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
