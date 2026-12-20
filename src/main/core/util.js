'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function sha1Hex(data) {
  return crypto.createHash('sha1').update(data).digest('hex');
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

async function fileSha1(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    const s = fs.createReadStream(filePath);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

function fileExists(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function dirExists(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function fileSize(p) {
  try {
    return fs.statSync(p).size;
  } catch {
    return -1;
  }
}

/** Разбирает maven-координаты вида group:artifact:version[:classifier][@ext] */
function parseMavenName(name) {
  let ext = 'jar';
  let rest = name;
  const at = rest.indexOf('@');
  if (at >= 0) {
    ext = rest.slice(at + 1);
    rest = rest.slice(0, at);
  }
  const parts = rest.split(':');
  const group = parts[0] || '';
  const artifact = parts[1] || '';
  const version = parts[2] || '';
  const classifier = parts.length > 3 ? parts.slice(3).join(':') : '';
  return { group, artifact, version, classifier, ext };
}

/** Относительный путь файла в maven-репозитории. */
function mavenRelPath(name) {
  const { group, artifact, version, classifier, ext } = parseMavenName(name);
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
}

function mavenUrl(base, name) {
  const rel = mavenRelPath(name);
  if (!base) return rel;
  return base.replace(/\/+$/, '') + '/' + rel;
}

/**
 * Проверка правил (rules) из version.json.
 * env: { osName: 'windows', arch: 'x64', osVersion, features: {} }
 */
function ruleMatches(rule, env) {
  if (rule.os) {
    const os = rule.os;
    if (os.name && os.name !== env.osName) return false;
    if (os.arch) {
      const arch = String(os.arch).toLowerCase();
      if (arch === 'x86') {
        if (env.arch !== 'ia32' && env.arch !== 'x86') return false;
      } else if (arch === 'arm64' || arch === 'aarch64') {
        if (env.arch !== 'arm64') return false;
      } else if (arch === 'x64' || arch === 'x86_64' || arch === 'amd64') {
        if (env.arch !== 'x64') return false;
      }
    }
    if (os.version) {
      try {
        if (!new RegExp(os.version).test(env.osVersion || '')) return false;
      } catch {
        return false;
      }
    }
  }
  if (rule.features) {
    for (const [key, val] of Object.entries(rule.features)) {
      const has = Boolean(env.features && env.features[key]);
      if (has !== Boolean(val)) return false;
    }
  }
  return true;
}

/**
 * Возвращает true, если набор правил разрешает элемент.
 * Правила: если список пуст — разрешено; иначе действует последнее совпавшее правило
 * (по умолчанию — запрещено).
 */
function rulesAllow(rules, env) {
  if (!rules || rules.length === 0) return true;
  let allow = false;
  for (const rule of rules) {
    if (!rule) continue;
    if (ruleMatches(rule, env)) allow = rule.action === 'allow';
  }
  return allow;
}

const PLATFORM_ENV = {
  osName: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux',
  arch: process.arch === 'ia32' ? 'x86' : process.arch,
  osVersion: require('os').release(),
  features: {},
};

function formatBytes(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 Б';
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} КБ`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

function formatNumber(n) {
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('ru-RU');
}

/** Безопасное имя файла (только базовое имя, без путей и запрещённых символов). */
function safeFileName(name) {
  let base = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
  base = base.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim();
  base = base.replace(/[. ]+$/g, '');
  if (!base) base = 'file';
  return base;
}

/** Безопасный id папки инстанса (транслитерация + очистка). */
function slugify(name) {
  const map = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
    к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
    х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  };
  const lower = String(name || '').toLowerCase();
  let out = '';
  for (const ch of lower) {
    if (map[ch] !== undefined) out += map[ch];
    else if (/[a-z0-9]/.test(ch)) out += ch;
    else if (/[\s_\-.]+/.test(ch)) out += '-';
    else if (/[\u0400-\u04FF]/.test(ch)) out += '';
  }
  out = out.replace(/-+/g, '-').replace(/^-+|-+$/g, '');
  if (!out) out = 'version';
  if (out.length > 48) out = out.slice(0, 48).replace(/-+$/g, '');
  return out;
}

async function pathExists(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

function readJsonSafe(p, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(p, data, pretty = true) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, pretty ? 2 : 0), 'utf8');
  try {
    fs.renameSync(tmp, p);
  } catch (e) {
    try {
      fs.rmSync(p, { force: true });
      fs.renameSync(tmp, p);
    } catch (e2) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {}
      throw e;
    }
  }
}

function compareVersionsDesc(a, b) {
  const pa = String(a).split(/[.\-+_]/);
  const pb = String(b).split(/[.\-+_]/);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? '';
    const y = pb[i] ?? '';
    const nx = /^\d+$/.test(x) ? parseInt(x, 10) : NaN;
    const ny = /^\d+$/.test(y) ? parseInt(y, 10) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return ny - nx;
    } else {
      // пре-релизы (alpha/beta/rc) считаем старше по номеру, но ниже стабильных
      const sx = /alpha/i.test(x) ? -3 : /beta/i.test(x) ? -2 : /rc/i.test(x) ? -1 : /pre/i.test(x) ? -1 : 0;
      const sy = /alpha/i.test(y) ? -3 : /beta/i.test(y) ? -2 : /rc/i.test(y) ? -1 : /pre/i.test(y) ? -1 : 0;
      if (sx !== sy) return sy - sx;
      if (x !== y) return x < y ? 1 : -1;
    }
  }
  return 0;
}

function majorOfJavaVersion(v) {
  const m = String(v || '').match(/^(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  const first = parseInt(m[1], 10);
  if (first === 1 && m[2]) return parseInt(m[2], 10);
  return first;
}

module.exports = {
  sha1Hex,
  sha256Hex,
  fileSha1,
  fileExists,
  dirExists,
  fileSize,
  parseMavenName,
  mavenRelPath,
  mavenUrl,
  rulesAllow,
  ruleMatches,
  PLATFORM_ENV,
  formatBytes,
  formatNumber,
  safeFileName,
  slugify,
  pathExists,
  readJsonSafe,
  writeJsonAtomic,
  compareVersionsDesc,
  majorOfJavaVersion,
};
