'use strict';

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { writeJsonAtomic, readJsonSafe, safeFileName, fileExists, dirExists } = require('./util');
const { HttpError } = require('./http');

const UA = 'For4erLauncher/1.0.0 (content downloader)';
const MR_API = 'https://api.modrinth.com/v2';
const CF_API = 'https://api.curseforge.com/v1';
const CF_GAME_ID = 432; // Minecraft

const LOADER_INFO = {
  fabric: { mrLoaders: ['fabric'], mrCategories: ['fabric'], cfLoader: 4, label: 'Fabric' },
  quilt: { mrLoaders: ['quilt', 'fabric'], mrCategories: ['quilt', 'fabric'], cfLoader: 5, label: 'Quilt' },
  forge: { mrLoaders: ['forge'], mrCategories: ['forge'], cfLoader: 1, label: 'Forge' },
  neoforge: { mrLoaders: ['neoforge'], mrCategories: ['neoforge'], cfLoader: 6, label: 'NeoForge' },
};

/** Типы контента, которые можно искать и устанавливать в версию. */
const CONTENT_TYPES = {
  mod: {
    id: 'mod',
    label: 'Моды',
    dirName: 'mods',
    mrType: 'mod',
    cfClassId: 6,
    fileExts: ['.jar'],
    toggleable: true,
    needsLoader: true,
  },
  resourcepack: {
    id: 'resourcepack',
    label: 'Ресурспаки',
    dirName: 'resourcepacks',
    mrType: 'resourcepack',
    cfClassId: 12,
    fileExts: ['.zip'],
    toggleable: true,
    needsLoader: false,
  },
  shader: {
    id: 'shader',
    label: 'Шейдеры',
    dirName: 'shaderpacks',
    mrType: 'shader',
    cfClassId: 6552,
    fileExts: ['.zip'],
    toggleable: true,
    needsLoader: false,
  },
  world: {
    id: 'world',
    label: 'Карты',
    dirName: 'saves',
    mrType: null, // готовые миры есть только на CurseForge
    cfClassId: 17,
    fileExts: ['.zip'],
    toggleable: false,
    needsLoader: false,
    isDir: true,
  },
};

const MODRINTH_SORTS = new Set(['relevance', 'downloads', 'follows', 'newest', 'updated']);
const CF_SORT_FIELDS = {
  relevance: '2', // популярность
  downloads: '6', // всего скачиваний
  updated: '3', // последнее обновление
  newest: '3',
};

function contentTypeInfo(type) {
  const id = type || 'mod';
  const info = CONTENT_TYPES[id];
  if (!info) throw new Error(`Неизвестный тип контента: ${id}`);
  return info;
}

function dirSizeSync(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += dirSizeSync(p);
      else total += fs.statSync(p).size;
    } catch {}
  }
  return total;
}

