#!/usr/bin/env node
'use strict';

/**
 * For4er Launcher MCP server (stdio).
 *
 * Даёт ИИ-агентам (Claude Desktop, Cursor, OpenCode, VS Code и др.) инструменты
 * для сборки модпаков в том же лаунчере: выбор версии Minecraft и загрузчика,
 * создание версии, поиск и установка модов (Modrinth / CurseForge), управление
 * установленными модами, запуск игры и чтение лога.
 *
 * Данные — та же папка, что и у лаунчера (%APPDATA%/For4erLauncher или FOR4ER_DATA_DIR).
 * stdout зарезервирован под протокол MCP, все логи пишутся в stderr.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { createCore } = require('../main/core');
const { readLogTail } = require('../main/core/launch');

const VERSION = '1.0.0';
const log = (...args) => {
  try {
    process.stderr.write(`[for4er-mcp] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
  } catch {}
};

function resolveDataDir() {
  if (process.env.FOR4ER_DATA_DIR) return path.resolve(process.env.FOR4ER_DATA_DIR);
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'For4erLauncher');
}

const dataDir = resolveDataDir();
const core = createCore({ dataDir });

const LOADER_TYPES = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const MODDED_LOADERS = ['fabric', 'quilt', 'forge', 'neoforge'];

// ------------------------------------------------------------------ helpers

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function ok(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function fail(message) {
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: message }) }] };
}

/** Оборачивает обработчик инструмента в try/catch и JSON-ответ. */
const safe = (fn) => async (args, extra) => {
  try {
    return ok(await fn(args || {}, extra));
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    log('tool error:', message);
    return fail(message);
  }
};

function instanceSummary(inst) {
  const mods = core.mods.listInstalled(inst.id);
  return {
    instanceId: inst.id,
    name: inst.name,
    mcVersion: inst.mcVersion,
    loaderType: inst.loader ? inst.loader.type : 'vanilla',
    loaderVersion: inst.loader ? inst.loader.version : '',
    createdAt: new Date(inst.createdAt || 0).toISOString(),
    installedModsCount: mods.length,
    installedMods: mods.map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })),
  };
}

async function resolveLoaderVersion(loaderType, mcVersion, loaderVersion) {
  if (!loaderType || loaderType === 'vanilla') return '';
  if (loaderVersion) return String(loaderVersion);
  const list = await core.loaders.getLoaderVersions(loaderType, mcVersion);
  if (!list || list.length === 0) {
    throw new Error(
      `Для Minecraft ${mcVersion} нет сборок загрузчика ${loaderType}. Проверьте доступность через list_loader_versions.`
    );
  }
  const picked = list.find((v) => v.stable) || list[0];
  return picked.version;
}

function readGameLog(instanceId, lines = 40) {
  const dir = core.paths.instanceDir(instanceId);
  const n = Math.max(1, Math.min(200, Number(lines) || 40));
  const text = readLogTail(dir, n);
  if (!text) return null;
  return text;
}

function requireInstance(instanceId) {
  const inst = core.installer.listInstances().find((i) => i.id === instanceId);
  if (!inst) {
    const known = core.installer.listInstances().map((i) => i.id).join(', ') || '(нет версий)';
    throw new Error(`Версия «${instanceId}» не найдена. Доступные instanceId: ${known}`);
  }
  return inst;
}

// ------------------------------------------------------------------- jobs

let jobSeq = 0;
const jobs = new Map();

function cleanupJobs() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && now - job.updatedAt > 60 * 60 * 1000) jobs.delete(id);
  }
  while (jobs.size > 60) {
    const oldest = [...jobs.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!oldest) break;
    jobs.delete(oldest.id);
  }
}

