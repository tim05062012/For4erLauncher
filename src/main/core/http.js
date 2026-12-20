'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const dns = require('dns');
const crypto = require('crypto');

const DEFAULT_UA = 'For4erLauncher/1.0.0 (Windows; Electron)';

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 64 });

/**
 * На некоторых сетях IPv6-маршрут до серверов Mojang не работает, поэтому
 * принудительно используем IPv4.
 */
function lookup4(hostname, options, callback) {
  if (typeof options === 'function') {
    callback = options;
    options = {};
  } else if (typeof options === 'number') {
    options = { family: options };
  }
  if (options && options.all) {
    dns.lookup(hostname, { family: 4, all: true }, callback);
  } else {
    dns.lookup(hostname, { family: 4 }, (err, address, family) => {
      if (err) return callback(err);
      callback(null, address, family);
    });
  }
}

class HttpError extends Error {
  constructor(message, { status = 0, url = '', body = '', retryable = false } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.body = body;
    this.retryable = retryable;
  }
}

function abortError() {
  const e = new Error('Операция отменена');
  e.name = 'AbortError';
  e.code = 'ABORT_ERR';
  return e;
}

function isAbort(e) {
  return e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
}

function isRetryableStatus(status) {
  return status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599);
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortError());
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(t);
      reject(abortError());
    }
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function timeoutError(text = 'Таймаут соединения') {
  const e = new Error(text);
  e.code = 'ETIMEDOUT';
  return e;
}

/**
 * Базовый HTTP-запрос (GET/POST/...), следует редиректам.
 * Возвращает IncomingMessage (поток ответа).
 */
function request(urlStr, opts = {}, redirectsLeft = opts.maxRedirects ?? 8) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      return reject(new Error(`Некорректный URL: ${urlStr}`));
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return reject(new Error(`Неподдерживаемый протокол: ${u.protocol}`));
    }
    const lib = u.protocol === 'http:' ? http : https;
    const headers = {
      'User-Agent': DEFAULT_UA,
      'Accept-Encoding': 'identity',
      ...(opts.headers || {}),
    };
    let body = opts.body;
    if (body != null && !Buffer.isBuffer(body) && typeof body !== 'string') body = String(body);
    if (body != null) headers['Content-Length'] = Buffer.byteLength(body);
    const method = (opts.method || 'GET').toUpperCase();
    const options = {
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + u.search,
      method,
      headers,
      lookup: lookup4,
      agent: u.protocol === 'http:' ? httpAgent : httpsAgent,
    };

    const timeout = opts.timeout ?? 30000;
    let settled = false;
    const req = lib.request(options, (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupSignal();
      const status = res.statusCode || 0;
      const loc = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && loc) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error('Слишком много перенаправлений'));
        let nextUrl;
        try {
          nextUrl = new URL(loc, u).href;
        } catch {
          return reject(new Error('Некорректный адрес перенаправления'));
        }
        const nextOpts = { ...opts, maxRedirects: redirectsLeft - 1 };
        if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
          nextOpts.method = 'GET';
          nextOpts.body = null;
          if (nextOpts.headers) {
            nextOpts.headers = { ...nextOpts.headers };
            delete nextOpts.headers['Content-Type'];
            delete nextOpts.headers['Content-Length'];
          }
        }
        request(nextUrl, nextOpts, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      res.finalUrl = u.href;
      resolve(res);
    });

    const timer = setTimeout(() => {
      req.destroy(timeoutError());
    }, timeout);

    function cleanupSignal() {
      if (opts.signal && onAbort) opts.signal.removeEventListener('abort', onAbort);
    }
    let onAbort = null;
    if (opts.signal) {
      if (opts.signal.aborted) {
        settled = true;
        clearTimeout(timer);
        req.destroy();
        return reject(abortError());
      }
      onAbort = () => req.destroy(abortError());
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    req.on('error', (err) => {
      clearTimeout(timer);
      cleanupSignal();
      if (settled) return;
      settled = true;
      reject(err);
    });
    if (body != null) req.end(body);
    else req.end();
  });
}

/** Читает тело ответа в Buffer с контролем неактивности сокета. */
function readBody(res, { timeout = 60000, maxBytes = 64 * 1024 * 1024, signal } = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    const finish = (err, val) => {
      if (done) return;
      done = true;
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(val);
    };
    const onAbort = () => res.destroy(abortError());
    if (signal) {
      if (signal.aborted) return finish(abortError());
      signal.addEventListener('abort', onAbort, { once: true });
    }
    res.setTimeout(timeout, () => res.destroy(timeoutError()));
    res.on('data', (c) => {
      total += c.length;
      if (total > maxBytes) {
        res.destroy(new Error('Ответ сервера слишком большой'));
        return;
      }
      chunks.push(c);
    });
    res.on('end', () => finish(null, Buffer.concat(chunks, total)));
    res.on('error', (e) => finish(e));
    res.on('aborted', () => finish(new Error('Соединение прервано')));
  });
}

