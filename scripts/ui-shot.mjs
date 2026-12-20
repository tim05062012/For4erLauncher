import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = process.env.FOR4ER_DATA_DIR || path.join(root, '.tmp-ui-data');
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
fs.mkdirSync(outDir, { recursive: true });

const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  timeout: 60000,
});
const page = await app.firstWindow();
page.on('console', (m) => console.log('[console]', m.type(), m.text()));
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(2200);
const info = await page.evaluate(() => ({
  title: document.title,
  bodyText: document.body.innerText.slice(0, 400),
  hasApi: Boolean(window.for4er),
  size: [window.innerWidth, window.innerHeight],
}));
console.log('INFO', JSON.stringify(info));
await page.screenshot({ path: path.join(outDir, 'main.png') });
console.log('saved', path.join(outDir, 'main.png'));
await app.close();
