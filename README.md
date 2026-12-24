# Ajaia Docs

A lightweight collaborative document editor built for the **Ajaia AI-Native Full Stack Developer** assignment. Create and format documents, import files, and share them with explicit owner / editor / viewer access — with autosave and server-side permission checks on every request.

![Dashboard](screenshots/02-dashboard.png)

## Features

- **Accounts** — register, or sign in with one click using a seeded demo account. Passwords are hashed with scrypt; sessions are signed, `httpOnly` cookies.
- **Dashboard** — recent / my documents / shared with me, search, grid and list views, document previews, owner and last-edited information, empty states.
- **Rich-text editor** (TipTap) — bold, italic, underline, headings 1–3, bulleted and numbered lists, links, undo/redo, word count. Content is stored as structured TipTap JSON, not HTML.
- **Autosave** — debounced saves with visible *Unsaved / Saving / Saved / Error* states, a flush on navigation, and a warning before closing with unsaved changes.
- **File import** — drag-and-drop or browse to import **`.txt`, `.md` and `.docx`** files (max 2 MB) as new editable documents. Headings, lists and emphasis are preserved. Unsupported types and oversized files are rejected with a clear message.
- **Sharing** — share by email as **editor** or **viewer**, see everyone with access, change roles, revoke access. Owned and shared documents are visually distinct. Only the owner can share, revoke or delete.
- **Server-side access control** — every document read, update, share, version and export request is authorised on the server. Knowing a document ID is not enough to open it.
- **Version history** — automatic snapshots while editing (at most one per minute, last 20 kept) with one-click restore.
- **Export** — download any document you can access as Markdown.
- **Collaboration awareness** — collaborator avatars, and the editor polls for remote saves: it refreshes silently when you have no unsaved changes and warns instead of overwriting when you do.

## Demo accounts

All three use the password `demo-password`. They are seeded automatically on first run, together with sample documents that already demonstrate sharing.

| Account | Email | Seeded access |
|---|---|---|
| Talha Rehman | `talha@ajaia.demo` | Owns *Product launch brief* |
| Ayesha Khan | `ayesha@ajaia.demo` | Editor on Talha's brief; owns *Design review notes* |
| Omar Farooq | `omar@ajaia.demo` | Viewer on Talha's brief |

**Suggested review flow:** sign in as Talha → open *Product launch brief* → edit and watch autosave → open **Share** → sign out → sign in as Omar to see view-only mode → sign in as Ayesha to edit the same document.

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + TypeScript + Vite | Fast build, type-safe UI, editor route is code-split |
| Editor | TipTap (ProseMirror) | Structured JSON content, reliable schema, no hand-rolled contenteditable |
| Backend | Express + TypeScript | One small API service that also serves the built client |
| Validation | Zod | Every request body is validated before it touches storage |
| Uploads | Multer (memory) + Mammoth | `.docx` → HTML → TipTap JSON; size and type checked server-side |
| Database | PostgreSQL in production; atomic JSON file store locally | Same repository interface, zero-setup local review, real DB when deployed |
| Tests | Vitest + Supertest, Playwright QA script | Access-control behaviour tested through the real HTTP API |

## Run locally

Requires Node.js 20+.

```bash
npm install
npm run dev        # API on :4000, web client on :5173 (proxied)
```

Or run the production build as a single service:

```bash
npm run build
npm start          # http://localhost:4000
```

No database setup is needed locally: without `DATABASE_URL`, data persists to `data/db.json` (created and seeded on first run; delete it to reset the demo). Documents survive refreshes and server restarts.

## Environment variables

See [`.env.example`](.env.example). All are optional locally.

| Variable | Purpose |
|---|---|
| `PORT` | API port (default `4000`) |
| `SESSION_SECRET` | Signs session cookies. **Set a long random value in production.** |
| `DATABASE_URL` | PostgreSQL connection string. When set, the app uses Postgres instead of the file store and creates its tables automatically. |
| `DATA_FILE` | Local file-store path (default `./data/db.json`) |

