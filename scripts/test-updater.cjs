'use strict';

/**
 * Проверка сервиса автообновления без GitHub:
 *  - сравнение версий
 *  - проверка релиза через локальный HTTP-сервер
 *  - скачивание с проверкой SHA-256
 *  - подмена exe PowerShell-скриптом
 *  - полный цикл installUpdate для портативной сборки
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Paths } = require('../src/main/core/paths');
const { UpdateService, isNewerVersion, sha256File, preparePortableSwap } = require('../src/main/core/updater');

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log('  ok -', msg);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // 1. Версии
  console.log('version compare:');
  assert(isNewerVersion('1.0.1', '1.0.0') === true, '1.0.1 > 1.0.0');
  assert(isNewerVersion('v1.1.0', '1.0.9') === true, 'v1.1.0 > 1.0.9');
  assert(isNewerVersion('1.0.0', '1.0.0') === false, '1.0.0 == 1.0.0');
  assert(isNewerVersion('1.0.0', '1.0.1') === false, '1.0.0 < 1.0.1');
  assert(isNewerVersion('2.0.0', '1.99.99') === true, '2.0.0 > 1.99.99');
  assert(isNewerVersion('1.0.0', '1.0.0-beta.1') === true, 'release > prerelease');

  // 2. Локальный "GitHub"
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'for4er-upd-'));
  const assetData = Buffer.from('NEW-UPDATER-BINARY-'.repeat(5000));
  const assetSha = crypto.createHash('sha256').update(assetData).digest('hex');
  let apiHits = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/repos/test/owner/releases/latest')) {
      apiHits++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          tag_name: 'v1.1.0',
          body: '## Что нового\n- автообновление\n- MCP-сервер',
          html_url: 'https://github.com/test/owner/releases/tag/v1.1.0',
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
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': assetData.length });
      res.end(assetData);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not Found' }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const apiBase = `http://127.0.0.1:${server.address().port}`;

  const paths = new Paths(path.join(tmp, 'data'));
  await paths.ensureBaseDirs();
  const httpClient = require('../src/main/core/http');

  console.log('check available:');
  const events = [];
  const targetDir = path.join(tmp, 'app');
  fs.mkdirSync(targetDir, { recursive: true });
  const targetExe = path.join(targetDir, 'For4erLauncher.exe');
  fs.writeFileSync(targetExe, 'OLD-VERSION-BINARY');

  let applied = null;
  const applyPromise = new Promise((r) => (applied = r));
  const upd = new UpdateService({
    currentVersion: '1.0.0',
    paths,
    http: httpClient,
    kind: 'portable',
    portableExePath: targetExe,
    owner: 'test',
    repo: 'owner',
    apiBase,
    emit: (s) => events.push(s),
    onApply: () => applied(true),
    waitPids: [],
  });
  let st = await upd.check();
  assert(st.status === 'available' && st.available === true, 'status available');
  assert(st.version === '1.1.0', 'version 1.1.0');
  assert(st.canSelfUpdate === true, 'canSelfUpdate portable');
  assert(st.notes.includes('MCP'), 'release notes parsed');
  assert(st.assetUrl.endsWith('/For4erLauncher.exe'), 'asset url parsed');

  console.log('check latest:');
  const upd2 = new UpdateService({
    currentVersion: '1.1.0',
    paths,
    http: httpClient,
    kind: 'dev',
    owner: 'test',
    repo: 'owner',
    apiBase,
  });
  st = await upd2.check();
  assert(st.status === 'latest' && st.available === false, 'latest when equal versions');

  console.log('manual install (non-portable):');
  const manual = await upd2.installUpdate();
  assert(manual.manual === true && manual.url.endsWith('/For4erLauncher.exe'), 'manual mode returns url');

  console.log('full portable update flow:');
  const res = await upd.installUpdate();
  assert(res.started === true && res.manual === false, 'install started');
  await Promise.race([applyPromise, sleep(25000).then(() => Promise.reject(new Error('onApply timeout')))]);
  assert(true, 'onApply called');
  // скрипт подменяет файл уже после выхода приложения — подождём его завершения
  let newContent = '';
  for (let i = 0; i < 60; i++) {
    newContent = fs.readFileSync(targetExe, 'utf8');
    if (newContent.startsWith('NEW-UPDATER-BINARY-')) break;
    await sleep(250);
  }
  assert(newContent.startsWith('NEW-UPDATER-BINARY-'), 'target exe replaced with downloaded file');
  const dl = path.join(paths.cacheDir, 'updates', 'For4erLauncher-1.1.0.exe');
  assert(!fs.existsSync(dl), 'downloaded file moved from cache');
  const statuses = events.map((e) => e.status);
  assert(statuses.includes('downloading') && statuses.includes('ready') && statuses.includes('restarting'), 'state transitions emitted');
  const lastLogs = fs.readdirSync(path.join(paths.cacheDir, 'updates')).filter((f) => f.startsWith('update-'));
  assert(lastLogs.length >= 1, 'update log written');
  console.log('  log:', fs.readFileSync(path.join(paths.cacheDir, 'updates', lastLogs[0]), 'utf8').trim().split(/\r?\n/).slice(-3).join(' | '));

  // 3. Скрипт ждёт завершения процесса и только потом подменяет файл
  console.log('swap waits for pid:');
  const d2 = path.join(tmp, 'swap');
  fs.mkdirSync(d2, { recursive: true });
  const t2 = path.join(d2, 'app.exe');
  const s2 = path.join(d2, 'new.bin');
  fs.writeFileSync(t2, 'OLD2');
  fs.writeFileSync(s2, 'NEW2');
  const dummy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' });
  const t0 = Date.now();
  const swap = preparePortableSwap({ downloadedFile: s2, targetExe: t2, scriptDir: path.join(d2, 's'), waitPids: [dummy.pid], launchTarget: false });
  assert(swap.started === true, 'powershell spawned');
  let swapped = false;
  for (let i = 0; i < 80; i++) {
    if (fs.readFileSync(t2, 'utf8') === 'NEW2') {
      swapped = true;
      break;
    }
    await sleep(200);
  }
  const elapsed = Date.now() - t0;
  assert(swapped, 'file swapped');
  assert(elapsed >= 1400, `swap happened after waited process exit (${elapsed}ms)`);

  server.close();
  console.log('ALL UPDATER TESTS PASSED');
  process.exit(0);
})().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
