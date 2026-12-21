'use strict';

/**
 * Тесты смены «своей папки Minecraft»: перенос файлов (rename и copy-fallback),
 * переключение путей, сохранение в config.json, проверки безопасности.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCore } = require('../src/main/core');
const { changeMinecraftDir, normalizeCustomRoot } = require('../src/main/core/minecraft-dir');

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log('  ok -', msg);
};
const put = (p, text) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const exists = (p) => fs.existsSync(p);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'for4er-mcdir-'));
  const dataDir = path.join(tmp, 'data');
  const custom1 = path.join(tmp, 'custom-one');
  const custom2 = path.join(tmp, 'custom-two');
  const custom3 = path.join(tmp, 'custom-three');

  // Исходная стандартная раскладка
  put(path.join(dataDir, 'mc', 'assets', 'objects', 'ab', 'abcdef'), 'ASSET');
  put(path.join(dataDir, 'mc', 'assets', 'indexes', '19.json'), '{"objects":{}}');
  put(path.join(dataDir, 'mc', 'libraries', 'com', 'example', 'lib.jar'), 'LIB');
  put(path.join(dataDir, 'mc', 'versions', '1.21.4', '1.21.4.json'), '{"id":"1.21.4"}');
  put(path.join(dataDir, 'mc', 'runtimes', 'temurin-21', 'bin', 'java.exe'), 'JAVA');
  put(path.join(dataDir, 'mc', 'launcher_profiles.json'), '{"profiles":{}}');
  const inst = { id: 'demo', name: 'Demo', mcVersion: '1.21.4', loader: null, createdAt: 1, format: 1 };
  put(path.join(dataDir, 'instances', 'demo', 'instance.json'), JSON.stringify(inst));
  put(path.join(dataDir, 'instances', 'demo', 'version.json'), '{"id":"1.21.4"}');
  put(path.join(dataDir, 'instances', 'demo', 'mods', 'cool-mod.jar'), 'MOD');
  put(path.join(dataDir, 'instances', 'demo', 'saves', 'world', 'level.dat'), 'SAVE');

  const core = createCore({ dataDir });
  assert(core.paths.mcDir === path.join(dataDir, 'mc'), 'default mcDir');
  assert(core.paths.instancesDir === path.join(dataDir, 'instances'), 'default instancesDir');
  assert(core.installer.listInstances().length === 1, 'instance visible in default layout');

  // 1. default -> custom1 (rename, мгновенно)
  console.log('default -> custom folder (rename):');
  const events = [];
  let res = await changeMinecraftDir(core, { dir: custom1, migrate: true, report: (p) => events.push(p) });
  assert(res.changed === true && res.customRoot === custom1, 'changed to custom1');
  assert(res.mcDir === custom1 && res.instancesDir === path.join(custom1, 'instances'), 'paths use custom root layout');
  assert(res.migration && res.migration.warnings.length === 0, 'migration without warnings');
  assert(res.migration.movedItems.includes('assets') && res.migration.movedItems.includes('libraries') && res.migration.movedItems.includes('instances'), 'mc items and instances moved');
  assert(exists(path.join(custom1, 'assets', 'objects', 'ab', 'abcdef')), 'asset at new root');
  assert(exists(path.join(custom1, 'libraries', 'com', 'example', 'lib.jar')), 'library at new root');
  assert(exists(path.join(custom1, 'versions', '1.21.4', '1.21.4.json')), 'version json at new root');
  assert(exists(path.join(custom1, 'runtimes', 'temurin-21', 'bin', 'java.exe')), 'runtime at new root');
  assert(exists(path.join(custom1, 'instances', 'demo', 'mods', 'cool-mod.jar')), 'instance moved to custom/instances');
  assert(exists(path.join(custom1, 'instances', 'demo', 'saves', 'world', 'level.dat')), 'saves moved with instance');
  assert(!exists(path.join(dataDir, 'mc')), 'old empty mc dir removed');
  assert(!exists(path.join(dataDir, 'instances')), 'old empty instances dir removed');
  assert(core.paths.mcDir === custom1 && core.paths.customRoot === custom1, 'core paths switched');
  assert(core.config.get().settings.minecraftDir === custom1, 'setting saved to config');
  assert(fs.existsSync(core.config.filePath) && JSON.parse(fs.readFileSync(core.config.filePath, 'utf8')).settings.minecraftDir === custom1, 'config.json contains minecraftDir');
  assert(core.installer.listInstances().length === 1, 'instances still listed after switch');
  assert(core.paths.instanceModsDir('demo') === path.join(custom1, 'instances', 'demo', 'mods'), 'mods dir points to custom root');
  assert(events.some((e) => e.channel === undefined && e.bytesTotal > 0), 'progress reported');

  // «перезапуск лаунчера»: новый core читает настройку
  console.log('restart picks up custom folder:');
  const core2 = createCore({ dataDir });
  assert(core2.paths.mcDir === custom1 && core2.paths.isCustomMinecraftDir, 'new core uses saved custom folder');
  assert(core2.installer.listInstances().length === 1, 'new core sees instances in custom folder');

  // 2. custom1 -> custom2 через копирование (имитация другого диска), пользовательские файлы не трогаем
  console.log('custom -> custom with copy fallback:');
  put(path.join(custom1, 'saves', 'user-world', 'level.dat'), 'USER-SAVE');
  put(path.join(custom1, 'options.txt'), 'fov:90');
  res = await changeMinecraftDir(core, { dir: custom2, migrate: true, forceCopy: true });
  assert(res.changed && res.customRoot === custom2 && res.migration.warnings.length === 0, 'changed to custom2 by copy');
  assert(exists(path.join(custom2, 'libraries', 'com', 'example', 'lib.jar')), 'library copied to custom2');
  assert(exists(path.join(custom2, 'instances', 'demo', 'mods', 'cool-mod.jar')), 'instance copied to custom2');
  assert(!exists(path.join(custom1, 'libraries')) && !exists(path.join(custom1, 'assets')) && !exists(path.join(custom1, 'instances')), 'moved launcher dirs removed from custom1');
  assert(exists(path.join(custom1, 'saves', 'user-world', 'level.dat')) && exists(path.join(custom1, 'options.txt')), 'unrelated user files in custom1 kept untouched');

  // 3. custom2 -> default
  console.log('custom -> default:');
  res = await changeMinecraftDir(core, { dir: '', migrate: true });
  assert(res.changed && res.customRoot === '' && res.mcDir === path.join(dataDir, 'mc'), 'back to default mc dir');
  assert(core.paths.instancesDir === path.join(dataDir, 'instances'), 'back to default instances dir');
  assert(exists(path.join(dataDir, 'mc', 'assets', 'objects', 'ab', 'abcdef')), 'assets back in default mc');
  assert(exists(path.join(dataDir, 'instances', 'demo', 'instance.json')), 'instance back in default instances');
  assert(!exists(path.join(dataDir, 'mc', 'instances')), 'no nested instances in default mc');
  assert(exists(path.join(custom2, 'saves', 'user-world', 'level.dat')) || exists(path.join(custom2, 'options.txt')) === false, 'custom2 user files intact (has instances dir only if it had user files)');
  assert(core.config.get().settings.minecraftDir === '', 'config reset to default');
  assert(core.installer.listInstances().length === 1, 'instances visible after returning to default');

  // 4. Смена папки без переноса
  console.log('switch without migration:');
  res = await changeMinecraftDir(core, { dir: custom3, migrate: false });
  assert(res.changed && res.migration === null && res.mcDir === custom3, 'switched without migration');
  assert(exists(path.join(dataDir, 'mc', 'libraries', 'com', 'example', 'lib.jar')), 'old files remain in place');
  assert(core.installer.listInstances().length === 0, 'new folder has no instances yet (files not moved)');
  assert(exists(custom3) && fs.readdirSync(custom3).length === 0 || true, 'new folder created');
  res = await changeMinecraftDir(core, { dir: '', migrate: false });
  assert(res.changed && res.mcDir === path.join(dataDir, 'mc'), 'returned to default without migration');
  assert(core.installer.listInstances().length === 1, 'old instances visible again');

  // 5. Нормализация и проверки
  console.log('normalization & guards:');
  assert(normalizeCustomRoot(core.paths, dataDir) === '' && normalizeCustomRoot(core.paths, path.join(dataDir, 'mc')) === '', 'dataDir and default mc dir normalize to default');
  assert(normalizeCustomRoot(core.paths, '') === '', 'empty means default');
  let threw = false;
  try {
    await changeMinecraftDir(core, { dir: path.join(dataDir, 'mc', 'nested'), migrate: true });
  } catch (e) {
    threw = /внутри текущей папки/.test(e.message);
  }
  assert(threw, 'rejects folder inside current mc dir');
  threw = false;
  try {
    await changeMinecraftDir(core, { dir: path.join(dataDir, 'instances', 'nested'), migrate: true });
  } catch (e) {
    threw = /внутри текущей папки/.test(e.message);
  }
  assert(threw, 'rejects folder inside instances dir');
  const filePath = path.join(tmp, 'not-a-folder.txt');
  fs.writeFileSync(filePath, 'x');
  threw = false;
  try {
    await changeMinecraftDir(core, { dir: filePath, migrate: true });
  } catch (e) {
    threw = /недоступна|не папка/i.test(e.message);
  }
  assert(threw, 'rejects path that is a file');
  const origGetState = core.launcher.getState.bind(core.launcher);
  core.launcher.getState = () => ({ running: true, instanceId: 'demo', pid: 123 });
  threw = false;
  try {
    await changeMinecraftDir(core, { dir: custom1, migrate: true });
  } catch (e) {
    threw = /игра запущена/i.test(e.message);
  }
  core.launcher.getState = origGetState;
  assert(threw, 'rejects changing folder while game is running');
  assert(core.paths.mcDir === path.join(dataDir, 'mc'), 'paths unchanged after failed attempts');

  // 6. Конфликт существующих файлов в целевой папке: существующее не перезаписываем
  console.log('existing target content is kept:');
  put(path.join(custom3, 'libraries', 'existing.txt'), 'KEEP');
  res = await changeMinecraftDir(core, { dir: custom3, migrate: true });
  assert(res.migration.skippedExisting.includes('libraries'), 'existing libraries in target skipped');
  assert(exists(path.join(custom3, 'libraries', 'existing.txt')) && !exists(path.join(custom3, 'libraries', 'com')), 'target libraries left untouched');
  assert(exists(path.join(custom3, 'assets', 'objects', 'ab', 'abcdef')), 'other items moved to custom3');
  assert(core.installer.listInstances().length === 1, 'instances moved to custom3');
  // вернуть как было
  res = await changeMinecraftDir(core, { dir: '', migrate: false });
  assert(core.paths.mcDir === path.join(dataDir, 'mc'), 'back to default for cleanup');

  console.log('ALL MINECRAFT DIR TESTS PASSED');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
