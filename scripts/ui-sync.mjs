import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = process.env.FOR4ER_DATA_DIR;
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
fs.mkdirSync(outDir, { recursive: true });
const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error('ASSERT: ' + m);
  console.log('  ok -', m);
};

const core = require('../src/main/core').createCore({ dataDir });
// на случай остатков от прошлых запусков
try {
  core.installer.deleteInstance('sync-test');
} catch {}

const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  timeout: 60000,
});
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.waitForSelector('.launch-view', { timeout: 20000 });
  await page.waitForTimeout(1000);
  const before = await page.locator('.version-name').allInnerTexts();
  console.log('instances before:', before.join(' | '));

  // 1. Внешний процесс (MCP / CLI) создаёт версию — она должна сама появиться в лаунчере
  const created = await core.installer.createInstance({ name: 'Sync Test', mcVersion: '1.21.4', loaderType: 'vanilla' });
  console.log('external created:', created.id);
  await page.waitForSelector('.version-item:has-text("Sync Test")', { timeout: 12000 });
  assert(true, 'new instance appeared in sidebar automatically');

  // 2. Открываем экран модов Fabric-версии
  await page.locator('.version-item').filter({ has: page.locator('.version-name', { hasText: /^Fabric 1\.21\.4$/ }) }).click();
  await page.waitForTimeout(300);
  await page.locator('.btn-mods').click();
  await page.waitForSelector('.mods-view');
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
  await page.waitForTimeout(600);
  const installedBefore = await page.locator('.installed-mod-name').allInnerTexts();
  console.log('installed before:', installedBefore.join(' | '));

  // 3. Внешний процесс ставит мод в fabric-1-21-4
  const found = await core.mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: 'lithium', limit: 3 });
  const lithium = found.items[0];
  console.log('external installing:', lithium.title, lithium.id);
  await core.mods.install({ instanceId: 'fabric-1-21-4', source: 'modrinth', projectId: lithium.id });
  let appeared = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const names = (await page.locator('.installed-mod-name').allInnerTexts()).join(' ').toLowerCase();
    if (names.includes('lithium')) {
      appeared = true;
      break;
    }
  }
  assert(appeared, 'externally installed mod appeared in installed column');
  await shot(page, '80-mods-synced');

  // 4. Внешний процесс удаляет мод и версию — UI подхватывает изменения
  const mods = core.mods.listInstalled('fabric-1-21-4');
  const lith = mods.find((m) => /lithium/i.test(m.fileName));
  if (lith) core.mods.removeMod('fabric-1-21-4', lith.fileName);
  core.installer.deleteInstance('sync-test');
  let goneMod = false;
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(500);
    const names = (await page.locator('.installed-mod-name').allInnerTexts()).join(' ').toLowerCase();
    if (!names.includes('lithium')) {
      goneMod = true;
      break;
    }
  }
  assert(goneMod, 'externally removed mod disappeared from installed column');
  let goneInstance = false;
  for (let i = 0; i < 30; i++) {
    const names = (await page.locator('.version-name').allInnerTexts()).join('|');
    if (!names.includes('Sync Test')) {
      goneInstance = true;
      break;
    }
    await page.waitForTimeout(400);
  }
  assert(goneInstance, 'externally deleted instance disappeared from sidebar');
  console.log('SYNC UI TEST PASSED');
} catch (e) {
  console.error('SYNC UI TEST FAILED:', e);
  process.exitCode = 1;
} finally {
  try {
    core.installer.deleteInstance('sync-test');
    const mods = core.mods.listInstalled('fabric-1-21-4');
    const lith = mods.find((m) => /lithium/i.test(m.fileName));
    if (lith) core.mods.removeMod('fabric-1-21-4', lith.fileName);
  } catch {}
  try {
    await app.close();
  } catch {}
  await sleep(300);
  process.exit(process.exitCode || 0);
}