function startJob(kind, title, fn) {
  cleanupJobs();
  const id = `job_${++jobSeq}`;
  const job = {
    id,
    kind,
    title,
    status: 'running',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    startedAt: Date.now(),
    progress: { title, detail: 'Запуск…' },
    logs: [],
    result: null,
    error: null,
    durationMs: null,
  };
  jobs.set(id, job);
  const report = (p) => {
    if (!p || typeof p !== 'object') return;
    const { log: line, ...rest } = p;
    if (line !== undefined) {
      const s = String(line);
      if (s.trim()) {
        job.logs.push(s.length > 500 ? `${s.slice(0, 497)}…` : s);
        if (job.logs.length > 120) job.logs.splice(0, job.logs.length - 120);
      }
    }
    let changed = false;
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined && job.progress[k] !== v) {
        job.progress[k] = v;
        changed = true;
      }
    }
    if (changed) job.updatedAt = Date.now();
  };
  report({ title, detail: 'Запуск…' });
  Promise.resolve()
    .then(() => fn(report, job))
    .then((result) => {
      job.status = 'done';
      job.result = result;
      job.durationMs = Date.now() - job.startedAt;
      job.updatedAt = Date.now();
      log(`job ${id} (${kind}) done in ${job.durationMs}ms`);
    })
    .catch((e) => {
      job.status = 'error';
      job.error = e && e.message ? e.message : String(e);
      job.durationMs = Date.now() - job.startedAt;
      job.updatedAt = Date.now();
      log(`job ${id} (${kind}) failed: ${job.error}`);
    });
  return job;
}

function jobSnapshot(job, { logs = 10 } = {}) {
  const snap = {
    jobId: job.id,
    kind: job.kind,
    title: job.title,
    status: job.status,
    progress: { ...job.progress },
    createdAt: new Date(job.createdAt).toISOString(),
    updatedAt: new Date(job.updatedAt).toISOString(),
  };
  if (job.status === 'done') {
    snap.result = job.result;
    snap.durationMs = job.durationMs;
  } else if (job.status === 'error') {
    snap.error = job.error;
    snap.durationMs = job.durationMs;
  } else {
    snap.hint = `Операция ещё выполняется. Вызовите get_job с {"jobId":"${job.id}"}, чтобы узнать статус и получить результат.`;
  }
  if (logs > 0 && job.logs.length) snap.logs = job.logs.slice(-logs);
  return snap;
}

async function waitJob(job, waitSeconds) {
  const seconds = Math.max(0, Math.min(50, waitSeconds === undefined || waitSeconds === null ? 20 : Number(waitSeconds) || 0));
  const deadline = Date.now() + seconds * 1000;
  while (job.status === 'running' && Date.now() < deadline) {
    await sleep(150);
  }
  return job;
}

// ------------------------------------------------------------- операции

async function doCreateVersion({ name, mcVersion, loaderType = 'vanilla', loaderVersion = '' }, report) {
  const lv = await resolveLoaderVersion(loaderType, mcVersion, loaderVersion);
  report({ title: `Создание версии «${name}»`, detail: 'Подготовка…' });
  const instance = await core.installer.createInstance(
    { name, mcVersion, loaderType: loaderType || 'vanilla', loaderVersion: lv },
    report
  );
  core.config.setSelectedInstance(instance.id);
  return { instance: instanceSummary(instance) };
}

function normalizeModSpec(mod) {
  if (typeof mod === 'string' || typeof mod === 'number') {
    return { source: 'modrinth', projectId: mod };
  }
  if (mod && typeof mod === 'object') {
    const source = mod.source === 'curseforge' ? 'curseforge' : 'modrinth';
    if (mod.projectId !== undefined && mod.projectId !== null && mod.projectId !== '') {
      return { source, projectId: mod.projectId };
    }
    if (mod.query) return { source, query: String(mod.query) };
  }
  return null;
}

async function resolveModSpec(spec, mcVersion, loaderType, report) {
  if (spec.projectId !== undefined) return { source: spec.source, projectId: spec.projectId, title: null };
  // поиск по запросу
  let res;
  try {
    res = await core.mods.searchFor({ source: spec.source, mcVersion, loaderType, query: spec.query, limit: 5 });
  } catch (e) {
    throw new Error(`поиск «${spec.query}» (${spec.source}): ${e.message}`);
  }
  if (res.needKey) {
    throw new Error('для CurseForge нужен API-ключ (укажите его в настройках лаунчера)');
  }
  if (!res.items || res.items.length === 0) {
    throw new Error(`ничего не найдено по запросу «${spec.query}» для Minecraft ${mcVersion} (${loaderType})`);
  }
  const top = res.items[0];
  report({ detail: `Найден мод: ${top.title} (${top.id})` });
  return { source: spec.source, projectId: top.id, title: top.title };
}

