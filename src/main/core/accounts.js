'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { writeJsonAtomic } = require('./util');
const { sleep, isAbort } = require('./http');

// Публичный client id Prism Launcher (открытый исходный код, GPL-3.0).
// Его можно переопределить в настройках лаунчера своим Azure Application (public client).
const DEFAULT_MSA_CLIENT_ID = 'c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb';
const AUTH_BASE = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPE = 'XboxLive.signin offline_access';
const FORM_HEADERS = {
  'Content-Type': 'application/x-www-form-urlencoded',
  Accept: 'application/json',
};
const NICKS_RE = /^[A-Za-z0-9_]{3,16}$/;

const XSTS_ERRORS = {
  2148916233: 'У аккаунта Microsoft нет профиля Xbox Live. Зайдите на minecraft.net и создайте профиль.',
  2148916235: 'Xbox Live недоступен в вашем регионе.',
  2148916236: 'Требуется подтверждение возраста или региона в аккаунте Xbox.',
  2148916237: 'Требуется подтверждение возраста или региона в аккаунте Xbox.',
  2148916238: 'Детский аккаунт Microsoft: нужно согласие родителя в семейной группе.',
  2148916227: 'Аккаунт Xbox Live заблокирован.',
};

function offlineUuid(name) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseJsonBody(buf, fallback = null) {
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return fallback;
  }
}

class AccountService {
  constructor({ paths, http, config, onAuthStatus }) {
    this.paths = paths;
    this.http = http;
    this.config = config;
    this.onAuthStatus = onAuthStatus || (() => {});
    this._authAbort = null;
    this._authSeq = 0;
  }

  _accounts() {
    return this.config.get().accounts;
  }

  toPublic(acc) {
    return {
      id: acc.id,
      type: acc.type,
      name: acc.name,
      uuid: acc.uuid,
      skinUrl: acc.skinUrl || '',
      expiresAt: acc.expiresAt || 0,
    };
  }

  listPublic() {
    return this._accounts().map((a) => this.toPublic(a));
  }

  _clientId() {
    const s = this.config.get().settings || {};
    return String(s.msaClientId || '').trim() || DEFAULT_MSA_CLIENT_ID;
  }

  // ---------------------------------------------------------------- offline

