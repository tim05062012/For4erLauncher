'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const AdmZip = require('adm-zip');
const { rulesAllow, PLATFORM_ENV, fileExists, fileSize } = require('./util');
const { resolveInstanceVersion, buildLibraryPlan, allEntries, missingEntries } = require('./resolve');

const LAUNCHER_NAME = 'For4erLauncher';
const LAUNCHER_VERSION = '1.0.0';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Команда запуска для журнала: без длинного classpath и module-path. */
function formatCommandForLog(exe, args) {
  const parts = [exe];
  for (let i = 0; i < args.length; i++) {
    const a = String(args[i]);
    const prev = i > 0 ? String(args[i - 1]) : '';
    if (prev === '-cp' || prev === '-classpath' || prev === '-p' || prev === '--module-path') {
      parts.push('<classpath>');
      continue;
    }
    const cleaned = a.replace(/\s+/g, ' ');
    parts.push(cleaned.length > 260 ? `${cleaned.slice(0, 257)}…` : cleaned);
  }
  return `Команда запуска: ${parts.join(' ')}`;
}

/** Подстановка переменных вида ${name} в аргументах. */
function substitute(str, vars) {
  return String(str).replace(/\$\{([^}]+)\}/g, (_, key) => {
    const v = vars[key];
    return v === undefined || v === null ? '' : String(v);
  });
}

/**
 * Разворачивает аргументы из version.json (строки и объекты с rules/value).
 */
function expandArgs(list, env, vars) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    if (typeof item === 'string') {
      out.push(substitute(item, vars));
    } else if (item && typeof item === 'object') {
      if (!rulesAllow(item.rules, env)) continue;
      const values = Array.isArray(item.value) ? item.value : [item.value];
      for (const v of values) {
        if (typeof v === 'string') out.push(substitute(v, vars));
      }
    }
  }
  return out;
}

/**
 * Собирает аргументы командной строки Java для запуска игры.
 */
function buildLaunchArgs({ paths, merged, instance, account, javaHome, nativesDir, classpath, memoryMb }) {
  const gameDir = paths.instanceDir(instance.id);
  const uuid = String(account.uuid || '').replace(/-/g, '');
  const accessToken = account.accessToken || '0';
  const isMs = account.type === 'microsoft';
  const vars = {
    auth_player_name: account.name || 'Player',
    version_name: merged.id || instance.mcVersion,
    game_directory: gameDir,
    assets_root: paths.assetsDir,
    game_assets: paths.assetsDir,
    assets_index_name: (merged.assetIndex && merged.assetIndex.id) || merged.assets || 'legacy',
    auth_uuid: uuid,
    auth_access_token: accessToken,
    auth_session: `token:${accessToken}:${uuid}`,
    clientid: '',
    auth_xuid: account.xuid || '',
    user_type: isMs ? 'msa' : 'legacy',
    user_properties: '{}',
    version_type: merged.type || 'release',
    launcher_name: LAUNCHER_NAME,
    launcher_version: LAUNCHER_VERSION,
    natives_directory: nativesDir,
    classpath,
    classpath_separator: path.delimiter,
    library_directory: paths.librariesDir,
    resolution_width: '854',
    resolution_height: '480',
  };

  const env = { ...PLATFORM_ENV, features: {} };
  const mem = Math.max(512, Math.min(Number(memoryMb) || 4096, 32768));

  let jvm;
  if (merged.arguments && Array.isArray(merged.arguments.jvm) && merged.arguments.jvm.length) {
    jvm = expandArgs(merged.arguments.jvm, env, vars);
  } else {
    jvm = [
      `-Djava.library.path=${nativesDir}`,
      `-Dminecraft.launcher.brand=${LAUNCHER_NAME}`,
      `-Dminecraft.launcher.version=${LAUNCHER_VERSION}`,
      '-cp',
      classpath,
    ];
  }

  // Если в version.json не оказалось -cp — добавим сами
  if (!jvm.includes('-cp') && !jvm.includes('--class-path')) {
    jvm.push('-cp', classpath);
  }

  const finalJvm = [
    `-Xmx${mem}m`,
    `-Xms${Math.min(mem, 512)}m`,
    '-Djava.net.preferIPv4Stack=true',
    ...jvm,
  ];

  let game = [];
  if (merged.arguments && Array.isArray(merged.arguments.game)) {
    game = expandArgs(merged.arguments.game, env, vars);
  } else if (typeof merged.minecraftArguments === 'string') {
    game = merged.minecraftArguments
      .split(/\s+/)
      .filter(Boolean)
      .map((a) => substitute(a, vars));
  }

  return {
    javaExe: javaHome || 'javaw',
    args: [...finalJvm, merged.mainClass || 'net.minecraft.client.main.Main', ...game],
    memoryMb: mem,
    classpath,
  };
}

