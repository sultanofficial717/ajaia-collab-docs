# Submission — Ajaia Docs

**Project:** Ajaia Docs, a lightweight collaborative document editor
**Candidate:** Talha Rehman
**Source code:** https://github.com/sultanofficial717/ajaia-collab-docs
**Live product URL:** https://ajaia-collab-docs-three.vercel.app (Vercel + Neon Postgres; demo accounts below)
**Walkthrough video:** https://drive.google.com/file/d/1F54oygrvEv4m6IG6uhkhCnhBEKFPm6Wx/view?usp=sharing

## What is included

- Full source code (`client/`, `server/`, `tests/`, `scripts/`)
- `README.md` — setup, run, environment, deployment and demo-account instructions
- `docs/ARCHITECTURE.md` — architecture and tradeoff note
- `docs/AI_WORKFLOW.md` — AI tools, what was changed/rejected, verification
- `docs/WALKTHROUGH_SCRIPT.md` — timed 3–5 minute demo script
- `WALKTHROUGH_URL.txt` — recorded walkthrough video link
- `screenshots/` — sign-in, dashboard, editor, sharing dialog, import, shared-with-me, viewer mode, mobile
- `samples/sample-import.md` — a file to try the import flow with
- `render.yaml` + `Dockerfile` — one-service deployment configuration
- `.github/workflows/ci.yml` — typecheck, tests and build on every push

## Demo accounts (password: `demo-password`)

| Email | Role in the seeded data |
|---|---|
| `talha@ajaia.demo` | Owns *Product launch brief* |
| `ayesha@ajaia.demo` | Editor on Talha's brief; owns *Design review notes* |
| `omar@ajaia.demo` | Viewer on Talha's brief |

## What is working (verified)

- Register / sign in / sign out; seeded demo accounts with one-click sign-in
- Create, rename, edit, delete (owner only), reopen documents
- Rich text: bold, italic, underline, headings 1–3, bulleted/numbered lists, links, undo/redo
- Debounced autosave with visible save states; formatting and content survive refresh and server restart
- Import `.txt`, `.md`, `.docx` (≤ 2 MB) into new editable documents; invalid files rejected with clear errors
- Sharing by email as editor or viewer; role changes; revocation; owned vs shared clearly distinguished
- Server-side authorisation on every document operation (tested: strangers and revoked users get `403`, viewers cannot edit)
- Dashboard search, filters, grid/list views, empty states; responsive layout
- Version history with restore; export to Word/PDF/TXT/Markdown; live presence indicators; comments and suggestion mode; commenter role; live table of contents; Ctrl/Cmd+S save
- 20 automated tests passing; TypeScript and production build passing; browser QA and live production audit passing

## What is incomplete / intentionally excluded

- **Live deployment** — deployed on Vercel with Neon Postgres; API health, demo login, owned/shared document listing and viewer role verified against production on 2026-12-24.
- No real-time co-editing (polling + explicit conflict warning + version history instead)
- Sharing requires an existing account (no email invitations)
- No public link sharing
- `.docx` import drops images/tables/complex styles
- Postgres adapter is code-reviewed and shares the tested store interface, but final proof is signing in on the deployed instance

## With another 2–4 hours

1. Email invitations with expiring tokens
2. True real-time co-editing (CRDT) instead of polling + presence
3. Optimistic-concurrency save check with a merge prompt instead of last-save-wins
4. Public link sharing with expiry

## Deployment (candidate step)

1. Render → **New → Blueprint** → connect `sultanofficial717/ajaia-collab-docs` (uses `render.yaml`: free web service + free Postgres, `DATABASE_URL` injected, `SESSION_SECRET` generated).
2. Wait for `/api/health` to pass, open the URL, sign in as `talha@ajaia.demo` / `demo-password`, and run the review flow in the README.
3. Paste the live URL at the top of this file and into the submission folder, then record the walkthrough using `docs/WALKTHROUGH_SCRIPT.md`.


Collaboration extras: live presence indicators, comments with quotes and resolve, suggestion mode (propose a replacement for selected text; editors accept/reject), commenter role (comment/suggest without editing), version history, live table of contents, Ctrl/Cmd+S save, and export to Word, PDF, TXT or Markdown.