## Deploy

The app is a single Node service (API + static client), so any host that runs a long-lived Node process works. A [Render Blueprint](render.yaml) and a [Dockerfile](Dockerfile) are included.

**Render (recommended, free tier):**
1. Push this repo to GitHub.
2. In Render: **New → Blueprint**, connect the repo. Render reads `render.yaml`, provisions a free Postgres database, injects `DATABASE_URL`, and generates `SESSION_SECRET`.
3. Wait for the health check (`/api/health`) to pass, open the service URL, and sign in with a demo account. Demo users and documents seed automatically on first boot.
4. Note the free-tier tradeoffs: the service sleeps when idle (first request is slow) and free databases have plan limits — check current Render terms before relying on it long-term.

**Docker (any host):**
```bash
docker build -t ajaia-docs .
docker run -p 4000:4000 -e SESSION_SECRET=<long-random-string> -e DATABASE_URL=<postgres-url> ajaia-docs
```

**Vercel:** supported via the included `vercel.json` + `api/index.js` serverless adapter (the Express app runs as one function; the built client is served statically). You must still provide a real database: in the Vercel project, add **Neon Postgres** from the Marketplace (free tier) so `DATABASE_URL` is injected, set `SESSION_SECRET` to a long random value in Environment Variables, then redeploy. Without `DATABASE_URL` the function falls back to an ephemeral `/tmp` file store and data will disappear between cold starts — that mode is only a smoke test, not a submission.

## Tests and QA

```bash
npm run typecheck   # server + client TypeScript
npm test            # 10 Vitest tests: access control, sharing, import, conversion
npm run build       # production build
```

Browser QA (sign-in → dashboard → edit → autosave → reload → share dialog → import dialog → viewer mode, with screenshots) lives in [`scripts/qa-screenshots.mjs`](scripts/qa-screenshots.mjs):

```bash
npm start                                            # terminal 1
npx playwright-core install chromium-headless-shell  # once
node scripts/qa-screenshots.mjs                      # terminal 2
```

## Project structure

```
client/src/          React app (dashboard, auth, editor, share/import dialogs)
server/src/app.ts    Express API: auth, documents, sharing, import, versions, export
server/src/store.ts  Store interface + Postgres and file adapters
server/src/auth.ts   scrypt passwords, signed session cookies
server/src/content.ts  Markdown / text / docx-HTML <-> TipTap JSON, Markdown export
server/src/seed.ts   Demo users and documents (seeded once, when empty)
tests/               Access-control and conversion tests
docs/                Architecture note, AI workflow note, walkthrough script
screenshots/         Screenshots of the running application
samples/             A sample Markdown file to try importing
```

## Documentation

- [Architecture note](docs/ARCHITECTURE.md) — design decisions, schema, autosave, tradeoffs
- [AI workflow note](docs/AI_WORKFLOW.md) — how AI tools were used and verified
- [Submission checklist](SUBMISSION.md) — what is included, what is incomplete, next steps
- [Walkthrough script](docs/WALKTHROUGH_SCRIPT.md) — 3–5 minute demo script

## Known limitations

- No real-time co-editing (no operational transform / CRDT). Simultaneous editors are handled with polling, a visible warning, and last-save-wins; version history makes recovery possible.
- Sharing requires the other person to already have an account (no email invitations yet).
- The local file store is for development/review; production must set `DATABASE_URL` (serverless filesystems are ephemeral).
- `.docx` import preserves headings, lists, bold/italic/underline and links; images, tables and complex Word styles are dropped.
- No comments, suggestion mode, or PDF export in this slice.


Collaboration extras: live presence indicators, comments with quotes and resolve, suggestion mode (propose a replacement for selected text; editors accept/reject), commenter role (comment/suggest without editing), version history, live table of contents, Ctrl/Cmd+S save, and export to Word, PDF, TXT or Markdown.
