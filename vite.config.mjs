import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Electron загружает index.html через file://, где ES-модули могут блокироваться CORS.
 * Собираем бандл в формате IIFE и подключаем как обычный (defer) скрипт.
 */
function classicScriptPlugin() {
  return {
    name: 'for4er-classic-script',
    enforce: 'post',
    transformIndexHtml(html) {
      return html
        .replace(/<script type="module" crossorigin\s+/g, '<script defer ')
        .replace(/<script type="module"\s+/g, '<script defer ')
        .replace(/ crossorigin(?=[\s>])/g, '');
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react(), classicScriptPlugin()],
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome120',
    cssCodeSplit: false,
    modulePreload: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'app.js',
        assetFileNames: (info) => {
          const n = info.name || info.names?.[0] || '';
          if (n.endsWith('.css')) return 'app.css';
          return 'assets/[name][extname]';
        },
      },
    },
  },
});
