'use strict';

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('./util');

function defaults() {
  return {
    version: 1,
    accounts: [],
    selectedAccountId: null,
    selectedInstanceId: null,
    settings: {
      memoryMb: 4096,
      javaPath: '',
      curseforgeApiKey: '',
      msaClientId: '',
      showConsole: false,
      autoUpdate: true,
      minecraftDir: '',
      themeAccent: '',
      themeAccent2: '',
      themeBg: '',
    },
  };
}

class ConfigStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = this._load();
  }

  _load() {
    const def = defaults();
    let raw = null;
    try {
      raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch {
      return def;
    }
    if (!raw || typeof raw !== 'object') return def;
    const data = {
      ...def,
      ...raw,
      settings: { ...def.settings, ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}) },
    };
    if (!Array.isArray(data.accounts)) data.accounts = [];
    data.accounts = data.accounts.filter((a) => a && typeof a === 'object' && a.id && a.type && a.name);
    if (!data.accounts.some((a) => a.id === data.selectedAccountId)) {
      data.selectedAccountId = data.accounts[0]?.id || null;
    }
    // нормализуем числовые настройки
    data.settings.memoryMb = Math.max(512, Math.min(65536, Number(data.settings.memoryMb) || 4096));
    return data;
  }

  get() {
    return this.data;
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeJsonAtomic(this.filePath, this.data);
  }

  updateSettings(patch) {
    const s = this.data.settings;
    if (patch && typeof patch === 'object') {
      if (patch.memoryMb !== undefined) {
        s.memoryMb = Math.max(512, Math.min(65536, Math.round(Number(patch.memoryMb) || 4096)));
      }
      if (patch.javaPath !== undefined) s.javaPath = String(patch.javaPath || '').trim();
      if (patch.curseforgeApiKey !== undefined) s.curseforgeApiKey = String(patch.curseforgeApiKey || '').trim();
      if (patch.msaClientId !== undefined) s.msaClientId = String(patch.msaClientId || '').trim();
      if (patch.showConsole !== undefined) s.showConsole = Boolean(patch.showConsole);
      if (patch.autoUpdate !== undefined) s.autoUpdate = Boolean(patch.autoUpdate);
      if (patch.minecraftDir !== undefined) s.minecraftDir = String(patch.minecraftDir || '').trim();
      for (const key of ['themeAccent', 'themeAccent2', 'themeBg']) {
        if (patch[key] !== undefined) {
          const v = String(patch[key] || '').trim();
          s[key] = /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : '';
        }
      }
    }
    this.save();
    return s;
  }

  setSelectedInstance(id) {
    this.data.selectedInstanceId = id || null;
    this.save();
  }
}

module.exports = { ConfigStore, defaults };
