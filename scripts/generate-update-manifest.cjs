'use strict';

/**
 * Генерирует release/update.json и release/SHA256SUMS.txt для опубликованного
 * портативного exe. Используется локальным publish-release.cjs и GitHub Actions.
 *
 * Запуск: node scripts/generate-update-manifest.cjs [--notes-file=путь] [--tag=v1.0.0]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GITHUB_OWNER, GITHUB_REPO, PORTABLE_ASSET_NAME } = require('../src/main/update-config');

const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const arg = (name) => {
  const pref = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(pref));
  return hit ? hit.slice(pref.length) : '';
};

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

const version = String(pkg.version);
const tag = process.env.RELEASE_TAG || arg('tag') || `v${version}`;
const releaseDir = path.join(root, 'release');
const exePath = path.join(releaseDir, PORTABLE_ASSET_NAME);
if (!fs.existsSync(exePath)) {
  console.error(`Не найден ${exePath}. Сначала выполните: npm run dist`);
  process.exit(1);
}

let notes = process.env.RELEASE_NOTES || '';
if (!notes) {
  const notesArg = arg('notes-file');
  const candidates = [
    notesArg ? path.resolve(root, notesArg) : '',
    path.join(root, 'docs', 'release-notes', `${tag}.md`),
  ].filter(Boolean);
  for (const f of candidates) {
    if (fs.existsSync(f)) {
      notes = fs.readFileSync(f, 'utf8').trim();
      break;
    }
  }
}
if (!notes) notes = `For4er Launcher ${version}`;

const exeBuf = fs.readFileSync(exePath);
const exeSha = crypto.createHash('sha256').update(exeBuf).digest('hex');
const downloadUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}/${PORTABLE_ASSET_NAME}`;

const manifest = {
  version,
  tag,
  publishedAt: new Date().toISOString(),
  repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
  notes,
  assets: {
    portable: {
      name: PORTABLE_ASSET_NAME,
      url: downloadUrl,
      size: exeBuf.length,
      sha256: exeSha,
    },
  },
};

const manifestPath = path.join(releaseDir, 'update.json');
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const manifestSha = sha256File(manifestPath);
const sums = [`${exeSha}  ${PORTABLE_ASSET_NAME}`, `${manifestSha}  update.json`, ''].join('\n');
fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), sums, 'utf8');

console.log(`update.json: version=${version} tag=${tag} exe=${(exeBuf.length / (1024 * 1024)).toFixed(1)} MB`);
console.log(`sha256(${PORTABLE_ASSET_NAME})=${exeSha}`);
console.log(`url=${downloadUrl}`);
