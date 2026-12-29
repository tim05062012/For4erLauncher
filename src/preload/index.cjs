'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const CALLS = {
  appInfo: 'app:info',
  minimize: 'window:minimize',
  toggleMaximize: 'window:toggleMaximize',
  close: 'window:close',
  openExternal: 'shell:openExternal',
  openDataFolder: 'path:openData',
  copyText: 'clipboard:write',

  getUpdateState: 'update:getState',
  checkUpdates: 'update:check',
  installUpdate: 'update:install',
  openUpdateRelease: 'update:openRelease',

  getState: 'config:get',
  updateSettings: 'settings:update',
  browseJava: 'settings:browseJava',
  browseMinecraftFolder: 'settings:browseMinecraftFolder',
  openMcFolder: 'path:openMcFolder',

  addOfflineAccount: 'accounts:addOffline',
  removeAccount: 'accounts:remove',
  selectAccount: 'accounts:select',
  startMicrosoftLogin: 'accounts:startMicrosoft',
  cancelMicrosoftLogin: 'accounts:cancelMicrosoft',
  getAvatar: 'accounts:avatar',

  listVersions: 'versions:list',
  listLoaders: 'loaders:list',

  listInstances: 'instances:list',
  createInstance: 'instances:create',
  deleteInstance: 'instances:delete',
  selectInstance: 'instances:select',
  openInstanceFolder: 'instances:openFolder',

  launchGame: 'game:launch',
  stopGame: 'game:stop',
  getGameState: 'game:state',

  searchMods: 'mods:search',
  getContentCategories: 'mods:categories',
  listInstalledMods: 'mods:installed',
  installMod: 'mods:install',
  removeMod: 'mods:remove',
  toggleMod: 'mods:toggle',
  openModsFolder: 'mods:openFolder',
};

const EVENTS = new Set(['task:event', 'auth:event', 'game:state', 'window:state', 'update:state', 'instances:changed']);

const api = {};
for (const [name, channel] of Object.entries(CALLS)) {
  api[name] = (...args) => ipcRenderer.invoke(channel, ...args);
}
api.on = (event, callback) => {
  if (!EVENTS.has(event) || typeof callback !== 'function') return () => {};
  const listener = (_e, payload) => {
    try {
      callback(payload);
    } catch (err) {
      console.error('listener error', err);
    }
  };
  ipcRenderer.on(event, listener);
  return () => ipcRenderer.removeListener(event, listener);
};

contextBridge.exposeInMainWorld('for4er', api);
