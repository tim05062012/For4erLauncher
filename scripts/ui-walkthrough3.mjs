import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = process.env.FOR4ER_DATA_DIR || path.join(root, '.tmp-ui-data');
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
await page.waitForTimeout(1100);
console.log('instances:', (await page.locator('.version-name').allInnerTexts()).join(' | '));

// -------- создание версии через UI
await page.locator('.btn-create').click();
await page.waitForSelector('.picker-btn', { timeout: 30000 });
await page.locator('.picker-btn').click();
await page.locator('.picker-search input').fill('1.21.4');
await page.waitForTimeout(250);
await page.locator('.picker-opt').filter({ has: page.locator('.picker-opt-id', { hasText: /^1\.21\.4$/ }) }).first().click();
await page.waitForSelector('.loader-card--fabric:not([disabled])', { timeout: 30000 });
await page.locator('.loader-card--fabric').click();
await page.waitForTimeout(400);
await page.locator('#version-name').fill('UI Fabric 1.21.4');
await shot(page, '40-create-ready');
await page.locator('.btn-submit').click();
try {
  await page.waitForSelector('.create-progress', { timeout: 4000 });
  await page.waitForTimeout(350);
  await shot(page, '41-create-progress');
  console.log('progress text:', (await page.locator('.create-progress').innerText()).replace(/\s+/g, ' ').slice(0, 220));
} catch {
  console.log('create-progress not captured (too fast)');
}
await page.waitForSelector('.modal', { state: 'detached', timeout: 180000 });
await page.waitForTimeout(600);
await shot(page, '42-created-instance');
console.log('after create title:', await page.locator('.launch-title').innerText());
console.log('instances now:', (await page.locator('.version-name').allInnerTexts()).join(' | '));

// -------- моды: поиск и установка
await page.locator('.btn-mods').click();
await page.waitForSelector('.mods-view');
await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
await page.waitForTimeout(600);
console.log('mods target:', await page.locator('.mods-head-titles p').innerText());
await page.locator('.mods-search input').fill('fabric api');
await page.waitForTimeout(1400);
await page.waitForFunction(() => {
  const el = document.querySelector('.mod-card .mod-card-title');
  return el && /fabric api/i.test(el.textContent || '');
}, { timeout: 20000 });
await page.waitForTimeout(700);
await shot(page, '43-mods-fabric-api');
const firstCard = page.locator('.mod-card').first();
console.log('first card:', (await firstCard.locator('.mod-card-title').innerText()).trim());
await firstCard.locator('.btn-install').click();
await page.waitForSelector('.toast', { timeout: 120000 });
await page.waitForSelector('.mod-card .btn-installed', { timeout: 30000 });
await page.waitForTimeout(600);
console.log('toast:', (await page.locator('.toast-text').first().innerText()).trim());
console.log('installed after install:', (await page.locator('.installed-mod-name').allInnerTexts()).join(' | '));
await shot(page, '44-mods-installed');

// удаляем установленный мод через корзину
await page.locator('.installed-mod .icon-btn--danger').first().click();
await page.waitForSelector('.mods-installed-empty', { timeout: 15000 });
await page.waitForTimeout(900);
console.log('installed after remove:', await page.locator('.installed-mod').count());
console.log('first card button after remove:', (await page.locator('.mod-card').first().locator('.mod-card-action button').innerText()).trim());
await shot(page, '45-mods-after-remove');

// -------- удаление созданной версии
await page.locator('.back-btn').click();
await page.waitForSelector('.launch-view');
await page.waitForTimeout(400);
const uiItem = page.locator('.version-item', { hasText: 'UI Fabric 1.21.4' });
await uiItem.hover();
await uiItem.locator('.version-actions .icon-btn--danger').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(300);
await shot(page, '46-confirm-delete-instance');
await page.locator('.modal .btn-danger').click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
await page.waitForTimeout(800);
console.log('instances after delete:', (await page.locator('.version-name').allInnerTexts()).join(' | '));
console.log('title after delete:', await page.locator('.launch-title').innerText());
await shot(page, '47-final-main');

await app.close();
console.log('DONE');
