'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const { fileExists, fileSize } = require('./util');
const {
  GITHUB_OWNER,
  GITHUB_REPO,
  PORTABLE_ASSET_NAME,
  UPDATE_MANIFEST_ASSET,
} = require('../update-config');

/** Сравнение версий вида 1.2.3 / v1.2.3 / 1.2.3-beta.1 */
function parseVersion(v) {
  const s = String(v || '').trim().replace(/^v/i, '');
  const dash = s.indexOf('-');
  const core = dash >= 0 ? s.slice(0, dash) : s;
  const pre = dash >= 0 ? s.slice(dash + 1) : '';
  const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
  while (nums.length < 3) nums.push(0);
  return { nums, pre };
}

function isNewerVersion(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  const len = Math.max(a.nums.length, b.nums.length);
  for (let i = 0; i < len; i++) {
    const x = a.nums[i] || 0;
    const y = b.nums[i] || 0;
    if (x !== y) return x > y;
  }
  if (a.pre === b.pre) return false;
  if (!a.pre) return true; // стабильный релиз новее пре-релиза
  if (!b.pre) return false;
  return a.pre > b.pre;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(filePath);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

const PS_UPDATE_SCRIPT = `param(
  [string]$WaitPids = "",
  [string]$Source,
  [string]$Target,
  [string]$LogFile,
  [string]$Launch = "1"
)
$ErrorActionPreference = "Continue"
function Write-Log([string]$msg) {
  try { Add-Content -LiteralPath $LogFile -Value ("[{0}] {1}" -f (Get-Date -Format o), $msg) -Encoding UTF8 } catch {}
}
Write-Log "update started: wait pids=$WaitPids target=$Target"
foreach ($idText in ($WaitPids -split ",")) {
  $procId = 0
  if ([int]::TryParse($idText.Trim(), [ref]$procId)) {
    try { Wait-Process -Id $procId -Timeout 30 -ErrorAction SilentlyContinue } catch {}
  }
}
Start-Sleep -Milliseconds 900
$done = $false
for ($i = 0; $i -lt 80; $i++) {
  if (-not (Test-Path -LiteralPath $Source)) { break }
  try {
    Copy-Item -LiteralPath $Source -Destination $Target -Force -ErrorAction Stop
    $srcLen = (Get-Item -LiteralPath $Source).Length
    $dstLen = (Get-Item -LiteralPath $Target).Length
    if ($dstLen -ne $srcLen) { throw "size mismatch $dstLen != $srcLen" }
    Remove-Item -LiteralPath $Source -Force -ErrorAction SilentlyContinue
    Write-Log "file replaced on attempt $i"
    $done = $true
    break
  } catch {
    Write-Log ("replace attempt {0} failed: {1}" -f $i, $_.Exception.Message)
    Start-Sleep -Milliseconds 500
  }
}
if (-not $done) {
  Write-Log "ERROR: could not replace target file"
  exit 1
}
if ($Launch -eq "1") {
  try { Start-Process -FilePath $Target; Write-Log "new version launched" } catch { Write-Log ("ERROR: launch failed: " + $_.Exception.Message) }
}
Start-Sleep -Milliseconds 300
try { Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue } catch {}
`;

/**
 * Готовит и запускает PowerShell-скрипт, который после выхода лаунчера
 * заменит старый exe на скачанный и перезапустит его.
 */
function preparePortableSwap({
  downloadedFile,
  targetExe,
  scriptDir,
  waitPids = [],
  launchTarget = true,
  logName = `update-${Date.now()}.log`,
}) {
  fs.mkdirSync(scriptDir, { recursive: true });
  const scriptPath = path.join(scriptDir, 'apply-update.ps1');
  const logPath = path.join(scriptDir, logName);
  fs.writeFileSync(scriptPath, PS_UPDATE_SCRIPT, 'utf8');
  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-File',
    scriptPath,
    '-WaitPids',
    waitPids && waitPids.length ? waitPids.map(String).join(',') : '0',
    '-Source',
    downloadedFile,
    '-Target',
    targetExe,
    '-LogFile',
    logPath,
    '-Launch',
    launchTarget ? '1' : '0',
  ];
  if (process.platform === 'win32') {
    // PowerShell нужно запустить так, чтобы он пережил выход лаунчера (и не был убит песочницей/Job Object).
    // 1) Win32_Process.Create через WMI — процесс создаётся службой WMI вне дерева лаунчера и без окна.
    const innerCmd = ['powershell.exe', ...args]
      .map((a) => `"${String(a).replace(/"/g, '')}"`)
      .join(' ');
    const psHelper = [
      `$cmd = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(innerCmd, 'utf8').toString('base64')}'))`,
      `$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}`,
      `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$cmd; ProcessStartupInformation=$startup}`,
      `if ($r.ReturnValue -ne 0) { Write-Output ("WMI_FAIL " + $r.ReturnValue); exit 1 }`,
      `Write-Output ("WMI_OK " + $r.ProcessId)`,
    ].join('; ');
    try {
      const helper = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(psHelper, 'utf16le').toString('base64')],
        { timeout: 10000, windowsHide: true, encoding: 'utf8' }
      );
      if (helper.status === 0) return { started: true, scriptPath, logPath, via: 'wmi' };
    } catch {}

    // 2) Резерв: cmd start /b (отсоединённый запуск)
    try {
      const line = `start "" /b ${innerCmd}`;
      const c = spawn('cmd.exe', ['/d', '/s', '/c', `"${line}"`], {
        windowsHide: true,
        stdio: 'ignore',
        windowsVerbatimArguments: true,
      });
      c.on('error', () => {});
      c.unref();
      return { started: true, scriptPath, logPath, via: 'cmd-start' };
    } catch {}

    // 3) Последний резерв: обычный дочерний процесс
    const child = spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return { started: true, scriptPath, logPath, via: 'direct' };
  }
  // Для тестов/не-Windows: возвращаем параметры, ничего не запуская
  return { started: false, scriptPath, logPath, args };
}

