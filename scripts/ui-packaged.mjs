import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'release', 'win-unpacked', 'For4er Launcher.exe');
if (!fs.existsSync(exe)) {
  console.error('EXE not found', exe);
  process.exit(1);
}
const dataDir = process.env.FOR4ER_DATA_DIR;
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
const app = await electron.launch({
  executablePath: exe,
  args: [],
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  timeout: 60000,
});
const page = await app.firstWindow();
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForSelector('.launch-view', { timeout: 20000 });
await page.waitForTimeout(1000);
console.log('title:', await page.title());
console.log('isPackaged app:', await app.evaluate(async ({ app }) => ({ isPackaged: app.isPackaged, name: app.getName(), version: app.getVersion(), userData: app.getPath('userData') })));
console.log('instances:', (await page.locator('.version-name').allInnerTexts()).join(' | '));
await page.waitForTimeout(5500); // ждём фоновую проверку обновлений на реальном GitHub
const update = await page.evaluate(async () => (await window.for4er.getUpdateState()).data);
console.log('update state:', JSON.stringify({ status: update.status, current: update.currentVersion, version: update.version, kind: update.kind, available: update.available, error: update.error }));
console.log('update banner visible:', (await page.locator('.update-banner').count()) > 0);
await page.screenshot({ path: path.join(outDir, '50-packaged.png') });
await app.close();
console.log('PACKAGED OK');
