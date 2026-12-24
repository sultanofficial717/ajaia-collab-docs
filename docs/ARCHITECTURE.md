# Architecture note — Ajaia Docs

## What I prioritised

The assignment rewards a coherent product slice over feature count, so I ranked the work P0 → P3 and protected P0 first:

- **P0 (must work):** create / rename / edit / reopen documents, rich text, persistence, ownership, sharing, server-side access checks.
- **P1:** file import (`.txt`, `.md`, `.docx`), dashboard with owned-vs-shared distinction, demo accounts, automated tests, deployable build.
- **P2:** search, empty/loading/error states, responsive layout, documentation, screenshots.
- **P3 (only after P0–P2 verified):** version history with restore, Markdown export, collaboration awareness via polling. Comments and real-time co-editing were deliberately excluded.

## System shape

One deployable Node service, two clearly separated halves:

```
Browser (React + TipTap)
   │  fetch, session cookie
   ▼
Express API  ── auth ── documents ── sharing ── import ── versions ── export
   │
   ▼
Store interface ──► PostgresStore (production, DATABASE_URL set)
                └─► FileStore (local review, atomic JSON file)
```

The Express service also serves the built client, so deployment is a single process with no CORS surface. The editor route is code-split, so the dashboard does not pay TipTap's bundle cost.

## Key decisions

**Structured content, not HTML.** Documents are stored as TipTap/ProseMirror JSON. Formatting survives round-trips exactly, the editor schema is the source of truth, and import/export are conversions into/out of one canonical format (`server/src/content.ts`).

**One store interface, two adapters.** Route handlers depend only on the `Store` interface. Production uses normalised Postgres tables (`users`, `documents`, `shares`, `versions`, JSONB content). Locally, with no `DATABASE_URL`, an atomic JSON file store (temp file + rename, writes serialised through a queue) gives reviewers a zero-setup run that still persists across restarts. This was chosen over requiring Supabase/Prisma setup for a first run, and over `localStorage`, which would not demonstrate server-side sharing at all.

**Lightweight auth, done properly.** Seeded demo accounts plus registration. Passwords are scrypt-hashed with per-user salts and constant-time comparison. Sessions are HMAC-signed, `httpOnly`, `SameSite=Lax` cookies. A full identity provider would have consumed the timebox without changing what is being evaluated.

**Access control lives on the server.** Every document route loads the document and proves the caller's role (`owner` / `editor` / `viewer`) before acting. Viewers get `403` on update; only owners can share, revoke or delete; unknown share emails, duplicate shares, empty titles and invalid files return specific, human-readable errors. The UI hides controls it should not offer, but never relies on that for safety.

**Autosave that cannot silently lose work.** Edits debounce for ~900 ms, the header always shows the save state, navigation flushes a pending save, closing the tab with unsaved changes warns, and a failed save keeps the text in the editor with an error state instead of discarding it.

**Version history as a by-product.** On content change, the previous state is snapshotted at most once a minute (last 20 kept). Restoring snapshots the current state first, so restore itself is reversible.

**Collaboration without pretending.** True real-time co-editing (OT/CRDT) was out of scope. Instead the editor polls every 15 s: if a collaborator saved and you have no unsaved changes, your view refreshes with a notice; if you do have unsaved changes, you are warned that saving overwrites theirs. Last-save-wins is stated, not hidden.

## Database schema (Postgres)

- `users(id, name, email UNIQUE, password_hash, created_at)`
- `documents(id, owner_id → users, title, content JSONB, created_at, updated_at, last_edited_by)`
- `shares(document_id → documents, user_id → users, role CHECK editor|viewer, created_at, PK(document_id, user_id))`
- `versions(id, document_id → documents, title, content JSONB, created_by, created_at)`

Tables and indexes are created idempotently on boot, so a fresh database needs no manual migration step for this scope. Demo data seeds once, only when `users` is empty.

## Tradeoffs and what was excluded

| Decision | Alternative | Why |
|---|---|---|
| Express + Vite SPA | Next.js full-stack | One small service, no framework magic between the API and the access checks being evaluated; faster to verify end to end |
| Postgres + file-store adapters | Supabase-only / Prisma | Reviewers can run it with zero accounts; production still gets a real database. Prisma's migration tooling was more than four tables needed |
| Polling awareness | WebSockets + CRDT | Honest scope for 4–6 hours; the conflict behaviour is explicit and recoverable via versions |
| Share to existing accounts | Email invitations | Invitations need mail delivery and token flows; the access model being tested is identical without them |
| Markdown export | PDF export | Markdown round-trips the stored structure faithfully; PDF adds a rendering pipeline |

**Intentionally not built:** comments/suggestions, real-time cursors, folders/tags, public link sharing, image uploads inside documents, password reset email, admin tooling.

## With another 2–4 hours

1. Email invitations with expiring tokens, so sharing works before the other person registers.
2. WebSocket presence (who is viewing/editing now) on top of the existing polling model.
3. Comments anchored to text ranges.
4. Optimistic-concurrency check on save (`updatedAt` precondition) to turn last-save-wins into a merge prompt.
5. PDF export and `.docx` export.
