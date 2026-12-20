'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const { majorOfJavaVersion, fileExists, dirExists, readJsonSafe, writeJsonAtomic, formatBytes } = require('./util');

const ADOPTIUM_LTS = [8, 11, 17, 21, 25];

function adoptiumFeature(req) {
  const r = Number(req) || 8;
  for (const f of ADOPTIUM_LTS) if (f >= r) return f;
  for (let f = 26; f <= 40; f++) if (f >= r) return f;
  return r;
}

function parseJavaRelease(home) {
  const releaseFile = path.join(home, 'release');
  try {
    const text = fs.readFileSync(releaseFile, 'utf8');
    const m = text.match(/JAVA_VERSION="([^"]+)"/);
    if (m) {
      const version = m[1];
      const major = majorOfJavaVersion(version);
      if (major) return { major, version };
    }
  } catch {}
  return null;
}

function findJavaInHome(home) {
  if (!home) return null;
  const bin = path.join(home, 'bin');
  const java = path.join(bin, 'java.exe');
  const javaw = path.join(bin, 'javaw.exe');
  if (!fileExists(java) && !fileExists(javaw)) return null;
  return {
    home,
    java: fileExists(java) ? java : javaw,
    javaw: fileExists(javaw) ? javaw : java,
  };
}

function findJavaHomeRecursive(dir, depth = 3) {
  if (depth < 0) return null;
  const direct = findJavaInHome(dir);
  if (direct) return dir;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const found = findJavaHomeRecursive(path.join(dir, e.name), depth - 1);
    if (found) return found;
  }
  return null;
}

async function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

class JavaService {
  constructor(paths, http) {
    this.paths = paths;
    this.http = http;
    this._installed = null;
    this._installedAt = 0;
  }

  runtimeDir(feature) {
    return path.join(this.paths.runtimesDir, `temurin-${feature}`);
  }

  getDownloadedRuntime(feature) {
    const dir = this.runtimeDir(feature);
    const marker = readJsonSafe(path.join(dir, 'for4er-runtime.json'), null);
    if (!marker) return null;
    const java = path.join(dir, marker.java || '');
    const javaw = path.join(dir, marker.javaw || '');
    if (!fileExists(java)) return null;
    return {
      home: path.join(dir, marker.homeRel || '.'),
      java,
      javaw: fileExists(javaw) ? javaw : java,
      major: marker.major || feature,
      version: marker.version || String(feature),
      source: 'downloaded',
      feature,
    };
  }

  /** Ищет установленные в системе Java (и ранее скачанные лаунчером). */
  async detectInstalled(force = false) {
    if (!force && this._installed && Date.now() - this._installedAt < 60000) return this._installed;
    const homes = new Set();
    const addHome = (h) => {
      if (h) homes.add(path.resolve(h));
    };

    // Скачанные лаунчером
    try {
      for (const d of fs.readdirSync(this.paths.runtimesDir)) {
        const rt = this.getDownloadedRuntime(Number(d.replace('temurin-', '')));
        if (rt) homes.add(path.resolve(rt.home));
      }
    } catch {}

    if (process.env.JAVA_HOME) addHome(process.env.JAVA_HOME);

    const roots = [];
    const pf = process.env['ProgramFiles'];
    const pf86 = process.env['ProgramFiles(x86)'];
    const local = process.env['LOCALAPPDATA'];
    const user = os.homedir();
    if (pf) {
      for (const name of [
        'Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'Microsoft', 'Zulu', 'BellSoft',
        'Amazon Corretto', 'AdoptOpenJDK', 'Semeru', 'IBM', 'JetBrains', 'Android',
      ]) roots.push(path.join(pf, name));
    }
    if (pf86) roots.push(path.join(pf86, 'Java'), path.join(pf86, 'Eclipse Adoptium'));
    if (local) roots.push(path.join(local, 'Programs', 'Eclipse Adoptium'), path.join(local, 'Programs', 'Java'));
    roots.push(path.join(user, '.jdks'));

    // PATH
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (!dir || !/java|jdk|jre|adoptium|temurin|corretto|zulu/i.test(dir)) continue;
      const norm = dir.replace(/[\\/]+bin[\\/]*$/i, '');
      const found = findJavaInHome(norm);
      if (found) addHome(found.home);
    }

