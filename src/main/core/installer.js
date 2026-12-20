'use strict';

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const {
  fileExists,
  fileSize,
  dirExists,
  readJsonSafe,
  writeJsonAtomic,
  slugify,
  formatBytes,
  safeFileName,
  mavenRelPath,
  mavenUrl,
} = require('./util');
const { buildLibraryPlan, allEntries, missingEntries, mergeVersion } = require('./resolve');
const { ByteProgress } = require('./http');
const { runJavaInstaller } = require('./java');

const APP_TITLE = 'For4er Launcher';

class Installer {
  constructor({ paths, http, versions, loaders, java, getSettings }) {
    this.paths = paths;
    this.http = http;
    this.versions = versions;
    this.loaders = loaders;
    this.java = java;
    this.getSettings = getSettings || (() => ({}));
    this._createChain = Promise.resolve();
  }

  // ---------------------------------------------------------------- download

  async _downloadEntries(entries, { title, detail, concurrency = 16, report, minBytesForProgress = true }) {
    if (!entries.length) return;
    const totalCount = entries.length;
    let doneCount = 0;
    const totalBytes = entries.reduce((s, e) => s + (Number(e.size) || 0), 0);
    let doneBytes = 0;
    let lastEmit = 0;
    const emit = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < 140) return;
      lastEmit = now;
      report({
        title,
        detail: `${detail} (${doneCount}/${totalCount})`,
        bytesDone: totalBytes > 0 ? Math.min(doneBytes, totalBytes) : 0,
        bytesTotal: totalBytes,
        current: doneCount,
        total: totalCount,
      });
    };
    emit(true);
    await this.http.pool(entries, concurrency, async (e) => {
      const dest = e.absPath || e.dest;
      if (!e.url) throw new Error(`Не указан адрес для загрузки: ${e.relPath || dest}`);
      await this.http.downloadFile(e.url, dest, {
        sha1: e.sha1 || undefined,
        size: e.size || undefined,
        onProgress: (delta) => {
          doneBytes += delta;
          emit(false);
        },
        retries: 4,
      });
      doneCount++;
      emit(false);
    });
    emit(true);
    report({ title, detail: `${detail} — готово`, bytesDone: totalBytes, bytesTotal: totalBytes, current: totalCount, total: totalCount });
  }

  _ensureLauncherProfiles() {
    if (!fileExists(this.paths.launcherProfilesFile)) {
      writeJsonAtomic(this.paths.launcherProfilesFile, { profiles: {}, settings: {}, version: 3 });
    }
  }

  // ----------------------------------------------------------------- vanilla

  /** Скачивает клиент, библиотеки и ресурсы ванильной версии Minecraft (идемпотентно). */
  async ensureVanillaBase(mcVersion, report = () => {}) {
    const paths = this.paths;
    await paths.ensureBaseDirs();
    this._ensureLauncherProfiles();
    const title = `Minecraft ${mcVersion}`;
    report({ title, detail: 'Получение описания версии…' });
    const meta = await this.versions.getVersionMeta(mcVersion);

    // 1. Клиентский jar
    const client = meta.downloads && meta.downloads.client;
    const jarPath = paths.vanillaJarFile(mcVersion);
    if (client && client.url) {
      const ok = fileExists(jarPath) && (!client.size || fileSize(jarPath) === client.size);
      if (!ok) {
        await this._downloadEntries(
          [{ absPath: jarPath, url: client.url, sha1: client.sha1, size: client.size, relPath: `${mcVersion}.jar` }],
          { title, detail: 'Скачивание клиента Minecraft', concurrency: 1, report }
        );
      }
    } else if (!fileExists(jarPath)) {
      throw new Error(`В описании версии ${mcVersion} отсутствует ссылка на клиент`);
    }

    // 2. Библиотеки
    const plan = buildLibraryPlan(meta, paths);
    const missingLibs = missingEntries(allEntries(plan));
    if (missingLibs.length) {
      await this._downloadEntries(missingLibs, {
        title,
        detail: 'Скачивание библиотек',
        concurrency: 16,
        report,
      });
    }

    // 3. Ресурсы (assets)
    const ai = meta.assetIndex;
    if (ai && ai.url) {
      const indexFile = paths.assetIndexFile(ai.id);
      let index = readJsonSafe(indexFile, null);
      if (!index || !index.objects) {
        report({ title, detail: 'Загрузка списка ресурсов…' });
        const text = await this.http.fetchText(ai.url, { timeout: 40000, retries: 3 });
        index = JSON.parse(text);
        writeJsonAtomic(indexFile, index, false);
      }
      if (index && index.objects) {
        const uniq = new Map();
        for (const obj of Object.values(index.objects)) {
          if (obj && obj.hash) uniq.set(obj.hash, Number(obj.size) || 0);
        }
        const missingAssets = [];
        for (const [hash, size] of uniq) {
          const dest = paths.assetObjectFile(hash);
          if (fileExists(dest) && (!size || fileSize(dest) === size)) continue;
          missingAssets.push({
            absPath: dest,
            relPath: `assets/${hash.slice(0, 2)}/${hash}`,
            url: `https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`,
            sha1: hash,
            size,
          });
        }
        if (missingAssets.length) {
          await this._downloadEntries(missingAssets, {
            title,
            detail: 'Скачивание ресурсов (звуки, текстуры, язык)',
            concurrency: 24,
            report,
          });
        }
      }
    }
    return meta;
  }

  /** Докачивает библиотеки из произвольного (в т.ч. объединённого) version.json. */
  async ensureMergedLibraries(merged, report = () => {}, title = 'Подготовка библиотек') {
    const plan = buildLibraryPlan(merged, this.paths);
    const missing = missingEntries(allEntries(plan));
    if (missing.length) {
      await this._downloadEntries(missing, {
        title,
        detail: 'Скачивание библиотек',
        concurrency: 16,
        report,
      });
    }
  }

  // --------------------------------------------------------------- instances

  listInstances() {
    const out = [];
    if (!dirExists(this.paths.instancesDir)) return out;
    for (const name of fs.readdirSync(this.paths.instancesDir)) {
      const meta = readJsonSafe(this.paths.instanceFile(name), null);
      if (!meta || !meta.id) continue;
      // проверяем, что version.json на месте
      if (!fileExists(this.paths.instanceVersionFile(name))) continue;
      out.push({
        id: meta.id,
        name: meta.name || meta.id,
        mcVersion: meta.mcVersion,
        loader: meta.loader || null,
        createdAt: meta.createdAt || 0,
      });
    }
    out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return out;
  }

  _uniqueInstanceId(name) {
    const base = slugify(name);
    let id = base;
    let n = 2;
    while (dirExists(this.paths.instanceDir(id))) {
      id = `${base}-${n++}`;
    }
    return id;
  }

  deleteInstance(id) {
    if (!id || /[\\/]/.test(id) || id === '.' || id === '..') throw new Error('Некорректный id версии');
    const dir = this.paths.instanceDir(id);
    if (!dirExists(dir)) return;
    fs.rmSync(dir, { recursive: true, force: true });
  }

  /**
   * Создаёт версию: ванильную или с загрузчиком (Fabric/Quilt/Forge/NeoForge).
   * Возвращает запись инстанса. Создания сериализуются.
   */
  async createInstance(opts, report = () => {}) {
    const run = () => this._createInstanceReal(opts, report);
    const p = this._createChain.then(run, run);
    this._createChain = p.catch(() => {});
    return p;
  }

  async _createInstanceReal({ name, mcVersion, loaderType = 'vanilla', loaderVersion = '' }, report = () => {}) {
    const paths = this.paths;
    name = String(name || '').trim();
    if (!name) throw new Error('Укажите название версии');
    if (name.length > 48) throw new Error('Название версии слишком длинное (максимум 48 символов)');
    if (/[\\/:*?"<>|\x00-\x1f]/.test(name)) throw new Error('Название содержит недопустимые символы');
    if (!mcVersion) throw new Error('Не выбрана версия Minecraft');
    const allowedLoaders = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
    if (!allowedLoaders.includes(loaderType)) throw new Error('Неизвестный загрузчик модов');
    if (loaderType !== 'vanilla' && !loaderVersion) throw new Error('Не выбрана версия загрузчика');

    await paths.ensureBaseDirs();
    const id = this._uniqueInstanceId(name);
    const dir = paths.instanceDir(id);
    const title = `Создание версии «${name}»`;
    await fs.promises.mkdir(dir, { recursive: true });
    try {
      report({ title, detail: 'Подготовка…' });
      await this.ensureVanillaBase(mcVersion, report);
      const baseMeta = await this.versions.getVersionMeta(mcVersion);
      let versionJson;
      let loaderInfo = null;

      if (loaderType === 'vanilla') {
        versionJson = { ...baseMeta, id: mcVersion };
      } else if (loaderType === 'fabric' || loaderType === 'quilt') {
        report({ title, detail: `Получение профиля ${loaderType === 'fabric' ? 'Fabric' : 'Quilt'}…` });
        const profile = await this.loaders.getLoaderProfile(loaderType, mcVersion, loaderVersion);
        versionJson = profile;
        const merged = mergeVersion(profile, baseMeta);
        await this.ensureMergedLibraries(merged, report, title);
        loaderInfo = { type: loaderType, version: loaderVersion };
      } else {
        const result = await this._installForgeLike({
          title,
          mcVersion,
          loaderType,
          loaderVersion,
          baseMeta,
          report,
          instanceDir: dir,
        });
        versionJson = result.versionJson;
        loaderInfo = { type: loaderType, version: loaderVersion };
      }

      if (loaderType !== 'forge' && loaderType !== 'neoforge') {
        writeJsonAtomic(paths.instanceVersionFile(id), versionJson, false);
      }
      const meta = {
        id,
        name,
        mcVersion,
        loader: loaderInfo,
        createdAt: Date.now(),
        format: 1,
      };
      writeJsonAtomic(paths.instanceFile(id), meta);
      report({ title, detail: 'Готово' });
      return {
        id: meta.id,
        name: meta.name,
        mcVersion: meta.mcVersion,
        loader: meta.loader,
        createdAt: meta.createdAt,
      };
    } catch (e) {
      // откатываем недоделанную версию
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
      throw e;
    }
  }

  // ------------------------------------------------------------ forge / neo

  _readInstallProfile(installerJar) {
    try {
      const zip = new AdmZip(installerJar);
      const entry = zip.getEntry('install_profile.json');
      if (!entry) return null;
      return JSON.parse(entry.getData().toString('utf8'));
    } catch {
      return null;
    }
  }

  /**
   * Некоторые библиотеки установщика Forge лежат на libraries.minecraft.net, который
   * бывает очень медленным, а таймаут установщика маленьким. Скачиваем такие файлы сами
   * (с повторами) заранее — установщик увидит готовые файлы и проверит их контрольные суммы.
   */
  async _prefetchForgeLibraries(installerPath, profile, report, title) {
    const entries = new Map();
    const add = (e) => {
      if (!e || !e.relPath || !e.url || !/^https?:\/\//.test(e.url)) return;
      if ((e.url.startsWith('http://'))) e.url = e.url.replace(/^http:/, 'https:');
      if (!entries.has(e.relPath)) entries.set(e.relPath, e);
    };
    const addLibraries = (libs) => {
      for (const lib of libs || []) {
        const dl = lib.downloads || {};
        if (dl.artifact && dl.artifact.path && dl.artifact.url) {
          add({ relPath: dl.artifact.path, url: dl.artifact.url, sha1: dl.artifact.sha1, size: dl.artifact.size });
        } else if (lib.name) {
          try {
            const base = lib.url || 'https://maven.minecraftforge.net/';
            add({ relPath: mavenRelPath(lib.name), url: mavenUrl(base, lib.name) });
          } catch {}
        }
        for (const c of Object.values(dl.classifiers || {})) {
          if (c && c.path && c.url) add({ relPath: c.path, url: c.url, sha1: c.sha1, size: c.size });
        }
      }
    };
    addLibraries(profile && profile.libraries);
    addLibraries(profile && profile.versionInfo && profile.versionInfo.libraries);

    // данные установщика в виде maven-координат [group:artifact:version[:classifier][@ext]]
    const addCoord = (raw, optional = true) => {
      const val = typeof raw === 'string' ? raw.trim() : '';
      const m = /^\[([^\]]+)\]$/.exec(val);
      if (!m) return;
      const coords = m[1].trim();
      // координаты net.minecraft:client/server/... генерируются установщиком локально
      if (/^net\.minecraft:/i.test(coords)) return;
      try {
        add({
          relPath: mavenRelPath(coords),
          url: mavenUrl('https://maven.minecraftforge.net/', coords),
          optional,
        });
      } catch {}
    };
    for (const val of Object.values((profile && profile.data) || {})) {
      if (val && typeof val === 'object') {
        if (val.client) addCoord(val.client, true);
      } else if (typeof val === 'string') {
        addCoord(val, true);
      }
    }

    const missing = [];
    for (const e of entries.values()) {
      const absPath = this.paths.libraryPath(e.relPath);
      if (fileExists(absPath) && (!e.size || fileSize(absPath) === e.size)) continue;
      missing.push({ ...e, absPath });
    }
    if (!missing.length) return;

    const required = missing.filter((e) => !e.optional);
    const optional = missing.filter((e) => e.optional);
    if (required.length) {
      await this._downloadEntries(required, {
        title,
        detail: 'Подготовка библиотек установщика',
        concurrency: 12,
        report,
      });
    }
    if (optional.length) {
      report({ title, detail: 'Подготовка данных установщика…', bytesDone: 0, bytesTotal: 0, current: 0, total: optional.length });
      let done = 0;
      await this.http.pool(optional, 6, async (e) => {
        try {
          await this.http.downloadFile(e.url, e.absPath, {
            sha1: e.sha1 || undefined,
            size: e.size || undefined,
            retries: 2,
            timeout: 60000,
          });
        } catch (err) {
          report({ log: `Необязательный файл не скачан заранее: ${e.relPath}` });
        }
        done++;
        report({ title, detail: 'Подготовка данных установщика…', current: done, total: optional.length });
      });
    }
  }

  async _installForgeLike({ title, mcVersion, loaderType, loaderVersion, baseMeta, report, instanceDir }) {
    const paths = this.paths;
    const label = loaderType === 'forge' ? 'Forge' : 'NeoForge';
    const info = this.loaders.getInstallerInfo(loaderType, mcVersion, loaderVersion);
    const installerPath = path.join(paths.installersDir, safeFileName(info.fileName));

    if (!fileExists(installerPath) || fileSize(installerPath) < 10000) {
      await this._downloadEntries(
        [{ absPath: installerPath, relPath: info.fileName, url: info.url, size: 0 }],
        { title, detail: `Скачивание установщика ${label}`, concurrency: 1, report }
      );
    }

    // Java для установщика
    report({ title, detail: `Подготовка Java для установщика ${label}…` });
    const settings = this.getSettings() || {};
    const requiredJava = baseMeta.javaVersion && baseMeta.javaVersion.majorVersion ? baseMeta.javaVersion.majorVersion : 8;
    const java = await this.java.resolveJava(requiredJava, {
      customPath: settings.javaPath || '',
      report: (p) => report({ title, ...p }),
    });

    const versionBefore = new Set(dirExists(paths.versionsDir) ? fs.readdirSync(paths.versionsDir) : []);
    const profile = this._readInstallProfile(installerPath);

    try {
      await this._prefetchForgeLibraries(installerPath, profile, report, title);
    } catch (e) {
      report({ log: `Не удалось заранее скачать часть библиотек: ${e.message}` });
    }

    report({ title, detail: `Установка ${label} (это может занять несколько минут)…` });
    let installedOk = false;
    let installErr = null;
    try {
      await runJavaInstaller(java.java, ['-jar', installerPath, '--installClient', paths.mcDir], {
        cwd: paths.mcDir,
        onLine: (line) => {
          report({ title, detail: line.length > 130 ? `${line.slice(0, 127)}…` : line, log: line });
        },
      });
      installedOk = true;
    } catch (e) {
      installErr = e;
    }
    if (!installedOk) {
      const tail = (installErr.tail || '').split('\n').filter(Boolean).slice(-6).join('\n');
      throw new Error(
        `Установка ${label} не удалась: ${installErr.message}${tail ? `\n${tail}` : ''}`
      );
    }

    // Ищем установленную версию
    let resultId = profile?.version || profile?.versionInfo?.id || null;
    const candidate = (rid) => rid && fileExists(path.join(paths.versionsDir, rid, `${rid}.json`));
    if (!candidate(resultId)) {
      const after = fs.readdirSync(paths.versionsDir).filter((d) => !versionBefore.has(d));
      resultId = null;
      for (const d of after) {
        if (fileExists(path.join(paths.versionsDir, d, `${d}.json`))) {
          resultId = d;
          break;
        }
      }
    }
    if (!candidate(resultId)) {
      throw new Error(`Установщик ${label} завершился, но файл версии не найден`);
    }

    const srcJson = path.join(paths.versionsDir, resultId, `${resultId}.json`);
    const target = instanceDir;
    if (!target) throw new Error('Внутренняя ошибка: не указана папка версии');
    const versionJsonText = fs.readFileSync(srcJson, 'utf8');
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, 'version.json'), versionJsonText, 'utf8');
    const srcJar = path.join(paths.versionsDir, resultId, `${resultId}.jar`);
    const versionJson = JSON.parse(versionJsonText);
    // Для версий с inheritsFrom jar базового клиента подставляется при запуске под именем <id>.jar.
    // Собственный jar установщика нужен только для автономных (без inheritsFrom) версий.
    if (!versionJson.inheritsFrom && fileExists(srcJar)) {
      fs.copyFileSync(srcJar, path.join(target, 'client.jar'));
    }
    const merged = versionJson.inheritsFrom ? mergeVersion(versionJson, baseMeta) : versionJson;
    await this.ensureMergedLibraries(merged, report, title);
    return { versionJson, resultId };
  }
}

module.exports = { Installer, APP_TITLE };
