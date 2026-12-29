/**
 * MCP: контент-типы (ресурспаки, шейдеры, карты), фильтры и сортировка.
 * Запуск: FOR4ER_DATA_DIR=<папка с кэшем 1.21.4> node scripts/test-mcp-content.mjs
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const serverPath = path.join(root, 'src', 'mcp', 'server.cjs');
const dataDir = process.env.FOR4ER_DATA_DIR;
if (!dataDir) {
  console.error('Задайте FOR4ER_DATA_DIR (папка с данными лаунчера, где уже закэшированы файлы Minecraft 1.21.4)');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
  console.log('  ok -', msg);
};

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath],
  env: { ...process.env, FOR4ER_DATA_DIR: dataDir },
  stderr: 'pipe',
});
transport.stderr?.on('data', (d) => {
  if (process.env.MCP_TEST_VERBOSE) console.log('[server]', d.toString().trim().slice(0, 300));
});
const client = new Client({ name: 'for4er-mcp-content-test', version: '1.0.0' });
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
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert(names.includes('list_content_categories') && names.includes('assemble_modpack'), 'new tools registered');

  console.log('list_content_categories:');
  let r = await call('list_content_categories', { contentType: 'resourcepack', source: 'modrinth' });
  assert(!r.isError && r.data.groups.length > 0, 'resourcepack categories');
  console.log('   groups:', r.data.groups.map((g) => `${g.header}(${g.categories.length})`).join(', '));
  r = await call('list_content_categories', { contentType: 'shader', source: 'modrinth' });
  assert(!r.isError && r.data.groups.length > 0, 'shader categories');
  r = await call('list_content_categories', { contentType: 'world', source: 'modrinth' });
  assert(!r.isError && r.data.unsupported === true, 'world categories unsupported on Modrinth');

  console.log('search_mods: resourcepack / shader / filters / world unsupported:');
  r = await call('search_mods', { contentType: 'resourcepack', query: 'faithful', mcVersion: '1.21.4', sort: 'downloads', limit: 3 });
  assert(!r.isError && r.data.contentType === 'resourcepack' && r.data.items.length > 0, 'resourcepack search works without loader');
  const rp = r.data.items[0];
  console.log('   top resourcepack:', rp.title, rp.projectId);
  r = await call('search_mods', { contentType: 'shader', query: 'complementary', mcVersion: '1.21.4', sort: 'downloads', limit: 3 });
  assert(!r.isError && r.data.contentType === 'shader' && r.data.items.length > 0, 'shader search works');
  const sh = r.data.items[0];
  console.log('   top shader:', sh.title, sh.projectId);
  r = await call('search_mods', { mcVersion: '1.21.4', loaderType: 'fabric', categories: ['optimization'], sort: 'downloads', limit: 4 });
  assert(!r.isError && r.data.items.length > 0 && r.data.items.every((i) => i.categories.some((c) => /optimization/i.test(c))), 'category filter applied');
  r = await call('search_mods', { mcVersion: '1.21.4', loaderType: 'fabric', sort: 'newest', limit: 3 });
  assert(!r.isError && r.data.items.length === 3, 'sort newest applied');
  r = await call('search_mods', { contentType: 'world', query: 'adventure', mcVersion: '1.21.4', source: 'modrinth' });
  assert(!r.isError && r.data.unsupported === true, 'world search on Modrinth reports unsupported');
  r = await call('search_mods', { contentType: 'world', query: 'adventure', mcVersion: '1.21.4', source: 'curseforge' });
  assert(!r.isError && (r.data.needKey === true || Array.isArray(r.data.items)), 'world search on CurseForge: needKey or items');

  console.log('assemble_modpack: vanilla + resourcepack + shader:');
  r = await call('assemble_modpack', {
    name: 'MCP Content Pack',
    mcVersion: '1.21.4',
    loaderType: 'vanilla',
    mods: [
      { query: 'faithful', contentType: 'resourcepack' },
      { query: 'complementary', contentType: 'shader' },
    ],
    waitSeconds: 40,
  });
  assert(!r.isError, 'assemble accepted');
  let job = r.data;
  const deadline = Date.now() + 180000;
  while (job.status === 'running' && Date.now() < deadline) {
    await sleep(1500);
    job = (await call('get_job', { jobId: job.jobId, logs: 4 })).data;
    console.log('   ...', job.status, job.progress && job.progress.detail);
  }
  assert(job.status === 'done', 'content assemble job done');
  const res = job.result;
  createdId = res.instance.instanceId;
  console.log('   instance:', createdId, '| loader:', res.instance.loaderType);
  console.log('   content:', JSON.stringify({ mods: res.installedContent.mods.map((m) => m.fileName), resourcepacks: res.installedContent.resourcepacks.map((m) => m.fileName), shaders: res.installedContent.shaders.map((m) => m.fileName) }));
  assert(res.instance.loaderType === 'vanilla', 'vanilla instance created');
  assert(res.installedContent.resourcepacks.length === 1, 'resourcepack installed on vanilla');
  assert(res.installedContent.shaders.length === 1, 'shader installed on vanilla');
  assert(res.installedContent.mods.length === 0, 'no mods installed');
  assert(res.problems.length === 0, 'no problems');

  console.log('list_installed_mods / toggle / remove:');
  r = await call('list_installed_mods', { instanceId: createdId, contentType: 'resourcepack' });
  assert(!r.isError && r.data.count === 1 && r.data.contentType === 'resourcepack', 'resourcepack listed via MCP');
  const rpFile = r.data.mods[0].fileName;
  r = await call('toggle_mod', { instanceId: createdId, fileName: rpFile, contentType: 'resourcepack' });
  assert(!r.isError && r.data.mods[0].disabled === true, 'resourcepack toggled via MCP');
  r = await call('remove_mod', { instanceId: createdId, fileName: r.data.mods[0].fileName, contentType: 'resourcepack' });
  assert(!r.isError && r.data.mods.length === 0, 'resourcepack removed via MCP');
  r = await call('list_installed_mods', { instanceId: createdId, contentType: 'shader' });
  assert(r.data.count === 1, 'shader still installed');
  r = await call('list_instances');
  const inst = r.data.instances.find((i) => i.instanceId === createdId);
  assert(inst.installedContent.shaders === 1 && inst.installedContent.resourcepacks === 0 && inst.installedContent.mods === 0, 'list_instances reports content counts');

  console.log('validation:');
  r = await call('assemble_modpack', { name: 'Bad Mods On Vanilla', mcVersion: '1.21.4', loaderType: 'vanilla', mods: [{ query: 'sodium' }], waitSeconds: 5 });
  let bad = r.data;
  while (bad.status === 'running') {
    await sleep(300);
    bad = (await call('get_job', { jobId: bad.jobId })).data;
  }
  assert(bad.status === 'error' && /загрузчиком/.test(bad.error || ''), 'mods on vanilla rejected in assemble_modpack');

  r = await call('delete_instance', { instanceId: createdId });
  assert(!r.isError && r.data.deleted === createdId, 'instance deleted');
  createdId = null;
  console.log('ALL MCP CONTENT TESTS PASSED');
} catch (e) {
  console.error('MCP CONTENT TEST FAILED:', e);
  process.exitCode = 1;
  if (createdId) {
    try {
      await call('delete_instance', { instanceId: createdId });
    } catch {}
  }
} finally {
  try {
    await client.close();
  } catch {}
  process.exit(process.exitCode || 0);
}
