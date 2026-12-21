'use strict';

const fs = require('fs');
const path = require('path');
const { sha1Hex, readJsonSafe, writeJsonAtomic, formatBytes } = require('./util');

const MANIFEST_URLS = [
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json',
];

class VersionService {
  constructor(paths, http) {
    this.paths = paths;
    this.http = http;
    this._manifest = null;
    this._manifestAt = 0;
    this._metaCache = new Map();
    this._manifestPromise = null;
  }

  async getManifest(force = false) {
    const fresh = this._manifest && Date.now() - this._manifestAt < 10 * 60 * 1000;
    if (!force && fresh) return this._manifest;
    if (this._manifestPromise) return this._manifestPromise;

    this._manifestPromise = (async () => {
      let lastErr = null;
      for (const url of MANIFEST_URLS) {
        try {
          const text = await this.http.fetchText(url, { timeout: 25000, retries: 3 });
          const data = JSON.parse(text);
          if (!data || !Array.isArray(data.versions)) throw new Error('Некорректный формат списка версий');
          this._manifest = data;
          this._manifestAt = Date.now();
          try {
            writeJsonAtomic(this.paths.manifestFile, data, false);
          } catch {}
          return data;
        } catch (e) {
          lastErr = e;
        }
      }
      const cached = readJsonSafe(this.paths.manifestFile, null);
      if (cached && Array.isArray(cached.versions)) {
        this._manifest = cached;
        this._manifestAt = Date.now();
        return cached;
      }
      throw new Error(
        `Не удалось получить список версий Minecraft: ${lastErr ? lastErr.message : 'нет соединения'}`
      );
    })();

    try {
      return await this._manifestPromise;
    } finally {
      this._manifestPromise = null;
    }
  }

  /** Сбрасывает кэш манифеста и метаданных (например, после смены папки Minecraft). */
  invalidate() {
    this._manifest = null;
    this._manifestAt = 0;
    this._metaCache.clear();
    this._manifestPromise = null;
  }

  async listVersions(force = false) {
    const manifest = await this.getManifest(Boolean(force));
    return {
      latest: manifest.latest || {},
      versions: manifest.versions.map((v) => ({
        id: v.id,
        type: v.type,
        releaseTime: v.releaseTime,
      })),
    };
  }

  async getVersionEntry(mcVersion) {
    const manifest = await this.getManifest();
    const entry = manifest.versions.find((v) => v.id === mcVersion);
    if (!entry) throw new Error(`Версия Minecraft ${mcVersion} не найдена в официальном списке`);
    return entry;
  }

  async getVersionMeta(mcVersion, force = false) {
    const file = this.paths.vanillaJsonFile(mcVersion);
    if (!force) {
      if (this._metaCache.has(mcVersion)) return this._metaCache.get(mcVersion);
      const cached = readJsonSafe(file, null);
      if (cached && cached.id === mcVersion) {
        this._metaCache.set(mcVersion, cached);
        return cached;
      }
    }
    const entry = await this.getVersionEntry(mcVersion);
    const urls = [entry.url];
    if (entry.url.includes('piston-meta.mojang.com')) {
      urls.push(entry.url.replace('piston-meta.mojang.com', 'launchermeta.mojang.com'));
    }
    let lastErr = null;
    let text = null;
    for (const url of urls) {
      try {
        const res = await this.http.fetchRaw(url, { timeout: 30000, retries: 3 });
        if (res.status >= 200 && res.status < 300) {
          text = res.body.toString('utf8');
          break;
        }
        lastErr = new Error(`HTTP ${res.status}`);
      } catch (e) {
        lastErr = e;
      }
    }
    if (text == null) {
      throw new Error(`Не удалось скачать описание версии ${mcVersion}: ${lastErr ? lastErr.message : ''}`);
    }
    if (entry.sha1 && sha1Hex(text) !== entry.sha1) {
      throw new Error(`Описание версии ${mcVersion} повреждено (не совпала контрольная сумма)`);
    }
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Описание версии ${mcVersion} имеет некорректный формат`);
    }
    if (!json.id) json.id = mcVersion;
    writeJsonAtomic(file, json, false);
    this._metaCache.set(mcVersion, json);
    return json;
  }
}

function describeSize(n) {
  return formatBytes(n);
}

module.exports = { VersionService, MANIFEST_URLS, describeSize };