async function doAssembleModpack({ name, mcVersion, loaderType = 'fabric', loaderVersion = '', mods = [] }, report, job) {
  if (!mods.length && loaderType === 'vanilla') {
    // просто ванильная версия — тоже допустимо
  }
  if (mods.length && !MODDED_LOADERS.includes(loaderType)) {
    throw new Error('Моды можно установить только на версию с загрузчиком fabric, quilt, forge или neoforge.');
  }
  const created = await doCreateVersion({ name, mcVersion, loaderType, loaderVersion }, report);
  const instanceId = created.instance.instanceId;
  const installedAll = [];
  const warnings = [];
  const notFound = [];
  const requested = mods.length;

  for (let i = 0; i < mods.length; i++) {
    const raw = mods[i];
    const spec = normalizeModSpec(raw);
    const label = spec ? spec.query || spec.projectId : JSON.stringify(raw);
    if (!spec) {
      notFound.push({ request: raw, reason: 'некорректное описание мода (нужен query или projectId)' });
      continue;
    }
    report({
      title: `Сборка «${name}»`,
      detail: `Мод ${i + 1} из ${mods.length}: ${label}`,
      current: i,
      total: mods.length,
    });
    try {
      const resolved = await resolveModSpec(spec, mcVersion, loaderType, report);
      report({ detail: `Установка: ${resolved.title || resolved.projectId}…`, current: i, total: mods.length });
      const res = await core.mods.install({
        instanceId,
        source: resolved.source,
        projectId: resolved.projectId,
        report: (p) => report({ ...p, title: `Сборка «${name}»` }),
      });
      installedAll.push(...res.installed);
      if (res.warnings && res.warnings.length) warnings.push(...res.warnings);
      report({ current: i + 1, total: mods.length });
    } catch (e) {
      notFound.push({ request: label, source: spec.source, reason: e.message });
    }
  }

  const inst = core.installer.listInstances().find((i) => i.id === instanceId);
  const finalMods = core.mods.listInstalled(instanceId);
  return {
    instance: inst ? instanceSummary(inst) : created.instance,
    requestedMods: requested,
    modsInstalledThisRun: installedAll,
    warnings,
    problems: notFound,
    installedMods: finalMods.map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })),
    note: 'Версия и моды уже доступны в лаунчере (список версий обновляется автоматически).',
  };
}

async function doLaunchGame({ instanceId, accountName }) {
  const inst = requireInstance(instanceId);
  const state = core.launcher.getState();
  if (state.running) {
    throw new Error(`Игра уже запущена (instanceId: ${state.instanceId}, pid: ${state.pid}). Сначала вызовите stop_game.`);
  }
  const wanted = accountName !== undefined && accountName !== null && String(accountName).trim() !== '' ? String(accountName).trim() : '';
  if (wanted) {
    // если ник указан явно — используем именно его, при отсутствии создаём офлайн-аккаунт с таким ником
    let acc = core.config.get().accounts.find((a) => a.type === 'offline' && a.name.toLowerCase() === wanted.toLowerCase());
    if (!acc) {
      const pub = core.accounts.addOffline(wanted);
      acc = core.config.get().accounts.find((a) => a.id === pub.id);
    }
    return await launchWithAccount(inst, acc);
  }
  const cfg = core.config.get();
  let acc =
    cfg.accounts.find((a) => a.id === cfg.selectedAccountId && a.type === 'offline') ||
    cfg.accounts.find((a) => a.type === 'offline');
  if (!acc) {
    const pub = core.accounts.addOffline('MCP_Player');
    acc = core.config.get().accounts.find((a) => a.id === pub.id);
  }
  return await launchWithAccount(inst, acc);
}

async function launchWithAccount(inst, acc) {
  const full = await core.accounts.ensureValid(acc.id);
  const logs = [];
  const report = (p = {}) => {
    if (p && p.log) {
      logs.push(String(p.log));
      if (logs.length > 80) logs.shift();
    }
  };
  const res = await core.launcher.launch({ instance: inst, account: full, report });
  return {
    ...res,
    state: core.launcher.getState(),
    account: acc.name,
    gameDir: core.paths.instanceDir(inst.id),
    logTail: logs.slice(-12),
    note: 'Игра запущена. Проверить загрузку модов можно через get_game_log, остановить — через stop_game.',
  };
}

// ------------------------------------------------------------- MCP server

