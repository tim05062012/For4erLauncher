import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = process.env.FOR4ER_DATA_DIR;
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
fs.mkdirSync(outDir, { recursive: true });
const coreLib = require('../src/main/core');
const { changeMinecraftDir } = require('../src/main/core/minecraft-dir');

const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => {
  if (!c) throw new Error('ASSERT: ' + m);
  console.log('  ok -', m);
};

const customRoot = path.join(os.tmpdir(), `for4er-custom-mc-${Date.now()}`);
console.log('dataDir:', dataDir, '| customRoot:', customRoot);

const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  timeout: 60000,
});
let ok = false;
try {
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.waitForSelector('.launch-view', { timeout: 20000 });
  await page.waitForTimeout(900);
  const before = await page.evaluate(async () => (await window.for4er.getState()).data);
  console.log('initial paths:', JSON.stringify({ mcDir: before.paths.mcDir, instancesDir: before.paths.instancesDir, custom: before.settings.minecraftDir }));
  assert(before.paths.mcDir === path.join(dataDir, 'mc'), 'starts with default mc dir');
  const instancesBefore = (await page.locator('.version-name').allInnerTexts()).join(' | ');
  console.log('instances:', instancesBefore);
  assert((await page.locator('.version-item').count()) >= 5, 'test data has instances');

  // --- открываем настройки
  await page.locator('.btn-footer').click();
  await page.waitForSelector('.modal');
  const sec = page.locator('.settings-section--mcdir');
  await sec.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const input = sec.locator('input[aria-label="Папка Minecraft"]');
  console.log('placeholder:', await input.getAttribute('placeholder'));

  // 1. некорректный путь (файл) → понятная ошибка, модалка не закрывается
  await input.fill(path.join(root, 'package.json'));
  await page.locator('.modal-actions .btn-primary').click();
  await page.waitForTimeout(700);
  const errText = (await sec.locator('.notice--error').count()) ? (await sec.locator('.notice--error').innerText()).trim() : '';
  console.log('invalid path error:', errText.slice(0, 160));
  assert(/недоступна|не папка|EPERM|EEXIST|ENOTDIR/i.test(errText), 'invalid path rejected with error');
  assert((await page.locator('.modal').count()) === 1, 'modal stays open after error');

  // 2. указываем свою папку и переносим файлы
  await input.fill(customRoot);
  await page.waitForTimeout(250);
  assert((await sec.locator('.settings-check input').isChecked()) === true, 'migrate checkbox checked by default');
  await shot(page, '90-settings-mcdir');

  await page.locator('.modal-actions .btn-primary').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 60000 });
  await page.waitForTimeout(900);
  await shot(page, '91-after-mcdir-change');

  const after = await page.evaluate(async () => (await window.for4er.getState()).data);
  console.log('paths after change:', JSON.stringify({ mcDir: after.paths.mcDir, instancesDir: after.paths.instancesDir, custom: after.paths.isCustom }));
  assert(after.paths.mcDir === customRoot, 'mcDir switched to custom folder');
  assert(after.paths.instancesDir === path.join(customRoot, 'instances'), 'instancesDir inside custom folder');
  assert(after.paths.isCustom === true && after.settings.minecraftDir === customRoot, 'custom setting saved');
  assert(fs.existsSync(path.join(customRoot, 'libraries')), 'libraries moved to custom folder');
  assert(fs.existsSync(path.join(customRoot, 'assets')), 'assets moved to custom folder');
  assert(fs.existsSync(path.join(customRoot, 'instances', 'fabric-1-21-4', 'instance.json')), 'instances moved to custom folder');
  assert(!fs.existsSync(path.join(dataDir, 'mc')), 'old mc dir removed (empty)');
  assert(!fs.existsSync(path.join(dataDir, 'instances')), 'old instances dir removed (empty)');
  const namesAfter = (await page.locator('.version-name').allInnerTexts()).join(' | ');
  assert(namesAfter === instancesBefore, 'sidebar still shows all versions after moving');
  console.log('toast:', (await page.locator('.toast-text').first().innerText()).trim());
  const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert(cfg.settings.minecraftDir === customRoot, 'config.json persisted minecraftDir');

  // 3. запускаем Fabric из перенесённой папки и проверяем лог
  await page.locator('.version-item').filter({ has: page.locator('.version-name', { hasText: /^Fabric 1\.21\.4$/ }) }).click();
  await page.waitForTimeout(300);
  await page.locator('.launch-btn').click();
  await page.waitForSelector('.launch-btn--running', { timeout: 45000 });
  const logFile = path.join(customRoot, 'instances', 'fabric-1-21-4', 'logs', 'latest.log');
  let sound = false;
  let tail = '';
  for (let i = 0; i < 70; i++) {
    await sleep(1000);
    if (fs.existsSync(logFile)) {
      const text = fs.readFileSync(logFile, 'utf8');
      tail = text.split(/\r?\n/).filter(Boolean).slice(-3).join(' || ');
      if (/Sound engine started/.test(text)) {
        sound = true;
        break;
      }
    }
  }
  console.log('game log tail:', tail.slice(0, 260));
  assert(sound, 'game launched from custom folder and reached sound engine');
  await shot(page, '92-game-from-custom-folder');
  await page.locator('.launch-btn').click();
  await page.waitForSelector('.launch-btn:not(.launch-btn--running)', { timeout: 20000 });
  await page.waitForTimeout(600);

  // 4. возвращаем папку по умолчанию (кнопка «Сбросить» + сохранение с переносом)
  await page.locator('.btn-footer').click();
  await page.waitForSelector('.modal');
  await sec.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await sec.locator('.btn-ghost', { hasText: 'Сбросить' }).click();
  await page.waitForTimeout(250);
  assert((await input.inputValue()) === '', 'input cleared by reset');
  assert((await sec.locator('.settings-check input').isChecked()) === true, 'migrate checkbox available after reset');
  await shot(page, '93-settings-mcdir-reset');
  await page.locator('.modal-actions .btn-primary').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 60000 });
  await page.waitForTimeout(900);

  const back = await page.evaluate(async () => (await window.for4er.getState()).data);
  console.log('paths after reset:', JSON.stringify({ mcDir: back.paths.mcDir, instancesDir: back.paths.instancesDir, custom: back.paths.isCustom }));
  assert(back.paths.mcDir === path.join(dataDir, 'mc'), 'mcDir back to default');
  assert(back.paths.instancesDir === path.join(dataDir, 'instances'), 'instancesDir back to default');
  assert(back.settings.minecraftDir === '', 'setting reset to default');
  assert(fs.existsSync(path.join(dataDir, 'mc', 'libraries')) && fs.existsSync(path.join(dataDir, 'mc', 'assets')), 'libraries/assets restored to default folder');
  assert(fs.existsSync(path.join(dataDir, 'instances', 'fabric-1-21-4', 'instance.json')), 'instances restored to default folder');
  assert(!fs.existsSync(customRoot), 'empty custom folder removed after moving back');
  assert((await page.locator('.version-name').allInnerTexts()).join(' | ') === instancesBefore, 'versions list unchanged after moving back');
  await shot(page, '94-after-reset');
  ok = true;
  console.log('MINECRAFT DIR UI TEST PASSED');
} catch (e) {
  console.error('MINECRAFT DIR UI TEST FAILED:', e);
  process.exitCode = 1;
} finally {
  try {
    await app.close();
  } catch {}
  await sleep(400);
  // страховка: если тест упал в середине, возвращаем данные в стандартную папку
  try {
    const c = coreLib.createCore({ dataDir });
    if (c.paths.isCustomMinecraftDir) {
      console.log('rollback: moving data back to default folder…');
      await changeMinecraftDir(c, { dir: '', migrate: true });
    }
  } catch (e) {
    console.error('rollback failed:', e.message);
  }
  process.exit(process.exitCode || (ok ? 0 : 1));
}
