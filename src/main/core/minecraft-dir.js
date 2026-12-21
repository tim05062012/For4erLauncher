'use strict';

/**
 * Смена «своей папки Minecraft» с переносом файлов.
 *
 * Раскладка:
 *  - по умолчанию: <dataDir>/mc (libraries, assets, versions, runtimes) + <dataDir>/instances;
 *  - своя папка:   <customDir> (libraries, assets, versions, runtimes, как в .minecraft) + <customDir>/instances.
 */

const fs = require('fs');
const path = require('path');

const CUSTOM_ROOT_ITEMS = [
  'libraries',
  'assets',
  'versions',
  'runtimes',
  'launcher_profiles.json',
  'version_manifest_v2.json',
];

const norm = (p) => path.resolve(String(p)).toLowerCase();

/** true, если child совпадает с parent или лежит внутри него. */
function isInsideOrEqual(child, parent) {
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

function calcLocations(paths, customRoot) {
  if (customRoot) {
    return { mcDir: customRoot, instancesDir: path.join(customRoot, 'instances') };
  }
  return { mcDir: paths.defaultMcDir, instancesDir: paths.defaultInstancesDir };
}

/** Нормализует введённый путь: пустая строка / dataDir / defaultMcDir → папка по умолчанию. */
function normalizeCustomRoot(paths, rawDir) {
  const raw = String(rawDir === undefined || rawDir === null ? '' : rawDir).trim();
  if (!raw) return '';
  let resolved;
  try {
    resolved = path.resolve(raw);
  } catch {
    return '';
  }
  const low = resolved.toLowerCase();
  if (low === norm(paths.dataDir) || low === norm(paths.defaultMcDir)) return '';
  return resolved;
}

/** true, если в папке нет ни одного файла (только пустые подпапки). */
function isEmptyDirTree(p) {
  let entries;
  try {
    entries = fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const e of entries) {
    if (!e.isDirectory()) return false;
    if (!isEmptyDirTree(path.join(p, e.name))) return false;
  }
  return true;
}

async function fileTreeSize(p) {
  let st;
  try {
    st = await fs.promises.lstat(p);
  } catch {
    return 0;
  }
  if (!st.isDirectory()) return st.size;
  let total = 0;
  let entries = [];
  try {
    entries = await fs.promises.readdir(p, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    total += await fileTreeSize(path.join(p, e.name));
  }
  return total;
}

async function copyRecursive(src, dst, onBytes) {
  const st = await fs.promises.lstat(src);
  if (st.isDirectory()) {
    await fs.promises.mkdir(dst, { recursive: true });
    const entries = await fs.promises.readdir(src);
    for (const name of entries) {
      await copyRecursive(path.join(src, name), path.join(dst, name), onBytes);
    }
    return;
  }
  await fs.promises.copyFile(src, dst);
  if (onBytes) onBytes(st.size);
}

async function movePath(src, dst, { forceCopy = false, size = 0, onBytes } = {}) {
  await fs.promises.mkdir(path.dirname(dst), { recursive: true });
  if (!forceCopy) {
    try {
      fs.renameSync(src, dst);
      if (onBytes) onBytes(size);
      return 'rename';
    } catch (e) {
      // разные диски — копируем; остальные ошибки (нет прав, файл занят) пробрасываем
      if (e.code !== 'EXDEV') throw e;
    }
  }
  await copyRecursive(src, dst, onBytes);
  await fs.promises.rm(src, { recursive: true, force: true, maxRetries: 3 });
  return 'copy';
}

/**
 * Переносит файлы Minecraft и версии из старых расположений в новые.
 * Ошибки по отдельным элементам не прерывают перенос — попадают в warnings.
 */
async function migrateMinecraftData({ from, to, report = () => {}, forceCopy = false }) {
  const plan = [];
  const skippedExisting = [];
  const warnings = [];

  // --- общие файлы Minecraft
  if (from.mcDir && fs.existsSync(from.mcDir) && norm(from.mcDir) !== norm(to.mcDir)) {
    let names = [];
    if (from.customRoot) {
      // в своей папке могут быть и пользовательские файлы (.minecraft/saves, options.txt и т.п.) —
      // переносим только то, что принадлежит лаунчеру
      names = CUSTOM_ROOT_ITEMS.filter((n) => fs.existsSync(path.join(from.mcDir, n)));
    } else {
      try {
        names = fs.readdirSync(from.mcDir);
      } catch (e) {
        warnings.push(`${from.mcDir}: ${e.message}`);
      }
    }
    for (const name of names) {
      const src = path.join(from.mcDir, name);
      const dst = path.join(to.mcDir, name);
      if (norm(src) === norm(dst)) continue;
      if (!fs.existsSync(src)) continue;
      if (fs.existsSync(dst)) {
        // «пустую» папку в целевой директории (без файлов, например пустой скелет или папку из .minecraft)
        // можно заменить нашими файлами, а непустую — не трогаем
        let emptyDir = false;
        try {
          emptyDir = fs.statSync(dst).isDirectory() && isEmptyDirTree(dst);
        } catch {
          emptyDir = false;
        }
        if (emptyDir) {
          try {
            fs.rmSync(dst, { recursive: true, force: true });
          } catch {
            skippedExisting.push(name);
            continue;
          }
        } else {
          skippedExisting.push(name);
          continue;
        }
      }
      plan.push({ name, src, dst, size: await fileTreeSize(src) });
    }
  }

  // --- версии (instances)
  if (from.instancesDir && fs.existsSync(from.instancesDir) && norm(from.instancesDir) !== norm(to.instancesDir)) {
    let destExists = false;
    try {
      if (fs.statSync(to.instancesDir).isDirectory()) {
        if (isEmptyDirTree(to.instancesDir)) {
          // пустой скелет папки в новой директории не мешает перенести instances целиком
          fs.rmSync(to.instancesDir, { recursive: true, force: true });
        } else {
          destExists = fs.readdirSync(to.instancesDir).length > 0;
        }
      }
    } catch {
      destExists = false;
    }
    if (!destExists) {
      plan.push({ name: 'instances', src: from.instancesDir, dst: to.instancesDir, size: await fileTreeSize(from.instancesDir) });
    } else {
      let children = [];
      try {
        children = fs.readdirSync(from.instancesDir);
      } catch (e) {
        warnings.push(`${from.instancesDir}: ${e.message}`);
      }
      for (const child of children) {
        const src = path.join(from.instancesDir, child);
        const dst = path.join(to.instancesDir, child);
        if (norm(src) === norm(dst)) continue;
        if (fs.existsSync(dst)) {
          skippedExisting.push(`instances/${child}`);
          continue;
        }
        plan.push({ name: `instances/${child}`, src, dst, size: await fileTreeSize(src) });
      }
    }
  }

  const totalBytes = plan.reduce((s, it) => s + (it.size || 0), 0);
  const totalItems = plan.length;
  let doneItems = 0;
  let doneBytes = 0;
  let lastEmit = 0;
  const emit = (detail, force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < 140) return;
    lastEmit = now;
    report({
      title: 'Перенос папки Minecraft',
      detail,
      current: doneItems,
      total: totalItems,
      bytesDone: Math.min(doneBytes, totalBytes),
      bytesTotal: totalBytes,
    });
  };

  if (!totalItems) {
    emit('Переносить нечего', true);
    return { movedItems: [], movedCount: 0, skippedExisting, warnings, bytes: 0, totalBytes: 0 };
  }

  emit(`Переносим файлы в ${to.mcDir}…`, true);
  const movedItems = [];
  for (const item of plan) {
    emit(`Переносим: ${item.name}`, true);
    try {
      await movePath(item.src, item.dst, {
        forceCopy,
        size: item.size || 0,
        onBytes: (delta) => {
          doneBytes += delta;
          emit(`Переносим: ${item.name}`);
        },
      });
      doneItems++;
      movedItems.push(item.name);
      emit(`Перенесено: ${item.name}`, true);
    } catch (e) {
      warnings.push(`${item.name}: ${e.message}`);
    }
  }

  // убираем опустевшие старые папки (нерекурсивно — только если действительно пусто)
  for (const dir of [from.instancesDir, from.mcDir]) {
    try {
      if (!dir) continue;
      if (norm(dir) === norm(to.mcDir) || norm(dir) === norm(to.instancesDir)) continue;
      if (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch {}
  }

  emit('Перенос завершён', true);
  return { movedItems, movedCount: movedItems.length, skippedExisting, warnings, bytes: doneBytes, totalBytes };
}

/**
 * Меняет папку Minecraft у ядра лаунчера: проверяет путь, (опционально) переносит файлы,
 * переключает пути, сбрасывает кэши и сохраняет настройку в config.json.
 *
 * @param {object} core — результат createCore()
 * @param {{ dir?: string, migrate?: boolean, report?: Function, forceCopy?: boolean }} opts
 */
async function changeMinecraftDir(core, { dir = '', migrate = true, report = () => {}, forceCopy = false } = {}) {
  const paths = core.paths;
  const prevCustom = paths.customRoot || '';
  const prev = { mcDir: paths.mcDir, instancesDir: paths.instancesDir, customRoot: prevCustom };
  const nextCustom = normalizeCustomRoot(paths, dir);
  const nextLocs = calcLocations(paths, nextCustom);
  const changed = norm(prev.mcDir) !== norm(nextLocs.mcDir) || norm(prev.instancesDir) !== norm(nextLocs.instancesDir);

  if (!changed) {
    paths.setMinecraftDir(nextCustom);
    core.config.updateSettings({ minecraftDir: paths.customRoot || '' });
    await paths.ensureBaseDirs();
    return {
      changed: false,
      customRoot: paths.customRoot || '',
      mcDir: paths.mcDir,
      instancesDir: paths.instancesDir,
      migration: null,
    };
  }

  const game = core.launcher && core.launcher.getState ? core.launcher.getState() : { running: false };
  if (game.running) {
    throw new Error('Нельзя менять папку Minecraft, пока игра запущена. Закройте игру и попробуйте снова.');
  }

  if (nextCustom) {
    // нельзя выбирать папку внутри текущих папок Minecraft/версий (иначе перенос зациклится)
    if (isInsideOrEqual(nextCustom, prev.mcDir) || isInsideOrEqual(nextCustom, prev.instancesDir)) {
      throw new Error('Нельзя выбрать папку внутри текущей папки Minecraft или папки версий. Выберите другую папку.');
    }
    if (fs.existsSync(nextCustom)) {
      try {
        if (!fs.statSync(nextCustom).isDirectory()) {
          throw new Error('по этому пути находится файл, а не папка');
        }
      } catch (e) {
        if (/не папка/.test(e.message)) {
          throw new Error(`По пути «${nextCustom}» находится файл, а не папка. Укажите другую папку.`);
        }
        throw new Error(`Не удалось открыть папку «${nextCustom}»: ${e.message}`);
      }
    }
    try {
      fs.mkdirSync(nextCustom, { recursive: true });
      fs.accessSync(nextCustom, fs.constants.W_OK);
      const probe = path.join(nextCustom, `.for4er-write-test-${process.pid}-${Date.now()}.tmp`);
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
    } catch (e) {
      throw new Error(`Папка «${nextCustom}» недоступна для записи (${e.code || e.message}). Выберите другую папку или проверьте права доступа.`);
    }
  }
  if (
    isInsideOrEqual(nextLocs.mcDir, prev.instancesDir) ||
    isInsideOrEqual(nextLocs.instancesDir, prev.mcDir) ||
    isInsideOrEqual(nextLocs.instancesDir, prev.instancesDir)
  ) {
    throw new Error('Нельзя выбрать вложенную папку. Укажите отдельную папку для Minecraft.');
  }

  let migration = null;
  if (migrate) {
    migration = await migrateMinecraftData({
      from: prev,
      to: nextLocs,
      report,
      forceCopy,
    });
  }

  paths.setMinecraftDir(nextCustom);
  core.config.updateSettings({ minecraftDir: paths.customRoot || '' });
  if (core.versions && core.versions.invalidate) core.versions.invalidate();
  if (core.java) core.java._installed = null;
  await paths.ensureBaseDirs();

  return {
    changed: true,
    customRoot: paths.customRoot || '',
    mcDir: paths.mcDir,
    instancesDir: paths.instancesDir,
    migration,
  };
}

module.exports = {
  changeMinecraftDir,
  migrateMinecraftData,
  normalizeCustomRoot,
  calcLocations,
  isInsideOrEqual,
  CUSTOM_ROOT_ITEMS,
};
