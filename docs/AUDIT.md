# Project audit — Ajaia Docs (2026-12-24)

Method: risk-based, evidence-driven Standard Audit following the
[software-project-audit](https://github.com/WebStoating/software-project-audit)
methodology (11 domains, findings with evidence, readiness verdict), applied
manually. The skill's Docker scanners were not run; `npm audit` was blocked by
registry policy in the audit environment, so dependency advisories are
**not verified** — that is a limitation, not a clean result.

Context: assignment MVP, live on Vercel + Neon Postgres. Critical workflows:
sign-in, document CRUD/autosave, sharing roles, file import. Data: user
accounts and documents (demo-grade sensitivity).

## Live function audit (production, 2026-12-24)

29 checks against https://ajaia-collab-docs-three.vercel.app — all behaviours
passed: health, anonymous blocked (401), wrong password rejected, login,
session check, document list, create, rename+edit, reopen persistence,
stranger blocked (403), share viewer (201), duplicate share (409), viewer
read-only enforced, promote to editor, editor edit, editor cannot delete,
user search, .md import, imported content, unsupported file rejected,
version list, Markdown export, revoke, revoked access blocked, owner
delete, logout, session invalid after logout.

## Findings

| ID | Severity | Finding | Status |
|---|---|---|---|
| AUD-001 | High | `SESSION_SECRET` fell back to a known dev value in production — anyone could forge a session cookie if the env var was missing (`server/src/auth.ts`). | Fixed: fails closed in production/Vercel. |
| AUD-002 | Medium | Stale session (secret rotated on redeploy) left an empty, apparently signed-in dashboard; import/documents failed with "Please sign in" (`client/src/lib/api.ts`, `App.tsx`). | Fixed: any non-auth 401 returns to sign-in with a session-expired message. |
| AUD-003 | Medium | No brute-force brake on login/register. | Fixed: 20 attempts / 15 min per IP+email (in-memory; per-instance on serverless, partial). |
| AUD-004 | Medium | Postgres TLS used `rejectUnauthorized: false` (MITM possible) (`server/src/store.ts`). | Fixed: certificate verification on; localhost exempt. |
| AUD-005 | Low | Unbounded pg pool per serverless instance could exhaust database connections. | Fixed: pool max 3 on Vercel; use pooled `DATABASE_URL`. |
| AUD-006 | Low | No security headers. | Fixed: nosniff, frame deny, referrer and permissions policies. |
| AUD-007 | Low | Login timing revealed whether an email exists. | Fixed: dummy hash verification. |
| AUD-008 | Medium | Document content accepted arbitrary node types and link protocols (e.g. `javascript:`). | Fixed: node/mark allowlist, http/https/mailto links only, depth/size caps; regression test added. |
| AUD-009 | Low | User search ILIKE wildcards (`%`, `_`) unescaped. | Fixed: escaped with `ESCAPE '\'`. |
| AUD-010 | Low | Logout cookie attributes did not match the session cookie. | Fixed. |

## Domain summary

- **D01 Architecture** — reviewed, no issue: single Express service, store
  interface with Postgres/file adapters, structured TipTap JSON.
- **D02 Code quality** — reviewed: TypeScript strict, small modules; `app.ts`
  is the largest file and would split first if the product grew.
- **D03 Security** — findings AUD-001–010 above; server-side role checks on
  every document route verified live; scrypt hashing, httpOnly SameSite
  cookies, no `dangerouslySetInnerHTML`/`eval` found.
- **D04 Dependencies** — not verified (advisory lookup blocked); lockfile
  committed, `npm ci` in CI, Multer 2.x.
- **D05 Data** — parameterised SQL, FK cascades, indexes; no migrations
  tool (schema is `CREATE TABLE IF NOT EXISTS`) — acceptable at MVP stage.
- **D06 Testing** — 13 API tests incl. access control; present, executed
  locally and enforced in CI. No coverage measurement, no E2E suite.
- **D07 CI/CD** — GitHub Actions typecheck+test+build on push/PR, green;
  Vercel auto-deploys `main`. No preview-environment database isolation.
- **D08 Infrastructure** — `vercel.json`, `render.yaml`, Dockerfile;
  secrets via env only. File-store fallback on Vercel is ephemeral by design.
- **D09 Observability** — health endpoint and server error logging only;
  no metrics/alerting (accepted for assignment scope).
- **D10 Performance** — editor code-split; document list unpaginated
  (fine at demo scale); polling instead of real-time sync (documented).
- **D11 Documentation** — README, architecture, AI workflow, submission and
  walkthrough notes present and reconciled with code.

## Readiness verdict

**Ready for assignment submission** after the AUD-001–010 fixes deploy and
`SESSION_SECRET` (32+ chars) plus pooled `DATABASE_URL` are confirmed in
Vercel. Not claimed: production hardening beyond MVP scope (shared rate
limiting, observability, migrations, dependency advisory scan).