function normalizeCategories(categories) {
  if (!categories) return [];
  const arr = Array.isArray(categories) ? categories : [categories];
  return arr.map((c) => String(c === undefined || c === null ? '' : c).trim()).filter(Boolean).slice(0, 12);
}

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

  _contentDir(instanceId, info) {
    return path.join(this.paths.instanceDir(instanceId), info.dirName);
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

  /** Ключ записи в mods.json: для модов прежний формат (совместимость), для остального — с типом. */
  _metaKey(contentType, source, projectId) {
    return contentType === 'mod' ? `${source}:${projectId}` : `${contentType}:${source}:${projectId}`;
  }

  _entryContentType(entry) {
    return entry && entry.contentType ? entry.contentType : 'mod';
  }

  _isInstalled(meta, instanceId, key, info) {
    const entry = meta.projects[key];
    if (!entry) return false;
    if (this._entryContentType(entry) !== info.id) return false;
    if (info.isDir) {
      const dirName = entry.worldDir || entry.fileName;
      return Boolean(dirName) && dirExists(path.join(this._contentDir(instanceId, info), dirName));
    }
    if (!entry.fileName) return false;
    const dir = this._contentDir(instanceId, info);
    return fileExists(path.join(dir, entry.fileName)) || fileExists(path.join(dir, `${entry.fileName}.disabled`));
  }

  _recordMeta(instanceId, key, entry) {
    const meta = this._loadMeta(instanceId);
    const ct = this._entryContentType(entry);
    const nameField = ct === 'world' ? 'worldDir' : 'fileName';
    const newName = entry[nameField];
    // если этот файл/папка раньше принадлежали другому проекту того же типа — убираем старую запись
    for (const [k, v] of Object.entries(meta.projects)) {
      if (k === key || !v) continue;
      if (this._entryContentType(v) !== ct) continue;
      const oldName = v[nameField];
      if (oldName && newName && String(oldName).toLowerCase() === String(newName).toLowerCase()) {
        delete meta.projects[k];
      }
    }
    meta.projects[key] = { ...entry, contentType: ct, updatedAt: Date.now() };
    this._saveMeta(instanceId, meta);
  }

  // ----------------------------------------------------------------- search

  async search({
    instanceId,
    source = 'modrinth',
    query = '',
    offset = 0,
    limit = 20,
    contentType = 'mod',
    categories = [],
    sort = 'relevance',
  } = {}) {
    const inst = this._instance(instanceId);
    const info = contentTypeInfo(contentType);
    let loaderType = inst.loader ? inst.loader.type : null;
    if (info.needsLoader) {
      this._loaderInfo(inst); // бросит понятную ошибку для ванильной версии
      loaderType = inst.loader.type;
    }
    return await this.searchFor({
      source,
      mcVersion: inst.mcVersion,
      loaderType,
      query,
      offset,
      limit,
      contentType: info.id,
      categories,
      sort,
      instanceId,
    });
  }

  /**
   * Поиск контента без привязки к созданному инстансу (используется и в MCP).
   * contentType: 'mod' | 'resourcepack' | 'shader' | 'world'; loaderType нужен только для модов.
   */
  async searchFor({
    source = 'modrinth',
    mcVersion,
    loaderType,
    query = '',
    offset = 0,
    limit = 20,
    contentType = 'mod',
    categories = [],
    sort = 'relevance',
    instanceId = null,
  } = {}) {
    const info = contentTypeInfo(contentType);
    const loaderInfo = LOADER_INFO[loaderType] || null;
    const meta = instanceId ? this._loadMeta(instanceId) : { projects: {} };
    const q = String(query || '').trim();
    const off = Math.max(0, Number(offset) || 0);
    const lim = Math.min(50, Math.max(1, Number(limit) || 20));
    const cats = normalizeCategories(categories);
    const sortKey = ['relevance', 'downloads', 'updated', 'newest', 'follows'].includes(sort) ? sort : 'relevance';

    if (source === 'modrinth') {
      if (!info.mrType) {
        return {
          items: [],
          total: 0,
          offset: off,
          source,
          contentType: info.id,
          unsupported: true,
          note: 'Готовые карты (миры) есть только на CurseForge. Переключитесь на источник CurseForge (нужен бесплатный API-ключ).',
        };
      }
      const facets = [[`project_type:${info.mrType}`]];
      if (mcVersion) facets.push([`versions:${mcVersion}`]);
      if (info.needsLoader) {
        if (loaderInfo) facets.push(loaderInfo.mrCategories.map((c) => `categories:${c}`));
      }
      for (const c of cats) facets.push([`categories:${c}`]);
      let index = sortKey;
      if (index === 'follows') index = 'follows';
      if (sortKey === 'relevance' && !q) index = 'downloads';
      if (sortKey === 'relevance' && q) index = 'relevance';
      const params = new URLSearchParams({
        query: q,
        facets: JSON.stringify(facets),
        limit: String(lim),
        offset: String(off),
        index: MODRINTH_SORTS.has(index) ? index : 'relevance',
      });
      let data;
      try {
        data = await this.http.fetchJson(`${MR_API}/search?${params.toString()}`, {
          headers: { 'User-Agent': UA },
          timeout: 25000,
          retries: 2,
        });
      } catch (e) {
        throw new Error(`Не удалось выполнить поиск на Modrinth: ${e.message}`);
      }
      const items = (data.hits || []).map((h) => {
        const key = this._metaKey(info.id, 'modrinth', h.project_id);
        return {
          id: h.project_id,
          source: 'modrinth',
          contentType: info.id,
          title: h.title || h.slug,
          author: h.author || '',
          description: h.description || '',
          iconUrl: h.icon_url || '',
          downloads: h.downloads || 0,
          categories: (h.categories || [])
            .filter((c) => !['fabric', 'quilt', 'forge', 'neoforge', 'minecraft'].includes(String(c).toLowerCase()))
            .slice(0, 3),
          projectUrl: `https://modrinth.com/${h.project_type || info.mrType}/${h.slug || h.project_id}`,
          installed: instanceId ? this._isInstalled(meta, instanceId, key, info) : false,
        };
      });
      return {
        items,
        total: data.total_hits || items.length,
        offset: off,
        source,
        contentType: info.id,
      };
    }

    if (source === 'curseforge') {
      const key = this._curseKey();
      if (!key) return { items: [], total: 0, offset: off, source, contentType: info.id, needKey: true };
      if (info.needsLoader && !loaderInfo) {
        throw new Error('Для поиска модов на CurseForge нужен загрузчик: fabric, quilt, forge или neoforge');
      }
      const params = new URLSearchParams({
        gameId: String(CF_GAME_ID),
        classId: String(info.cfClassId),
        searchFilter: q,
        sortField: CF_SORT_FIELDS[sortKey] || '2',
        sortOrder: 'desc',
        pageSize: String(lim),
        index: String(off),
      });
      if (mcVersion) params.set('gameVersion', String(mcVersion));
      if (info.needsLoader && loaderInfo) params.set('modLoaderType', String(loaderInfo.cfLoader));
      if (cats.length && /^\d+$/.test(cats[0])) params.set('categoryId', cats[0]);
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
        const metaKey = this._metaKey(info.id, 'curseforge', m.id);
        return {
          id: m.id,
          source: 'curseforge',
          contentType: info.id,
          title: m.name || '',
          author: (m.authors && m.authors[0] && m.authors[0].name) || '',
          description: m.summary || '',
          iconUrl: (m.logo && (m.logo.thumbnailUrl || m.logo.url)) || '',
          downloads: m.downloadCount || 0,
          categories: (m.categories || []).map((c) => c.name).filter(Boolean).slice(0, 3),
          projectUrl: (m.links && m.links.websiteUrl) || `https://www.curseforge.com/minecraft/search?search=${encodeURIComponent(m.name || '')}`,
          installed: instanceId ? this._isInstalled(meta, instanceId, metaKey, info) : false,
        };
      });
      return {
        items,
        total: (data.pagination && data.pagination.totalCount) || items.length,
        offset: off,
        source,
        contentType: info.id,
      };
    }

    throw new Error(`Неизвестный источник: ${source}`);
  }

  /** Категории для фильтров: у Modrinth — сгруппированные теги, у CurseForge — плоский список. */
  async categories({ source = 'modrinth', contentType = 'mod' } = {}) {
    const info = contentTypeInfo(contentType);
    if (source === 'modrinth') {
      if (!info.mrType) {
        return { source, contentType: info.id, groups: [], unsupported: true, note: 'У Modrinth нет готовых карт (миров).' };
      }
      let tags;
      try {
        tags = await this._mrJson('/tag/category');
      } catch (e) {
        throw new Error(`Не удалось получить категории Modrinth: ${e.message}`);
      }
      const groupsMap = new Map();
      for (const t of Array.isArray(tags) ? tags : []) {
        if (!t || t.project_type !== info.mrType || !t.name) continue;
        const header = t.header || 'Категории';
        if (!groupsMap.has(header)) groupsMap.set(header, []);
        const label = t.name.charAt(0).toUpperCase() + t.name.slice(1);
        groupsMap.get(header).push({ value: String(t.name), label });
      }
      const order = ['Categories', 'Features', 'Resolution', 'Performance impact', 'Environment', 'Client-side', 'Server-side'];
      const groups = [...groupsMap.entries()]
        .map(([header, cats]) => ({
          header,
          categories: cats.sort((a, b) => a.label.localeCompare(b.label, 'ru')),
        }))
        .sort((a, b) => {
          const ia = order.indexOf(a.header);
          const ib = order.indexOf(b.header);
          if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
          return a.header.localeCompare(b.header, 'ru');
        });
      return { source, contentType: info.id, multiple: true, groups };
    }

    if (source === 'curseforge') {
      const key = this._curseKey();
      if (!key) return { source, contentType: info.id, needKey: true, groups: [] };
      let data;
      try {
        data = await this._cfJson(`/categories?gameId=${CF_GAME_ID}&classId=${info.cfClassId}`);
      } catch (e) {
        throw new Error(`Не удалось получить категории CurseForge: ${e.message}`);
      }
      const seen = new Set();
      const list = [];
      for (const c of data.data || []) {
        if (!c || c.isClass) continue;
        const value = String(c.id);
        if (seen.has(value)) continue;
        seen.add(value);
        list.push({ value, label: c.name || value });
      }
      list.sort((a, b) => a.label.localeCompare(b.label, 'ru'));
      return { source, contentType: info.id, multiple: false, groups: [{ header: 'Категория', categories: list }] };
    }

    throw new Error(`Неизвестный источник: ${source}`);
  }

  _curseKey() {
    const s = this.config.get().settings || {};
    return String(s.curseforgeApiKey || '').trim();
  }

  // ---------------------------------------------------------------- install

  async install({ instanceId, source, projectId, report = () => {}, contentType = 'mod' }) {
    const inst = this._instance(instanceId);
    const info = contentTypeInfo(contentType);
    let infoLoader = null;
    if (info.needsLoader) {
      infoLoader = this._loaderInfo(inst);
    } else if (inst.loader && LOADER_INFO[inst.loader.type]) {
      infoLoader = LOADER_INFO[inst.loader.type];
    }
    if (source === 'modrinth' && !info.mrType) {
      throw new Error('Карты (готовые миры) нельзя скачать с Modrinth — используйте источник CurseForge.');
    }
    const contentDir = this._contentDir(instanceId, info);
    await fs.promises.mkdir(contentDir, { recursive: true });
    const state = {
      root: true,
      visited: new Set(),
      installed: [],
      warnings: [],
      report,
      contentDir,
      inst,
      info,
      loaderInfo: infoLoader,
    };
    if (source === 'modrinth') {
      await this._installModrinthProject(String(projectId), state);
    } else if (source === 'curseforge') {
      await this._installCurseForgeProject(String(projectId), state);
    } else {
      throw new Error(`Неизвестный источник: ${source}`);
    }
    return { installed: state.installed, warnings: state.warnings };
  }

  async _downloadModFile(url, dest, { sha1, size, name, report, doneDetail }) {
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
              title: 'Загрузка',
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
    report({
      title: 'Загрузка',
      detail: doneDetail || `Скачано: ${name}`,
      bytesDone: size || done,
      bytesTotal: size || done,
    });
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
    const pid = String(projectId);
    if (state.visited.has(pid)) return;
    state.visited.add(pid);
    const { inst, info, loaderInfo } = state;
    let versions;
    try {
      const params = new URLSearchParams({ game_versions: JSON.stringify([inst.mcVersion]) });
      if (info.needsLoader && loaderInfo) params.set('loaders', JSON.stringify(loaderInfo.mrLoaders));
      versions = await this._mrJson(`/project/${encodeURIComponent(pid)}/version?${params.toString()}`);
    } catch (e) {
      throw new Error(`Не удалось получить версии проекта с Modrinth: ${e.message}`);
    }
    if (!Array.isArray(versions) || versions.length === 0) {
      const msg = `Нет подходящей версии для Minecraft ${inst.mcVersion}${info.needsLoader && loaderInfo ? ` (${loaderInfo.label})` : ''}.`;
      if (state.root) throw new Error(msg);
      state.warnings.push(`Зависимость ${pid}: ${msg}`);
      return;
    }
    versions.sort((a, b) => new Date(b.date_published || 0) - new Date(a.date_published || 0));
    const ver = versions[0];
    let project = null;
    try {
      project = await this._mrJson(`/project/${encodeURIComponent(pid)}`);
    } catch {}
    await this._installModrinthVersion(ver, project, state);
  }

  async _installModrinthVersion(ver, project, state) {
    const { inst, contentDir, info, report } = state;
    const projectId = ver.project_id || (project && project.id);
    const key = this._metaKey(info.id, 'modrinth', projectId);
    const file = (ver.files || []).find((f) => f.primary) || (ver.files || [])[0];
    if (!file || !file.url) throw new Error('У версии проекта нет файла для скачивания');
    const fileName = safeFileName(file.filename || (info.id === 'mod' ? `${projectId}.jar` : `${projectId}.zip`));
    const dest = path.join(contentDir, fileName);
    report({ title: 'Загрузка', detail: `Скачивание ${fileName}…`, bytesDone: 0, bytesTotal: file.size || 0 });
    await this._downloadModFile(file.url, dest, {
      sha1: file.hashes && file.hashes.sha1,
      size: file.size,
      name: fileName,
      report,
      doneDetail: `Установлен ${fileName}`,
    });
    const title = (project && (project.title || project.slug)) || ver.name || projectId;
    this._recordMeta(inst.id, key, {
      fileName,
      title,
      version: ver.version_number || ver.name || '',
      source: 'modrinth',
      projectId,
      contentType: info.id,
    });
    state.installed.push({
      title,
      fileName,
      version: ver.version_number || '',
      projectId,
      source: 'modrinth',
      contentType: info.id,
    });

    // Обязательные зависимости разрешаем только для модов
    if (info.id !== 'mod') return;
    for (const dep of ver.dependencies || []) {
      if (!dep || dep.dependency_type !== 'required') continue;
      try {
        if (dep.version_id) {
          const vkey = `mrver:${dep.version_id}`;
          if (state.visited.has(vkey)) continue;
          state.visited.add(vkey);
          const dv = await this._mrJson(`/version/${encodeURIComponent(dep.version_id)}`);
          if (dv.project_id) {
            const pkey = String(dv.project_id);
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
    if (state.visited.has(String(projectId))) return;
    state.visited.add(String(projectId));
    const { inst, info, loaderInfo } = state;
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
    const title = (mod && (mod.name || mod.slug)) || `${info.label}: ${projectId}`;

    let files;
    try {
      const params = new URLSearchParams({ gameVersion: String(inst.mcVersion), pageSize: '50' });
      if (info.needsLoader && loaderInfo) params.set('modLoaderType', String(loaderInfo.cfLoader));
      const res = await this._cfJson(`/mods/${id}/files?${params.toString()}`);
      files = res.data || [];
    } catch (e) {
      if (state.root) throw new Error(`Не удалось получить список файлов: ${e.message}`);
      state.warnings.push(`Не удалось получить файлы зависимости ${title}`);
      return;
    }
    if (!files.length) {
      const msg = `У этого проекта нет файла для Minecraft ${inst.mcVersion}${info.needsLoader && loaderInfo ? ` (${loaderInfo.label})` : ''}.`;
      if (state.root) throw new Error(msg);
      state.warnings.push(`Зависимость «${title}»: ${msg}`);
      return;
    }
    // Выбираем самый свежий релиз, а если релизов нет — самый свежий файл
    const byDate = [...files].sort((a, b) => new Date(b.fileDate || 0) - new Date(a.fileDate || 0));
    const releases = byDate.filter((f) => f.releaseType === 1);
    const file = releases[0] || byDate[0];

    if (info.isDir) {
      await this._installCurseForgeWorld(file, title, projectId, state);
      return;
    }

    const fileName = safeFileName(file.fileName || `${projectId}-${file.id}.${info.id === 'mod' ? 'jar' : 'zip'}`);
    const dest = path.join(state.contentDir, fileName);
    state.report({ title: 'Загрузка', detail: `Скачивание ${fileName}…`, bytesDone: 0, bytesTotal: file.fileLength || 0 });
    await this._downloadFromCf(file, dest, fileName, state.report);
    const key = this._metaKey(info.id, 'curseforge', projectId);
    this._recordMeta(inst.id, key, {
      fileName,
      title,
      version: file.displayName || file.name || '',
      source: 'curseforge',
      projectId: Number(projectId),
      contentType: info.id,
    });
    state.installed.push({
      title,
      fileName,
      version: file.displayName || file.name || '',
      projectId: Number(projectId),
      source: 'curseforge',
      contentType: info.id,
    });

    // Обязательные зависимости (relationType 3) — только для модов
    if (info.id !== 'mod') return;
    for (const dep of file.dependencies || []) {
      if (!dep || dep.relationType !== 3 || !dep.modId) continue;
      try {
        await this._installCurseForgeProject(String(dep.modId), { ...state, root: false });
      } catch (e) {
        state.warnings.push(`Зависимость не установлена: ${e.message}`);
      }
    }
  }

  /** Скачивает файл CurseForge по downloadUrl или резервным адресам ForgeCDN. */
  async _downloadFromCf(file, dest, fileName, report, extra = {}) {
    const urls = [];
    if (file.downloadUrl) urls.push(file.downloadUrl);
    const a = Math.floor(file.id / 1000);
    const b = file.id % 1000;
    const enc = encodeURIComponent(fileName);
    urls.push(`https://mediafilez.forgecdn.net/files/${a}/${b}/${enc}`);
    urls.push(`https://edge.forgecdn.net/files/${a}/${b}/${enc}`);
    let lastErr = null;
    for (const url of urls) {
      try {
        await this._downloadModFile(url, dest, { name: fileName, report, ...extra });
        return;
      } catch (e) {
        lastErr = e;
      }
    }
    throw new Error(`Не удалось скачать файл: ${lastErr ? lastErr.message : 'нет ссылки на файл'}`);
  }

  /** Скачивает карту (.zip) с CurseForge, распаковывает в saves/<папка мира>. */
  async _installCurseForgeWorld(file, title, projectId, state) {
    const { inst, contentDir, info, report } = state;
    const fileName = safeFileName(file.fileName || `world-${projectId}-${file.id}.zip`);
    if (!/\.zip$/i.test(fileName)) {
      throw new Error(
        `Формат файла «${fileName}» не поддерживается для автоматической установки карт (нужен .zip). Скачайте карту вручную и распакуйте в папку saves.`
      );
    }
    const tmpDir = path.join(contentDir, '.for4er-tmp');
    await fs.promises.mkdir(tmpDir, { recursive: true });
    const tmpZip = path.join(tmpDir, `world-${projectId}-${file.id}.zip`);
    report({ title: 'Загрузка карты', detail: `Скачивание ${fileName}…`, bytesDone: 0, bytesTotal: file.fileLength || 0 });
    try {
      await this._downloadFromCf(file, tmpZip, fileName, report, { doneDetail: `Распаковка карты «${title}»…` });
      report({ title: 'Установка карты', detail: `Распаковка «${title}»…`, bytesDone: 1, bytesTotal: 1 });

      let zip;
      try {
        zip = new AdmZip(tmpZip);
      } catch {
        throw new Error('Скачанный файл не является ZIP-архивом.');
      }
      const entries = zip
        .getEntries()
        .filter((e) => !e.isDirectory)
        .map((e) => ({ entry: e, name: e.entryName.replace(/\\/g, '/').replace(/^\/+/, '') }))
        .filter((e) => e.name && !e.name.startsWith('__MACOSX/') && !e.name.split('/').includes('..'));

      const levelEntries = entries.filter((e) => e.name === 'level.dat' || e.name.endsWith('/level.dat'));
      if (!levelEntries.length) {
        throw new Error('В архиве не найден level.dat — похоже, это не сохранение мира Minecraft.');
      }
      // сам уровень (level.dat) может лежать в корне архива или внутри одной папки
      levelEntries.sort((a, b) => a.name.split('/').length - b.name.split('/').length);
      const levelName = levelEntries[0].name;
      const prefix = levelName === 'level.dat' ? '' : `${levelName.slice(0, -'level.dat'.length)}`; // "World/" или ""
      const rawFolderName = prefix ? prefix.replace(/\/+$/, '').split('/').pop() : fileName.replace(/\.zip$/i, '');
      let baseName = safeFileName(rawFolderName || title || 'world').replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/g, '') || 'world';
      if (baseName === '.' || baseName === '..') baseName = 'world';

      const metaKey = this._metaKey('world', 'curseforge', projectId);
      const meta = this._loadMeta(inst.id);
      const prev = meta.projects[metaKey];
      const prevDir = prev && prev.contentType === 'world' ? prev.worldDir || prev.fileName : null;
      if (prevDir && dirExists(path.join(contentDir, prevDir))) {
        fs.rmSync(path.join(contentDir, prevDir), { recursive: true, force: true });
      }
      let finalName = baseName;
      let n = 2;
      while (dirExists(path.join(contentDir, finalName)) && finalName.toLowerCase() !== String(prevDir || '').toLowerCase()) {
        finalName = `${baseName} (${n++})`;
      }
      const worldTarget = path.join(contentDir, finalName);
      const rootResolved = path.resolve(worldTarget);
      await fs.promises.mkdir(worldTarget, { recursive: true });
      try {
        for (const { entry, name } of entries) {
          if (prefix) {
            if (!name.startsWith(prefix)) continue;
          } else if (name === 'level.dat' || !name.startsWith('__MACOSX/')) {
            // весь архив считаем корнем мира
          }
          const rel = prefix ? name.slice(prefix.length) : name;
          if (!rel) continue;
          const dest = path.resolve(rootResolved, rel);
          if (dest !== rootResolved && !dest.startsWith(rootResolved + path.sep)) continue;
          await fs.promises.mkdir(path.dirname(dest), { recursive: true });
          await fs.promises.writeFile(dest, entry.getData());
        }
      } catch (e) {
        fs.rmSync(worldTarget, { recursive: true, force: true });
        throw new Error(`Не удалось распаковать карту: ${e.message}`);
      }

      this._recordMeta(inst.id, metaKey, {
        worldDir: finalName,
        fileName: finalName,
        title,
        version: file.displayName || file.name || '',
        source: 'curseforge',
        projectId: Number(projectId),
        contentType: 'world',
      });
      state.installed.push({
        title,
        fileName: finalName,
        worldDir: finalName,
        version: file.displayName || file.name || '',
        projectId: Number(projectId),
        source: 'curseforge',
        contentType: 'world',
      });
      report({ title: 'Установка карты', detail: `Карта «${finalName}» установлена в saves`, bytesDone: 1, bytesTotal: 1 });
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }

  // -------------------------------------------------------- установленные

  listInstalled(instanceId, contentType = 'mod') {
    this._instance(instanceId);
    const info = contentTypeInfo(contentType);
    const dir = this._contentDir(instanceId, info);
    if (!dirExists(dir)) return [];
    const out = [];

    if (info.isDir) {
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return [];
      }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        const full = path.join(dir, e.name);
        out.push({
          fileName: e.name,
          baseName: e.name,
          displayName: e.name,
          size: dirSizeSync(full),
          disabled: false,
          kind: 'dir',
          toggleable: false,
          contentType: 'world',
        });
      }
      out.sort((a, b) => a.displayName.localeCompare(b.displayName, 'ru'));
      return out;
    }

    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return [];
    }
    for (const name of names) {
      const lower = name.toLowerCase();
      const disabled = lower.endsWith('.disabled');
      const base = disabled ? name.slice(0, -'.disabled'.length) : name;
      const extOk = info.fileExts.some((ext) => base.toLowerCase().endsWith(ext));
      if (!extOk) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        if (!st.isFile()) continue;
        out.push({
          fileName: name,
          baseName: base,
          displayName: base.replace(/\.(jar|zip)$/i, ''),
          size: st.size,
          disabled,
          kind: 'file',
          toggleable: info.toggleable,
          contentType: info.id,
        });
      } catch {}
    }
    out.sort((a, b) => a.baseName.localeCompare(b.baseName, 'ru'));
    return out;
  }

  _itemPath(instanceId, fileName, info) {
    if (typeof fileName !== 'string' || !fileName || fileName === '.' || fileName === '..' || fileName.includes('..') || /[\\/]/.test(fileName)) {
      throw new Error('Некорректное имя файла');
    }
    const dir = this._contentDir(instanceId, info);
    const p = path.join(dir, fileName);
    if (!p.startsWith(dir + path.sep)) throw new Error('Некорректное имя файла');
    return p;
  }

  removeMod(instanceId, fileName, contentType = 'mod') {
    this._instance(instanceId);
    const info = contentTypeInfo(contentType);
    const p = this._itemPath(instanceId, fileName, info);
    if (info.isDir) {
      if (dirExists(p)) fs.rmSync(p, { recursive: true, force: true });
      else if (fileExists(p)) fs.rmSync(p, { force: true });
    } else if (fileExists(p)) {
      fs.rmSync(p, { force: true });
    }
    const meta = this._loadMeta(instanceId);
    let changed = false;
    for (const [k, v] of Object.entries(meta.projects)) {
      if (!v || this._entryContentType(v) !== info.id) continue;
      if (info.isDir) {
        const wd = v.worldDir || v.fileName;
        if (wd === fileName) {
          delete meta.projects[k];
          changed = true;
        }
      } else {
        const target = fileName.replace(/\.disabled$/, '');
        const vn = String(v.fileName || '').replace(/\.disabled$/, '');
        if (vn && vn === target) {
          delete meta.projects[k];
          changed = true;
        }
      }
    }
    if (changed) this._saveMeta(instanceId, meta);
    return this.listInstalled(instanceId, info.id);
  }

  toggleMod(instanceId, fileName, contentType = 'mod') {
    this._instance(instanceId);
    const info = contentTypeInfo(contentType);
    if (!info.toggleable) throw new Error('Карты (миры) нельзя включать или выключать — их можно только удалить.');
    const src = this._itemPath(instanceId, fileName, info);
    if (!fileExists(src)) throw new Error('Файл не найден');
    let dstName;
    if (fileName.endsWith('.disabled')) dstName = fileName.slice(0, -'.disabled'.length);
    else dstName = `${fileName}.disabled`;
    const dst = this._itemPath(instanceId, dstName, info);
    if (fileExists(dst)) fs.rmSync(dst, { force: true });
    fs.renameSync(src, dst);
    return this.listInstalled(instanceId, info.id);
  }

  openModsDir(instanceId, contentType = 'mod') {
    const info = contentTypeInfo(contentType);
    const dir = this._contentDir(instanceId, info);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  openContentDir(instanceId, contentType = 'mod') {
    return this.openModsDir(instanceId, contentType);
  }
}

module.exports = { ModService, LOADER_INFO, CONTENT_TYPES, contentTypeInfo };