function bodySnippet(buf, max = 300) {
  try {
    return Buffer.from(buf).toString('utf8').replace(/\s+/g, ' ').trim().slice(0, max);
  } catch {
    return '';
  }
}

/**
 * Сырой запрос с повторами. Возвращает { status, headers, body(Buffer), url }.
 * Не бросает исключение на HTTP-статусы (кроме исчерпания повторов для 5xx/429).
 */
async function fetchRaw(url, opts = {}) {
  const retries = opts.retries ?? 3;
  const baseDelay = opts.retryDelay ?? 600;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal && opts.signal.aborted) throw abortError();
    let res = null;
    try {
      res = await request(url, opts);
      const body = await readBody(res, opts);
      const status = res.statusCode || 0;
      if (isRetryableStatus(status) && attempt < retries) {
        lastErr = new HttpError(`Сервер временно недоступен (HTTP ${status})`, {
          status,
          url,
          body: bodySnippet(body),
          retryable: true,
        });
        // Уважаем Retry-After, если он есть
        let delay = baseDelay * Math.pow(2, attempt);
        const ra = Number(res.headers['retry-after']);
        if (Number.isFinite(ra) && ra > 0) delay = Math.min(ra * 1000, 15000);
        await sleep(delay + Math.floor(Math.random() * 200), opts.signal);
        continue;
      }
      return { status, headers: res.headers, body, url: res.finalUrl || url };
    } catch (e) {
      if (isAbort(e)) throw e;
      lastErr = e;
      if (res) res.destroy();
      if (attempt < retries) {
        await sleep(baseDelay * Math.pow(2, attempt) + Math.floor(Math.random() * 200), opts.signal);
        continue;
      }
    }
  }
  throw new Error(`Не удалось подключиться к серверу (${hostOf(url)}): ${describeNetError(lastErr)}`);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return String(url);
  }
}

function describeNetError(e) {
  if (!e) return 'неизвестная ошибка';
  const code = e.code || '';
  const map = {
    ETIMEDOUT: 'таймаут соединения',
    ECONNRESET: 'соединение сброшено',
    ECONNREFUSED: 'соединение отклонено',
    ENOTFOUND: 'сервер не найден (DNS)',
    EAI_AGAIN: 'временная ошибка DNS',
    EPROTO: 'ошибка TLS',
    ERR_TLS_CERT_ALTNAME_INVALID: 'ошибка сертификата',
    UND_ERR_CONNECT_TIMEOUT: 'таймаут соединения',
  };
  if (code && map[code]) return map[code];
  return e.message || String(code);
}

