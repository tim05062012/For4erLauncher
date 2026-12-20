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
  const p = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: p });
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
  if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForSelector('.launch-view', { timeout: 20000 });
await page.waitForTimeout(1200);
await shot(page, '01-main');

// --- аккаунт: дропдаун
await page.locator('.account-card').click();
await page.waitForSelector('.account-dropdown');
await page.waitForTimeout(250);
await shot(page, '02-account-dropdown');

// --- добавить пиратский аккаунт
await page.locator('.account-dropdown .menu-item--accent').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(250);
await shot(page, '03-account-modal-offline');
const nick = 'Pirate_' + Math.floor(1000 + Math.random() * 9000);
await page.locator('#offline-nick').fill(nick);
await page.locator('.modal form button[type=submit]').click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
await page.waitForTimeout(350);
await shot(page, '04-after-add-account');
console.log('selected account:', await page.locator('.account-card-name').innerText());

// --- аккаунт: вкладка Microsoft
await page.locator('.account-card').click();
await page.locator('.account-dropdown .menu-item--accent').click();
await page.waitForSelector('.modal');
await page.locator('.modal .segmented-btn', { hasText: 'Microsoft' }).click();
await page.waitForTimeout(200);
await shot(page, '05-account-modal-microsoft');
await page.locator('.btn-ms').click();
await page.waitForSelector('.auth-code', { timeout: 20000 });
await page.waitForTimeout(300);
await shot(page, '06-account-ms-code');
console.log('ms code:', await page.locator('.auth-code').innerText());
await page.locator('.auth-actions .btn-ghost').click();
await page.waitForTimeout(400);
await page.locator('.modal-close').click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });

// --- модалка создания версии
await page.locator('.btn-create').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(1600);
await shot(page, '07-create-modal');
await page.locator('.picker-btn').click();
await page.waitForTimeout(300);
await shot(page, '08-create-picker');
await page.locator('.picker-search input').fill('1.21.4');
await page.waitForTimeout(250);
await page.locator('.picker-opt', { hasText: '1.21.4' }).first().click();
await page.waitForTimeout(1800);
await page.locator('.loader-card', { hasText: 'Fabric' }).click();
await page.waitForTimeout(500);
await shot(page, '09-create-fabric-selected');
console.log('create name input:', await page.locator('#version-name').inputValue());
console.log('loader options count:', await page.locator('#loader-version option').count());
await page.locator('.modal-close').click();
await page.waitForSelector('.modal', { state: 'detached' });

// --- настройки
await page.locator('.btn-footer').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(300);
await shot(page, '10-settings');
await page.locator('.preset-chip', { hasText: '6 ГБ' }).click();
await page.locator('.modal .btn-primary', { hasText: 'Сохранить' }).click();
await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
await page.waitForTimeout(300);
await shot(page, '11-after-settings');

await app.close();
console.log('DONE');