/** Распаковывает natives-библиотеки в папку natives инстанса. */
function extractNatives(nativesEntries, nativesDir) {
  fs.rmSync(nativesDir, { recursive: true, force: true });
  fs.mkdirSync(nativesDir, { recursive: true });
  const rootResolved = path.resolve(nativesDir);
  for (const entry of nativesEntries) {
    if (!fileExists(entry.absPath)) {
      throw new Error(`Не найден архив natives: ${entry.relPath}`);
    }
    let zip;
    try {
      zip = new AdmZip(entry.absPath);
    } catch {
      throw new Error(`Не удалось открыть архив natives: ${entry.relPath}`);
    }
    const excludes = entry.extractExclude || ['META-INF/'];
    for (const ze of zip.getEntries()) {
      if (ze.isDirectory) continue;
      const name = ze.entryName.replace(/\\/g, '/');
      if (name.includes('..') || path.isAbsolute(name)) continue;
      if (excludes.some((ex) => name === ex || name.startsWith(ex))) continue;
      const dest = path.resolve(rootResolved, name);
      if (dest !== rootResolved && !dest.startsWith(rootResolved + path.sep)) continue;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, ze.getData());
    }
  }
}

function readLogTail(dir, maxLines = 15) {
  try {
    const file = path.join(dir, 'logs', 'latest.log');
    const stat = fs.statSync(file);
    const start = Math.max(0, stat.size - 20000);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(stat.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const lines = buf
      .toString('utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return lines.slice(-maxLines).join('\n');
  } catch {
    return '';
  }
}

class GameLauncher {
  constructor({ paths, versions, java, installer, getSettings, onState }) {
    this.paths = paths;
    this.versions = versions;
    this.java = java;
    this.installer = installer;
    this.getSettings = getSettings || (() => ({}));
    this.onState = onState || (() => {});
    this.current = null;
  }

  getState() {
    if (!this.current) return { running: false, instanceId: null, pid: null };
    return { running: true, instanceId: this.current.instanceId, pid: this.current.pid };
  }

  _emitState() {
    try {
      this.onState(this.getState());
    } catch {}
  }

  /**
   * Полная подготовка и запуск игры. account должен быть уже валидным (с токеном).
   */
  async launch({ instance, account, report = () => {} }) {
    if (this.current) throw new Error('Игра уже запущена. Закройте её или остановите перед новым запуском.');
    const paths = this.paths;
    const dir = paths.instanceDir(instance.id);
    if (!fileExists(path.join(dir, 'version.json'))) {
      throw new Error('Файлы версии не найдены. Создайте версию заново.');
    }
    const settings = this.getSettings() || {};
    const title = `Запуск «${instance.name || instance.mcVersion}»`;

    report({ title, detail: 'Проверка файлов версии…' });
    const { merged, child: childJson } = resolveInstanceVersion(paths, dir);

    await this.installer.ensureVanillaBase(instance.mcVersion, (p) => report({ title, ...p }));
    await this.installer.ensureMergedLibraries(merged, (p) => report({ title, ...p }), title);

    report({ title, detail: 'Проверка Java…' });
    const requiredJava = (merged.javaVersion && merged.javaVersion.majorVersion) || 8;
    const java = await this.java.resolveJava(requiredJava, {
      customPath: settings.javaPath || '',
      report: (p) => report({ title: 'Java', ...p }),
    });

    report({ title, detail: 'Подготовка библиотек и natives…' });
    const plan = buildLibraryPlan(merged, paths);
    const missing = missingEntries(allEntries(plan));
    if (missing.length) {
      await this.installer.ensureMergedLibraries(merged, (p) => report({ title, ...p }), title);
      const still = missingEntries(allEntries(buildLibraryPlan(merged, paths)));
      if (still.length) throw new Error(`Не хватает библиотек: ${still.slice(0, 3).map((e) => e.relPath).join(', ')}`);
    }
    const nativesDir = paths.instanceNativesDir(instance.id);
    extractNatives(plan.natives, nativesDir);

    // classpath
    const cp = [];
    const seen = new Set();
    for (const e of plan.artifacts) {
      if (!seen.has(e.absPath)) {
        seen.add(e.absPath);
        cp.push(e.absPath);
      }
    }
    const instanceJar = path.join(dir, 'client.jar');
    const vanillaJar = paths.vanillaJarFile(instance.mcVersion);
    let clientJar = null;
    if (childJson && childJson.inheritsFrom && merged.id && !/[\\/:*?"<>|]/.test(String(merged.id))) {
      // Официальная раскладка: jar клиента называется <id версии>.jar. Это важно для Forge/NeoForge:
      // их -DignoreList исключает базовый jar по имени "${version_name}.jar" из модулей.
      const namedJar = path.join(dir, `${merged.id}.jar`);
      if (!fileExists(vanillaJar)) throw new Error(`Не найден клиентский jar версии ${instance.mcVersion}`);
      if (!fileExists(namedJar) || fileSize(namedJar) !== fileSize(vanillaJar)) {
        fs.copyFileSync(vanillaJar, namedJar);
      }
      clientJar = namedJar;
    } else if (fileExists(instanceJar)) {
      clientJar = instanceJar;
    } else if (fileExists(vanillaJar)) {
      clientJar = vanillaJar;
    }
    if (!clientJar) throw new Error(`Не найден клиентский jar версии ${instance.mcVersion}`);
    if (!seen.has(clientJar)) cp.push(clientJar);

    const memoryMb = settings.memoryMb || 4096;
    const built = buildLaunchArgs({
      paths,
      merged,
      instance,
      account,
      javaHome: java.javaw,
      nativesDir,
      classpath: cp.join(path.delimiter),
      memoryMb,
    });

    report({ title, detail: 'Запуск игры…' });
    fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
    const exe = java.javaw && fileExists(java.javaw) ? java.javaw : java.java;
    if (!exe || !fileExists(exe)) throw new Error('Не найден исполняемый файл Java');
    report({ log: formatCommandForLog(exe, built.args) });

    let output = '';
    let child;
    try {
      child = spawn(exe, built.args, {
        cwd: dir,
        windowsHide: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env },
      });
    } catch (e) {
      throw new Error(`Не удалось запустить Java: ${e.message}`);
    }
    const cur = { child, pid: child.pid, instanceId: instance.id, closed: false, exit: null, report, stopRequested: false, lineBuf: '' };
    let resolveClosed;
    cur.closedPromise = new Promise((r) => (resolveClosed = r));
    const stdoutDec = new StringDecoder('utf8');
    const stderrDec = new StringDecoder('utf8');
    const emitLine = (rawLine) => {
      const line = rawLine.replace(/\r$/, '').trim();
      if (!line) return;
      try {
        report({ log: line.length > 600 ? `${line.slice(0, 597)}…` : line });
      } catch {}
    };
    const collect = (d, isErr) => {
      const text = (isErr ? stderrDec : stdoutDec).write(d);
      output = (output + text).slice(-12000);
      cur.lineBuf += text;
      let idx;
      while ((idx = cur.lineBuf.indexOf('\n')) >= 0) {
        const line = cur.lineBuf.slice(0, idx);
        cur.lineBuf = cur.lineBuf.slice(idx + 1);
        emitLine(line);
      }
      if (cur.lineBuf.length > 4000) {
        emitLine(cur.lineBuf);
        cur.lineBuf = '';
      }
    };
    child.stdout.on('data', (d) => collect(d, false));
    child.stderr.on('data', (d) => collect(d, true));
    const finish = (info) => {
      if (cur.closed) return;
      cur.closed = true;
      cur.exit = info;
      if (this.current === cur) this.current = null;
      resolveClosed(info);
      const hasInstance = instance && instance.name;
      if (cur.lineBuf.trim()) emitLine(cur.lineBuf);
      if (info.error) {
        report({ log: `Не удалось запустить Java: ${info.error.message}` });
      } else if (cur.stopRequested) {
        report({ log: `Игра ${hasInstance ? `«${instance.name}» ` : ''}остановлена` });
      } else if (info.code === 0) {
        report({ log: `Игра ${hasInstance ? `«${instance.name}» ` : ''}завершена (код 0)` });
      } else {
        report({ log: `Игра ${hasInstance ? `«${instance.name}» ` : ''}завершилась с кодом ${info.code}${info.signal ? ` (сигнал ${info.signal})` : ''}` });
      }
      this._emitState();
    };
    child.once('error', (err) => finish({ code: null, signal: null, error: err }));
    child.once('close', (code, signal) => finish({ code, signal }));

    this.current = cur;
    const early = await Promise.race([
      cur.closedPromise.then((info) => ({ exited: true, ...info })),
      sleep(2800).then(() => ({ exited: false })),
    ]);
    if (early.exited) {
      this.current = null;
      const logTail = readLogTail(dir, 14);
      const outTail = output
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-12)
        .join('\n');
      const details = (outTail || logTail).slice(-1400);
      const reason = early.error
        ? early.error.message
        : `код ${early.code}${early.signal ? `, сигнал ${early.signal}` : ''}`;
      throw new Error(`Игра завершилась сразу после запуска (${reason})${details ? `\n${details}` : ''}`);
    }
    report({ log: `Игра запущена (PID ${child.pid}, Java ${java.version || java.major || ''}${java.source === 'downloaded' ? ', загружена лаунчером' : ''})` });
    this._emitState();
    return { pid: child.pid, instanceId: instance.id };
  }

  /** Останавливает запущенную игру. */
  async stop() {
    const cur = this.current;
    if (!cur) return { ok: true };
    cur.stopRequested = true;
    if (cur.report) cur.report({ log: 'Остановка игры по команде лаунчера…' });
    try {
      if (process.platform === 'win32') {
        await new Promise((resolve) => {
          try {
            const tk = spawn('taskkill', ['/pid', String(cur.pid), '/T', '/F'], { windowsHide: true });
            tk.once('close', resolve);
            tk.once('error', resolve);
          } catch {
            resolve();
          }
        });
      } else {
        cur.child.kill('SIGTERM');
      }
    } catch {}
    await Promise.race([cur.closedPromise, sleep(4000)]);
    if (this.current === cur) {
      this.current = null;
      this._emitState();
    }
    return { ok: true };
  }
}

module.exports = {
  GameLauncher,
  buildLaunchArgs,
  extractNatives,
  substitute,
  expandArgs,
  readLogTail,
  LAUNCHER_NAME,
  LAUNCHER_VERSION,
};