/** HTTP-запрос, возвращающий JSON; бросает HttpError при ошибке статуса. */
async function fetchJson(url, opts = {}) {
  const res = await fetchRaw(url, {
    ...opts,
    headers: { Accept: 'application/json', ...(opts.headers || {}) },
  });
  const text = res.body.toString('utf8');
  if (res.status < 200 || res.status >= 300) {
    let detail = '';
    try {
      const j = JSON.parse(text);
      detail = j.error_description || j.errorMessage || j.error || j.message || '';
    } catch {
      detail = bodySnippet(res.body, 200);
    }
    throw new HttpError(`HTTP ${res.status}: ${detail || 'ошибка сервера'}`, {
      status: res.status,
      url,
      body: text.slice(0, 2000),
      retryable: isRetryableStatus(res.status),
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Сервер ${hostOf(url)} вернул некорректный JSON`);
  }
}

async function fetchText(url, opts = {}) {
  const res = await fetchRaw(url, opts);
  if (res.status < 200 || res.status >= 300) {
    throw new HttpError(`HTTP ${res.status}`, {
      status: res.status,
      url,
      body: bodySnippet(res.body, 500),
      retryable: isRetryableStatus(res.status),
    });
  }
  return res.body.toString('utf8');
}

/**
 * Скачивание файла с проверкой контрольной суммы, повторами и прогрессом.
 * onProgress(deltaBytes) вызывается по мере загрузки (отрицательные значения — откат при повторе).
 */
async function downloadFile(url, dest, opts = {}) {
  const {
    sha1,
    sha256,
    size,
    onProgress,
    timeout = 60000,
    retries = 4,
    retryDelay = 700,
    headers,
    signal,
  } = opts;
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal && signal.aborted) throw abortError();
    let res = null;
    let ws = null;
    let transferred = 0;
    try {
      res = await request(url, { headers, timeout: 30000, signal });
      const status = res.statusCode || 0;
      if (status !== 200 && status !== 206) {
        const b = await readBody(res, { timeout: 20000, maxBytes: 1024 * 1024 }).catch(() => Buffer.alloc(0));
        throw new HttpError(`Не удалось скачать файл (HTTP ${status})`, {
          status,
          url,
          body: bodySnippet(b),
          retryable: isRetryableStatus(status),
        });
      }
      res.setTimeout(timeout, () => res.destroy(timeoutError()));
      const onAbort = () => res.destroy(abortError());
      if (signal) {
        if (signal.aborted) {
          res.destroy(abortError());
        } else signal.addEventListener('abort', onAbort, { once: true });
      }
      const h1 = sha1 ? crypto.createHash('sha1') : null;
      const h256 = sha256 ? crypto.createHash('sha256') : null;
      ws = fs.createWriteStream(part);
      let wsErr = null;
      ws.on('error', (e) => {
        wsErr = e;
      });
      try {
        for await (const chunk of res) {
          if (wsErr) throw wsErr;
          if (signal && signal.aborted) throw abortError();
          transferred += chunk.length;
          if (h1) h1.update(chunk);
          if (h256) h256.update(chunk);
          if (onProgress) onProgress(chunk.length);
          if (!ws.write(chunk)) await new Promise((r, j) => ws.once('drain', r));
        }
      } finally {
        if (signal) signal.removeEventListener('abort', onAbort);
      }
      if (wsErr) throw wsErr;
      await new Promise((resolve, reject) => {
        ws.once('error', reject);
        ws.end(resolve);
      });
      ws = null;
      if (h1 && h1.digest('hex').toLowerCase() !== String(sha1).toLowerCase()) {
        throw new Error('Файл повреждён: контрольная сумма SHA-1 не совпадает');
      }
      if (h256 && h256.digest('hex').toLowerCase() !== String(sha256).toLowerCase()) {
        throw new Error('Файл повреждён: контрольная сумма SHA-256 не совпадает');
      }
      if (Number.isFinite(size) && size > 0 && transferred !== size) {
        throw new Error(`Файл скачан не полностью (${transferred} из ${size} байт)`);
      }
      try {
        await fs.promises.unlink(dest);
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      await fs.promises.rename(part, dest);
      return { path: dest, bytes: transferred };
    } catch (e) {
      if (ws) {
        try {
          ws.destroy();
        } catch {}
      }
      if (res) {
        try {
          res.destroy();
        } catch {}
      }
      if (transferred > 0 && onProgress) onProgress(-transferred);
      try {
        await fs.promises.unlink(part);
      } catch {}
      if (isAbort(e)) throw e;
      lastErr = e;
      const retryable =
        e instanceof HttpError ? e.retryable : !/контрольная сумма|не полностью/i.test(e.message || '');
      if (attempt < retries && retryable) {
        await sleep(retryDelay * Math.pow(2, attempt) + Math.floor(Math.random() * 200), signal);
        continue;
      }
      throw e;
    }
  }
  throw new Error(`Не удалось скачать файл ${hostOf(url)}: ${describeNetError(lastErr)}`);
}

/** Параллельный пул задач с сохранением порядка и остановкой при первой ошибке. */
async function pool(items, concurrency, worker) {
  const list = Array.from(items);
  let next = 0;
  let firstErr = null;
  let failed = false;
  const runners = new Array(Math.min(Math.max(1, concurrency), list.length || 1)).fill(0).map(async () => {
    while (!failed) {
      const idx = next++;
      if (idx >= list.length) return;
      try {
        await worker(list[idx], idx);
      } catch (e) {
        if (!failed) {
          failed = true;
          firstErr = e;
        }
        return;
      }
    }
  });
  await Promise.all(runners);
  if (failed) throw firstErr;
}

/** Простой последовательный агрегатор прогресса по байтам. */
class ByteProgress {
  constructor(totalBytes, report, extra = {}) {
    this.total = totalBytes || 0;
    this.done = 0;
    this.report = report;
    this.extra = extra;
    this.lastEmit = 0;
  }
  add(delta) {
    this.done += delta;
    if (this.done < 0) this.done = 0;
    this.emit(false);
  }
  emit(force) {
    const now = Date.now();
    if (!force && now - this.lastEmit < 120) return;
    this.lastEmit = now;
    if (this.report) {
      this.report({
        ...this.extra,
        bytesDone: this.done,
        bytesTotal: this.total,
        current: this.done,
        total: this.total,
      });
    }
  }
}

module.exports = {
  DEFAULT_UA,
  HttpError,
  abortError,
  isAbort,
  isRetryableStatus,
  sleep,
  request,
  readBody,
  fetchRaw,
  fetchJson,
  fetchText,
  downloadFile,
  pool,
  ByteProgress,
  describeNetError,
  hostOf,
};
