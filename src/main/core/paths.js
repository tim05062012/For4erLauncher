'use strict';

const path = require('path');

class Paths {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configFile = path.join(dataDir, 'config.json');
    this.defaultMcDir = path.join(dataDir, 'mc');
    this.defaultInstancesDir = path.join(dataDir, 'instances');
    this.cacheDir = path.join(dataDir, 'cache');
    this.avatarCacheDir = path.join(this.cacheDir, 'avatars');
    this.installersDir = path.join(this.cacheDir, 'installers');
    this.jreCacheDir = path.join(this.cacheDir, 'jre');
    this.mavenCacheDir = path.join(this.cacheDir, 'maven');
    this.logsDir = path.join(dataDir, 'logs');
    this.customRoot = '';
    this._applyRoot();
  }

  /** Пересчитывает пути общих файлов Minecraft и версий с учётом выбранной пользователем папки. */
  _applyRoot() {
    if (this.customRoot) {
      // Своя папка Minecraft: libraries/assets/versions/runtimes лежат прямо в ней (как в .minecraft),
      // версии лаунчера — в подпапке instances.
      this.mcDir = this.customRoot;
      this.instancesDir = path.join(this.customRoot, 'instances');
    } else {
      this.mcDir = this.defaultMcDir;
      this.instancesDir = this.defaultInstancesDir;
    }
    this.librariesDir = path.join(this.mcDir, 'libraries');
    this.assetsDir = path.join(this.mcDir, 'assets');
    this.assetIndexesDir = path.join(this.assetsDir, 'indexes');
    this.assetObjectsDir = path.join(this.assetsDir, 'objects');
    this.versionsDir = path.join(this.mcDir, 'versions');
    this.runtimesDir = path.join(this.mcDir, 'runtimes');
    this.manifestFile = path.join(this.mcDir, 'version_manifest_v2.json');
    this.launcherProfilesFile = path.join(this.mcDir, 'launcher_profiles.json');
  }

  /**
   * Устанавливает свою папку Minecraft. Пустая строка — папка по умолчанию (<dataDir>/mc + <dataDir>/instances).
   * Значение, совпадающее с dataDir или defaultMcDir, трактуется как папка по умолчанию.
   */
  setMinecraftDir(customDir) {
    let custom = customDir ? path.resolve(String(customDir)) : '';
    if (custom) {
      const low = custom.toLowerCase();
      if (low === path.resolve(this.dataDir).toLowerCase() || low === path.resolve(this.defaultMcDir).toLowerCase()) {
        custom = '';
      }
    }
    this.customRoot = custom;
    this._applyRoot();
  }

  get isCustomMinecraftDir() {
    return Boolean(this.customRoot);
  }

  instanceDir(id) {
    return path.join(this.instancesDir, id);
  }

  instanceFile(id) {
    return path.join(this.instanceDir(id), 'instance.json');
  }

  instanceVersionFile(id) {
    return path.join(this.instanceDir(id), 'version.json');
  }

  instanceModsDir(id) {
    return path.join(this.instanceDir(id), 'mods');
  }

  instanceNativesDir(id) {
    return path.join(this.instanceDir(id), 'natives');
  }

  vanillaVersionDir(mcVersion) {
    return path.join(this.versionsDir, mcVersion);
  }

  vanillaJsonFile(mcVersion) {
    return path.join(this.vanillaVersionDir(mcVersion), `${mcVersion}.json`);
  }

  vanillaJarFile(mcVersion) {
    return path.join(this.vanillaVersionDir(mcVersion), `${mcVersion}.jar`);
  }

  libraryPath(relPath) {
    return path.join(this.librariesDir, ...relPath.split('/'));
  }

  assetIndexFile(id) {
    return path.join(this.assetIndexesDir, `${id}.json`);
  }

  assetObjectFile(hash) {
    return path.join(this.assetObjectsDir, hash.slice(0, 2), hash);
  }

  async ensureBaseDirs() {
    const fs = require('fs');
    for (const d of [
      this.dataDir,
      this.instancesDir,
      this.mcDir,
      this.librariesDir,
      this.assetsDir,
      this.assetIndexesDir,
      this.assetObjectsDir,
      this.versionsDir,
      this.runtimesDir,
      this.cacheDir,
      this.avatarCacheDir,
      this.installersDir,
      this.jreCacheDir,
      this.mavenCacheDir,
      this.logsDir,
    ]) {
      await fs.promises.mkdir(d, { recursive: true });
    }
  }
}

module.exports = { Paths };
