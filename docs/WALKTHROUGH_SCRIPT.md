# Walkthrough video script (3–5 minutes)

Record at 1080p, browser zoom ~110%, demo data freshly seeded. Speak to decisions, not just clicks.

## 0:00–0:30 — Introduction
“I built Ajaia Docs, a lightweight collaborative editor. I scoped it as one complete workflow — create, format, import, share — done reliably, rather than a shallow Google Docs clone. The stack is React and TipTap on the frontend, Express and TypeScript on the backend, Postgres in production.”

## 0:30–1:30 — Dashboard and creation
- Sign in with the Talha demo account (one click).
- Point out owned vs shared badges, search, filters, previews.
- Click **New document**, rename it to “Launch checklist”.

## 1:30–2:15 — Editing, formatting, autosave
- Type a heading, bold and italic text, a bulleted and a numbered list.
- Point at the save indicator cycling Unsaved → Saving → Saved.
- Refresh the page to prove persistence and formatting survive.
- Mention content is stored as structured TipTap JSON, not HTML.

## 2:15–2:45 — File import
- Back to dashboard → **Import file** → drop `samples/sample-import.md` (or a `.docx`).
- Show it opening as an editable document with headings and lists preserved.
- Mention supported formats and the 2 MB limit are stated in the UI and enforced on the server.

## 2:45–3:45 — Sharing and permissions
- Open *Product launch brief* → **Share**: Talha is owner, Ayesha can edit, Omar can view.
- Sign out, sign in as Omar: show view-only banner and no toolbar.
- Sign out, sign in as Ayesha: edit the same document, show it saves.
- State plainly: every request is authorised on the server; changing the document ID in the URL does not grant access, and that is covered by automated tests.

## 3:45–4:30 — Architecture and testing
- Show the repo structure briefly: `client/`, `server/`, `tests/`.
- Explain the store interface: Postgres in production, atomic file store for zero-setup local review.
- Show `npm test` passing (10 tests) and mention the Playwright QA flow and CI.

## 4:30–5:00 — AI workflow, tradeoffs, next steps
- “I used Muse as a pair-programmer for scaffolding, tests and docs. I rejected its first stack suggestion in favour of zero-setup local runs, rejected localStorage/HTML shortcuts, upgraded a vulnerable upload dependency, and fixed bugs the browser QA caught — like the editor claiming unsaved changes on load.”
- Deprioritised on purpose: real-time co-editing, comments, email invitations. Next with more time: invitations, presence, comments, conflict-safe saves.
- Close with the live URL and demo credentials on screen.
