'use strict';

const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { createCore } = require('./core');
const { registerIpc } = require('./ipc');
const { UpdateService } = require('./core/updater');

const APP_NAME = 'For4er Launcher';
app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.for4er.launcher');

// Отдельная папка userData для тестовых/параллельных запусков (чтобы не конфликтовать с запущенным лаунчером)
if (process.env.FOR4ER_USER_DATA) {
  try {
    app.setPath('userData', path.resolve(process.env.FOR4ER_USER_DATA));
  } catch {}
}

// Единый экземпляр приложения
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let core = null;
let updater = null;
let watcherTimer = null;
let updateTimer = null;

function dataDir() {
  if (process.env.FOR4ER_DATA_DIR) return path.resolve(process.env.FOR4ER_DATA_DIR);
  return path.join(app.getPath('appData'), 'For4erLauncher');
}

function resolveRendererFile() {
  const candidates = [
    path.join(__dirname, '..', '..', 'dist', 'renderer', 'index.html'),
    path.join(__dirname, '..', 'renderer', 'index.html'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function sendToWin(win, channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/** Определяет, как запущен лаунчер: портативный exe (можно самообновляться), распакованная сборка или dev. */
function detectUpdateKind() {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  if (portable && fs.existsSync(portable)) return { kind: 'portable', portableExePath: portable };
  if (app.isPackaged) return { kind: 'unpacked', portableExePath: '' };
  return { kind: 'dev', portableExePath: '' };
}

/** Автоматическая проверка обновлений (не чаще, чем раз в minGapMs). */
async function maybeAutoCheck(minGapMs = 0) {
  if (!updater) return;
  try {
    const settings = (core && core.config.get().settings) || {};
    if (settings.autoUpdate === false) return;
    const st = updater.getState();
    if (['downloading', 'ready', 'restarting'].includes(st.status)) return;
    if (updater._checking) return;
    if (minGapMs && Date.now() - (updater._lastCheckAt || 0) < minGapMs) return;
    await updater.check({ silent: true });
  } catch {}
}

/** Следит за папкой versions: версии/моды, созданные извне (например, через MCP), появляются в UI сами. */
function startInstancesWatcher() {
  if (!core) return;
  let lastSig = null;
  const compute = () => {
    try {
      const list = core.installer.listInstances();
      const parts = list.map((i) => {
        let mods = '';
        try {
          mods = fs.readdirSync(core.paths.instanceModsDir(i.id)).sort().join(',');
        } catch {}
        return `${i.id}|${i.name}|${i.mcVersion}|${i.createdAt}|${mods}`;
      });
      return { sig: JSON.stringify(parts), list };
    } catch {
      return { sig: '[]', list: [] };
    }
  };
  const initial = compute();
  lastSig = initial.sig;
  watcherTimer = setInterval(() => {
    const cur = compute();
    if (cur.sig === lastSig) return;
    const first = lastSig === null;
    lastSig = cur.sig;
    if (!first && mainWindow) {
      sendToWin(mainWindow, 'instances:changed', { instances: cur.list, tick: Date.now() });
    }
  }, 2500);
  if (watcherTimer.unref) watcherTimer.unref();
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    frame: false,
    show: false,
    backgroundColor: '#07040d',
    title: APP_NAME,
    icon: path.join(__dirname, '..', '..', 'resources', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      webSecurity: true,
    },
  });

  win.setMenuBarVisibility(false);

  win.once('ready-to-show', () => {
    win.show();
    win.focus();
  });
  win.on('maximize', () => sendToWin(win, 'window:state', { maximized: true }));
  win.on('unmaximize', () => sendToWin(win, 'window:state', { maximized: false }));
  win.on('focus', () => {
    // при возвращении к окну проверяем обновления, но не чаще раза в 30 минут
    maybeAutoCheck(30 * 60 * 1000);
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Внешние ссылки — только в системный браузер
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const current = win.webContents.getURL();
    if (url !== current) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });

  win.loadFile(resolveRendererFile());
  mainWindow = win;
  return win;
}

if (gotLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      const dir = dataDir();
      fs.mkdirSync(dir, { recursive: true });
      core = createCore({
        dataDir: dir,
        onAuthEvent: (status) => {
          if (mainWindow) sendToWin(mainWindow, 'auth:event', status);
        },
        onGameState: (state) => {
          if (mainWindow) sendToWin(mainWindow, 'game:state', state);
        },
      });

      // --- автообновление
      const uk = detectUpdateKind();
      updater = new UpdateService({
        currentVersion: app.getVersion(),
        paths: core.paths,
        http: core.http,
        kind: uk.kind,
        portableExePath: uk.portableExePath,
        apiBase: process.env.FOR4ER_UPDATE_API_BASE || 'https://api.github.com',
        emit: (state) => {
          if (mainWindow) sendToWin(mainWindow, 'update:state', state);
        },
        onApply: () => {
          // даём IPC-ответу и рендереру дойти до конца, затем выходим — PowerShell-скрипт подменит exe и запустит новый
          setTimeout(() => {
            if (watcherTimer) clearInterval(watcherTimer);
            if (updateTimer) clearInterval(updateTimer);
            app.quit();
            setTimeout(() => app.exit(0), 1800);
          }, 450);
        },
        waitPids: [process.pid],
      });

      registerIpc({ core, getWindow: () => mainWindow, updater });
      createWindow();
      startInstancesWatcher();

      // фоновая проверка обновлений: через пару секунд после старта и далее раз в 2 часа
      setTimeout(() => maybeAutoCheck(0), 2500);
      updateTimer = setInterval(() => maybeAutoCheck(0), 2 * 60 * 60 * 1000);
      if (updateTimer.unref) updateTimer.unref();
    } catch (e) {
      console.error('Ошибка запуска лаунчера:', e);
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    if (watcherTimer) clearInterval(watcherTimer);
    if (updateTimer) clearInterval(updateTimer);
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