    for (const root of roots) {
      if (!dirExists(root)) continue;
      const direct = findJavaInHome(root);
      if (direct) {
        addHome(direct.home);
        continue;
      }
      let entries = [];
      try {
        entries = fs.readdirSync(root, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const sub = path.join(root, e.name);
        // на один уровень глубже (например, Microsoft/jdk-17.0.x+8)
        const f1 = findJavaInHome(sub);
        if (f1) {
          addHome(f1.home);
          continue;
        }
        try {
          for (const e2 of fs.readdirSync(sub, { withFileTypes: true })) {
            if (!e2.isDirectory()) continue;
            const f2 = findJavaInHome(path.join(sub, e2.name));
            if (f2) addHome(f2.home);
          }
        } catch {}
      }
    }

    const result = [];
    for (const home of homes) {
      const info = findJavaInHome(home);
      if (!info) continue;
      const rel = parseJavaRelease(home);
      const major = rel?.major || 0;
      if (!major) continue;
      result.push({
        home,
        java: info.java,
        javaw: info.javaw,
        major,
        version: rel.version,
        source: 'system',
      });
    }
    // убираем дубликаты по home
    const uniq = [...new Map(result.map((j) => [j.home.toLowerCase(), j])).values()];
    uniq.sort((a, b) => b.major - a.major);
    this._installed = uniq;
    this._installedAt = Date.now();
    return uniq;
  }

  /** Нормализует пользовательский путь к Java (папка или exe). */
  inspectCustomJava(customPath) {
    if (!customPath) return null;
    const p = path.resolve(customPath);
    let home = null;
    if (dirExists(p)) home = p;
    else if (fileExists(p) && /\.exe$/i.test(p)) home = path.dirname(path.dirname(p));
    if (!home) throw new Error(`Указанный путь к Java не найден: ${customPath}`);
    const info = findJavaInHome(home);
    if (!info) throw new Error(`В папке ${home} не найдены bin\\java.exe или bin\\javaw.exe`);
    const rel = parseJavaRelease(home);
    return {
      home,
      java: info.java,
      javaw: info.javaw,
      major: rel?.major || 0,
      version: rel?.version || 'неизвестно',
      source: 'custom',
    };
  }

  /** Скачивает и распаковывает Temurin JRE нужной версии. */
  async ensureRuntime(feature, report = () => {}) {
    const existing = this.getDownloadedRuntime(feature);
    if (existing) return existing;

    const dir = this.runtimeDir(feature);
    await fs.promises.mkdir(this.paths.jreCacheDir, { recursive: true });

    let link = null;
    let checksum = null;
    let size = 0;
    let version = String(feature);
    let originalName = `temurin-${feature}.zip`;

    report({ title: `Java ${feature}`, detail: 'Получение информации о сборке…', bytesDone: 0, bytesTotal: 0 });
    try {
      const assets = await this.http.fetchJson(
        `https://api.adoptium.net/v3/assets/latest/${feature}/hotspot?architecture=x64&image_type=jre&os=windows`,
        { timeout: 25000, retries: 2 }
      );
      const pkg = Array.isArray(assets) && assets[0]?.binary?.package;
      if (pkg && pkg.link) {
        link = pkg.link;
        checksum = pkg.checksum || null;
        size = pkg.size || 0;
        originalName = pkg.name || originalName;
        const m = String(originalName).match(/(?:jre|jdk)-([0-9][^_]*)/i);
        if (m) version = m[1];
      }
    } catch {
      // ниже используем прямой адрес
    }
    if (!link) {
      link = `https://api.adoptium.net/v3/binary/latest/${feature}/ga/windows/x64/jre/hotspot/normal/eclipse`;
    }

    const zipPath = path.join(this.paths.jreCacheDir, `temurin-${feature}.zip`);
    let zipOk = false;
    if (fileExists(zipPath)) {
      if (checksum) {
        try {
          zipOk = (await sha256File(zipPath)) === String(checksum).toLowerCase();
        } catch {
          zipOk = false;
        }
      } else if (size) {
        try {
          zipOk = fs.statSync(zipPath).size === size;
        } catch {}
      }
    }
    if (!zipOk) {
      report({
        title: `Java ${feature}`,
        detail: `Скачивание Java ${feature} (Temurin JRE)…`,
        bytesDone: 0,
        bytesTotal: size || 0,
      });
      let done = 0;
      await this.http.downloadFile(link, zipPath, {
        sha256: checksum || undefined,
        size: size || undefined,
        onProgress: (delta) => {
          done += delta;
          report({
            title: `Java ${feature}`,
            detail: `Скачивание Java ${feature} (Temurin JRE)…`,
            bytesDone: done,
            bytesTotal: size || 0,
          });
        },
      });
    }

    report({ title: `Java ${feature}`, detail: 'Распаковка Java…', bytesDone: 1, bytesTotal: 1 });
    const tmp = `${dir}.tmp-${Date.now()}`;
    await fs.promises.rm(tmp, { recursive: true, force: true });
    await fs.promises.mkdir(tmp, { recursive: true });
    try {
      const zip = new AdmZip(zipPath);
      zip.extractAllTo(tmp, true);
      const homeRel = findJavaHomeRecursive(tmp, 3);
      if (!homeRel) throw new Error('В архиве Java не найден bin\\java.exe');
      const rel = path.relative(tmp, homeRel) || '.';
      await fs.promises.rm(dir, { recursive: true, force: true });
      await fs.promises.rename(tmp, dir);
      const finalHome = path.join(dir, rel);
      const info = findJavaInHome(finalHome);
      const marker = {
        homeRel: rel,
        java: path.relative(dir, info.java),
        javaw: path.relative(dir, info.javaw),
        major: feature,
        version,
        installedAt: Date.now(),
      };
      writeJsonAtomic(path.join(dir, 'for4er-runtime.json'), marker);
      this._installed = null;
      return {
        home: finalHome,
        java: info.java,
        javaw: info.javaw,
        major: feature,
        version,
        source: 'downloaded',
        feature,
      };
    } catch (e) {
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
      throw new Error(`Не удалось установить Java ${feature}: ${e.message}`);
    }
  }

