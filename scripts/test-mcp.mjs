/**
 * Интеграционный тест MCP-сервера: подключается к src/mcp/server.cjs как MCP-клиент
 * через stdio и проходит полный сценарий сборки модпака.
 *
 * Запуск: node scripts/test-mcp.mjs   (использует FOR4ER_DATA_DIR или for4er-mcp-test в TEMP)
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const serverPath = path.join(root, 'src', 'mcp', 'server.cjs');
const dataDir = process.env.FOR4ER_DATA_DIR || path.join(root, '.tmp-mcp-data');
fs.mkdirSync(dataDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log('  ok -', msg);
}

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  stderr: 'pipe',
});
transport.stderr?.on('data', (d) => {
  const s = d.toString().trim();
  if (s && process.env.MCP_TEST_VERBOSE) console.log('[server]', s.slice(0, 300));
});

const client = new Client({ name: 'for4er-mcp-test', version: '1.0.0' });
await client.connect(transport);

async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { isError: Boolean(res.isError), data };
}

let createdId = null;
try {
  console.log('tools:');
  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  console.log('  ', names.join(', '));
  assert(names.includes('assemble_modpack') && names.includes('search_mods') && names.includes('launch_game'), 'expected tools registered');

  console.log('list_instances:');
  let r = await call('list_instances');
  assert(!r.isError && Array.isArray(r.data.instances), 'instances returned');
  console.log('   dataDir:', r.data.dataDir, '| instances:', r.data.instances.map((i) => i.name).join(', ') || '(none)');

  console.log('list_minecraft_versions:');
  r = await call('list_minecraft_versions', { limit: 5 });
  assert(!r.isError && r.data.versions.length === 5 && r.data.latest.release, '5 release versions + latest');
  console.log('   latest:', r.data.latest.release, '| first:', r.data.versions[0].id);
  r = await call('list_minecraft_versions', { search: '1.21.4', type: 'all', limit: 3 });
  assert(r.data.versions.some((v) => v.id === '1.21.4'), 'search finds 1.21.4');

  console.log('list_loader_versions:');
  r = await call('list_loader_versions', { mcVersion: '1.21.4' });
  assert(!r.isError && r.data.loaders.fabric.ok && r.data.loaders.forge.ok, 'summary for all loaders');
  console.log('   fabric recommended:', r.data.loaders.fabric.recommended, '| forge:', r.data.loaders.forge.recommended, '| neoforge:', r.data.loaders.neoforge.recommended);
  r = await call('list_loader_versions', { mcVersion: '1.21.4', loaderType: 'fabric', limit: 3 });
  assert(r.data.versions.length === 3 && r.data.recommended, 'fabric versions list');
  r = await call('list_loader_versions', { mcVersion: '1.16.5', loaderType: 'neoforge' });
  assert(r.data.ok && r.data.count === 0, 'neoforge unavailable for 1.16.5');

  console.log('search_mods:');
  r = await call('search_mods', { mcVersion: '1.21.4', loaderType: 'fabric', query: 'sodium', limit: 3 });
  assert(!r.isError && r.data.items.length > 0 && r.data.items[0].projectId, 'sodium found');
  console.log('   top:', r.data.items.map((i) => `${i.title} [${i.projectId}]`).join(' | '));
  r = await call('search_mods', { query: 'jei', source: 'curseforge', mcVersion: '1.21.4', loaderType: 'fabric' });
  assert(!r.isError && (r.data.needKey === true || Array.isArray(r.data.items)), 'curseforge needKey or results');
  r = await call('search_mods', { query: 'jei' });
  assert(r.isError, 'validation error without instance/mcVersion');
  r = await call('search_mods', { query: 'jei', mcVersion: '1.21.4', loaderType: 'vanilla' });
  assert(r.isError, 'vanilla rejected for mods');

  console.log('assemble_modpack:');
  r = await call('assemble_modpack', {
    name: 'MCP Test Pack',
    mcVersion: '1.21.4',
    loaderType: 'fabric',
    mods: [{ query: 'Iris Shaders' }, { query: 'lithium' }, { query: 'zzz-definitely-not-a-real-mod-12345' }],
    waitSeconds: 40,
  });
  assert(!r.isError, 'assemble_modpack accepted');
  let job = r.data;
  console.log('   job:', job.jobId, job.status, 'progress:', job.progress && job.progress.detail);
  let guard = Date.now() + 180000;
  while (job.status === 'running' && Date.now() < guard) {
    await sleep(2000);
    r = await call('get_job', { jobId: job.jobId, logs: 6 });
    job = r.data;
    console.log('   ...', job.status, job.progress && job.progress.detail);
  }
  assert(job.status === 'done', 'assemble job done');
  const result = job.result;
  createdId = result.instance.instanceId;
  console.log('   instance:', createdId, '| mc:', result.instance.mcVersion, '| loader:', result.instance.loaderType, result.instance.loaderVersion);
  console.log('   installed mods:', result.installedMods.map((m) => m.fileName).join(', '));
  console.log('   problems:', JSON.stringify(result.problems.map((p) => p.request)));
  const files = result.installedMods.map((m) => m.fileName.toLowerCase()).join(' ');
  assert(/iris/.test(files), 'Iris installed');
  assert(/sodium/.test(files), 'Sodium installed as dependency');
  assert(/lithium/.test(files), 'Lithium installed');
  assert(result.problems.some((p) => String(p.request).includes('zzz-definitely')), 'unknown mod reported in problems');

  console.log('list_instances / list_installed_mods:');
  r = await call('list_instances');
  const found = r.data.instances.find((i) => i.instanceId === createdId);
  assert(found && found.installedModsCount === 3, 'instance visible with 3 mods');
  r = await call('search_mods', { instanceId: createdId, query: 'sodium', limit: 3 });
  assert(r.data.items[0].installed === true, 'search marks sodium as installed');

  console.log('toggle_mod / remove_mod:');
  r = await call('list_installed_mods', { instanceId: createdId });
  const lithium = r.data.mods.find((m) => /lithium/i.test(m.fileName));
  r = await call('toggle_mod', { instanceId: createdId, fileName: lithium.fileName });
  assert(r.data.mods.some((m) => m.disabled && /lithium/i.test(m.fileName)), 'lithium toggled off');
  const toggled = r.data.mods.find((m) => m.disabled).fileName;
  r = await call('remove_mod', { instanceId: createdId, fileName: toggled });
  assert(r.data.mods.length === 2, 'lithium removed');

  console.log('launch_game / get_game_log / stop_game:');
  r = await call('launch_game', { instanceId: createdId, accountName: 'MCP_Player' });
  assert(!r.isError && r.data.pid && r.data.state.running, 'game launched');
  console.log('   pid:', r.data.pid, 'account:', r.data.account);
  let soundStarted = false;
  let logLines = [];
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    await sleep(2000);
    const st = await call('get_game_state');
    if (!st.data.state.running) break;
    const lg = await call('get_game_log', { instanceId: createdId, lines: 80 });
    logLines = lg.data.lines || [];
    const joined = logLines.join('\n');
    if (/Sound engine started/.test(joined) && /Setting user: MCP_Player/.test(joined)) {
      soundStarted = true;
      break;
    }
  }
  console.log('   log tail:', logLines.slice(-3).map((l) => l.slice(0, 150)).join(' || '));
  assert(soundStarted, 'game reached sound engine with mods and user MCP_Player');
  r = await call('stop_game');
  assert(!r.isError && r.data.state.running === false, 'game stopped');

  console.log('delete_instance:');
  r = await call('delete_instance', { instanceId: createdId });
  assert(!r.isError && r.data.deleted === createdId, 'instance deleted');
  assert(!fs.existsSync(path.join(dataDir, 'instances', createdId)), 'instance dir removed');
  createdId = null;

  console.log('ALL MCP TESTS PASSED');
} catch (e) {
  console.error('MCP TEST FAILED:', e);
  process.exitCode = 1;
  if (createdId) {
    try {
      await call('stop_game');
      await call('delete_instance', { instanceId: createdId });
    } catch {}
  }
} finally {
  try {
    await client.close();
  } catch {}
  process.exit(process.exitCode || 0);
}
