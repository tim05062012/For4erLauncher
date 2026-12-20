import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = process.env.FOR4ER_DATA_DIR || path.join(root, '.tmp-ui-empty');
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
fs.mkdirSync(outDir, { recursive: true });
const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
};

const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  timeout: 60000,
});
const page = await app.firstWindow();
page.on('console', (m) => {
  if (m.type() === 'error') console.log('[console]', m.type(), m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForSelector('.launch-view', { timeout: 20000 });
await page.waitForTimeout(1200);
await shot(page, '30-empty-main');
console.log('empty body:', (await page.locator('.launch-view').innerText()).replace(/\s+/g, ' ').slice(0, 200));

// клик по большой кнопке при отсутствии версий открывает создание версии
await page.locator('.launch-btn').click();
await page.waitForSelector('.modal', { timeout: 5000 });
await page.waitForSelector('.picker-btn', { timeout: 30000 });
await page.waitForTimeout(500);
await shot(page, '31-empty-click-create');
console.log('create modal title:', await page.locator('.modal-title').innerText());
// список версий теперь рендерится поверх модалки
await page.locator('.picker-btn').click();
await page.waitForTimeout(400);
await shot(page, '32-create-picker-fixed');
const dropBox = await page.locator('.picker-drop').boundingBox();
console.log('picker drop box:', JSON.stringify(dropBox));
await page.locator('.picker-search input').fill('1.16');
await page.waitForTimeout(300);
await shot(page, '33-picker-search');
await page.locator('.picker-opt', { hasText: '1.16.5' }).first().click();
await page.waitForTimeout(1500);
await page.locator('.loader-card--forge').click();
await page.waitForTimeout(400);
console.log('auto name for forge:', await page.locator('#version-name').inputValue());

// закрытие по Escape
await page.keyboard.press('Escape');
await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });

// моды без подходящих версий
await page.locator('.btn-mods').click();
await page.waitForSelector('.mods-view');
await page.waitForTimeout(400);
await shot(page, '34-mods-empty');
console.log('mods empty title:', await page.locator('.mods-empty h2').innerText());

await app.close();
console.log('DONE');
