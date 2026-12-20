'use strict';

/**
 * CLI-обвязка над ядром лаунчера для ручной проверки без Electron.
 * Пример: node scripts/core-cli.cjs "C:\temp\for4er-test" versions
 */
const path = require('path');
const { createCore } = require('../src/main/core');
const { formatBytes } = require('../src/main/core/util');

const [, , dataDir, cmd, ...args] = process.argv;
if (!dataDir || !cmd) {
  console.error('Usage: node scripts/core-cli.cjs <dataDir> <command> [args...]');
  process.exit(2);
}

let lastProgressPrint = 0;
let lastDetail = '';
function report(p) {
  if (p.log) {
    console.log(`[log] ${p.log}`);
    return;
  }
  const now = Date.now();
  const detail = `${p.title || ''} | ${p.detail || ''}`;
  if (detail !== lastDetail || now - lastProgressPrint > 2000) {
    lastDetail = detail;
    lastProgressPrint = now;
    const bytes =
      p.bytesTotal > 0 ? ` ${formatBytes(p.bytesDone || 0)}/${formatBytes(p.bytesTotal)} (${Math.round(((p.bytesDone || 0) / p.bytesTotal) * 100)}%)` : '';
    const count = p.total > 0 ? ` [${p.current || 0}/${p.total}]` : '';
    console.log(`[progress] ${detail}${bytes}${count}`);
  }
}

const core = createCore({
  dataDir: path.resolve(dataDir),
  onAuthEvent: (s) => console.log('[auth]', JSON.stringify(s)),
  onGameState: (s) => console.log('[game]', JSON.stringify(s)),
});

async function main() {
  switch (cmd) {
    case 'versions': {
      const res = await core.versions.listVersions();
      console.log('latest', res.latest, 'count', res.versions.length);
      console.log(res.versions.slice(0, 15).map((v) => `${v.id} (${v.type})`).join('\n'));
      break;
    }
    case 'loaders': {
      const mc = args[0];
      for (const t of ['fabric', 'quilt', 'forge', 'neoforge']) {
        try {
          const list = await core.loaders.getLoaderVersions(t, mc);
          console.log(t, 'count', list.length, 'first:', list.slice(0, 4).map((x) => `${x.version}${x.stable ? '' : '*'}`).join(', '));
        } catch (e) {
          console.log(t, 'ERROR', e.message);
        }
      }
      break;
    }
    case 'create': {
      const [name, mc, loader = 'vanilla', loaderVersion = ''] = args;
      let lv = loaderVersion;
      if (loader !== 'vanilla' && !lv) {
        const list = await core.loaders.getLoaderVersions(loader, mc);
        if (!list.length) throw new Error(`Нет версий ${loader} для ${mc}`);
        lv = (list.find((x) => x.stable) || list[0]).version;
      }
      const inst = await core.installer.createInstance(
        { name, mcVersion: mc, loaderType: loader, loaderVersion: lv },
        report
      );
      console.log('CREATED', JSON.stringify(inst));
      break;
    }
    case 'list': {
      console.log(JSON.stringify(core.installer.listInstances(), null, 2));
      break;
    }
    case 'launch': {
      const [instanceId, accountName = 'TestPlayer', waitSec = '18'] = args;
      let data = core.config.get();
      let acc = data.accounts.find((a) => a.name === accountName);
      if (!acc) {
        const pub = core.accounts.addOffline(accountName);
        acc = await core.accounts.ensureValid(pub.id);
      } else {
        acc = await core.accounts.ensureValid(acc.id);
      }
      const inst = core.installer.listInstances().find((i) => i.id === instanceId);
      if (!inst) throw new Error(`Инстанс ${instanceId} не найден`);
      const res = await core.launcher.launch({ instance: inst, account: acc, report });
      console.log('LAUNCHED', JSON.stringify(res));
      const waitMs = Number(waitSec) * 1000;
      const start = Date.now();
      while (Date.now() - start < waitMs) {
        await new Promise((r) => setTimeout(r, 1000));
        if (!core.launcher.getState().running) {
          console.log('GAME EXITED early after', Date.now() - start, 'ms');
          const fs = require('fs');
          const logFile = path.join(core.paths.instanceDir(instanceId), 'logs', 'latest.log');
          if (fs.existsSync(logFile)) console.log(fs.readFileSync(logFile, 'utf8').split(/\r?\n/).slice(-25).join('\n'));
          process.exitCode = 1;
          return;
        }
      }
      console.log('STILL RUNNING after', waitSec, 's');
      const logFile = path.join(core.paths.instanceDir(instanceId), 'logs', 'latest.log');
      const fs = require('fs');
      if (fs.existsSync(logFile)) {
        const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/).filter(Boolean);
        console.log('--- latest.log tail ---\n' + lines.slice(-12).join('\n'));
      }
      if (args[3] !== 'keep') {
        await core.launcher.stop();
        console.log('STOPPED, state:', JSON.stringify(core.launcher.getState()));
      }
      break;
    }
    case 'stop': {
      await core.launcher.stop();
      console.log('stopped');
      break;
    }
    case 'java': {
      const j = await core.java.resolveJava(Number(args[0] || 21), { report });
      console.log('JAVA', JSON.stringify(j));
      break;
    }
    case 'javas': {
      console.log(JSON.stringify(await core.java.detectInstalled(true), null, 2));
      break;
    }
    case 'mods-search': {
      const [instanceId, source, query = ''] = args;
      const res = await core.mods.search({ instanceId, source, query });
      console.log(JSON.stringify({ ...res, items: res.items.slice(0, 5) }, null, 2));
      break;
    }
    case 'mods-install': {
      const [instanceId, source, projectId] = args;
      const res = await core.mods.install({ instanceId, source, projectId, report });
      console.log('INSTALLED', JSON.stringify(res, null, 2));
      break;
    }
    case 'mods-list': {
      console.log(JSON.stringify(core.mods.listInstalled(args[0]), null, 2));
      break;
    }
    default:
      throw new Error(`Неизвестная команда: ${cmd}`);
  }
}

main()
  .then(() => {
    // keep-alive агенты могут держать сокеты; выходим принудительно
    setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
  })
  .catch((e) => {
    console.error('ERROR:', e && e.stack ? e.stack : e);
    setTimeout(() => process.exit(1), 100).unref();
  });
