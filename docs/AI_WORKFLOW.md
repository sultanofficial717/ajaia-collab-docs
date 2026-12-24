# AI workflow note

## Tools used

- **Muse (Muse Spark, via Muse)** — the primary AI pair-programmer for this assignment: planning the slice, generating the initial implementation, writing tests and documentation, and running verification (typecheck, tests, build, browser QA).
- No other AI code generators were used. All libraries (TipTap, Express, Mammoth, Zod, Vitest) are standard open-source dependencies, used as documented.

## Where AI materially sped up the work

- **Scaffolding and boilerplate:** project layout, Express route structure, React dashboard/editor components, CSS design system, and the Markdown/HTML → TipTap JSON converters were drafted by AI in large, coherent pieces instead of being typed file by file.
- **Test coverage:** the access-control test suite (owner / editor / viewer / stranger / revocation / duplicate share / import rejection) was generated from the permission model and then run against the real API.
- **Documentation:** README, architecture note, submission checklist and walkthrough script were drafted from the finished implementation, then corrected against what the code actually does.
- **QA automation:** a Playwright script that walks the full user flow and captures screenshots was AI-written, which made visual review repeatable after every fix.

## What I changed, rejected, or decided against AI suggestions

- **Rejected a Next.js + Prisma + Supabase stack.** It was the obvious AI-first suggestion, but it makes a reviewer's first run depend on external accounts and migration steps. I chose Express + Vite with a store interface (Postgres in production, atomic file store locally) so `npm install && npm run dev` works with zero setup while production still uses a real database.
- **Rejected `localStorage` persistence and HTML content storage.** Both are common shortcuts in generated demos; neither demonstrates server-side sharing or faithful formatting round-trips. Content is TipTap JSON in a database.
- **Rejected fake collaboration.** Rather than implying real-time co-editing, the editor polls, refreshes when safe, and explicitly warns about overwrite conflicts.
- **Upgraded a vulnerable dependency.** The initially generated `multer@1.x` carried known vulnerabilities; it was upgraded to `multer@2.x` before any upload code shipped.
- **Fixed defects found by verification, not by reading:** the editor initially showed “Unsaved changes” on load because programmatic `setContent` triggered the autosave handler (fixed by suppressing updates during programmatic loads); document previews repeated the title heading and ran list items together (fixed in the text extractor); the production bundle was split so the dashboard does not load the editor code.
- **Scope cuts were human decisions:** comments, suggestion mode, public links and PDF export were cut to protect the core workflow, and version history + Markdown export were added only after the core was verified.

## How correctness was verified

Nothing below is claimed without having been run:

- **TypeScript:** `npm run typecheck` passes for both server and client.
- **Automated tests:** `npm test` — 10 Vitest tests driving the real HTTP API with three seeded users: unauthenticated rejection, wrong-password rejection, create/rename/persist, stranger blocked even with the document ID, viewer read-but-not-edit, duplicate share `409`, promotion to editor, revocation blocking access, owner-only share/delete, unknown-email guidance, Markdown import, unsupported-file rejection, input validation, and content-conversion round-trips.
- **Production build:** `npm run build` succeeds; the built client is served by the API process.
- **Manual API checks:** login, document listing with roles, and importing a real `.docx` file (generated with python-docx) were exercised with curl; documents were confirmed to survive a server restart.
- **Browser QA:** the Playwright flow signs in as each demo user, checks owned-vs-shared labelling, edits a document, waits for autosave, reloads to prove persistence, opens the sharing and import dialogs, and confirms Omar's view-only mode — capturing the screenshots in `screenshots/`. It also checks mobile width for horizontal overflow. The only console error is the expected `401` from the signed-out session check.
- **Security review by hand:** every document route was re-read to confirm it authorises on the server; password hashing, cookie flags, upload size/type limits and error messages were checked in code, not assumed from generation.

## Honest limitations of this workflow

AI generated most of the code, so the main risk was plausible-looking but wrong behaviour. The mitigations were behavioural tests over code reading, screenshot review of the actual UI, and refusing features that could not be verified inside the timebox. The Postgres adapter shares the tested store interface and its SQL was reviewed by hand, but it was not exercised against a live Postgres instance during development — that check belongs to the deployment step, and the README's deploy checklist includes signing in on the deployed URL to prove it.
