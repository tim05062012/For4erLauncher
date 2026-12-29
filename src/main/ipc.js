'use strict';

const path = require('path');
const fs = require('fs');
const { ipcMain, shell, dialog, app, clipboard } = require('electron');
const { changeMinecraftDir, normalizeCustomRoot, calcLocations } = require('./core/minecraft-dir');

function sanitizeError(e) {
  const msg = e && e.message ? String(e.message) : String(e);
  return msg.length > 4000 ? `${msg.slice(0, 4000)}…` : msg;
}

function registerIpc({ core, getWindow, updater = null }) {
  const isTrusted = (event) => {
    const win = getWindow();
    return Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
  };

  const send = (channel, payload) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };

  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrusted(event)) return { ok: false, error: 'Доступ запрещён' };
      try {
        const data = await fn(...args);
        return { ok: true, data };
      } catch (e) {
        return { ok: false, error: sanitizeError(e), code: e && e.code ? e.code : undefined };
      }
    });
  };

  let taskSeq = 0;
  async function runTask({ channel, title, extra = {} }, fn) {
    const taskId = `${Date.now()}-${++taskSeq}`;
    send('task:event', { type: 'start', taskId, channel, title, ...extra });
    let current = { title };
    const report = (p = {}) => {
      if (!p || typeof p !== 'object') return;
      const { log, ...rest } = p;
      if (log !== undefined) {
        send('task:event', { type: 'log', taskId, channel, line: String(log).slice(0, 2000) });
      }
      const keys = Object.keys(rest).filter((k) => rest[k] !== undefined);
      if (keys.length) {
        for (const k of keys) current[k] = rest[k];
        send('task:event', { type: 'progress', taskId, channel, ...current });
      }
    };
    try {
      const result = await fn(report);
      send('task:event', { type: 'end', taskId, channel, ok: true });
      return result;
    } catch (e) {
      send('task:event', { type: 'end', taskId, channel, ok: false, error: sanitizeError(e) });
      throw e;
    }
  }

  const pathsInfo = () => ({
    dataDir: core.paths.dataDir,
    mcDir: core.paths.mcDir,
    instancesDir: core.paths.instancesDir,
    defaultMcDir: core.paths.defaultMcDir,
    defaultInstancesDir: core.paths.defaultInstancesDir,
    customRoot: core.paths.customRoot || '',
    isCustom: Boolean(core.paths.isCustomMinecraftDir),
  });

  const snapshot = () => {
    const cfg = core.config.get();
    return {
      settings: { ...cfg.settings },
      accounts: core.accounts.listPublic(),
      selectedAccountId: cfg.selectedAccountId,
      selectedInstanceId: cfg.selectedInstanceId,
      game: core.launcher.getState(),
      paths: pathsInfo(),
    };
  };

  // ------------------------------------------------------------------- app

  handle('app:info', () => ({
    appName: 'For4er Launcher',
    version: app.getVersion(),
    electron: process.versions.electron,
    dataDir: core.dataDir,
    platform: process.platform,
  }));

  handle('window:minimize', () => {
    const w = getWindow();
    if (w) w.minimize();
    return true;
  });
  handle('window:toggleMaximize', () => {
    const w = getWindow();
    if (!w) return false;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
    return w.isMaximized();
  });
  handle('window:close', () => {
    const w = getWindow();
    if (w) w.close();
    return true;
  });

  handle('shell:openExternal', async (url) => {
    const s = String(url || '');
    if (!/^https?:\/\//i.test(s) || s.length > 2048) throw new Error('Недопустимая ссылка');
    await shell.openExternal(s);
    return true;
  });

  handle('path:openData', async () => {
    fs.mkdirSync(core.dataDir, { recursive: true });
    const err = await shell.openPath(core.dataDir);
    if (err) throw new Error(err);
    return true;
  });

  handle('clipboard:write', (text) => {
    clipboard.writeText(String(text ?? '').slice(0, 1000));
    return true;
  });

  // ---------------------------------------------------------------- config

  handle('config:get', () => snapshot());

  handle('settings:update', async (patch) => {
    patch = patch && typeof patch === 'object' ? { ...patch } : {};
    let migration = null;
    let dirChange = null;
    if (Object.prototype.hasOwnProperty.call(patch, 'minecraftDir')) {
      const rawDir = patch.minecraftDir;
      const doMigrate = patch.migrate !== false;
      delete patch.migrate;
      const normalized = normalizeCustomRoot(core.paths, rawDir);
      const next = calcLocations(core.paths, normalized);
      const willChange =
        path.resolve(next.mcDir).toLowerCase() !== path.resolve(core.paths.mcDir).toLowerCase() ||
        path.resolve(next.instancesDir).toLowerCase() !== path.resolve(core.paths.instancesDir).toLowerCase();
      if (willChange) {
        dirChange = await runTask({ channel: 'migrate', title: 'Смена папки Minecraft' }, async (report) => {
          return await changeMinecraftDir(core, { dir: rawDir, migrate: doMigrate, report });
        });
        migration = dirChange.migration;
        patch.minecraftDir = dirChange.customRoot;
      } else {
        patch.minecraftDir = normalized;
      }
    }
    const settings = core.config.updateSettings(patch);
    if (patch && patch.autoUpdate === true && updater) {
      // включили автообновление — сразу проверяем в фоне
      updater.check({ silent: true }).catch(() => {});
    }
    return { settings: { ...settings }, ...snapshot(), migration, dirChange };
  });

  handle('settings:browseMinecraftFolder', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Выберите папку Minecraft',
      defaultPath: core.paths.mcDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  handle('path:openMcFolder', async () => {
    fs.mkdirSync(core.paths.mcDir, { recursive: true });
    const err = await shell.openPath(core.paths.mcDir);
    if (err) throw new Error(err);
    return true;
  });

  // ------------------------------------------------------------- обновления

  handle('update:getState', () => (updater ? updater.getState() : null));

  handle('update:check', async () => {
    if (!updater) throw new Error('Сервис обновлений недоступен');
    return await updater.check({ silent: false });
  });

  handle('update:install', async () => {
    if (!updater) throw new Error('Сервис обновлений недоступен');
    const res = await updater.installUpdate();
    if (res.manual) {
      const url = res.url || updater.state.releaseUrl;
      if (url && /^https?:\/\//i.test(url)) await shell.openExternal(url);
      return { manual: true, started: false, url };
    }
    return res;
  });

  handle('update:openRelease', async () => {
    if (!updater) throw new Error('Сервис обновлений недоступен');
    const url = updater.state.releaseUrl || updater.releasePageUrl();
    if (!/^https?:\/\//i.test(url)) throw new Error('Некорректная ссылка на релиз');
    await shell.openExternal(url);
    return true;
  });

  handle('settings:browseJava', async () => {
    const win = getWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Выберите java.exe или javaw.exe',
      properties: ['openFile'],
      filters: [{ name: 'Java', extensions: ['exe'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  // -------------------------------------------------------------- accounts

  handle('accounts:addOffline', (name) => {
    core.accounts.addOffline(name);
    return snapshot();
  });

  handle('accounts:remove', (id) => {
    core.accounts.remove(String(id || ''));
    return snapshot();
  });

  handle('accounts:select', (id) => {
    core.accounts.select(String(id || ''));
    core.config.save();
    return snapshot();
  });

  handle('accounts:startMicrosoft', async () => {
    return await core.accounts.startMicrosoftLogin();
  });

  handle('accounts:cancelMicrosoft', () => {
    core.accounts.cancelMicrosoftLogin();
    return true;
  });

  handle('accounts:avatar', async (id) => {
    return await core.accounts.getAvatar(String(id || ''));
  });

  // -------------------------------------------------------------- versions

  handle('versions:list', async (force = false) => {
    return await runTask({ channel: 'versions', title: 'Загрузка списка версий Minecraft…' }, async () => {
      return await core.versions.listVersions(Boolean(force));
    });
  });

  handle('loaders:list', async (mcVersion, force = false) => {
    const mc = String(mcVersion || '');
    if (!mc) throw new Error('Не выбрана версия Minecraft');
    const types = ['fabric', 'quilt', 'forge', 'neoforge'];
    const results = await Promise.all(
      types.map(async (t) => {
        try {
          const versions = await core.loaders.getLoaderVersions(t, mc, Boolean(force));
          return [t, { ok: true, versions }];
        } catch (e) {
          return [t, { ok: false, versions: [], error: sanitizeError(e) }];
        }
      })
    );
    const out = { vanilla: { ok: true, versions: [] } };
    for (const [t, r] of results) out[t] = r;
    return out;
  });

  // ------------------------------------------------------------- instances

  handle('instances:list', () => ({ instances: core.installer.listInstances() }));

  handle('instances:create', async (opts) => {
    return await runTask(
      { channel: 'create', title: `Создание версии «${String((opts && opts.name) || '').trim()}»` },
      async (report) => {
        const instance = await core.installer.createInstance(opts || {}, report);
        core.config.setSelectedInstance(instance.id);
        return { instance, snapshot: snapshot() };
      }
    );
  });

  handle('instances:delete', (id) => {
    const game = core.launcher.getState();
    if (game.running && game.instanceId === id) {
      throw new Error('Эта версия запущена. Сначала закройте игру.');
    }
    core.installer.deleteInstance(String(id || ''));
    const cfg = core.config.get();
    if (cfg.selectedInstanceId === id) {
      const rest = core.installer.listInstances();
      core.config.setSelectedInstance(rest[0]?.id || null);
    }
    return snapshot();
  });

  handle('instances:select', (id) => {
    core.config.setSelectedInstance(String(id || ''));
    return snapshot();
  });

  handle('instances:openFolder', async (id) => {
    if (!id || /[\\/]/.test(String(id))) throw new Error('Некорректная версия');
    const dir = core.paths.instanceDir(String(id));
    if (!fs.existsSync(dir)) throw new Error('Папка версии не найдена');
    const err = await shell.openPath(dir);
    if (err) throw new Error(err);
    return true;
  });

  // ------------------------------------------------------------------ game

  handle('game:launch', async ({ instanceId, accountId } = {}) => {
    return await runTask({ channel: 'launch', title: 'Запуск игры' }, async (report) => {
      const inst = core.installer.listInstances().find((i) => i.id === instanceId);
      if (!inst) throw new Error('Версия не найдена. Создайте её заново.');
      if (!accountId) throw new Error('Сначала выберите или создайте аккаунт.');
      report({ title: 'Запуск игры', detail: 'Проверка аккаунта…' });
      const account = await core.accounts.ensureValid(accountId);
      return await core.launcher.launch({ instance: inst, account, report });
    });
  });

  handle('game:stop', async () => {
    await core.launcher.stop();
    return core.launcher.getState();
  });

  handle('game:state', () => core.launcher.getState());

  // ------------------------------------------------------------------ mods

  handle('mods:search', async (opts) => {
    return await core.mods.search(opts || {});
  });

  handle('mods:categories', async (opts) => {
    return await core.mods.categories({
      source: String((opts && opts.source) || 'modrinth'),
      contentType: String((opts && opts.contentType) || 'mod'),
    });
  });

  handle('mods:installed', (instanceId, contentType = 'mod') =>
    core.mods.listInstalled(String(instanceId || ''), String(contentType || 'mod'))
  );

  handle('mods:install', async ({ instanceId, source, projectId, contentType = 'mod' } = {}) => {
    const ct = String(contentType || 'mod');
    return await runTask({ channel: 'mod', title: 'Установка контента' }, async (report) => {
      const res = await core.mods.install({
        instanceId: String(instanceId || ''),
        source: String(source || ''),
        projectId,
        contentType: ct,
        report,
      });
      return { ...res, list: core.mods.listInstalled(String(instanceId || ''), ct) };
    });
  });

  handle('mods:remove', ({ instanceId, fileName, contentType = 'mod' } = {}) => {
    const ct = String(contentType || 'mod');
    const list = core.mods.removeMod(String(instanceId || ''), String(fileName || ''), ct);
    return { list };
  });

  handle('mods:toggle', ({ instanceId, fileName, contentType = 'mod' } = {}) => {
    const ct = String(contentType || 'mod');
    const list = core.mods.toggleMod(String(instanceId || ''), String(fileName || ''), ct);
    return { list };
  });

  handle('mods:openFolder', async (instanceId, contentType = 'mod') => {
    const dir = core.mods.openContentDir(String(instanceId || ''), String(contentType || 'mod'));
    const err = await shell.openPath(dir);
    if (err) throw new Error(err);
    return true;
  });

  return { send };
}

module.exports = { registerIpc };
