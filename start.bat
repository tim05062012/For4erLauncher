@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "node_modules\electron\dist\electron.exe" (
  echo Устанавливаем зависимости...
  call npm install --no-audit --no-fund
  call npm install-scripts approve electron esbuild >nul 2>&1
  call npm rebuild electron esbuild >nul 2>&1
)

if not exist "dist\renderer\index.html" (
  call npm run build
)

call npm start
