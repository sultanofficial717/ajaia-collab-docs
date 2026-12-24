import crypto from 'node:crypto';
import { hashPassword } from './auth.js';
import { markdownToDoc } from './content.js';
import { createStoreFromEnv, type Store } from './store.js';
import type { DocumentRecord, User } from './types.js';

/**
 * Demo accounts (documented in the README so reviewers can test sharing
 * immediately). Seeded once, only when the user table is empty.
 */
export const DEMO_PASSWORD = 'demo-password';
export const DEMO_USERS = [
  { name: 'Talha Rehman', email: 'talha@ajaia.demo' },
  { name: 'Ayesha Khan', email: 'ayesha@ajaia.demo' },
  { name: 'Omar Farooq', email: 'omar@ajaia.demo' },
] as const;

const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();

export async function seedIfEmpty(store: Store): Promise<boolean> {
  if ((await store.countUsers()) > 0) return false;

  const users: User[] = DEMO_USERS.map((u) => ({
    id: id(), name: u.name, email: u.email,
    passwordHash: hashPassword(DEMO_PASSWORD), createdAt: now(),
  }));
  for (const user of users) await store.createUser(user);
  const [talha, ayesha, omar] = users;

  const make = (owner: User, title: string, markdown: string): DocumentRecord => ({
    id: id(), ownerId: owner.id, title, content: markdownToDoc(markdown),
    createdAt: now(), updatedAt: now(), lastEditedBy: owner.id,
  });

  const launch = make(talha, 'Product launch brief', `# Product launch brief

We are shipping a **lightweight collaborative editor** for internal teams. The goal is a focused slice: create, format, import, share — done reliably.

## What success looks like
- A new document can be created and reopened in under five seconds
- Formatting survives a refresh, because content is stored as structured JSON
- Sharing is explicit: owner, editors and viewers are always visible

## Open questions
1. Do we need comments in the first release, or is sharing enough?
2. Which file formats matter most for import — *Markdown* or Word?

> Ship the smallest complete workflow, then earn the right to add scope.`);

  const design = make(ayesha, 'Design review notes', `# Design review notes

The dashboard should feel like a **workspace**, not a file dump.

## Decisions
- Owned and shared documents are visually distinct
- Autosave state is always visible in the editor header
- Empty states explain the next action instead of showing a blank grid

## Next steps
- Test the sharing dialog with two accounts
- Check the editor on a narrow screen`);

  const retro = make(omar, 'Sprint retrospective', `# Sprint retrospective

## Went well
- Small, verifiable steps kept the build shippable

## To improve
- Write the access-control test before the sharing UI, not after`);

  await store.createDocument(launch);
  await store.createDocument(design);
  await store.createDocument(retro);

  // Talha's brief: Ayesha can edit, Omar can view. Ayesha's notes: Talha edits.
  await store.upsertShare({ documentId: launch.id, userId: ayesha.id, role: 'editor', createdAt: now() });
  await store.upsertShare({ documentId: launch.id, userId: omar.id, role: 'viewer', createdAt: now() });
  await store.upsertShare({ documentId: design.id, userId: talha.id, role: 'editor', createdAt: now() });

  return true;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const store = createStoreFromEnv();
  await store.init();
  const seeded = await seedIfEmpty(store);
  console.log(seeded ? 'Seeded demo users and documents.' : 'Users already exist; nothing seeded.');
  process.exit(0);
}
