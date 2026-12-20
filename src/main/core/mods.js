'use strict';

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic, readJsonSafe, safeFileName, fileExists, dirExists } = require('./util');
const { HttpError } = require('./http');

const UA = 'For4erLauncher/1.0.0 (mod downloader)';
const MR_API = 'https://api.modrinth.com/v2';
const CF_API = 'https://api.curseforge.com/v1';
const CF_GAME_ID = 432; // Minecraft
const CF_CLASS_MODS = 6;

const LOADER_INFO = {
  fabric: { mrLoaders: ['fabric'], mrCategories: ['fabric'], cfLoader: 4, label: 'Fabric' },
  quilt: { mrLoaders: ['quilt', 'fabric'], mrCategories: ['quilt', 'fabric'], cfLoader: 5, label: 'Quilt' },
  forge: { mrLoaders: ['forge'], mrCategories: ['forge'], cfLoader: 1, label: 'Forge' },
  neoforge: { mrLoaders: ['neoforge'], mrCategories: ['neoforge'], cfLoader: 6, label: 'NeoForge' },
};

class ModService {
  constructor({ paths, http, config }) {
    this.paths = paths;
    this.http = http;
    this.config = config;
  }

  // ---------------------------------------------------------------- helpers

  _instance(instanceId) {
    if (!instanceId || /[\\/]/.test(instanceId) || instanceId === '.' || instanceId === '..') {
      throw new Error('Некорректная версия');
    }
    const meta = readJsonSafe(this.paths.instanceFile(instanceId), null);
    if (!meta) throw new Error('Версия не найдена');
    return meta;
  }

  _loaderInfo(inst) {
    const type = inst.loader && inst.loader.type;
    const info = type && LOADER_INFO[type];
    if (!info) {
      throw new Error('Моды можно устанавливать только на версии с загрузчиком: Fabric, Quilt, Forge или NeoForge.');
    }
    return info;
  }

  _metaFile(instanceId) {
    return path.join(this.paths.instanceDir(instanceId), 'mods.json');
  }

  _loadMeta(instanceId) {
    const data = readJsonSafe(this._metaFile(instanceId), null);
    if (!data || typeof data !== 'object') return { projects: {} };
    if (!data.projects) data.projects = {};
    return data;
  }

  _saveMeta(instanceId, meta) {
    writeJsonAtomic(this._metaFile(instanceId), meta);
  }

  _isInstalled(meta, instanceId, key) {
    const entry = meta.projects[key];
    if (!entry || !entry.fileName) return false;
    const dir = this.paths.instanceModsDir(instanceId);
    return fileExists(path.join(dir, entry.fileName)) || fileExists(path.join(dir, `${entry.fileName}.disabled`));
  }

  _recordMeta(instanceId, key, entry) {
    const meta = this._loadMeta(instanceId);
    // если этот файл раньше принадлежал другому проекту — убираем старую запись
    for (const [k, v] of Object.entries(meta.projects)) {
      if (k !== key && v && typeof v.fileName === 'string' && v.fileName.toLowerCase() === entry.fileName.toLowerCase()) {
        delete meta.projects[k];
      }
    }
    meta.projects[key] = { ...entry, updatedAt: Date.now() };
    this._saveMeta(instanceId, meta);
  }

  // ----------------------------------------------------------------- search

  async search({ instanceId, source = 'modrinth', query = '', offset = 0, limit = 20 } = {}) {
    const inst = this._instance(instanceId);
    const info = this._loaderInfo(inst);
    return await this.searchFor({
      source,
      mcVersion: inst.mcVersion,
      loaderType: info ? inst.loader.type : null,
      query,
      offset,
      limit,
      instanceId,
    });
  }