const server = new McpServer(
  { name: 'for4er-launcher', version: VERSION },
  {
    instructions: [
      `MCP-сервер лаунчера For4er Launcher (${dataDir}). Позволяет собирать сборки Minecraft:`,
      '1) list_minecraft_versions — узнать актуальные версии Minecraft;',
      '2) list_loader_versions — проверить доступные загрузчики (fabric/quilt/forge/neoforge) и их версии;',
      '3) assemble_modpack — создать версию и установить моды по запросам или projectId (рекомендуемый способ собрать сборку);',
      '4) list_instances / list_installed_mods / remove_mod / toggle_mod — управление версиями и модами;',
      '5) launch_game / get_game_log / stop_game — запустить и проверить сборку.',
      'Долгие операции (assemble_modpack, create_version) возвращают jobId, если не успели завершиться за waitSeconds — опрашивайте get_job.',
      'Для модов с CurseForge нужен API-ключ в настройках лаунчера; Modrinth работает без ключа. Все изменения сразу видны в лаунчере.',
    ].join('\n'),
  }
);

server.registerTool(
  'list_instances',
  {
    title: 'Список версий лаунчера',
    description:
      'Возвращает все версии (инстансы) в лаунчере: instanceId, название, версию Minecraft, загрузчик и установленные моды. Начните с этого инструмента, чтобы увидеть текущее состояние.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe(async () => {
    const list = core.installer.listInstances().map(instanceSummary);
    return { dataDir, game: core.launcher.getState(), instancesCount: list.length, instances: list };
  })
);

server.registerTool(
  'list_minecraft_versions',
  {
    title: 'Версии Minecraft',
    description:
      'Список версий Minecraft из официального манифеста Mojang. По умолчанию — только релизы (самые новые сверху). latest — рекомендуемая версия.',
    inputSchema: {
      type: z.enum(['release', 'snapshot', 'all']).optional().describe("Тип версий: 'release' (по умолчанию), 'snapshot' или 'all'"),
      search: z.string().optional().describe('Фильтр по подстроке id, например "1.21" или "26.4"'),
      limit: z.number().int().min(1).max(100).optional().describe('Сколько версий вернуть (по умолчанию 25)'),
      refresh: z.boolean().optional().describe('Принудительно обновить манифест с сайта Mojang'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ type = 'release', search, limit = 25, refresh = false }) => {
    const res = await core.versions.listVersions(Boolean(refresh));
    const q = (search || '').trim().toLowerCase();
    const all = res.versions || [];
    const filtered = all.filter((v) => {
      if (type === 'release' && v.type !== 'release') return false;
      if (type === 'snapshot' && v.type !== 'snapshot') return false;
      if (q && !String(v.id).toLowerCase().includes(q)) return false;
      return true;
    });
    const lim = Math.max(1, Math.min(100, Number(limit) || 25));
    return {
      latest: res.latest,
      totalMatching: filtered.length,
      count: Math.min(lim, filtered.length),
      versions: filtered.slice(0, lim).map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime })),
    };
  })
);

server.registerTool(
  'list_loader_versions',
  {
    title: 'Доступные загрузчики и их версии',
    description:
      'Показывает доступные версии загрузчиков (Fabric, Quilt, Forge, NeoForge) для версии Minecraft. Если loaderType не указан — возвращает сводку по всем загрузчикам (количество и рекомендуемую версию).',
    inputSchema: {
      mcVersion: z.string().min(1).describe('Версия Minecraft, например "1.21.4" или "26.4.1"'),
      loaderType: z.enum(['fabric', 'quilt', 'forge', 'neoforge']).optional().describe('Загрузчик; если не указан — сводка по всем'),
      refresh: z.boolean().optional().describe('Обновить метаданные загрузчиков'),
      limit: z.number().int().min(1).max(100).optional().describe('Сколько версий загрузчика вернуть (по умолчанию 15)'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ mcVersion, loaderType, refresh = false, limit = 15 }) => {
    const types = loaderType ? [loaderType] : ['fabric', 'quilt', 'forge', 'neoforge'];
    const results = await Promise.all(
      types.map(async (t) => {
        try {
          const list = await core.loaders.getLoaderVersions(t, mcVersion, Boolean(refresh));
          const recommended = list.length ? (list.find((v) => v.stable) || list[0]).version : null;
          return [
            t,
            {
              ok: true,
              count: list.length,
              recommended,
              latestStable: list.find((v) => v.stable)?.version || null,
            },
          ];
        } catch (e) {
          return [t, { ok: false, count: 0, recommended: null, error: e.message }];
        }
      })
    );
    if (!loaderType) {
      const summary = {};
      for (const [t, r] of results) summary[t] = r;
      return { mcVersion, loaders: summary, vanilla: { ok: true } };
    }
    const [t, summary] = results[0];
    const list = summary.ok ? await core.loaders.getLoaderVersions(t, mcVersion, false) : [];
    const lim = Math.max(1, Math.min(100, Number(limit) || 15));
    return {
      mcVersion,
      loaderType: t,
      ok: summary.ok,
      error: summary.error,
      count: summary.count,
      recommended: summary.recommended,
      versions: list.slice(0, lim).map((v) => ({ version: v.version, label: v.label, stable: v.stable })),
    };
  })
);