class UpdateService {
  constructor({
    currentVersion,
    paths,
    http,
    kind = 'dev',
    portableExePath = '',
    owner = GITHUB_OWNER,
    repo = GITHUB_REPO,
    apiBase = 'https://api.github.com',
    emit = () => {},
    onApply = () => {},
    waitPids = [],
  }) {
    this.currentVersion = String(currentVersion || '0.0.0');
    this.paths = paths;
    this.http = http;
    this.kind = kind;
    this.portableExePath = portableExePath || '';
    this.owner = owner;
    this.repo = repo;
    this.apiBase = String(apiBase || 'https://api.github.com').replace(/\/+$/, '');
    this.emit = emit;
    this.onApply = onApply;
    this.waitPids = waitPids;
    this._checking = false;
    this._installing = false;
    this._info = null;
    this._lastCheckAt = 0;
    this.state = {
      status: 'idle', // idle | checking | available | latest | downloading | ready | restarting | error
      currentVersion: this.currentVersion,
      kind: this.kind,
      canSelfUpdate: this.kind === 'portable',
      available: false,
      version: null,
      notes: '',
      publishedAt: '',
      releaseUrl: this.releasePageUrl(),
      assetUrl: '',
      error: '',
      progress: null,
      checkedAt: 0,
    };
  }

  releasePageUrl() {
    return `https://github.com/${this.owner}/${this.repo}/releases/latest`;
  }

  getState() {
    return { ...this.state, progress: this.state.progress ? { ...this.state.progress } : null };
  }

  _setState(patch) {
    this.state = { ...this.state, ...patch };
    try {
      this.emit(this.getState());
    } catch {}
  }