  /**
   * Поиск модов без привязки к созданному инстансу (используется и в MCP).
   * loaderType — 'fabric' | 'quilt' | 'forge' | 'neoforge'.
   */
  async searchFor({ source = 'modrinth', mcVersion, loaderType, query = '', offset = 0, limit = 20, instanceId = null } = {}) {
    const info = LOADER_INFO[loaderType] || null;
    const meta = instanceId ? this._loadMeta(instanceId) : { projects: {} };
    const q = String(query || '').trim();
    const off = Math.max(0, Number(offset) || 0);
    const lim = Math.min(50, Math.max(1, Number(limit) || 20));

    if (source === 'modrinth') {
      const facets = [['project_type:mod']];
      if (mcVersion) facets.push([`versions:${mcVersion}`]);
      if (info) facets.push(info.mrCategories.map((c) => `categories:${c}`));
      const params = new URLSearchParams({
        query: q,
        facets: JSON.stringify(facets),
        limit: String(lim),
        offset: String(off),
        index: q ? 'relevance' : 'downloads',
      });
      let data;
      try {
        data = await this.http.fetchJson(`${MR_API}/search?${params.toString()}`, {
          headers: { 'User-Agent': UA },
          timeout: 25000,
          retries: 2,
        });
      } catch (e) {
        throw new Error(`Не удалось найти моды на Modrinth: ${e.message}`);
      }
      const items = (data.hits || []).map((h) => {
        const key = `modrinth:${h.project_id}`;
        return {
          id: h.project_id,
          source: 'modrinth',
          title: h.title || h.slug,
          author: h.author || '',
          description: h.description || '',
          iconUrl: h.icon_url || '',
          downloads: h.downloads || 0,
          categories: (h.categories || [])
            .filter((c) => !['fabric', 'quilt', 'forge', 'neoforge', 'minecraft'].includes(String(c).toLowerCase()))
            .slice(0, 3),
          projectUrl: `https://modrinth.com/${h.project_type || 'mod'}/${h.slug || h.project_id}`,
          installed: instanceId ? this._isInstalled(meta, instanceId, key) : false,
        };
      });
      return { items, total: data.total_hits || items.length, offset: off, source };
    }

    if (source === 'curseforge') {
      const key = this._curseKey();
      if (!key) return { items: [], total: 0, offset: off, source, needKey: true };
      if (!info) throw new Error('Для CurseForge нужно указать загрузчик: fabric, quilt, forge или neoforge');
      const params = new URLSearchParams({
        gameId: String(CF_GAME_ID),
        classId: String(CF_CLASS_MODS),
        gameVersion: String(mcVersion || ''),
        modLoaderType: String(info.cfLoader),
        searchFilter: q,
        sortField: '2',
        sortOrder: 'desc',
        pageSize: String(lim),
        index: String(off),
      });
      let data;
      try {
        data = await this.http.fetchJson(`${CF_API}/mods/search?${params.toString()}`, {
          headers: { 'x-api-key': key, Accept: 'application/json' },
          timeout: 25000,
          retries: 1,
        });
      } catch (e) {
        if (e instanceof HttpError && (e.status === 403 || e.status === 401)) {
          throw new Error('CurseForge отклонил API-ключ. Проверьте ключ в настройках.');
        }
        if (e instanceof HttpError && e.status === 400) {
          throw new Error('CurseForge не принял запрос. Возможно, API-ключ указан неверно.');
        }
        throw new Error(`Ошибка CurseForge: ${e.message}`);
      }
      const items = (data.data || []).map((m) => {
        const keyName = `curseforge:${m.id}`;
        return {
          id: m.id,
          source: 'curseforge',
          title: m.name || '',
          author: (m.authors && m.authors[0] && m.authors[0].name) || '',
          description: m.summary || '',
          iconUrl: (m.logo && (m.logo.thumbnailUrl || m.logo.url)) || '',
          downloads: m.downloadCount || 0,
          categories: (m.categories || []).map((c) => c.name).filter(Boolean).slice(0, 3),
          projectUrl: (m.links && m.links.websiteUrl) || `https://www.curseforge.com/minecraft/mc-mods/${m.slug || ''}`,
          installed: instanceId ? this._isInstalled(meta, instanceId, keyName) : false,
        };
      });
      return {
        items,
        total: (data.pagination && data.pagination.totalCount) || items.length,
        offset: off,
        source,
      };
    }

    throw new Error(`Неизвестный источник модов: ${source}`);
  }

  _curseKey() {
    const s = this.config.get().settings || {};
    return String(s.curseforgeApiKey || '').trim();
  }