server.registerTool(
  'search_mods',
  {
    title: 'Поиск модов',
    description:
      'Ищет моды для конкретной версии Minecraft и загрузчика. Можно указать instanceId (тогда версия и загрузчик берутся из него) или mcVersion + loaderType. По умолчанию источник Modrinth (не требует ключа); CurseForge требует API-ключ в настройках лаунчера.',
    inputSchema: {
      query: z.string().optional().describe('Поисковый запрос (название или тема, лучше на английском: "sodium", "jei", "shaders")'),
      source: z.enum(['modrinth', 'curseforge']).optional().describe('Источник модов, по умолчанию modrinth'),
      instanceId: z.string().optional().describe('id версии из list_instances — взять mcVersion и загрузчик из неё'),
      mcVersion: z.string().optional().describe('Версия Minecraft, если не указан instanceId'),
      loaderType: z.enum(['fabric', 'quilt', 'forge', 'neoforge']).optional().describe('Загрузчик, если не указан instanceId'),
      limit: z.number().int().min(1).max(50).optional().describe('Сколько результатов вернуть (по умолчанию 10)'),
      offset: z.number().int().min(0).optional().describe('Смещение для пагинации'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ query = '', source = 'modrinth', instanceId, mcVersion, loaderType, limit = 10, offset = 0 }) => {
    let res;
    let usedMc = mcVersion;
    let usedLoader = loaderType;
    if (instanceId) {
      const inst = requireInstance(instanceId);
      usedMc = inst.mcVersion;
      usedLoader = inst.loader ? inst.loader.type : 'vanilla';
      res = await core.mods.search({ instanceId, source, query, offset, limit });
    } else {
      if (!mcVersion) throw new Error('Укажите instanceId или mcVersion (+ loaderType).');
      if (!loaderType || !MODDED_LOADERS.includes(loaderType)) {
        if (loaderType === 'vanilla') throw new Error('На ванильную версию моды не ставятся — выберите fabric, quilt, forge или neoforge.');
        throw new Error('Укажите loaderType: fabric, quilt, forge или neoforge.');
      }
      res = await core.mods.searchFor({ source, mcVersion, loaderType, query, offset, limit });
    }
    if (res.needKey) {
      return {
        source,
        mcVersion: usedMc,
        loaderType: usedLoader,
        needKey: true,
        total: 0,
        items: [],
        note: 'Для CurseForge нужен бесплатный API-ключ: его можно получить на console.curseforge.com и вставить в настройках лаунчера (settings.curseforgeApiKey в config.json). Modrinth работает без ключа.',
      };
    }
    return {
      source,
      mcVersion: usedMc,
      loaderType: usedLoader,
      total: res.total,
      count: res.items.length,
      offset: res.offset,
      items: res.items.map((it) => ({
        projectId: it.id,
        source: it.source,
        title: it.title,
        author: it.author,
        description: it.description,
        downloads: it.downloads,
        categories: it.categories,
        installed: it.installed,
        projectUrl: it.projectUrl,
      })),
    };
  })
);

