'use strict';

/**
 * Генерирует resources/icon.png (512x512) и resources/icon.ico (256x256 PNG внутри ICO)
 * из векторного логотипа. Запуск: node_modules\electron\dist\electron.exe scripts\make-icon.cjs
 */
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'resources');

const html = `<!doctype html><html><head><style>
html,body{margin:0;padding:0;background:transparent;width:512px;height:512px;overflow:hidden}
</style></head><body>
<svg width="512" height="512" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#341566"/>
      <stop offset="0.5" stop-color="#1a0d33"/>
      <stop offset="1" stop-color="#4c1596"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.44" r="0.55">
      <stop offset="0" stop-color="#a855f7" stop-opacity="0.75"/>
      <stop offset="0.6" stop-color="#7c3aed" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#7c3aed" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="top" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#f3e8ff"/>
      <stop offset="1" stop-color="#c084fc"/>
    </linearGradient>
    <linearGradient id="left" x1="0" y1="0" x2="0.6" y2="1">
      <stop offset="0" stop-color="#c084fc"/>
      <stop offset="1" stop-color="#6d28d9"/>
    </linearGradient>
    <linearGradient id="right" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#9333ea"/>
      <stop offset="1" stop-color="#4c1d95"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="496" height="496" rx="116" fill="url(#bg)"/>
  <rect x="8" y="8" width="496" height="496" rx="116" fill="url(#glow)"/>
  <rect x="9" y="9" width="494" height="494" rx="115" fill="none" stroke="rgba(233,213,255,0.35)" stroke-width="3"/>
  <g transform="translate(112 106) scale(9)">
    <path d="M16 2.2 28 9v14l-12 6.8L4 23V9l12-6.8Z" fill="url(#left)"/>
    <path d="M16 16 28 9v14l-12 6.8V16Z" fill="url(#right)"/>
    <path d="M16 2.2 28 9l-12 7L4 9l12-6.8Z" fill="url(#top)"/>
    <path d="M16 2.2 28 9v14l-12 6.8L4 23V9l12-6.8Z" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="0.6" stroke-linejoin="round"/>
    <path d="M16 16v13.8M4 9l12 7 12-7" fill="none" stroke="rgba(12,4,26,0.4)" stroke-width="0.9"/>
    <path d="M21.5 19.5 26 22.2v3.4l-4.5 2.6-4.5-2.6v-3.4l4.5-2.7Z" fill="rgba(12,4,26,0.32)"/>
    <path d="M21.5 20.4v5.6l4-2.3-4-3.3Z" fill="rgba(255,255,255,0.28)"/>
  </g>
</svg></body></html>`;

function wrapPngInIco(png) {
  // ICONDIR + одна ICONDIRENTRY + PNG (256x256)
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(1, 4); // count
  const entry = Buffer.alloc(16);
  entry.writeUInt8(0, 0); // 256 px
  entry.writeUInt8(0, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12);
  return Buffer.concat([header, entry, png]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 512,
    height: 512,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    webPreferences: { offscreen: true },
  });
  const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
  await win.loadURL(dataUrl);
  await new Promise((r) => setTimeout(r, 600));
  let img = await win.webContents.capturePage();
  let size = img.getSize();
  if (size.width !== 512 || size.height !== 512) {
    img = img.resize({ width: 512, height: 512, quality: 'best' });
  }
  fs.mkdirSync(outDir, { recursive: true });
  const png512 = img.toPNG();
  fs.writeFileSync(path.join(outDir, 'icon.png'), png512);

  const img256 = img.resize({ width: 256, height: 256, quality: 'best' });
  const png256 = img256.toPNG();
  fs.writeFileSync(path.join(outDir, 'icon-256.png'), png256);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), wrapPngInIco(png256));

  console.log('icons written:', png512.length, png256.length);
  app.quit();
});