  // ---------------------------------------------------------------- install

  async install({ instanceId, source, projectId, report = () => {} }) {
    const inst = this._instance(instanceId);
    const info = this._loaderInfo(inst);
    const modsDir = this.paths.instanceModsDir(instanceId);
    await fs.promises.mkdir(modsDir, { recursive: true });
    const state = {
      root: true,
      visited: new Set(),
      installed: [],
      warnings: [],
      report,
      modsDir,
      inst,
      info,
    };
    if (source === 'modrinth') {
      await this._installModrinthProject(String(projectId), state);
    } else if (source === 'curseforge') {
      await this._installCurseForgeProject(String(projectId), state);
    } else {
      throw new Error(`Неизвестный источник модов: ${source}`);
    }
    return { installed: state.installed, warnings: state.warnings };
  }

  async _downloadModFile(url, dest, { sha1, size, name, report }) {
    let done = 0;
    let lastEmit = 0;
    try {
      await this.http.downloadFile(url, dest, {
        sha1: sha1 || undefined,
        size: size || undefined,
        timeout: 45000,
        retries: 3,
        onProgress: (delta) => {
          done += delta;
          const now = Date.now();
          if (now - lastEmit > 120 || delta < 0) {
            lastEmit = now;
            report({
              title: 'Загрузка мода',
              detail: `Скачивание ${name}…`,
              bytesDone: Math.max(0, done),
              bytesTotal: size || 0,
            });
          }
        },
      });
    } catch (e) {
      throw new Error(`Не удалось скачать ${name}: ${e.message}`);
    }
    report({ title: 'Загрузка мода', detail: `Установлен ${name}`, bytesDone: size || done, bytesTotal: size || done });
  }

  // -------------------------------------------------------------- modrinth

  async _mrJson(apiPath) {
    return this.http.fetchJson(`${MR_API}${apiPath}`, {
      headers: { 'User-Agent': UA },
      timeout: 25000,
      retries: 2,
    });
  }

  async _installModrinthProject(projectId, state) {
    const key = `modrinth:${projectId}`;
    if (state.visited.has(key)) return;
    state.visited.add(key);
    const { inst, info } = state;
    let versions;
    try {
      const params = new URLSearchParams({
        loaders: JSON.stringify(info.mrLoaders),
        game_versions: JSON.stringify([inst.mcVersion]),
      });
      versions = await this._mrJson(`/project/${encodeURIComponent(projectId)}/version?${params.toString()}`);
    } catch (e) {
      throw new Error(`Не удалось получить версии мода с Modrinth: ${e.message}`);
    }
    if (!Array.isArray(versions) || versions.length === 0) {
      if (state.root) {
        throw new Error(`У этого мода нет версии для Minecraft ${inst.mcVersion} (${info.label}).`);
      }
      state.warnings.push(`Зависимость ${projectId} не найдена для этой версии игры`);
      return;
    }
    versions.sort((a, b) => new Date(b.date_published || 0) - new Date(a.date_published || 0));
    const ver = versions[0];
    let project = null;
    try {
      project = await this._mrJson(`/project/${encodeURIComponent(projectId)}`);
    } catch {}
    await this._installModrinthVersion(ver, project, state);
  }

