'use strict';

const fs = require('fs');
const path = require('path');
const {
  rulesAllow,
  PLATFORM_ENV,
  parseMavenName,
  mavenRelPath,
  mavenUrl,
  fileExists,
  fileSize,
} = require('./util');

const DEFAULT_LIB_URL = 'https://libraries.minecraft.net/';

/** Объединяет version.json загрузчика (child) с базовой версией Minecraft (base). */
function mergeVersion(child, base) {
  const out = { ...base, ...child };
  out.id = child.id || base.id;
  out.mainClass = child.mainClass || base.mainClass;
  out.type = child.type || base.type || 'release';
  out.libraries = [...(child.libraries || []), ...(base.libraries || [])];
  if (base.arguments || child.arguments) {
    out.arguments = {
      game: [...(base.arguments?.game || []), ...(child.arguments?.game || [])],
      jvm: [...(base.arguments?.jvm || []), ...(child.arguments?.jvm || [])],
    };
  } else {
    delete out.arguments;
  }
  out.minecraftArguments = child.minecraftArguments || base.minecraftArguments;
  out.assetIndex = child.assetIndex || base.assetIndex;
  out.assetMain = child.assetMain || base.assetMain;
  out.assets = child.assets || base.assets;
  out.downloads = { ...(base.downloads || {}), ...(child.downloads || {}) };
  out.javaVersion = child.javaVersion || base.javaVersion;
  delete out.inheritsFrom;
  return out;
}

/** Читает version.json инстанса и (при наличии inheritsFrom) базовую версию. */
function resolveInstanceVersion(paths, instanceDir) {
  const childFile = path.join(instanceDir, 'version.json');
  const child = JSON.parse(fs.readFileSync(childFile, 'utf8'));
  if (!child.inheritsFrom) return { merged: child, child, base: null };
  const baseFile = paths.vanillaJsonFile(child.inheritsFrom);
  if (!fileExists(baseFile)) {
    throw new Error(`Не найден базовый version.json для ${child.inheritsFrom}. Пересоздайте версию.`);
  }
  const base = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
  return { merged: mergeVersion(child, base), child, base };
}

/** Создаёт запись библиотеки для скачивания/classpath. */
function makeEntry(paths, { relPath, url, sha1, size, isNative = false, extractExclude = null, name = '' }) {
  return {
    name,
    relPath,
    absPath: paths.libraryPath(relPath),
    url,
    sha1: sha1 || null,
    size: typeof size === 'number' ? size : null,
    isNative,
    extractExclude: isNative ? extractExclude || ['META-INF/'] : null,
  };
}

/**
 * Строит план библиотек для merged version.json:
 * artifacts — для classpath, natives — для распаковки.
 */
function buildLibraryPlan(merged, paths, env = PLATFORM_ENV) {
  const artifacts = [];
  const natives = [];
  const seenArt = new Set();
  const seenNat = new Set();
  // Дубликаты maven-координат (group:artifact[:classifier]) разрешаем в пользу первого —
  // библиотеки загрузчика идут раньше базовых, поэтому версия загрузчика побеждает.
  const claimedKeys = new Set();
  const claim = (key) => {
    if (claimedKeys.has(key)) return false;
    claimedKeys.add(key);
    return true;
  };

  const addArtifact = (entry) => {
    if (!entry || seenArt.has(entry.relPath)) return;
    seenArt.add(entry.relPath);
    artifacts.push(entry);
  };
  const addNative = (entry) => {
    if (!entry || seenNat.has(entry.relPath)) return;
    seenNat.add(entry.relPath);
    natives.push(entry);
  };

  for (const lib of merged.libraries || []) {
    if (!lib || !lib.name) continue;
    if (!rulesAllow(lib.rules, env)) continue;
    const dl = lib.downloads || {};
    const parsed = parseMavenName(lib.name);
    const gaKey = `${parsed.group}:${parsed.artifact}`;

    // Старый формат: lib.natives = { windows: "natives-windows-${arch}" } + downloads.classifiers
    if (lib.natives) {
      const rawClassifier = lib.natives[env.osName];
      if (rawClassifier) {
        const classifier = rawClassifier.replace('${arch}', env.arch === 'x64' ? '64' : '32');
        if (claim(`${gaKey}:${classifier}`)) {
          const cls = (dl.classifiers || {})[classifier];
          if (cls) {
            addNative(
              makeEntry(paths, {
                name: lib.name,
                relPath: cls.path || mavenRelPath(`${lib.name}:${classifier}`),
                url: cls.url || mavenUrl(lib.url || DEFAULT_LIB_URL, `${lib.name}:${classifier}`),
                sha1: cls.sha1,
                size: cls.size,
                isNative: true,
                extractExclude: (lib.extract && lib.extract.exclude) || ['META-INF/'],
              })
            );
          }
        }
      }
      if (dl.artifact && claim(`${gaKey}:`)) {
        addArtifact(
          makeEntry(paths, {
            name: lib.name,
            relPath: dl.artifact.path || mavenRelPath(lib.name),
            url: dl.artifact.url || mavenUrl(DEFAULT_LIB_URL, lib.name),
            sha1: dl.artifact.sha1,
            size: dl.artifact.size,
          })
        );
      }
      continue;
    }

    const art = dl.artifact;
    const classifier = parsed.classifier || '';
    // natives другого OS/архитектуры — пропускаем (на случай отсутствия rules)
    if (classifier && /(^|-)natives-/.test(classifier)) {
      if (/natives-(linux|macos|osx|freebsd)/.test(classifier)) continue;
      if (/(arm64|aarch64|-x86$)/.test(classifier)) continue;
    }
    if (!claim(`${gaKey}:${classifier}`)) continue;

    const relPath = art?.path || mavenRelPath(lib.name);
    let url = art && art.url !== '' ? art.url : null;
    if (!url) {
      const base = lib.url || DEFAULT_LIB_URL;
      url = mavenUrl(base, lib.name);
    }

    let isNative = false;
    if (classifier && /natives-windows/.test(classifier)) isNative = true;

    addArtifact(
      makeEntry(paths, {
        name: lib.name,
        relPath,
        url,
        sha1: art?.sha1,
        size: art?.size,
      })
    );
    if (isNative) {
      addNative(
        makeEntry(paths, {
          name: lib.name,
          relPath,
          url,
          sha1: art?.sha1,
          size: art?.size,
          isNative: true,
          extractExclude: (lib.extract && lib.extract.exclude) || ['META-INF/'],
        })
      );
    }
  }
  return { artifacts, natives };
}

function isEntryPresent(entry) {
  if (!fileExists(entry.absPath)) return false;
  if (entry.size && entry.size > 0) {
    const s = fileSize(entry.absPath);
    // допускаем небольшое расхождение только если размер неизвестен
    if (s !== entry.size) return false;
  }
  return true;
}

/** Возвращает список отсутствующих/повреждённых файлов из плана. */
function missingEntries(entries) {
  return entries.filter((e) => !isEntryPresent(e));
}

/** Полный список файлов библиотек (без дублей по пути). */
function allEntries(plan) {
  const map = new Map();
  for (const e of plan.artifacts) map.set(e.relPath, e);
  for (const e of plan.natives) if (!map.has(e.relPath)) map.set(e.relPath, e);
  return [...map.values()];
}

module.exports = {
  DEFAULT_LIB_URL,
  mergeVersion,
  resolveInstanceVersion,
  buildLibraryPlan,
  missingEntries,
  allEntries,
  isEntryPresent,
};
