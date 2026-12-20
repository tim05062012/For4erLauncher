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
  if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text());
});
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForSelector('.launch-view', { timeout: 20000 });
await page.waitForTimeout(1000);

// выбираем Fabric 1.21.4
await page.locator('.version-item', { hasText: 'Fabric 1.21.4' }).click();
await page.waitForTimeout(500);
await shot(page, '20-main-fabric');

// моды
await page.locator('.btn-mods').click();
await page.waitForSelector('.mods-view');
await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
await page.waitForTimeout(1500); // дать догрузиться иконкам
await shot(page, '21-mods-popular');

await page.locator('.mods-search input').fill('sodium');
await page.waitForTimeout(1400);
await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 20000 });
await page.waitForTimeout(1000);
await shot(page, '22-mods-search-sodium');
const cards = await page.locator('.mod-card:not(.mod-card--skeleton)').count();
console.log('cards after search:', cards);
console.log('installed column:', (await page.locator('.installed-mod-name').allInnerTexts()).join(' | '));

// переключаем мод (первый toggle) и обратно
const firstToggle = page.locator('.installed-mod .toggle').first();
await firstToggle.click();
await page.waitForTimeout(400);
console.log('after toggle meta:', (await page.locator('.installed-mod-meta').first().innerText()).trim());
await shot(page, '23-mods-toggled-off');
await firstToggle.click();
await page.waitForTimeout(400);
console.log('after toggle back:', (await page.locator('.installed-mod-meta').first().innerText()).trim());

// CurseForge без ключа
await page.locator('.segmented--source .segmented-btn', { hasText: 'CurseForge' }).click();
await page.waitForSelector('.mods-info-panel h2', { timeout: 15000 });
await page.waitForTimeout(400);
await shot(page, '24-mods-curseforge-nokey');
console.log('cf panel title:', await page.locator('.mods-info-panel h2').innerText());

// настройки из панели CurseForge
await page.locator('.mods-info-actions .btn-secondary').click();
await page.waitForSelector('.modal');
await page.waitForTimeout(350);
await shot(page, '25-settings-over-mods');
await page.locator('.modal-close').click();
await page.waitForSelector('.modal', { state: 'detached' });

// назад к запуску
await page.locator('.back-btn').click();
await page.waitForSelector('.launch-view');
await page.waitForTimeout(400);

// запуск игры из UI
console.log('hint before launch:', (await page.locator('.launch-hints').innerText()).replace(/\s+/g, ' '));
await page.locator('.launch-btn').click();
await page.waitForSelector('.launch-btn--launching', { timeout: 5000 });
await page.waitForTimeout(500);
await shot(page, '26-launching');
console.log('launch progress:', (await page.locator('.launch-progress').innerText()).replace(/\s+/g, ' ').slice(0, 240));
await page.waitForSelector('.launch-btn--running', { timeout: 40000 });
await page.waitForTimeout(1200);
await shot(page, '27-running');
console.log('running title:', await page.locator('.launch-title').innerText());

// консоль
await page.locator('.launch-running-card .link-btn').click();
await page.waitForSelector('.console-panel');
await page.waitForTimeout(400);
await shot(page, '28-console-open');
console.log('console lines:', await page.locator('.console-line').count());
await page.locator('.console-head .icon-btn').last().click();
await page.waitForSelector('.console-panel', { state: 'detached' });

// остановка игры
await page.locator('.launch-btn').click();
await page.waitForSelector('.launch-btn:not(.launch-btn--running)', { timeout: 15000 });
await page.waitForTimeout(600);
await shot(page, '29-after-stop');
console.log('after stop hints:', (await page.locator('.launch-hints').innerText()).replace(/\s+/g, ' '));

await app.close();
console.log('DONE');
