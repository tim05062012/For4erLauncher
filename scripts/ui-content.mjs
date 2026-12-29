import { _electron as electron } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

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

  // выбираем Fabric-версию и открываем «Моды и контент»
  await page.locator('.version-item').filter({ has: page.locator('.version-name', { hasText: /^Fabric 1\.21\.4$/ }) }).click();
  await page.waitForTimeout(300);
  const sideBtn = (await page.locator('.btn-mods').innerText()).trim();
  console.log('sidebar button:', sideBtn);
  assert(/Моды и контент/.test(sideBtn), 'sidebar button renamed to "Моды и контент"');
  await page.locator('.btn-mods').click();
  await page.waitForSelector('.mods-view');
  await page.waitForSelector('.content-tabs');
  const tabs = await page.locator('.content-tab').allInnerTexts();
  console.log('tabs:', tabs.map((t) => t.trim()).join(' | '));
  assert(tabs.length === 4 && /Карты/.test(tabs.join(' ')), '4 content tabs present');
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
  await page.waitForTimeout(900);
  await shot(page, '100-content-mods');

  // ---------- фильтры (Modrinth)
  console.log('filters:');
  await page.locator('.filters-btn').click();
  await page.waitForSelector('.filter-modal');
  await page.waitForSelector('.filter-chip', { timeout: 20000 });
  await page.waitForTimeout(300);
  const chipCount = await page.locator('.filter-chip').count();
  console.log('  filter chips available:', chipCount);
  assert(chipCount > 5, 'mod category chips loaded from Modrinth');
  await shot(page, '101-filter-modal');
  // выбираем категории Optimization и Utility — чтобы проверить мультивыбор
  await page.locator('.filter-chip', { hasText: /^Optimization$/ }).click();
  await page.locator('.filter-chip', { hasText: /^Utility$/ }).click();
  await page.waitForTimeout(150);
  await page.locator('.filter-modal .modal-actions .btn-primary').click();
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForSelector('.active-filters .filter-pill', { timeout: 5000 });
  const pills = (await page.locator('.active-filters .filter-pill').allInnerTexts()).map((t) => t.trim());
  console.log('  active filter pills:', pills.join(' | '));
  assert(pills.length === 2 && pills.includes('Optimization') && pills.includes('Utility'), 'two filter pills active');
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 20000 });
  await page.waitForTimeout(900);
  await shot(page, '102-filters-applied');
  const filteredTitles = await page.locator('.mod-card .mod-card-title').allInnerTexts();
  console.log('  filtered top:', filteredTitles.slice(0, 4).map((t) => t.trim()).join(' | '));
  assert(filteredTitles.length > 0 && filteredTitles.length <= 20, 'filtered results loaded');
  // сбрасываем фильтр крестиком на пилюле
  await page.locator('.active-filters .filter-pill', { hasText: 'Utility' }).click();
  await page.waitForTimeout(700);
  assert((await page.locator('.active-filters .filter-pill').count()) === 1, 'filter pill removed');
  await page.locator('.active-filters .link-btn', { hasText: 'Сбросить' }).click();
  await page.waitForTimeout(700);
  assert((await page.locator('.active-filters').count()) === 0, 'all filters reset');

  // сортировка
  console.log('sorting:');
  await page.locator('.mods-search input').fill('sodium');
  await page.waitForTimeout(1200);
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 20000 });
  await page.locator('.content-sort').selectOption('downloads');
  await page.waitForTimeout(1200);
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 20000 });
  const firstSorted = (await page.locator('.mod-card .mod-card-title').first().innerText()).trim();
  console.log('  first by downloads for "sodium":', firstSorted);
  assert(/sodium/i.test(firstSorted), 'sort by downloads works');
  await page.locator('.content-sort').selectOption('relevance');
  await page.locator('.mods-search input').fill('');
  await page.waitForTimeout(900);

  // ---------- ресурспаки (на ванильной версии)
  console.log('resource packs on vanilla:');
  await page.locator('.content-tab', { hasText: 'Ресурспаки' }).click();
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
  const versionOptions = await page.locator('.mods-target select option').allInnerTexts();
  console.log('  target options:', versionOptions.map((o) => o.trim()).join(' | '));
  assert(versionOptions.some((o) => /Vanilla 1\.21\.4/.test(o)), 'vanilla version selectable for resourcepacks');
  const vanillaValue = await page.locator('.mods-target select option', { hasText: 'Vanilla 1.21.4' }).getAttribute('value');
  await page.locator('.mods-target select').selectOption(vanillaValue);
  await page.waitForTimeout(500);
  await page.locator('.mods-search input').fill('faithful');
  await page.waitForTimeout(1300);
  await page.waitForFunction(() => {
    const el = document.querySelector('.mod-card .mod-card-title');
    return el && /faithful/i.test(el.textContent || '');
  }, { timeout: 20000 });
  await page.waitForTimeout(700);
  await shot(page, '103-resourcepacks');
  const rpCard = page.locator('.mod-card').first();
  const rpTitle = (await rpCard.locator('.mod-card-title').innerText()).trim();
  console.log('  installing resourcepack:', rpTitle);
  await rpCard.locator('.btn-install').click();
  await page.waitForSelector('.mod-card .btn-installed', { timeout: 120000 });
  await page.waitForTimeout(700);
  const installedNames = await page.locator('.installed-mod-name').allInnerTexts();
  console.log('  installed column:', installedNames.join(' | '));
  assert(installedNames.length === 1 && /faithful/i.test(installedNames[0]), 'resourcepack appears in installed column');
  const rpFile = path.join(dataDir, 'instances', 'vanilla-1-21-4', 'resourcepacks', (await page.evaluate(async () => (await window.for4er.listInstalledMods('vanilla-1-21-4', 'resourcepack')).data[0].fileName)));
  assert(fs.existsSync(rpFile), 'resourcepack file exists in instances/vanilla-1-21-4/resourcepacks');
  // переключатель (выключить/включить)
  await page.locator('.installed-mod .toggle').first().click();
  await page.waitForTimeout(500);
  assert(/выключен/.test(await page.locator('.installed-mod-meta').first().innerText()), 'resourcepack toggled off');
  await page.locator('.installed-mod .toggle').first().click();
  await page.waitForTimeout(500);
  // удаляем, чтобы не мусорить в тестовых данных
  await page.locator('.installed-mod .icon-btn--danger').first().click();
  await page.waitForSelector('.mods-installed-empty', { timeout: 10000 });
  await page.waitForTimeout(500);

  // ---------- шейдеры
  console.log('shaders:');
  await page.locator('.content-tab', { hasText: 'Шейдеры' }).click();
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 30000 });
  await page.locator('.mods-search input').fill('complementary');
  await page.waitForTimeout(1300);
  await page.waitForFunction(() => {
    const el = document.querySelector('.mod-card .mod-card-title');
    return el && /complementary/i.test(el.textContent || '');
  }, { timeout: 20000 });
  await page.waitForTimeout(700);
  const shTitle = (await page.locator('.mod-card .mod-card-title').first().innerText()).trim();
  console.log('  installing shader:', shTitle);
  await page.locator('.mod-card .btn-install').first().click();
  await page.waitForSelector('.mod-card .btn-installed', { timeout: 120000 });
  await page.waitForTimeout(700);
  await shot(page, '104-shaders');
  const shInstalled = await page.locator('.installed-mod-name').allInnerTexts();
  console.log('  installed column:', shInstalled.join(' | '));
  assert(shInstalled.length === 1 && /complementary/i.test(shInstalled[0]), 'shader appears in installed column');
  const shList = await page.evaluate(async () => (await window.for4er.listInstalledMods('vanilla-1-21-4', 'shader')).data);
  assert(shList.length === 1 && fs.existsSync(path.join(dataDir, 'instances', 'vanilla-1-21-4', 'shaderpacks', shList[0].fileName)), 'shader zip exists in instances/vanilla-1-21-4/shaderpacks');
  await page.locator('.installed-mod .icon-btn--danger').first().click();
  await page.waitForSelector('.mods-installed-empty', { timeout: 10000 });
  await page.waitForTimeout(500);

  // ---------- карты
  console.log('maps:');
  await page.locator('.content-tab', { hasText: 'Карты' }).click();
  await page.waitForSelector('.mods-info-panel h2', { timeout: 10000 });
  await page.waitForTimeout(400);
  const mapsTitle = (await page.locator('.mods-info-panel h2').innerText()).trim();
  console.log('  maps panel (modrinth):', mapsTitle);
  assert(/CurseForge/i.test(mapsTitle), 'maps show CurseForge-only notice on Modrinth');
  await shot(page, '105-maps-modrinth');
  await page.locator('.mods-info-actions .btn-primary', { hasText: 'Перейти на CurseForge' }).click();
  await page.waitForTimeout(700);
  const needKeyTitle = (await page.locator('.mods-info-panel h2').innerText()).trim();
  console.log('  maps panel (curseforge, no key):', needKeyTitle);
  assert(/API-ключ/i.test(needKeyTitle), 'maps ask for CurseForge API key');
  await shot(page, '106-maps-needkey');
  // возвращаемся на моды и Modrinth
  await page.locator('.content-tab', { hasText: 'Моды' }).click();
  await page.locator('.segmented--source .segmented-btn', { hasText: 'Modrinth' }).click();
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 20000 });
  const modOptions = await page.locator('.mods-target select option').allInnerTexts();
  assert(!modOptions.some((o) => /Vanilla 1\.21\.4/.test(o)), 'vanilla version not offered for mods');
  console.log('  mods target options:', modOptions.map((o) => o.trim()).join(' | '));

  // ---------- кастомизация цветов
  console.log('theme customization:');
  await page.locator('.btn-footer').click();
  await page.waitForSelector('.modal');
  const themeSec = page.locator('.settings-section--theme');
  await themeSec.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, '107-settings-theme');
  const palettes = await page.locator('.theme-palette').count();
  console.log('  palettes:', palettes, '| color inputs:', await page.locator('.color-input').count());
  assert(palettes === 7 && (await page.locator('.color-input').count()) === 3, 'presets and 3 color pickers present');
  const accentOf = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase());
  const defaultAccent = await accentOf();
  await page.locator('.theme-palette', { has: page.locator('.theme-palette-name', { hasText: 'Синий' }) }).click();
  await page.waitForTimeout(500);
  const blueAccent = await accentOf();
  console.log('  accent preview (Синий):', blueAccent);
  assert(blueAccent !== defaultAccent && blueAccent === '#4f8cff', 'blue preset preview applied live');
  await shot(page, '108-theme-blue-preview');
  // отмена → цвета возвращаются
  await page.locator('.modal-actions .btn-ghost', { hasText: 'Отмена' }).click();
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForTimeout(400);
  assert((await accentOf()) === defaultAccent, 'cancel reverts theme preview');
  await shot(page, '109-theme-reverted');

  // сохраняем изумрудную палитру + свой фон
  await page.locator('.btn-footer').click();
  await page.waitForSelector('.modal');
  await themeSec.scrollIntoViewIfNeeded();
  await page.locator('.theme-palette', { has: page.locator('.theme-palette-name', { hasText: 'Изумрудный' }) }).click();
  await page.waitForTimeout(250);
  const bgInput = page.locator('.color-input[aria-label="Цвет фона"]');
  await bgInput.fill('#1a0b2e');
  await page.waitForTimeout(350);
  const bgHex = await page.locator('.theme-picker', { hasText: 'Фон' }).locator('code').innerText();
  console.log('  chosen bg:', bgHex);
  assert(bgHex.trim().toLowerCase() === '#1a0b2e', 'custom background color accepted');
  await page.locator('.modal-actions .btn-primary', { hasText: 'Сохранить' }).click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  await page.waitForTimeout(600);
  const savedAccent = await accentOf();
  assert(savedAccent === '#10b981', 'emerald accent saved and applied');
  const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  console.log('  saved theme in config:', cfg.settings.themeAccent, cfg.settings.themeAccent2, cfg.settings.themeBg);
  assert(cfg.settings.themeAccent === '#10b981' && cfg.settings.themeBg === '#1a0b2e', 'theme persisted in config.json');
  await page.locator('.back-btn').click();
  await page.waitForSelector('.launch-view');
  await page.waitForTimeout(500);
  await shot(page, '110-theme-emerald-main');

  // перезапуск приложения — тема должна сохраниться
  await app.close();
  await sleep(700);
  const app2 = await electron.launch({ args: ['.'], cwd: root, env: { ...process.env, FOR4ER_DATA_DIR: dataDir }, timeout: 60000 });
  try {
    const page2 = await app2.firstWindow();
    await page2.waitForSelector('.launch-view', { timeout: 20000 });
    await page2.waitForTimeout(1000);
    const accent2 = await page2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase());
    console.log('  accent after restart:', accent2);
    assert(accent2 === '#10b981', 'theme persists after restart');
    await shot(page2, '111-theme-after-restart');
    // сбрасываем тему обратно к стандартной
    await page2.locator('.btn-footer').click();
    await page2.waitForSelector('.modal');
    await page2.locator('.settings-section--theme').scrollIntoViewIfNeeded();
    await page2.locator('.settings-section--theme .link-btn', { hasText: 'Сбросить' }).click();
    await page2.waitForTimeout(300);
    await page2.locator('.modal-actions .btn-primary', { hasText: 'Сохранить' }).click();
    await page2.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
    await page2.waitForTimeout(500);
    const accent3 = await page2.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().toLowerCase());
    assert(accent3 === '#a855f7', 'reset restores default purple theme');
  } finally {
    try {
      await app2.close();
    } catch {}
  }

  ok = true;
  console.log('CONTENT + THEME UI TEST PASSED');
} catch (e) {
  console.error('CONTENT + THEME UI TEST FAILED:', e);
  process.exitCode = 1;
} finally {
  try {
    await app.close();
  } catch {}
  process.exit(process.exitCode || (ok ? 0 : 1));
}
