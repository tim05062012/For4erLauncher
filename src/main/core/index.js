'use strict';

const { Paths } = require('./paths');
const http = require('./http');
const { ConfigStore } = require('./config');
const { VersionService } = require('./versions');
const { LoaderService } = require('./loaders');
const { JavaService } = require('./java');
const { Installer } = require('./installer');
const { GameLauncher } = require('./launch');
const { AccountService } = require('./accounts');
const { ModService } = require('./mods');

/**
 * Создаёт все сервисы лаунчера. Не зависит от Electron — используется и в тестах.
 */
function createCore({ dataDir, onAuthEvent, onGameState } = {}) {
  if (!dataDir) throw new Error('createCore: не указана папка данных');
  const paths = new Paths(dataDir);
  const config = new ConfigStore(paths.configFile);
  paths.setMinecraftDir(config.get().settings.minecraftDir || '');
  const versions = new VersionService(paths, http);
  const loaders = new LoaderService(paths, http);
  const java = new JavaService(paths, http);
  const installer = new Installer({
    paths,
    http,
    versions,
    loaders,
    java,
    getSettings: () => config.get().settings,
  });
  const accounts = new AccountService({
    paths,
    http,
    config,
    onAuthStatus: (s) => onAuthEvent && onAuthEvent(s),
  });
  const launcher = new GameLauncher({
    paths,
    versions,
    java,
    installer,
    getSettings: () => config.get().settings,
    onState: (s) => onGameState && onGameState(s),
  });
  const mods = new ModService({ paths, http, config });

  return { dataDir, paths, http, config, versions, loaders, java, installer, accounts, launcher, mods };
}

module.exports = { createCore };