  async _installModrinthVersion(ver, project, state) {
    const { inst, modsDir } = state;
    const projectId = ver.project_id || (project && project.id);
    const key = `modrinth:${projectId}`;
    const file = (ver.files || []).find((f) => f.primary) || (ver.files || [])[0];
    if (!file || !file.url) throw new Error('У версии мода нет файла для скачивания');
    const fileName = safeFileName(file.filename || `${projectId}.jar`);
    const dest = path.join(modsDir, fileName);
    state.report({ title: 'Загрузка мода', detail: `Скачивание ${fileName}…`, bytesDone: 0, bytesTotal: file.size || 0 });
    await this._downloadModFile(file.url, dest, {
      sha1: file.hashes && file.hashes.sha1,
      size: file.size,
      name: fileName,
      report: state.report,
    });
    const title = (project && (project.title || project.slug)) || ver.name || projectId;
    this._recordMeta(inst.id, key, {
      fileName,
      title,
      version: ver.version_number || ver.name || '',
      source: 'modrinth',
      projectId,
    });
    state.installed.push({
      title,
      fileName,
      version: ver.version_number || '',
      projectId,
      source: 'modrinth',
    });

    // Обязательные зависимости
    for (const dep of ver.dependencies || []) {
      if (!dep || dep.dependency_type !== 'required') continue;
      try {
        if (dep.version_id) {
          const vkey = `mrver:${dep.version_id}`;
          if (state.visited.has(vkey)) continue;
          state.visited.add(vkey);
          const dv = await this._mrJson(`/version/${encodeURIComponent(dep.version_id)}`);
          if (dv.project_id) {
            const pkey = `modrinth:${dv.project_id}`;
            if (state.visited.has(pkey)) continue;
            state.visited.add(pkey);
          }
          let dp = null;
          if (dv.project_id) {
            try {
              dp = await this._mrJson(`/project/${encodeURIComponent(dv.project_id)}`);
            } catch {}
          }
          await this._installModrinthVersion(dv, dp, state);
        } else if (dep.project_id) {
          await this._installModrinthProject(String(dep.project_id), { ...state, root: false });
        }
      } catch (e) {
        state.warnings.push(`Зависимость не установлена: ${e.message}`);
      }
    }
  }

  // ------------------------------------------------------------ curseforge

  async _cfJson(apiPath) {
    const key = this._curseKey();
    if (!key) {
      const e = new Error('Для работы с CurseForge нужен бесплатный API-ключ. Укажите его в настройках.');
      e.code = 'CURSEFORGE_KEY_REQUIRED';
      throw e;
    }
    try {
      return await this.http.fetchJson(`${CF_API}${apiPath}`, {
        headers: { 'x-api-key': key, Accept: 'application/json' },
        timeout: 25000,
        retries: 1,
      });
    } catch (e) {
      if (e instanceof HttpError && (e.status === 403 || e.status === 401)) {
        throw new Error('CurseForge отклонил API-ключ. Проверьте ключ в настройках.');
      }
      throw new Error(`Ошибка CurseForge: ${e.message}`);
    }
  }

