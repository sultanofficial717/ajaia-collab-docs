export type Role = 'owner' | 'editor' | 'commenter' | 'viewer';
export type ShareRole = 'editor' | 'commenter' | 'viewer';

/** TipTap / ProseMirror JSON document node. */
export interface DocNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}

export interface DocumentRecord {
  id: string;
  ownerId: string;
  title: string;
  content: DocNode;
  createdAt: string;
  updatedAt: string;
  lastEditedBy: string;
}

export interface Share {
  documentId: string;
  userId: string;
  role: ShareRole;
  createdAt: string;
}

export interface Version {
  id: string;
  documentId: string;
  title: string;
  content: DocNode;
  createdBy: string;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
}

export const toPublicUser = (u: User): PublicUser => ({ id: u.id, name: u.name, email: u.email });

export interface CommentRecord {
  id: string;
  documentId: string;
  authorId: string;
  body: string;
  quote: string;
  resolved: boolean;
  createdAt: string;
}

export interface SuggestionRecord {
  id: string;
  documentId: string;
  authorId: string;
  quote: string;
  replacement: string;
  status: 'pending' | 'accepted' | 'rejected';
  createdAt: string;
}