  addOffline(rawName) {
    const name = String(rawName || '').trim();
    if (!NICKS_RE.test(name)) {
      throw new Error('Ник: от 3 до 16 символов — латинские буквы, цифры и «_».');
    }
    const data = this.config.get();
    if (data.accounts.some((a) => a.type === 'offline' && a.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('Такой пиратский аккаунт уже добавлен.');
    }
    const acc = {
      id: crypto.randomUUID(),
      type: 'offline',
      name,
      uuid: offlineUuid(name),
      accessToken: '0',
      createdAt: Date.now(),
    };
    data.accounts.push(acc);
    data.selectedAccountId = acc.id;
    this.config.save();
    return this.toPublic(acc);
  }

  remove(id) {
    const data = this.config.get();
    const idx = data.accounts.findIndex((a) => a.id === id);
    if (idx < 0) return;
    data.accounts.splice(idx, 1);
    if (data.selectedAccountId === id) {
      data.selectedAccountId = data.accounts[0]?.id || null;
    }
    this.config.save();
  }

  select(id) {
    const data = this.config.get();
    if (!data.accounts.some((a) => a.id === id)) throw new Error('Аккаунт не найден');
    data.selectedAccountId = id;
    this.config.save();
    return this.listPublic();
  }

  // -------------------------------------------------------------- microsoft

  _emitAuth(status) {
    try {
      this.onAuthStatus(status);
    } catch {}
  }

  cancelMicrosoftLogin(silent = false) {
    this._authSeq++;
    if (this._authAbort) {
      try {
        this._authAbort.abort();
      } catch {}
      this._authAbort = null;
      if (!silent) this._emitAuth({ state: 'cancelled' });
    }
  }

  _rawForm(url, params, { signal, retries = 0, timeout = 25000 } = {}) {
    return this.http.fetchRaw(url, {
      method: 'POST',
      headers: FORM_HEADERS,
      body: new URLSearchParams(params).toString(),
      timeout,
      retries,
      signal,
    });
  }

  /** Начинает вход через Microsoft (device code flow). Возвращает код для пользователя. */
  async startMicrosoftLogin() {
    this.cancelMicrosoftLogin(true);
    const seq = ++this._authSeq;
    const clientId = this._clientId();
    const abort = new AbortController();
    this._authAbort = abort;

    let data;
    try {
      const res = await this._rawForm(
        `${AUTH_BASE}/devicecode`,
        { client_id: clientId, scope: SCOPE },
        { signal: abort.signal, retries: 2 }
      );
      data = parseJsonBody(res.body, {}) || {};
      if (res.status < 200 || res.status >= 300 || !data.device_code) {
        throw new Error(
          `Не удалось начать вход Microsoft: ${data.error_description || data.error || `HTTP ${res.status}`}`
        );
      }
    } catch (e) {
      if (this._authAbort === abort) this._authAbort = null;
      if (isAbort(e)) throw new Error('Вход отменён');
      throw new Error(e.message || 'Не удалось связаться с Microsoft');
    }

    const info = {
      userCode: data.user_code,
      deviceCode: data.device_code,
      verificationUri: data.verification_uri || 'https://www.microsoft.com/link',
      expiresIn: Number(data.expires_in) || 900,
      interval: Number(data.interval) || 5,
    };

    // фоновый опрос статуса
    this._pollDeviceCode(info, abort, clientId, seq).catch((e) => {
      if (seq !== this._authSeq || isAbort(e)) return;
      this._emitAuth({ state: 'error', message: e.userMessage ? e.message : e.message || 'Ошибка входа' });
    });

    return {
      userCode: info.userCode,
      verificationUri: info.verificationUri,
      expiresIn: info.expiresIn,
      interval: info.interval,
    };
  }

  async _pollDeviceCode(info, abort, clientId, seq) {
    this._emitAuth({ state: 'waiting' });
    const deadline = Date.now() + info.expiresIn * 1000;
    let intervalMs = Math.max(1, info.interval) * 1000;
    while (Date.now() < deadline) {
      await sleep(intervalMs, abort.signal);
      if (seq !== this._authSeq) return;
      let res;
      try {
        res = await this._rawForm(
          `${AUTH_BASE}/token`,
          {
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
            client_id: clientId,
            device_code: info.deviceCode,
          },
          { signal: abort.signal, retries: 0, timeout: 25000 }
        );
      } catch (e) {
        if (isAbort(e)) throw e;
        continue; // временная сетевая ошибка — попробуем на следующем шаге
      }
      const data = parseJsonBody(res.body, {}) || {};
      if (res.status >= 200 && res.status < 300 && data.access_token) {
        this._emitAuth({ state: 'exchanging' });
        const acc = await this._completeMicrosoftLogin(
          {
            msAccessToken: data.access_token,
            msRefreshToken: data.refresh_token || '',
            expiresIn: Number(data.expires_in) || 3600,
            select: true,
          },
          abort.signal
        );
        if (seq !== this._authSeq) return;
        this._authAbort = null;
        this._emitAuth({ state: 'success', account: this.toPublic(acc) });
        return;
      }
      const err = data.error;
      if (err === 'authorization_pending') continue;
      if (err === 'slow_down') {
        intervalMs += 5000;
        continue;
      }
      if (err === 'expired_token') {
        throw Object.assign(new Error('Код подтверждения истёк. Нажмите «Войти» ещё раз.'), { userMessage: true });
      }
      if (err === 'authorization_declined') {
        throw Object.assign(new Error('Вход был отклонён. Попробуйте снова.'), { userMessage: true });
      }
      if (err === 'bad_verification_code') {
        throw Object.assign(new Error('Неверный код подтверждения. Нажмите «Войти» ещё раз.'), { userMessage: true });
      }
      throw new Error(`Ошибка входа Microsoft: ${data.error_description || err || `HTTP ${res.status}`}`);
    }
    throw Object.assign(new Error('Время ожидания входа истекло. Нажмите «Войти» ещё раз.'), { userMessage: true });
  }

  async _postJson(url, body, headers = {}, signal) {
    const res = await this.http.fetchRaw(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      timeout: 30000,
      retries: 2,
      signal,
    });
    const data = parseJsonBody(res.body, null);
    return { status: res.status, data, text: res.body.toString('utf8').slice(0, 500) };
  }

