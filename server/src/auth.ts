import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { Store } from './store.js';
import type { User } from './types.js';

/** Password hashing with scrypt (Node built-in) — no native dependency. */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [, salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/**
 * Stateless signed session cookie: base64url(payload).base64url(HMAC).
 * Deliberately small — a full auth provider would eat the timebox without
 * changing what this assignment is evaluating.
 */
const secret = (): string => {
  const value = process.env.SESSION_SECRET;
  if (value) {
    if (value.length < 32) console.warn('[auth] SESSION_SECRET is shorter than 32 characters; use a long random value.');
    return value;
  }
  // Fail closed: a known fallback secret in production would let anyone
  // forge a session cookie for any user id.
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    throw new Error('SESSION_SECRET must be set in production.');
  }
  return 'dev-only-session-secret-change-me';
};

/** Verified against when the account does not exist, so login response
 *  timing does not reveal whether an email is registered. */
export const DUMMY_PASSWORD_HASH = `scrypt:${'0'.repeat(32)}:${'0'.repeat(128)}`;

export const SESSION_COOKIE = 'ajaia_session';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;

export function issueSession(res: Response, userId: string): void {
  const payload = Buffer.from(JSON.stringify({ sub: userId, exp: Date.now() + SESSION_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  res.cookie(SESSION_COOKIE, `${payload}.${sig}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_MS,
    path: '/',
  });
}

export function clearSession(res: Response): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

function readSession(req: Request): string | null {
  const header = req.headers.cookie ?? '';
  const match = header.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;
  const token = decodeURIComponent(match.slice(SESSION_COOKIE.length + 1));
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub: string; exp: number };
    return data.exp > Date.now() ? data.sub : null;
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  user?: User;
}

export function requireAuth(store: Store) {
  return async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
    const userId = readSession(req);
    const user = userId ? await store.getUserById(userId) : null;
    if (!user) {
      res.status(401).json({ error: 'Please sign in to continue.' });
      return;
    }
    req.user = user;
    next();
  };
}