server.registerTool(
  'install_mod',
  {
    title: 'Установить мод',
    description:
      'Скачивает и устанавливает мод (последнюю совместимую с версией и загрузчиком инстанса версию) вместе с обязательными зависимостями в папку mods указанной версии. projectId берите из search_mods.',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии из list_instances'),
      projectId: z.union([z.string().min(1), z.number()]).describe('projectId мода из search_mods'),
      source: z.enum(['modrinth', 'curseforge']).optional().describe('Источник, по умолчанию modrinth'),
    },
  },
  safe(async ({ instanceId, projectId, source = 'modrinth' }) => {
    const inst = requireInstance(instanceId);
    if (!inst.loader) throw new Error('Это ванильная версия — моды можно ставить только на Fabric, Quilt, Forge или NeoForge.');
    const res = await core.mods.install({ instanceId, source, projectId });
    return {
      instanceId,
      installedThisRun: res.installed,
      warnings: res.warnings,
      installedMods: core.mods.listInstalled(instanceId).map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })),
    };
  })
);

server.registerTool(
  'install_mods',
  {
    title: 'Установить несколько модов',
    description: 'Последовательно устанавливает список модов в версию. Каждый элемент — {source?, projectId} или {source?, query} (первый результат поиска). Ошибки по отдельным модам не прерывают остальные.',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии из list_instances'),
      mods: z
        .array(
          z.object({
            source: z.enum(['modrinth', 'curseforge']).optional(),
            projectId: z.union([z.string(), z.number()]).optional(),
            query: z.string().optional(),
          })
        )
        .min(1)
        .describe('Список модов: {projectId} или {query}'),
    },
  },
  safe(async ({ instanceId, mods }) => {
    const inst = requireInstance(instanceId);
    if (!inst.loader) throw new Error('Это ванильная версия — моды можно ставить только на загрузчик.');
    const loaderType = inst.loader.type;
    const installed = [];
    const problems = [];
    const warnings = [];
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      const source = m.source === 'curseforge' ? 'curseforge' : 'modrinth';
      try {
        let projectId = m.projectId;
        if (projectId === undefined || projectId === null) {
          if (!m.query) throw new Error('нужен projectId или query');
          const found = await resolveModSpec({ source, query: m.query }, inst.mcVersion, loaderType, () => {});
          projectId = found.projectId;
        }
        const res = await core.mods.install({ instanceId, source, projectId });
        installed.push(...res.installed);
        if (res.warnings) warnings.push(...res.warnings);
      } catch (e) {
        problems.push({ request: m, reason: e.message });
      }
    }
    return {
      instanceId,
      installedThisRun: installed,
      warnings,
      problems,
      installedMods: core.mods.listInstalled(instanceId).map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })),
    };
  })
);

server.registerTool(
  'assemble_modpack',
  {
    title: 'Собрать сборку (версия + моды)',
    description:
      'Главный инструмент для сборки модпака: создаёт новую версию (выбирает рекомендованный загрузчик, если loaderVersion не указан), затем ищет и устанавливает перечисленные моды с зависимостями. mods — массив {query, source?} (например {"query":"sodium"}) или {projectId, source?}. Для ванильной сборки передайте loaderType:"vanilla" и mods:[]. Долгая операция: если не успела за waitSeconds, вернётся jobId — опрашивайте get_job.',
    inputSchema: {
      name: z.string().min(1).max(48).describe('Название новой версии в лаунчере, например "Fabric 1.21.4 — Optimized"'),
      mcVersion: z.string().min(1).describe('Версия Minecraft, например "1.21.4"'),
      loaderType: z.enum(LOADER_TYPES).optional().describe('Загрузчик: fabric (по умолчанию), quilt, forge, neoforge или vanilla'),
      loaderVersion: z.string().optional().describe('Версия загрузчика; если не указана — берётся рекомендуемая (для нестабильных может быть beta)'),
      mods: z
        .array(
          z.object({
            source: z.enum(['modrinth', 'curseforge']).optional().describe('Источник, по умолчанию modrinth'),
            query: z.string().optional().describe('Поисковый запрос, берётся первый результат'),
            projectId: z.union([z.string(), z.number()]).optional().describe('Точный projectId из search_mods'),
          })
        )
        .optional()
        .describe('Список модов для установки; можно пустой для чистой версии'),
      waitSeconds: z.number().min(0).max(50).optional().describe('Сколько секунд ждать завершения до возврата jobId (по умолчанию 25)'),
    },
  },
  safe(async ({ name, mcVersion, loaderType = 'fabric', loaderVersion = '', mods = [], waitSeconds = 25 }) => {
    const job = startJob('assemble_modpack', `Сборка «${name}»`, (report, j) =>
      doAssembleModpack({ name, mcVersion, loaderType, loaderVersion, mods }, report, j)
    );
    await waitJob(job, waitSeconds);
    return jobSnapshot(job, { logs: 12 });
  })
);

