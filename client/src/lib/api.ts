export interface PublicUser { id: string; name: string; email: string }
export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';

export interface DocumentSummary {
  id: string;
  title: string;
  preview: string;
  role: Role;
  owner: PublicUser | null;
  lastEditedBy: PublicUser | null;
  collaboratorCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Collaborator { user: PublicUser; role: 'editor' | 'commenter' | 'viewer'; sharedAt: string }

export interface PresenceEntry { user: PublicUser; role: Role; editing: boolean; you: boolean }
export interface DocComment {
  id: string; documentId: string; authorId: string; body: string; quote: string;
  resolved: boolean; createdAt: string; author: PublicUser | null;
}
export interface DocSuggestion {
  id: string; documentId: string; authorId: string; quote: string; replacement: string;
  status: 'pending' | 'accepted' | 'rejected'; createdAt: string; author: PublicUser | null;
}

export interface FullDocument {
  id: string;
  title: string;
  content: Record<string, unknown>;
  role: Role;
  owner: PublicUser | null;
  collaborators: Collaborator[];
  createdAt: string;
  updatedAt: string;
  lastEditedBy: string;
}

export interface VersionSummary {
  id: string;
  title: string;
  preview: string;
  createdAt: string;
  createdBy: PublicUser | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    // A stale/invalid session (e.g. after a redeploy rotated the secret)
    // must send the user back to sign-in instead of leaving an empty,
    // apparently signed-in workspace. Auth endpoints handle their own 401s.
    if (res.status === 401 && !path.startsWith('/api/auth/')) {
      window.dispatchEvent(new CustomEvent('ajaia:unauthorized'));
    }
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status}).`);
  }
  return data;
}

export const api = {
  me: () => request<{ user: PublicUser }>('/api/auth/me'),
  login: (email: string, password: string) =>
    request<{ user: PublicUser }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  register: (name: string, email: string, password: string) =>
    request<{ user: PublicUser }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ name, email, password }) }),
  logout: () => request('/api/auth/logout', { method: 'POST', body: '{}' }),
  documents: () => request<{ documents: DocumentSummary[] }>('/api/documents'),
  createDocument: () => request<{ document: FullDocument }>('/api/documents', { method: 'POST', body: '{}' }),
  document: (id: string) => request<{ document: FullDocument }>(`/api/documents/${id}`),
  updateDocument: (id: string, patch: { title?: string; content?: unknown }) =>
    request<{ document: { id: string; title: string; updatedAt: string } }>(`/api/documents/${id}`, {
      method: 'PATCH', body: JSON.stringify(patch),
    }),
  deleteDocument: (id: string) => request(`/api/documents/${id}`, { method: 'DELETE' }),
  share: (id: string, email: string, role: 'editor' | 'commenter' | 'viewer') =>
    request<{ message: string; owner: PublicUser | null; collaborators: Collaborator[] }>(`/api/documents/${id}/share`, {
      method: 'POST', body: JSON.stringify({ email, role }),
    }),
  revoke: (id: string, userId: string) =>
    request<{ owner: PublicUser | null; collaborators: Collaborator[] }>(`/api/documents/${id}/share/${userId}`, { method: 'DELETE' }),
  searchUsers: (q: string) => request<{ users: PublicUser[] }>(`/api/users/search?q=${encodeURIComponent(q)}`),
  importFile: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ document: { id: string; title: string } }>('/api/documents/import', { method: 'POST', body: form });
  },
  presence: (id: string, editing: boolean) =>
    request<{ presence: PresenceEntry[] }>(`/api/documents/${id}/presence`, { method: 'POST', body: JSON.stringify({ editing }) }),
  comments: (id: string) => request<{ comments: DocComment[] }>(`/api/documents/${id}/comments`),
  addComment: (id: string, body: string, quote: string) =>
    request<{ comment: DocComment }>(`/api/documents/${id}/comments`, { method: 'POST', body: JSON.stringify({ body, quote }) }),
  resolveComment: (id: string, commentId: string, resolved: boolean) =>
    request<{ comment: DocComment }>(`/api/documents/${id}/comments/${commentId}`, { method: 'PATCH', body: JSON.stringify({ resolved }) }),
  deleteComment: (id: string, commentId: string) =>
    request(`/api/documents/${id}/comments/${commentId}`, { method: 'DELETE' }),
  suggestions: (id: string) => request<{ suggestions: DocSuggestion[] }>(`/api/documents/${id}/suggestions`),
  addSuggestion: (id: string, quote: string, replacement: string) =>
    request<{ suggestion: DocSuggestion }>(`/api/documents/${id}/suggestions`, { method: 'POST', body: JSON.stringify({ quote, replacement }) }),
  actOnSuggestion: (id: string, suggestionId: string, action: 'accept' | 'reject') =>
    request<{ suggestion: DocSuggestion }>(`/api/documents/${id}/suggestions/${suggestionId}/${action}`, { method: 'POST', body: '{}' }),
  versions: (id: string) => request<{ versions: VersionSummary[] }>(`/api/documents/${id}/versions`),
  restoreVersion: (id: string, versionId: string) =>
    request<{ document: FullDocument }>(`/api/documents/${id}/versions/${versionId}/restore`, { method: 'POST', body: '{}' }),
};

export const initials = (name: string): string =>
  name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();

export function relativeTime(iso: string): string {
  const seconds = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
