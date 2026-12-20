'use strict';

const path = require('path');

class Paths {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.configFile = path.join(dataDir, 'config.json');
    this.instancesDir = path.join(dataDir, 'instances');
    this.mcDir = path.join(dataDir, 'mc');
    this.librariesDir = path.join(this.mcDir, 'libraries');
    this.assetsDir = path.join(this.mcDir, 'assets');
    this.assetIndexesDir = path.join(this.assetsDir, 'indexes');
    this.assetObjectsDir = path.join(this.assetsDir, 'objects');
    this.versionsDir = path.join(this.mcDir, 'versions');
    this.runtimesDir = path.join(this.mcDir, 'runtimes');
    this.manifestFile = path.join(this.mcDir, 'version_manifest_v2.json');
    this.launcherProfilesFile = path.join(this.mcDir, 'launcher_profiles.json');
    this.cacheDir = path.join(dataDir, 'cache');
    this.avatarCacheDir = path.join(this.cacheDir, 'avatars');
    this.installersDir = path.join(this.cacheDir, 'installers');
    this.jreCacheDir = path.join(this.cacheDir, 'jre');
    this.mavenCacheDir = path.join(this.cacheDir, 'maven');
    this.logsDir = path.join(dataDir, 'logs');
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