server.registerTool(
  'create_version',
  {
    title: 'Создать версию',
    description:
      'Создаёт версию Minecraft (ванильную или с загрузчиком) без модов. Для сборки с модами используйте assemble_modpack. Если loaderVersion не указан — выбирается рекомендуемая версия загрузчика. Долгая операция (jobId + get_job).',
    inputSchema: {
      name: z.string().min(1).max(48).describe('Название версии в лаунчере'),
      mcVersion: z.string().min(1).describe('Версия Minecraft, например "1.21.4"'),
      loaderType: z.enum(LOADER_TYPES).optional().describe('Загрузчик, по умолчанию vanilla'),
      loaderVersion: z.string().optional().describe('Версия загрузчика (необязательно)'),
      waitSeconds: z.number().min(0).max(50).optional().describe('Сколько секунд ждать завершения (по умолчанию 25)'),
    },
  },
  safe(async ({ name, mcVersion, loaderType = 'vanilla', loaderVersion = '', waitSeconds = 25 }) => {
    if (loaderType === 'vanilla' && loaderVersion) loaderVersion = '';
    const job = startJob('create_version', `Создание версии «${name}»`, (report) =>
      doCreateVersion({ name, mcVersion, loaderType, loaderVersion }, report)
    );
    await waitJob(job, waitSeconds);
    return jobSnapshot(job, { logs: 10 });
  })
);

server.registerTool(
  'get_job',
  {
    title: 'Статус фоновой задачи',
    description: 'Возвращает статус, прогресс, результат или ошибку задачи assemble_modpack / create_version по jobId.',
    inputSchema: {
      jobId: z.string().min(1).describe('jobId из ответа assemble_modpack / create_version'),
      logs: z.number().int().min(0).max(120).optional().describe('Сколько последних строк лога вернуть (по умолчанию 15)'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ jobId, logs = 15 }) => {
    const job = jobs.get(jobId);
    if (!job) throw new Error(`Задача ${jobId} не найдена (возможно, сервер был перезапущен или задача устарела).`);
    return jobSnapshot(job, { logs });
  })
);

server.registerTool(
  'list_installed_mods',
  {
    title: 'Установленные моды версии',
    description: 'Список файлов модов в папке mods указанной версии (включая выключенные).',
    inputSchema: { instanceId: z.string().min(1).describe('id версии из list_instances') },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ instanceId }) => {
    requireInstance(instanceId);
    const mods = core.mods.listInstalled(instanceId);
    return {
      instanceId,
      count: mods.length,
      modsDir: core.paths.instanceModsDir(instanceId),
      mods: mods.map((m) => ({ fileName: m.fileName, name: m.displayName, sizeBytes: m.size, disabled: m.disabled })),
    };
  })
);

server.registerTool(
  'remove_mod',
  {
    title: 'Удалить мод',
    description: 'Удаляет файл мода из папки mods версии. fileName — из list_installed_mods / list_instances.',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии'),
      fileName: z.string().min(1).describe('Имя файла мода, например sodium-fabric-0.6.13+mc1.21.4.jar'),
    },
    annotations: { destructiveHint: true },
  },
  safe(async ({ instanceId, fileName }) => {
    requireInstance(instanceId);
    const list = core.mods.removeMod(instanceId, fileName);
    return { instanceId, removed: fileName, mods: list.map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })) };
  })
);

server.registerTool(
  'toggle_mod',
  {
    title: 'Включить/выключить мод',
    description: 'Переключает мод: переименовывает файл в .disabled (выключить) или обратно (включить).',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии'),
      fileName: z.string().min(1).describe('Текущее имя файла мода (можно с .disabled)'),
    },
  },
  safe(async ({ instanceId, fileName }) => {
    requireInstance(instanceId);
    const list = core.mods.toggleMod(instanceId, fileName);
    return { instanceId, mods: list.map((m) => ({ fileName: m.fileName, name: m.displayName, disabled: m.disabled })) };
  })
);