  /**
   * Подбирает Java для запуска игры.
   * requiredMajor — из version.json (javaVersion.majorVersion), по умолчанию 8.
   */
  async resolveJava(requiredMajor, { customPath, report } = {}) {
    if (customPath) return this.inspectCustomJava(customPath);
    const req = Number(requiredMajor) || 8;
    const feature = adoptiumFeature(req);

    const downloaded = this.getDownloadedRuntime(feature);
    if (downloaded) return downloaded;

    const installed = await this.detectInstalled();
    const exact = installed.find((j) => j.major === feature);
    if (exact) return { ...exact, feature };
    // Java 21 обратно совместима с Java 17 (Minecraft 1.17–1.20.4)
    if (feature === 17) {
      const j21 = installed.find((j) => j.major === 21);
      if (j21) return { ...j21, feature };
    }
    return this.ensureRuntime(feature, report || (() => {}));
  }
}

/** Запускает java -jar installer ... и стримит строки вывода в onLine. */
function runJavaInstaller(javaExe, args, { cwd, onLine, timeoutMs = 20 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(javaExe, ['-Djava.net.preferIPv4Stack=true', ...args], {
      cwd,
      windowsHide: true,
      // дочерние JVM процессоров установщика тоже должны использовать IPv4
      env: { ...process.env, JAVA_TOOL_OPTIONS: '-Djava.net.preferIPv4Stack=true' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    let finished = false;
    let timer = setTimeout(() => {
      if (finished) return;
      try {
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      } catch {}
      finish(new Error('Установщик загрузчика не завершился за отведённое время'));
    }, timeoutMs);

    const handle = (buf) => {
      const text = buf.toString('utf8');
      tail = (tail + text).slice(-8000);
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (t && onLine) onLine(t);
      }
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    child.on('error', (e) => finish(new Error(`Не удалось запустить Java: ${e.message}`)));
    child.on('close', (code) => {
      if (finished) return;
      if (code === 0) {
        finished = true;
        clearTimeout(timer);
        resolve({ code, tail });
      } else {
        finish(new Error(`Установщик завершился с ошибкой (код ${code})`));
      }
    });

    function finish(err) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      err.tail = tail.split(/\r?\n/).filter(Boolean).slice(-12).join('\n');
      reject(err);
    }
  });
}

module.exports = { JavaService, adoptiumFeature, parseJavaRelease, findJavaInHome, runJavaInstaller, formatBytes };