  /** Обменивает токен Microsoft на токен Minecraft и сохраняет аккаунт. */
  async _completeMicrosoftLogin({ msAccessToken, msRefreshToken, expiresIn, select }, signal) {
    // 1. Xbox Live
    let r = await this._postJson(
      'https://user.auth.xboxlive.com/user/authenticate',
      {
        Properties: {
          AuthMethod: 'RPS',
          SiteName: 'user.auth.xboxlive.com',
          RpsTicket: `d=${msAccessToken}`,
        },
        RelyingParty: 'http://auth.xboxlive.com',
        TokenType: 'JWT',
      },
      { 'x-xbl-contract-version': '1' },
      signal
    );
    if (r.status < 200 || r.status >= 300 || !r.data || !r.data.Token) {
      throw new Error(`Не удалось авторизоваться в Xbox Live (HTTP ${r.status})`);
    }
    const xblToken = r.data.Token;
    const xui = (r.data.DisplayClaims && r.data.DisplayClaims.xui && r.data.DisplayClaims.xui[0]) || {};
    const uhs = xui.uhs;
    const xuid = xui.xid || '';
    if (!uhs) throw new Error('Xbox Live не вернул идентификатор пользователя');

    // 2. XSTS
    r = await this._postJson(
      'https://xsts.auth.xboxlive.com/xsts/authorize',
      {
        Properties: { SandboxId: 'RETAIL', UserTokens: [xblToken] },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT',
      },
      { 'x-xbl-contract-version': '1' },
      signal
    );
    if (r.status < 200 || r.status >= 300 || !r.data || !r.data.Token) {
      const xerr = r.data && r.data.XErr;
      if (xerr && XSTS_ERRORS[xerr]) throw new Error(XSTS_ERRORS[xerr]);
      if (xerr === 2148916238) throw new Error(XSTS_ERRORS[2148916238]);
      throw new Error(`Ошибка авторизации Xbox (HTTP ${r.status}${xerr ? `, код ${xerr}` : ''})`);
    }
    const xstsToken = r.data.Token;

    // 3. Вход в Minecraft
    r = await this._postJson(
      'https://api.minecraftservices.com/authentication/login_with_xbox',
      { identityToken: `XBL3.0 x=${uhs};${xstsToken}` },
      {},
      signal
    );
    if (r.status < 200 || r.status >= 300 || !r.data || !r.data.access_token) {
      throw new Error(`Не удалось войти в Minecraft (HTTP ${r.status})`);
    }
    const mcToken = r.data.access_token;
    const mcExpiresIn = Number(r.data.expires_in) || expiresIn || 86400;

    // 4. Профиль Minecraft
    const profRes = await this.http.fetchRaw('https://api.minecraftservices.com/minecraft/profile', {
      headers: { Authorization: `Bearer ${mcToken}`, Accept: 'application/json' },
      timeout: 30000,
      retries: 2,
      signal,
    });
    if (profRes.status === 404) {
      throw new Error('На этом аккаунте Microsoft не приобретена Minecraft: Java Edition.');
    }
    const profile = parseJsonBody(profRes.body, null);
    if (profRes.status < 200 || profRes.status >= 300 || !profile || !profile.id || !profile.name) {
      throw new Error(`Не удалось получить профиль Minecraft (HTTP ${profRes.status})`);
    }
    const skin = Array.isArray(profile.skins)
      ? profile.skins.find((s) => s.state === 'ACTIVE') || profile.skins[0]
      : null;

    const data = this.config.get();
    const existing = data.accounts.find(
      (a) =>
        a.type === 'microsoft' &&
        ((a.uuid && a.uuid === profile.id) || (xuid && a.xuid && a.xuid === xuid))
    );
    const acc = {
      id: existing ? existing.id : crypto.randomUUID(),
      type: 'microsoft',
      name: profile.name,
      uuid: profile.id,
      accessToken: mcToken,
      refreshToken: msRefreshToken || (existing && existing.refreshToken) || '',
      expiresAt: Date.now() + mcExpiresIn * 1000,
      xuid: xuid || (existing && existing.xuid) || '',
      skinUrl: (skin && skin.url) || (existing && existing.skinUrl) || '',
      createdAt: existing ? existing.createdAt : Date.now(),
    };
    if (existing) {
      const idx = data.accounts.indexOf(existing);
      data.accounts[idx] = acc;
    } else {
      data.accounts.push(acc);
    }
    if (select || !data.selectedAccountId) data.selectedAccountId = acc.id;
    this.config.save();
    return acc;
  }