server.registerTool(
  'delete_instance',
  {
    title: 'Удалить версию',
    description: 'Полностью удаляет версию из лаунчера вместе с её файлами, сохранениями и модами. Действие необратимо.',
    inputSchema: { instanceId: z.string().min(1).describe('id версии из list_instances') },
    annotations: { destructiveHint: true },
  },
  safe(async ({ instanceId }) => {
    requireInstance(instanceId);
    const game = core.launcher.getState();
    if (game.running && game.instanceId === instanceId) {
      throw new Error('Версия запущена. Сначала остановите игру (stop_game).');
    }
    core.installer.deleteInstance(instanceId);
    const cfg = core.config.get();
    if (cfg.selectedInstanceId === instanceId) {
      const rest = core.installer.listInstances();
      core.config.setSelectedInstance(rest[0]?.id || null);
    }
    return {
      deleted: instanceId,
      instances: core.installer.listInstances().map((i) => ({ instanceId: i.id, name: i.name, mcVersion: i.mcVersion, loaderType: i.loader ? i.loader.type : 'vanilla' })),
    };
  })
);

server.registerTool(
  'launch_game',
  {
    title: 'Запустить игру',
    description:
      'Запускает указанную версию Minecraft через лаунчер (с авто-подбором Java и проверкой файлов). Без accountName использует выбранный офлайн-аккаунт лаунчера (или создаёт MCP_Player). Если accountName указан явно — играет с этим ником, создавая офлайн-аккаунт при необходимости. Возвращает pid и состояние; для проверки загрузки модов используйте get_game_log.',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии из list_instances'),
      accountName: z.string().optional().describe('Ник офлайн-аккаунта (необязательно; по умолчанию — выбранный в лаунчере офлайн-аккаунт)'),
    },
  },
  safe(async ({ instanceId, accountName }) => {
    return await doLaunchGame({ instanceId, accountName });
  })
);

server.registerTool(
  'get_game_state',
  {
    title: 'Состояние игры',
    description: 'Текущее состояние запущенной игры (running, instanceId, pid) и размер лога последней версии.',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  safe(async () => {
    const state = core.launcher.getState();
    let logAvailable = false;
    if (state.instanceId) {
      logAvailable = Boolean(readGameLog(state.instanceId, 5));
    }
    return { state, logAvailable };
  })
);

server.registerTool(
  'get_game_log',
  {
    title: 'Лог игры',
    description:
      'Последние строки logs/latest.log указанной версии Minecraft. Полезно, чтобы убедиться, что моды загрузились и игра дошла до меню, или найти причину краша.',
    inputSchema: {
      instanceId: z.string().min(1).describe('id версии из list_instances'),
      lines: z.number().int().min(1).max(200).optional().describe('Сколько последних строк вернуть (по умолчанию 40)'),
    },
    annotations: { readOnlyHint: true },
  },
  safe(async ({ instanceId, lines = 40 }) => {
    requireInstance(instanceId);
    const file = path.join(core.paths.instanceDir(instanceId), 'logs', 'latest.log');
    const text = readGameLog(instanceId, lines);
    if (!text) {
      return { instanceId, exists: false, lines: [], note: 'Лог ещё не создан — игра для этой версии ещё не запускалась.' };
    }
    return { instanceId, exists: true, logFile: file, lines: text.split(/\r?\n/) };
  })
);

server.registerTool(
  'stop_game',
  {
    title: 'Остановить игру',
    description: 'Останавливает запущенную лаунчером игру (taskkill по дереву процессов).',
    inputSchema: {},
  },
  safe(async () => {
    const before = core.launcher.getState();
    if (!before.running) return { stopped: false, state: before, note: 'Игра не запущена.' };
    await core.launcher.stop();
    return { stopped: true, state: core.launcher.getState() };
  })
);

// ------------------------------------------------------------------- start

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log(`started v${VERSION}, dataDir=${dataDir}`);
}

process.on('uncaughtException', (e) => {
  log('uncaughtException:', e && e.stack ? e.stack : String(e));
});
process.on('unhandledRejection', (e) => {
  log('unhandledRejection:', e && e.stack ? e.stack : String(e));
});

main().catch((e) => {
  log('fatal:', e && e.stack ? e.stack : String(e));
  process.exit(1);
});
