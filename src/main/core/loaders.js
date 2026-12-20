'use strict';

const { compareVersionsDesc } = require('./util');

const LOADERS = [
  { id: 'vanilla', name: 'Ванилла', short: 'Vanilla' },
  { id: 'fabric', name: 'Fabric', short: 'Fabric' },
  { id: 'quilt', name: 'Quilt', short: 'Quilt' },
  { id: 'forge', name: 'Forge', short: 'Forge' },
  { id: 'neoforge', name: 'NeoForge', short: 'NeoForge' },
];

const FORGE_META_URL = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml';
const NEOFORGE_META_URL = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';

function parseMavenMetadataVersions(xml) {
  const out = [];
  const re = /<version>([^<]+)<\/version>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

/** Префикс версии NeoForge для данной версии Minecraft. */
function neoforgePrefix(mcVersion) {
  const mc = String(mcVersion).trim();
  // Старая схема: 1.21.4 -> 21.4.x, 1.21 -> 21.0.x, 1.20.4 -> 20.4.x
  let m = mc.match(/^1\.(\d+)(?:\.(\d+))?$/);
  if (m) return `${m[1]}.${m[2] ?? '0'}.`;
  // Новая схема (2026+): 26.4.1 -> 26.4.1.x, 26.4 -> 26.4.0.x
  m = mc.match(/^(\d+)\.(\d+)(?:\.(\d+))?$/);
  if (m) return `${m[1]}.${m[2]}.${m[3] ?? '0'}.`;
  return `${mc}.`;
}

class LoaderService {
  constructor(paths, http) {
    this.paths = paths;
    this.http = http;
    this._forgeVersions = null;
    this._forgeAt = 0;
    this._neoVersions = null;
    this._neoAt = 0;
    this._cache = new Map();
  }

  async _mavenVersions(kind, force = false) {
    const url = kind === 'forge' ? FORGE_META_URL : NEOFORGE_META_URL;
    const key = kind === 'forge' ? '_forgeVersions' : '_neoVersions';
    const atKey = kind === 'forge' ? '_forgeAt' : '_neoAt';
    if (!force && this[key] && Date.now() - this[atKey] < 15 * 60 * 1000) return this[key];
    try {
      const xml = await this.http.fetchText(url, { timeout: 30000, retries: 3 });
      const list = parseMavenMetadataVersions(xml);
      if (!list.length) throw new Error('пустой список версий');
      this[key] = list;
      this[atKey] = Date.now();
      return list;
    } catch (e) {
      if (this[key]) return this[key];
      throw new Error(`Не удалось получить список версий ${kind === 'forge' ? 'Forge' : 'NeoForge'}: ${e.message}`);
    }
  }

  /**
   * Возвращает доступные версии загрузчика для версии Minecraft.
   * Каждый элемент: { version (значение для установки), label, stable }
   */
  async getLoaderVersions(loaderType, mcVersion, force = false) {
    const cacheKey = `${loaderType}:${mcVersion}`;
    if (!force && this._cache.has(cacheKey)) return this._cache.get(cacheKey);
    let list = [];
    if (loaderType === 'vanilla') {
      list = [];
    } else if (loaderType === 'fabric') {
      try {
        const arr = await this.http.fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mcVersion)}`, {
          timeout: 25000,
          retries: 2,
        });
        const seen = new Set();
        for (const e of Array.isArray(arr) ? arr : []) {
          const v = e?.loader?.version;
          if (!v || seen.has(v)) continue;
          seen.add(v);
          list.push({ version: v, label: v, stable: e.loader.stable !== false });
        }
      } catch (e) {
        if (e instanceof this.http.HttpError && (e.status === 400 || e.status === 404)) list = [];
        else throw new Error(`Не удалось получить версии Fabric: ${e.message}`);
      }
      // порядок: новые сверху (API уже отдаёт новые первыми, но подстрахуемся)
      const order = new Map(list.map((x, i) => [x.version, i]));
      list.sort((a, b) => (order.get(a.version) ?? 0) - (order.get(b.version) ?? 0));
    } else if (loaderType === 'quilt') {
      try {
        const arr = await this.http.fetchJson(`${QUILT_META}/versions/loader/${encodeURIComponent(mcVersion)}`, {
          timeout: 25000,
          retries: 2,
        });
        const seen = new Set();
        for (const e of Array.isArray(arr) ? arr : []) {
          const v = e?.loader?.version;
          if (!v || seen.has(v)) continue;
          seen.add(v);
          list.push({ version: v, label: v, stable: !/(alpha|beta|rc|pre)/i.test(v) });
        }
      } catch (e) {
        if (e instanceof this.http.HttpError && (e.status === 400 || e.status === 404)) list = [];
        else throw new Error(`Не удалось получить версии Quilt: ${e.message}`);
      }
    } else if (loaderType === 'forge') {
      const all = await this._mavenVersions('forge', force);
      const prefix = `${mcVersion}-`;
      const matching = all.filter((v) => v.startsWith(prefix));
      list = matching
        .map((v) => ({
          version: v,
          label: v.slice(prefix.length),
          loaderVersion: v.slice(prefix.length),
          stable: !/(alpha|beta)/i.test(v),
        }))
        .sort((a, b) => compareVersionsDesc(a.loaderVersion, b.loaderVersion));
    } else if (loaderType === 'neoforge') {
      // NeoForge поддерживается начиная с 1.20.2
      const all = await this._mavenVersions('neoforge', force);
      const prefix = neoforgePrefix(mcVersion);
      const matching = all.filter((v) => v.startsWith(prefix));
      list = matching
        .map((v) => {
          const rest = v.slice(prefix.length);
          const stable = !/(alpha|beta)/i.test(rest);
          return { version: v, label: stable ? v : `${v} (beta)`, loaderVersion: v, stable };
        })
        .sort((a, b) => compareVersionsDesc(a.version, b.version));
    } else {
      throw new Error(`Неизвестный загрузчик: ${loaderType}`);
    }
    this._cache.set(cacheKey, list);
    return list;
  }

  /** Профиль Fabric/Quilt в формате version.json. */
  async getLoaderProfile(loaderType, mcVersion, loaderVersion) {
    const base = loaderType === 'fabric' ? FABRIC_META : loaderType === 'quilt' ? QUILT_META : null;
    if (!base) throw new Error(`Профиль для ${loaderType} не поддерживается`);
    const url = `${base}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
    try {
      const json = await this.http.fetchJson(url, { timeout: 30000, retries: 3 });
      if (!json || !json.libraries) throw new Error('пустой профиль');
      if (!json.inheritsFrom) json.inheritsFrom = mcVersion;
      return json;
    } catch (e) {
      throw new Error(`Не удалось получить профиль ${loaderType === 'fabric' ? 'Fabric' : 'Quilt'}: ${e.message}`);
    }
  }

  /** Координаты установщика Forge/NeoForge. */
  getInstallerInfo(loaderType, mcVersion, loaderVersion) {
    if (loaderType === 'forge') {
      const v = loaderVersion.startsWith(`${mcVersion}-`) ? loaderVersion : `${mcVersion}-${loaderVersion}`;
      return {
        loaderVersion: v,
        fileName: `forge-${v}-installer.jar`,
        url: `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(v)}/forge-${encodeURIComponent(v)}-installer.jar`,
        maven: 'forge',
      };
    }
    if (loaderType === 'neoforge') {
      const v = loaderVersion;
      return {
        loaderVersion: v,
        fileName: `neoforge-${v}-installer.jar`,
        url: `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(v)}/neoforge-${encodeURIComponent(v)}-installer.jar`,
        maven: 'neoforge',
      };
    }
    throw new Error(`Установщик для ${loaderType} не поддерживается`);
  }
}

module.exports = {
  LOADERS,
  LoaderService,
  parseMavenMetadataVersions,
  neoforgePrefix,
  FORGE_META_URL,
  NEOFORGE_META_URL,
  FABRIC_META,
  QUILT_META,
};
