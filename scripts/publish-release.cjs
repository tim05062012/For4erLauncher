'use strict';

/**
 * Публикация релиза на GitHub: генерирует release/update.json + SHA256SUMS.txt,
 * ставит git-тег v<version>, пушит его и создаёт/обновляет GitHub Release
 * с ассетами For4erLauncher.exe, update.json, SHA256SUMS.txt.
 *
 * Требуется: установленный и авторизованный GitHub CLI (gh auth login), собранный release/For4erLauncher.exe.
 *
 * Использование:
 *   npm run dist
 *   node scripts/publish-release.cjs [--notes-file=docs/release-notes/v1.0.0.md] [--skip-push]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { GITHUB_OWNER, GITHUB_REPO, PORTABLE_ASSET_NAME } = require('../src/main/update-config');

const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const version = String(pkg.version);
const tag = `v${version}`;
const arg = (name) => {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length) : '';
};
const hasFlag = (name) => process.argv.includes(`--${name}`);

function run(cmd, args, { allowFail = false, inherit = false, env = process.env } = {}) {
  const res = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : 'pipe',
    env,
  });
  if (res.status !== 0 && !allowFail) {
    const out = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`Команда ${cmd} ${args.join(' ')} завершилась с кодом ${res.status}\n${out}`);
  }
  return res;
}

const releaseDir = path.join(root, 'release');
const exePath = path.join(releaseDir, PORTABLE_ASSET_NAME);
if (!fs.existsSync(exePath)) {
  console.error(`Не найден ${exePath}. Сначала выполните: npm run dist`);
  process.exit(1);
}

// 1. Проверяем gh
const auth = run('gh', ['auth', 'status'], { allowFail: true });
if (auth.status !== 0) {
  console.error('GitHub CLI не авторизован. Выполните: gh auth login');
  process.exit(1);
}

// 2. Манифест обновления
const genArgs = [path.join(__dirname, 'generate-update-manifest.cjs')];
const notesArg = arg('notes-file');
if (notesArg) genArgs.push(`--notes-file=${notesArg}`);
const gen = spawnSync(process.execPath, genArgs, { cwd: root, encoding: 'utf8', env: { ...process.env, RELEASE_TAG: tag } });
process.stdout.write(gen.stdout || '');
process.stderr.write(gen.stderr || '');
if (gen.status !== 0) process.exit(gen.status || 1);

// 3. Git: тег и пуш
const isGit = run('git', ['rev-parse', '--is-inside-work-tree'], { allowFail: true }).status === 0;
if (isGit && !hasFlag('skip-push')) {
  const remote = run('git', ['remote', 'get-url', 'origin'], { allowFail: true });
  if (remote.status === 0) {
    const tagExists = run('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`], { allowFail: true }).status === 0;
    if (!tagExists) {
      run('git', ['tag', '-a', tag, '-m', `For4er Launcher ${version}`], { inherit: true });
    }
    const pushTag = run('git', ['push', 'origin', `refs/tags/${tag}`], { allowFail: true });
    if (pushTag.status !== 0) console.warn('Не удалось запушить тег (возможно, он уже на GitHub):', (pushTag.stderr || '').trim().slice(0, 300));
    else console.log(`Тег ${tag} отправлен в origin.`);
  } else {
    console.warn('Git remote origin не настроен — пропускаю пуш тега.');
  }
} else if (!isGit) {
  console.warn('Проект не является git-репозиторием — пропускаю тег/пуш.');
}

// 4. Файл с описанием релиза
let notesFile = notesArg ? path.resolve(root, notesArg) : path.join(root, 'docs', 'release-notes', `${tag}.md`);
if (!fs.existsSync(notesFile)) {
  notesFile = path.join(releaseDir, 'RELEASE_NOTES.md');
  fs.writeFileSync(notesFile, `For4er Launcher ${version}\n`, 'utf8');
}

const assets = [
  path.join(releaseDir, PORTABLE_ASSET_NAME),
  path.join(releaseDir, 'update.json'),
  path.join(releaseDir, 'SHA256SUMS.txt'),
];
const title = `For4er Launcher ${version}`;
const view = run('gh', ['release', 'view', tag, '--repo', `${GITHUB_OWNER}/${GITHUB_REPO}`], { allowFail: true });

if (view.status === 0) {
  console.log(`Релиз ${tag} уже существует — обновляю ассеты и описание…`);
  run('gh', ['release', 'upload', tag, ...assets, '--clobber', '--repo', `${GITHUB_OWNER}/${GITHUB_REPO}`], { inherit: true });
  run('gh', ['release', 'edit', tag, '--title', title, '--notes-file', notesFile, '--latest', '--repo', `${GITHUB_OWNER}/${GITHUB_REPO}`], { inherit: true });
} else {
  console.log(`Создаю релиз ${tag}…`);
  run(
    'gh',
    ['release', 'create', tag, ...assets, '--title', title, '--notes-file', notesFile, '--latest', '--repo', `${GITHUB_OWNER}/${GITHUB_REPO}`],
    { inherit: true }
  );
}

const url = run('gh', ['release', 'view', tag, '--repo', `${GITHUB_OWNER}/${GITHUB_REPO}`, '--json', 'url', '--jq', '.url'], { allowFail: true });
console.log('Готово:', (url.stdout || '').trim() || `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/${tag}`);
console.log(`update.json: https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest/download/update.json`);