  async _installCurseForgeProject(projectId, state) {
    const key = `curseforge:${projectId}`;
    if (state.visited.has(key)) return;
    state.visited.add(key);
    const { inst, info } = state;
    const id = encodeURIComponent(String(projectId));

    let mod = null;
    try {
      const res = await this._cfJson(`/mods/${id}`);
      mod = res.data || null;
    } catch (e) {
      if (state.root) throw e;
      state.warnings.push(`Зависимость ${projectId} недоступна`);
      return;
    }
    const title = (mod && (mod.name || mod.slug)) || `Мод ${projectId}`;

    let files;
    try {
      const params = new URLSearchParams({
        gameVersion: String(inst.mcVersion),
        modLoaderType: String(info.cfLoader),
        pageSize: '50',
      });
      const res = await this._cfJson(`/mods/${id}/files?${params.toString()}`);
      files = res.data || [];
    } catch (e) {
      if (state.root) throw new Error(`Не удалось получить список файлов мода: ${e.message}`);
      state.warnings.push(`Не удалось получить файлы зависимости ${title}`);
      return;
    }
    if (!files.length) {
      if (state.root) {
        throw new Error(`У этого мода нет файла для Minecraft ${inst.mcVersion} (${info.label}).`);
      }
      state.warnings.push(`Зависимость «${title}» не найдена для этой версии игры`);
      return;
    }
    // Выбираем самый свежий релиз, а если релизов нет — самый свежий файл
    const byDate = [...files].sort((a, b) => new Date(b.fileDate || 0) - new Date(a.fileDate || 0));
    const releases = byDate.filter((f) => f.releaseType === 1);
    const file = (releases[0] || byDate[0]);

    const fileName = safeFileName(file.fileName || `${projectId}-${file.id}.jar`);
    const dest = path.join(state.modsDir, fileName);
    state.report({ title: 'Загрузка мода', detail: `Скачивание ${fileName}…`, bytesDone: 0, bytesTotal: file.fileLength || 0 });

    const urls = [];
    if (file.downloadUrl) urls.push(file.downloadUrl);
    const a = Math.floor(file.id / 1000);
    const b = file.id % 1000;
    const enc = encodeURIComponent(fileName);
    urls.push(`https://mediafilez.forgecdn.net/files/${a}/${b}/${enc}`);
    urls.push(`https://edge.forgecdn.net/files/${a}/${b}/${enc}`);

    let lastErr = null;
    let ok = false;
    for (const url of urls) {
      try {
        await this._downloadModFile(url, dest, { name: fileName, report: state.report });
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!ok) {
      throw new Error(`Не удалось скачать «${title}»: ${lastErr ? lastErr.message : 'нет ссылки на файл'}`);
    }
    this._recordMeta(inst.id, key, {
      fileName,
      title,
      version: file.displayName || file.name || '',
      source: 'curseforge',
      projectId: Number(projectId),
    });
    state.installed.push({
      title,
      fileName,
      version: file.displayName || file.name || '',
      projectId: Number(projectId),
      source: 'curseforge',
    });

    // Обязательные зависимости (relationType 3)
    for (const dep of file.dependencies || []) {
      if (!dep || dep.relationType !== 3 || !dep.modId) continue;
      try {
        await this._installCurseForgeProject(String(dep.modId), { ...state, root: false });
      } catch (e) {
        state.warnings.push(`Зависимость не установлена: ${e.message}`);
      }
    }
  }

  // -------------------------------------------------------- установленные

  listInstalled(instanceId) {
    this._instance(instanceId);
    const dir = this.paths.instanceModsDir(instanceId);
    if (!dirExists(dir)) return [];
    const out = [];
    for (const name of fs.readdirSync(dir)) {
      const lower = name.toLowerCase();
      const disabled = lower.endsWith('.disabled');
      const base = disabled ? name.slice(0, -'.disabled'.length) : name;
      if (!/\.(jar|zip)$/i.test(base)) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        if (!st.isFile()) continue;
        out.push({
          fileName: name,
          baseName: base,
          displayName: base.replace(/\.(jar|zip)$/i, ''),
          size: st.size,
          disabled,
        });
      } catch {}
    }
    out.sort((a, b) => a.baseName.localeCompare(b.baseName, 'ru'));
    return out;
  }

  _modPath(instanceId, fileName) {
    if (typeof fileName !== 'string' || !fileName || fileName.includes('..') || /[\\/]/.test(fileName)) {
      throw new Error('Некорректное имя файла мода');
    }
    const dir = this.paths.instanceModsDir(instanceId);
    const p = path.join(dir, fileName);
    if (!p.startsWith(dir + path.sep)) throw new Error('Некорректное имя файла мода');
    return p;
  }

  removeMod(instanceId, fileName) {
    this._instance(instanceId);
    const p = this._modPath(instanceId, fileName);
    if (fileExists(p)) fs.rmSync(p, { force: true });
    const meta = this._loadMeta(instanceId);
    let changed = false;
    for (const [k, v] of Object.entries(meta.projects)) {
      if (!v || !v.fileName) continue;
      if (v.fileName === fileName || `${v.fileName}.disabled` === fileName || v.fileName === fileName.replace(/\.disabled$/, '')) {
        delete meta.projects[k];
        changed = true;
      }
    }
    if (changed) this._saveMeta(instanceId, meta);
    return this.listInstalled(instanceId);
  }

  toggleMod(instanceId, fileName) {
    this._instance(instanceId);
    const src = this._modPath(instanceId, fileName);
    if (!fileExists(src)) throw new Error('Файл мода не найден');
    let dstName;
    if (fileName.endsWith('.disabled')) dstName = fileName.slice(0, -'.disabled'.length);
    else dstName = `${fileName}.disabled`;
    const dst = this._modPath(instanceId, dstName);
    if (fileExists(dst)) fs.rmSync(dst, { force: true });
    fs.renameSync(src, dst);
    return this.listInstalled(instanceId);
  }

  openModsDir(instanceId) {
    const dir = this.paths.instanceModsDir(instanceId);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
}

module.exports = { ModService, LOADER_INFO };
