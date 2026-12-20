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
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.waitForSelector('.launch-view', { timeout: 20000 });
await page.waitForTimeout(900);

await page.locator('.version-item').filter({ has: page.locator('.version-name', { hasText: /^Fabric 1\.21\.4$/ }) }).click();
await page.waitForTimeout(400);
await page.locator('.launch-btn').click();
await page.waitForSelector('.launch-btn--running', { timeout: 40000 });
await page.waitForTimeout(4500); // даём игре дойти до главного меню
await page.locator('.launch-running-card .link-btn').click();
await page.waitForSelector('.console-panel');
await page.waitForTimeout(500);
await shot(page, '60-console-running');
const lines = await page.locator('.console-line').allInnerTexts();
console.log('console lines:', lines.length);
for (const l of lines.slice(0, 4)) console.log('  LOG:', l.slice(0, 200));

// проверяем, что игра действительно дошла до звукового движка (по логу версии)
const logFile = path.join(dataDir, 'instances', 'fabric-1-21-4', 'logs', 'latest.log');
const text = fs.readFileSync(logFile, 'utf8');
console.log('game log has sound engine:', /Sound engine started/.test(text), '| user:', /Setting user: (\w+)/.exec(text)?.[1], '| loader:', /Fabric Loader ([^\s]+)/.exec(text)?.[1]);

await page.locator('.launch-btn').click();
await page.waitForSelector('.launch-btn:not(.launch-btn--running)', { timeout: 15000 });
await page.waitForTimeout(1000);
const lines2 = await page.locator('.console-line').allInnerTexts();
console.log('console lines after stop:', lines2.length);
for (const l of lines2.slice(-5)) console.log('  LOG:', l.slice(0, 200));
await shot(page, '61-console-stopped');

// закрываем консоль крестиком-шевроном
await page.locator('.console-head .icon-btn').last().click();
await page.waitForSelector('.console-panel', { state: 'detached' });
await page.waitForTimeout(300);
await app.close();
console.log('DONE');
