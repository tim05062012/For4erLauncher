import { _electron as electron } from 'playwright-core';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = process.env.UI_OUT_DIR || path.join(root, '.tmp-shots');
fs.mkdirSync(outDir, { recursive: true });
const shot = async (page, name) => {
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
  console.log('shot', name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// локальный "GitHub Releases"
const assetData = Buffer.from('NEW-PORTABLE-BINARY-'.repeat(4000));
const assetSha = crypto.createHash('sha256').update(assetData).digest('hex');
let assetHits = 0;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/repos/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        tag_name: 'v9.9.9',
        body: '## Что нового\n- автообновление лаунчера\n- подхват новых версий',
        html_url: 'https://github.com/tim05062012/For4erLauncher/releases/tag/v9.9.9',
        published_at: '2026-12-20T20:00:00Z',
        assets: [
          {
            name: 'For4erLauncher.exe',
            size: assetData.length,
            digest: `sha256:${assetSha}`,
            browser_download_url: `http://127.0.0.1:${server.address().port}/For4erLauncher.exe`,
          },
        ],
      })
    );
    return;
  }
  if (req.url === '/For4erLauncher.exe') {
    assetHits++;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': assetData.length });
    res.end(assetData);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"message":"Not Found"}');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const apiBase = `http://127.0.0.1:${server.address().port}`;
console.log('fake GitHub at', apiBase);

// ---------- Сценарий A: баннер обновления и настройки (dev-сборка → ручное скачивание)
{
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: { ...process.env, FOR4ER_DATA_DIR: process.env.FOR4ER_DATA_DIR, FOR4ER_UPDATE_API_BASE: apiBase },
    timeout: 60000,
  });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.waitForSelector('.launch-view', { timeout: 20000 });
  await page.waitForSelector('.update-banner', { timeout: 20000 });
  await page.waitForTimeout(400);
  await shot(page, '70-update-banner');
  console.log('banner:', (await page.locator('.update-banner').innerText()).replace(/\s+/g, ' '));
  const st = await page.evaluate(async () => (await window.for4er.getUpdateState()).data);
  console.log('state:', JSON.stringify({ status: st.status, version: st.version, kind: st.kind, canSelfUpdate: st.canSelfUpdate, available: st.available }));

  await page.locator('.btn-footer').click();
  await page.waitForSelector('.modal');
  await page.locator('.settings-section--update').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot(page, '71-settings-update');
  console.log('settings update section:', (await page.locator('.settings-section--update').innerText()).replace(/\s+/g, ' ').slice(0, 320));
  await page.locator('.settings-section--update .btn-secondary', { hasText: 'Проверить обновления' }).click();
  await page.waitForTimeout(1200);
  console.log('after manual check:', (await page.locator('.settings-section--update').innerText()).replace(/\s+/g, ' ').slice(0, 220));
  await page.locator('.modal-close').click();
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForTimeout(300);

  // скрываем баннер до следующей версии
  await page.locator('.update-banner .icon-btn').click();
  await page.waitForTimeout(300);
  console.log('banner hidden after dismiss:', (await page.locator('.update-banner').count()) === 0);
  await app.close();
}

// ---------- Сценарий B: портативная сборка — кнопка «Обновить» скачивает, подменяет exe и перезапускает
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'for4er-portable-e2e-'));
  const targetDir = path.join(tmp, 'app');
  fs.mkdirSync(targetDir, { recursive: true });
  const targetExe = path.join(targetDir, 'For4erLauncher.exe');
  fs.writeFileSync(targetExe, 'OLD-PORTABLE-APP');
  const dataDir = path.join(tmp, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const app = await electron.launch({
    args: ['.'],
    cwd: root,
    env: {
      ...process.env,
      FOR4ER_DATA_DIR: dataDir,
      FOR4ER_UPDATE_API_BASE: apiBase,
      PORTABLE_EXECUTABLE_FILE: targetExe,
    },
    timeout: 60000,
  });
  const closed = new Promise((resolve) => app.on('close', () => resolve(true)));
  const page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.waitForSelector('.launch-view', { timeout: 20000 });
  await page.waitForSelector('.update-banner', { timeout: 20000 });
  console.log('portable banner:', (await page.locator('.update-banner').innerText()).replace(/\s+/g, ' '));
  const st = await page.evaluate(async () => (await window.for4er.getUpdateState()).data);
  console.log('portable state:', JSON.stringify({ kind: st.kind, canSelfUpdate: st.canSelfUpdate }));
  await shot(page, '72-update-banner-portable');
  await page.locator('.update-banner .btn-primary').click();
  await page.waitForTimeout(600);
  try {
    await shot(page, '73-update-downloading');
  } catch {}
  const quit = await Promise.race([closed, sleep(30000).then(() => false)]);
  console.log('app closed after update:', quit);
  let replaced = false;
  for (let i = 0; i < 80; i++) {
    const content = fs.readFileSync(targetExe, 'utf8');
    if (content.startsWith('NEW-PORTABLE-BINARY-')) {
      replaced = true;
      break;
    }
    await sleep(250);
  }
  console.log('target exe replaced:', replaced);
  console.log('asset downloaded times:', assetHits);
  const updatesDir = path.join(dataDir, 'cache', 'updates');
  if (fs.existsSync(updatesDir)) {
    const logs = fs.readdirSync(updatesDir).filter((f) => f.startsWith('update-') && f.endsWith('.log'));
    if (logs.length) console.log('swap log:', fs.readFileSync(path.join(updatesDir, logs[0]), 'utf8').trim().split(/\r?\n/).slice(-3).join(' | '));
  }
  try {
    await app.close();
  } catch {}
  if (!quit || !replaced) {
    server.close();
    process.exit(1);
  }
}

server.close();
console.log('UPDATE UI TESTS DONE');
process.exit(0);