  /** Получает информацию о последнем релизе с GitHub (API, при сбое — update.json из релиза). */
  async fetchLatestRelease() {
    const ua = `For4erLauncher/${this.currentVersion}`;
    const apiUrl = `${this.apiBase}/repos/${this.owner}/${this.repo}/releases/latest`;
    let release = null;
    let apiError = null;
    try {
      release = await this.http.fetchJson(apiUrl, {
        headers: { 'User-Agent': ua, Accept: 'application/vnd.github+json' },
        timeout: 20000,
        retries: 1,
      });
    } catch (e) {
      apiError = e;
    }
    if (release && release.tag_name) {
      const assets = Array.isArray(release.assets) ? release.assets : [];
      const asset =
        assets.find((a) => a.name === PORTABLE_ASSET_NAME) ||
        assets.find((a) => /^For4erLauncher.*\.exe$/i.test(String(a.name || ''))) ||
        null;
      let sha256 = asset && asset.digest ? String(asset.digest).replace(/^sha256:/i, '') : '';
      let size = asset ? Number(asset.size) || 0 : 0;
      let url = asset ? asset.browser_download_url : '';
      if (asset && !sha256) {
        const manAsset = assets.find((a) => a.name === UPDATE_MANIFEST_ASSET);
        if (manAsset && manAsset.browser_download_url) {
          try {
            const man = await this.http.fetchJson(manAsset.browser_download_url, {
              headers: { 'User-Agent': ua },
              timeout: 15000,
              retries: 1,
            });
            const p = man && man.assets && man.assets.portable;
            if (p && p.sha256) sha256 = String(p.sha256);
            if (p && !size && p.size) size = Number(p.size) || 0;
            if (p && !url && p.url) url = p.url;
          } catch {}
        }
      }
      return {
        version: String(release.tag_name).replace(/^v/i, ''),
        tag: String(release.tag_name),
        notes: release.body || '',
        publishedAt: release.published_at || '',
        releaseUrl: release.html_url || this.releasePageUrl(),
        asset: asset ? { name: asset.name, url, size, sha256 } : null,
      };
    }

    // Резервный вариант — статический манифест update.json в последнем релизе
    const manifestUrl = `https://github.com/${this.owner}/${this.repo}/releases/latest/download/${UPDATE_MANIFEST_ASSET}`;
    try {
      const man = await this.http.fetchJson(manifestUrl, {
        headers: { 'User-Agent': ua, Accept: 'application/json' },
        timeout: 20000,
        retries: 1,
      });
      const p = man && man.assets && man.assets.portable;
      if (!man || !man.version || !p || !p.url) throw new Error('пустой манифест обновления');
      const tag = man.tag || `v${man.version}`;
      return {
        version: String(man.version),
        tag,
        notes: man.notes || '',
        publishedAt: man.publishedAt || '',
        releaseUrl: `https://github.com/${this.owner}/${this.repo}/releases/tag/${tag}`,
        asset: {
          name: p.name || PORTABLE_ASSET_NAME,
          url: p.url,
          size: Number(p.size) || 0,
          sha256: p.sha256 || '',
        },
      };
    } catch (e2) {
      if (apiError && (apiError.status === 404 || e2.status === 404)) {
        throw new Error('Релизы на GitHub ещё не опубликованы');
      }
      throw new Error(`Не удалось проверить обновления: ${apiError ? apiError.message : e2.message}`);
    }
  }

  async check({ silent = false } = {}) {
    if (this._checking) return this.getState();
    this._checking = true;
    if (!silent && this.state.status !== 'available') this._setState({ status: 'checking', error: '' });
    try {
      const rel = await this.fetchLatestRelease();
      this._info = rel;
      this._lastCheckAt = Date.now();
      const available = Boolean(rel.version && isNewerVersion(rel.version, this.currentVersion));
      const base = {
        available,
        version: rel.version,
        notes: rel.notes,
        publishedAt: rel.publishedAt,
        releaseUrl: rel.releaseUrl,
        assetUrl: (rel.asset && rel.asset.url) || '',
        checkedAt: Date.now(),
        error: '',
        progress: null,
      };
      if (available) this._setState({ ...base, status: 'available' });
      else this._setState({ ...base, status: 'latest' });
    } catch (e) {
      this._lastCheckAt = Date.now();
      // не сбрасываем уже найденное обновление из-за сетевой ошибки
      if (this.state.available) this._setState({ status: 'available', checkedAt: Date.now() });
      else this._setState({ status: 'error', error: e.message, checkedAt: Date.now() });
    } finally {
      this._checking = false;
    }
    return this.getState();
  }