  /** Возвращает аккаунт с действующим токеном (при необходимости обновляет его). */
  async ensureValid(accountId) {
    const acc = this._accounts().find((a) => a.id === accountId);
    if (!acc) throw new Error('Аккаунт не найден. Добавьте его заново.');
    if (acc.type === 'offline') {
      if (!acc.uuid) acc.uuid = offlineUuid(acc.name);
      return { ...acc };
    }
    if (acc.accessToken && acc.expiresAt && Date.now() < acc.expiresAt - 5 * 60 * 1000) {
      return { ...acc };
    }
    if (!acc.refreshToken) {
      throw new Error('Сессия Microsoft истекла. Удалите аккаунт и войдите через Microsoft заново.');
    }
    const clientId = this._clientId();
    let res;
    try {
      res = await this._rawForm(
        `${AUTH_BASE}/token`,
        {
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: acc.refreshToken,
          scope: SCOPE,
        },
        { retries: 2 }
      );
    } catch (e) {
      throw new Error(`Не удалось обновить токен Microsoft: ${e.message}`);
    }
    const data = parseJsonBody(res.body, {}) || {};
    if (res.status < 200 || res.status >= 300 || !data.access_token) {
      if (data.error === 'invalid_grant' || data.error === 'interaction_required') {
        throw new Error('Сессия Microsoft истекла. Удалите аккаунт и войдите через Microsoft заново.');
      }
      throw new Error(`Не удалось обновить токен Microsoft: ${data.error_description || data.error || `HTTP ${res.status}`}`);
    }
    const updated = await this._completeMicrosoftLogin({
      msAccessToken: data.access_token,
      msRefreshToken: data.refresh_token || acc.refreshToken,
      expiresIn: Number(data.expires_in) || 3600,
      select: false,
    });
    return { ...updated };
  }

  /** Возвращает аватар аккаунта как data URL (или null). */
  async getAvatar(accountId) {
    const acc = this._accounts().find((a) => a.id === accountId);
    if (!acc || acc.type !== 'microsoft' || !acc.uuid) return null;
    const cacheFile = path.join(this.paths.avatarCacheDir, `${acc.uuid}.png`);
    try {
      const buf = await fs.promises.readFile(cacheFile);
      if (buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50) {
        return `data:image/png;base64,${buf.toString('base64')}`;
      }
    } catch {}
    const urls = [
      `https://mc-heads.net/avatar/${encodeURIComponent(acc.uuid)}/64`,
      `https://crafatar.com/avatars/${encodeURIComponent(acc.uuid)}?size=64&overlay`,
    ];
    for (const url of urls) {
      try {
        const res = await this.http.fetchRaw(url, { timeout: 15000, retries: 1 });
        const buf = res.body;
        if (res.status === 200 && buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
          try {
            await fs.promises.mkdir(this.paths.avatarCacheDir, { recursive: true });
            await fs.promises.writeFile(cacheFile, buf);
          } catch {}
          return `data:image/png;base64,${buf.toString('base64')}`;
        }
      } catch {}
    }
    return null;
  }
}

module.exports = { AccountService, DEFAULT_MSA_CLIENT_ID, offlineUuid, NICKS_RE };
