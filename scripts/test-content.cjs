'use strict';

/**
 * Тесты контента: ресурспаки, шейдеры, карты, фильтры/сортировка (Modrinth),
 * плюс юнит-проверка распаковки карт CurseForge на локальном zip.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const { createCore } = require('../src/main/core');
const { CONTENT_TYPES } = require('../src/main/core/mods');

const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log('  ok -', msg);
};

function makeInstance(dataDir, id, loader) {
  const dir = path.join(dataDir, 'instances', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'instance.json'),
    JSON.stringify({ id, name: id, mcVersion: '1.21.4', loader, createdAt: Date.now(), format: 1 })
  );
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ id: '1.21.4' }));
  return dir;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'for4er-content-'));
  const dataDir = path.join(tmp, 'data');
  makeInstance(dataDir, 'vanilla-test', null);
  const fabricDir = makeInstance(dataDir, 'fabric-test', { type: 'fabric', version: '0.20.1' });
  const core = createCore({ dataDir });
  const mods = core.mods;

  console.log('categories (Modrinth):');
  let cats = await mods.categories({ source: 'modrinth', contentType: 'mod' });
  assert(cats.groups.length > 0 && cats.groups.some((g) => g.categories.some((c) => c.value === 'optimization')), 'mod categories contain optimization');
  const catNames = cats.groups.map((g) => `${g.header}(${g.categories.length})`).join(', ');
  console.log('   mod groups:', catNames);
  cats = await mods.categories({ source: 'modrinth', contentType: 'resourcepack' });
  assert(cats.groups.length > 0, 'resourcepack categories available');
  console.log('   resourcepack groups:', cats.groups.map((g) => `${g.header}(${g.categories.length})`).join(', '));
  cats = await mods.categories({ source: 'modrinth', contentType: 'shader' });
  assert(cats.groups.length > 0, 'shader categories available');
  cats = await mods.categories({ source: 'modrinth', contentType: 'world' });
  assert(cats.unsupported === true, 'world categories unsupported on Modrinth');
  cats = await mods.categories({ source: 'curseforge', contentType: 'mod' });
  assert(cats.needKey === true, 'CurseForge categories need API key');

  console.log('mods: filters + sorting (Modrinth):');
  let res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: '', limit: 5, categories: ['optimization'], sort: 'downloads' });
  assert(res.items.length > 0, 'optimization filter returns items');
  assert(res.items.every((it) => it.categories.some((c) => /optimization/i.test(c))), 'all items have optimization category');
  console.log('   top optimization:', res.items.slice(0, 4).map((i) => i.title).join(' | '));
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: '', limit: 5, sort: 'newest' });
  assert(res.items.length === 5, 'sort newest works');
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: 'sodium', limit: 3, categories: ['magic'] });
  console.log('   sodium+magic results:', res.items.length);
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: 'sodium', limit: 3, sort: 'downloads' });
  assert(res.items[0] && /sodium/i.test(res.items[0].title), 'sodium is first by downloads');

  console.log('resource pack (Modrinth, vanilla instance):');
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: null, query: 'faithful', limit: 5, contentType: 'resourcepack' });
  assert(res.items.length > 0 && res.contentType === 'resourcepack', 'resourcepack search returns items');
  console.log('   top resourcepacks:', res.items.slice(0, 3).map((i) => `${i.title} [${i.id}]`).join(' | '));
  const rp = res.items[0];
  const inst = await mods.install({ instanceId: 'vanilla-test', source: 'modrinth', projectId: rp.id, contentType: 'resourcepack' });
  assert(inst.installed.length === 1 && inst.installed[0].contentType === 'resourcepack', 'resourcepack installed on vanilla');
  let list = mods.listInstalled('vanilla-test', 'resourcepack');
  assert(list.length === 1 && list[0].kind === 'file' && fs.existsSync(path.join(dataDir, 'instances', 'vanilla-test', 'resourcepacks', list[0].fileName)), 'file is in resourcepacks/');
  assert(mods.listInstalled('vanilla-test', 'mod').length === 0, 'mods list for vanilla is empty');
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: null, query: 'faithful', limit: 5, contentType: 'resourcepack', instanceId: 'vanilla-test' });
  assert(res.items.find((i) => i.id === rp.id).installed === true, 'search marks installed resourcepack');
  list = mods.toggleMod('vanilla-test', list[0].fileName, 'resourcepack');
  assert(list.length === 1 && list[0].disabled === true, 'resourcepack toggled off');
  list = mods.toggleMod('vanilla-test', list[0].fileName, 'resourcepack');
  assert(list[0].disabled === false, 'resourcepack toggled on');
  list = mods.removeMod('vanilla-test', list[0].fileName, 'resourcepack');
  assert(list.length === 0, 'resourcepack removed');

  console.log('shader (Modrinth, fabric instance):');
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: 'complementary', limit: 5, contentType: 'shader' });
  assert(res.items.length > 0 && res.contentType === 'shader', 'shader search returns items');
  console.log('   top shaders:', res.items.slice(0, 3).map((i) => `${i.title} [${i.id}]`).join(' | '));
  const sh = res.items[0];
  const shInst = await mods.install({ instanceId: 'fabric-test', source: 'modrinth', projectId: sh.id, contentType: 'shader' });
  assert(shInst.installed.length === 1 && /\.zip$/i.test(shInst.installed[0].fileName), 'shader zip installed');
  list = mods.listInstalled('fabric-test', 'shader');
  assert(list.length === 1 && fs.existsSync(path.join(fabricDir, 'shaderpacks', list[0].fileName)), 'file is in shaderpacks/');
  assert(mods.listInstalled('fabric-test', 'mod').length === 0, 'shader did not land in mods/');
  mods.removeMod('fabric-test', list[0].fileName, 'shader');
  assert(mods.listInstalled('fabric-test', 'shader').length === 0, 'shader removed');

  console.log('worlds: Modrinth unsupported, CurseForge key checks:');
  res = await mods.searchFor({ source: 'modrinth', mcVersion: '1.21.4', loaderType: 'fabric', query: 'adventure', contentType: 'world' });
  assert(res.unsupported === true && res.items.length === 0, 'world search on Modrinth reports unsupported');
  try {
    await mods.install({ instanceId: 'vanilla-test', source: 'modrinth', projectId: 'abc', contentType: 'world' });
    throw new Error('should fail');
  } catch (e) {
    assert(/CurseForge/.test(e.message), 'Modrinth world install rejected with hint');
  }
  res = await mods.searchFor({ source: 'curseforge', mcVersion: '1.21.4', loaderType: null, contentType: 'resourcepack', query: 'faithful' });
  assert(res.needKey === true, 'CurseForge resourcepack search asks for key');

  console.log('world extraction (CurseForge zip, mocked download):');
  const savesDir = path.join(dataDir, 'instances', 'vanilla-test', 'saves');
  fs.mkdirSync(savesDir, { recursive: true });
  // существующий пользовательский мир не должен пострадать
  fs.mkdirSync(path.join(savesDir, 'My World'), { recursive: true });
  fs.writeFileSync(path.join(savesDir, 'My World', 'level.dat'), 'USER');

  const makeZip = (withFolder) => {
    const zip = new AdmZip();
    const prefix = withFolder ? 'My World/' : '';
    zip.addFile(`${prefix}level.dat`, Buffer.from(withFolder ? 'MAP-ONE' : 'MAP-ROOT'));
    zip.addFile(`${prefix}region/r.0.0.mca`, Buffer.from('REGION-DATA'));
    zip.addFile('__MACOSX/._level.dat', Buffer.from('junk'));
    return zip.toBuffer();
  };
  const origDownload = mods._downloadFromCf.bind(mods);
  let nextZip = makeZip(true);
  mods._downloadFromCf = async (file, dest) => {
    fs.writeFileSync(dest, nextZip);
  };
  const stateBase = () => ({
    root: true,
    visited: new Set(),
    installed: [],
    warnings: [],
    report: () => {},
    contentDir: savesDir,
    inst: { id: 'vanilla-test', mcVersion: '1.21.4' },
    info: CONTENT_TYPES.world,
    loaderInfo: null,
  });

  // 1) папка мира совпадает с существующим пользовательским миром → должна получить суффикс (2)
  let st = stateBase();
  await mods._installCurseForgeWorld({ id: 1001, fileName: 'cool-map.zip', fileLength: 100 }, 'Cool Map', 555, st);
  assert(st.installed.length === 1 && st.installed[0].fileName === 'My World (2)', 'existing user world kept, map installed as "My World (2)"');
  assert(fs.readFileSync(path.join(savesDir, 'My World', 'level.dat'), 'utf8') === 'USER', 'user world untouched');
  assert(fs.readFileSync(path.join(savesDir, 'My World (2)', 'level.dat'), 'utf8') === 'MAP-ONE', 'level.dat extracted');
  assert(fs.existsSync(path.join(savesDir, 'My World (2)', 'region', 'r.0.0.mca')), 'region file extracted');
  assert(!fs.existsSync(path.join(savesDir, 'My World (2)', '__MACOSX')), '__MACOSX skipped');
  assert(!fs.existsSync(path.join(savesDir, '.for4er-tmp')), 'temp dir cleaned');

  list = mods.listInstalled('vanilla-test', 'world');
  assert(list.some((w) => w.displayName === 'My World (2)' && w.kind === 'dir') && list.some((w) => w.displayName === 'My World'), 'worlds list includes both worlds');
  assert(list.every((w) => w.toggleable === false), 'worlds are not toggleable');
  try {
    mods.toggleMod('vanilla-test', 'My World (2)', 'world');
    throw new Error('should fail');
  } catch (e) {
    assert(/нельзя включать/i.test(e.message), 'toggle world rejected');
  }

  // 2) повторная установка того же проекта обновляет его мир (без (3)), а не плодит копии
  nextZip = (() => {
    const zip = new AdmZip();
    zip.addFile('My World/level.dat', Buffer.from('MAP-UPDATED'));
    return zip.toBuffer();
  })();
  st = stateBase();
  await mods._installCurseForgeWorld({ id: 1002, fileName: 'cool-map.zip', fileLength: 100 }, 'Cool Map', 555, st);
  assert(st.installed[0].fileName === 'My World (2)', 'reinstall keeps the same world folder');
  assert(fs.readFileSync(path.join(savesDir, 'My World (2)', 'level.dat'), 'utf8') === 'MAP-UPDATED', 'world updated in place');
  assert(fs.readFileSync(path.join(savesDir, 'My World', 'level.dat'), 'utf8') === 'USER', 'user world still untouched');
  assert(!fs.existsSync(path.join(savesDir, 'My World (3)')), 'no duplicate world folder');

  // 3) zip без папки (level.dat в корне) → имя папки из имени файла
  nextZip = makeZip(false);
  st = stateBase();
  await mods._installCurseForgeWorld({ id: 1003, fileName: 'Root Adventure.zip', fileLength: 100 }, 'Root Map', 777, st);
  assert(st.installed[0].fileName.toLowerCase() === 'root adventure', 'root-level world named after zip file');
  assert(fs.readFileSync(path.join(savesDir, st.installed[0].fileName, 'level.dat'), 'utf8') === 'MAP-ROOT', 'root-level world extracted');

  // 4) неподходящие файлы отклоняются
  st = stateBase();
  try {
    await mods._installCurseForgeWorld({ id: 1004, fileName: 'world.7z', fileLength: 100 }, 'Bad Format', 778, st);
    throw new Error('should fail');
  } catch (e) {
    assert(/не поддерживается/i.test(e.message), 'non-zip world rejected');
  }
  nextZip = Buffer.from('not a zip');
  st = stateBase();
  try {
    await mods._installCurseForgeWorld({ id: 1005, fileName: 'broken.zip', fileLength: 100 }, 'Broken', 779, st);
    throw new Error('should fail');
  } catch (e) {
    assert(/ZIP|level\.dat/i.test(e.message), 'broken zip rejected');
  }
  nextZip = (() => {
    const zip = new AdmZip();
    zip.addFile('readme.txt', Buffer.from('no level.dat here'));
    return zip.toBuffer();
  })();
  st = stateBase();
  try {
    await mods._installCurseForgeWorld({ id: 1006, fileName: 'not-a-world.zip', fileLength: 100 }, 'Not a world', 780, st);
    throw new Error('should fail');
  } catch (e) {
    assert(/level\.dat/i.test(e.message), 'zip without level.dat rejected');
  }
  mods._downloadFromCf = origDownload;

  // 5) удаление мира
  list = mods.removeMod('vanilla-test', 'My World (2)', 'world');
  assert(!fs.existsSync(path.join(savesDir, 'My World (2)')), 'world folder removed');
  assert(list.some((w) => w.displayName === 'My World'), 'user world still listed');
  assert(!list.some((w) => w.displayName === 'My World (2)'), 'removed world gone from list');

  console.log('ALL CONTENT TESTS PASSED');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => {
  console.error('CONTENT TEST FAILED:', e);
  process.exit(1);
});
