/**
 * Browser QA + screenshot capture against a running local server.
 * Usage: npm start (in one terminal), then: node scripts/qa-screenshots.mjs
 * Requires a Playwright Chromium build: npx playwright-core install chromium-headless-shell
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs/promises';

const BASE = process.env.BASE_URL ?? 'http://localhost:4000';
const OUT = new URL('../screenshots/', import.meta.url).pathname;
await fs.mkdir(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
const errors = [];
page.on('console', (msg) => {
  // The initial signed-out /api/auth/me check legitimately returns 401.
  if (msg.type() === 'error' && !msg.text().includes('401')) errors.push(msg.text());
});
page.on('pageerror', (err) => errors.push(String(err)));

const shot = async (name) => {
  await page.screenshot({ path: `${OUT}${name}.png` });
  console.log(`screenshot: ${name}.png`);
};
const expectText = async (text) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: 8000 });
  console.log(`ok: visible "${text}"`);
};

// 1. Sign-in screen with demo accounts
await page.goto(BASE, { waitUntil: 'networkidle' });
await expectText('Shared documents');
await shot('01-sign-in');

// 2. Dashboard as Talha: owned + shared are distinguishable
await page.getByRole('button', { name: /Talha Rehman/ }).click();
await expectText('Product launch brief');
await expectText('Owned by you');
await expectText('Shared · can edit');
await shot('02-dashboard');

// 3. Editor with rich text, toolbar, autosave state
await page.getByText('Product launch brief').first().click();
await expectText('What success looks like');
await expectText('Saved ·');
await shot('03-editor');

// 4. Type, wait for autosave, reload, confirm persistence
await page.locator('.ProseMirror').click();
await page.keyboard.press('Control+End');
await page.keyboard.type('\nQA check line: autosave verified.');
await page.waitForTimeout(1800);
await expectText('Saved ·');
await page.reload({ waitUntil: 'networkidle' });
await expectText('QA check line: autosave verified.');
console.log('ok: edit persisted across reload');

// 5. Sharing dialog: owner + editor + viewer
await page.getByRole('button', { name: 'Share', exact: true }).click();
await expectText('People with access');
await expectText('Ayesha Khan');
await expectText('Omar Farooq');
await shot('04-sharing-dialog');
await page.getByRole('button', { name: 'Done' }).click();

// 6. Import dialog states supported formats
await page.getByRole('button', { name: 'Back to workspace' }).click();
await page.getByRole('button', { name: /Import file/ }).first().click();
await expectText('Supported: .txt, .md, .docx');
await shot('05-import');
await page.keyboard.press('Escape');
await page.getByRole('button', { name: 'Close import dialog' }).click();

// 7. Shared-with-me filter, then Omar's view-only experience
await page.getByRole('button', { name: /Shared with me/ }).click();
await expectText('Design review notes');
await shot('06-shared-with-me');
await page.getByRole('button', { name: 'Sign out' }).click();
await page.getByRole('button', { name: /Omar Farooq/ }).click();
await page.getByText('Product launch brief').first().click();
await expectText('view-only access');
await shot('07-viewer-mode');

await browser.close();
if (errors.length) {
  console.error('Console/page errors:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('QA flow passed with no console errors.');