  /** Скачивает файл обновления в кэш и проверяет SHA-256. Возвращает путь к exe. */
  async downloadUpdate(onProgress) {
    const info = this._info || {
      version: this.state.version,
      asset: this.state.assetUrl ? { url: this.state.assetUrl, size: 0, sha256: '' } : null,
    };
    const asset = (info && info.asset) || null;
    if (!asset || !asset.url) throw new Error('В последнем релизе нет файла обновления');
    const dir = path.join(this.paths.cacheDir, 'updates');
    await fs.promises.mkdir(dir, { recursive: true });
    const version = (info && info.version) || this.state.version || 'latest';
    const dest = path.join(dir, `For4erLauncher-${String(version).replace(/[^\w.\-]/g, '_')}.exe`);

    if (fileExists(dest) && (!asset.size || fileSize(dest) === asset.size)) {
      if (!asset.sha256) return dest;
      try {
        if ((await sha256File(dest)) === String(asset.sha256).toLowerCase()) return dest;
      } catch {}
    }

    let done = 0;
    await this.http.downloadFile(asset.url, dest, {
      sha256: asset.sha256 || undefined,
      size: asset.size || undefined,
      timeout: 60000,
      retries: 4,
      onProgress: (delta) => {
        done += delta;
        if (onProgress) onProgress(Math.max(0, done), asset.size || 0);
      },
    });

    // чистим старые скачанные обновления
    try {
      for (const f of fs.readdirSync(dir)) {
        const p = path.join(dir, f);
        if (/^For4erLauncher-.*\.exe(\.part)?$/i.test(f) && p !== dest) fs.rmSync(p, { force: true });
      }
    } catch {}
    return dest;
  }

  _assertWritableDir() {
    const dir = path.dirname(this.portableExePath);
    const probe = path.join(dir, `.for4er-write-test-${process.pid}-${Date.now()}.tmp`);
    try {
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
    } catch (e) {
      throw new Error(
        `Нет прав на запись в папку с лаунчером (${dir}). Скачайте обновление вручную со страницы релизов.`
      );
    }
  }

  /**
   * Запускает установку обновления в фоне.
   * Для портативной сборки: скачивание → подмена exe → перезапуск.
   * Для остальных сборок возвращает {manual:true, url} — ссылку для скачивания вручную.
   */
  async installUpdate() {
    if (this._installing) return { started: false, manual: false };
    if (this.kind !== 'portable' || !this.portableExePath) {
      return {
        started: false,
        manual: true,
        url: this.state.assetUrl || this.state.releaseUrl || this.releasePageUrl(),
      };
    }
    if (!this._info && !this.state.available) throw new Error('Обновление не найдено — сначала проверьте обновления');
    this._installing = true;
    this._setState({ status: 'downloading', error: '', progress: { done: 0, total: (this._info && this._info.asset && this._info.asset.size) || 0, percent: 0 } });

    (async () => {
      try {
        const file = await this.downloadUpdate((done, total) => {
          const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
          this._setState({ status: 'downloading', progress: { done, total, percent } });
        });
        this._assertWritableDir();
        this._setState({ status: 'ready', progress: { done: 1, total: 1, percent: 100 } });
        await new Promise((r) => setTimeout(r, 350));
        const swap = preparePortableSwap({
          downloadedFile: file,
          targetExe: this.portableExePath,
          scriptDir: path.dirname(file),
          waitPids: this.waitPids,
          launchTarget: true,
          logName: `update-${Date.now()}.log`,
        });
        this._setState({ status: 'restarting', logPath: swap.logPath });
        this.onApply();
      } catch (e) {
        this._installing = false;
        this._setState({ status: 'error', error: e.message, progress: null });
      }
    })();

    return { started: true, manual: false };
  }
}

module.exports = {
  UpdateService,
  isNewerVersion,
  parseVersion,
  sha256File,
  preparePortableSwap,
  PS_UPDATE_SCRIPT,
};
