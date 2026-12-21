# MCP-сервер For4er Launcher

`src/mcp/server.cjs` — MCP-сервер (Model Context Protocol, транспорт stdio), который позволяет ИИ-агентам
(Claude Desktop, Claude Code, Cursor, OpenCode, VS Code Copilot, Cline и др.) **собирать сборки Minecraft**
прямо в вашем лаунчере: выбирать версию игры и загрузчик, создавать версию, искать и устанавливать моды
с зависимостями, включать/выключать/удалять их, запускать игру и проверять лог.

Сервер работает с той же папкой данных, что и лаунчер (`%APPDATA%\For4erLauncher`), поэтому всё, что собрал
агент, сразу появляется в окне лаунчера (список версий и модов обновляется автоматически, перезапуск не нужен).

## Подключение

Нужен установленный Node.js 20+ и зависимости репозитория (`npm install` в папке проекта). Если лаунчер
использует стандартную папку данных, переменную `FOR4ER_DATA_DIR` можно не указывать.

Замените `C:\Projects\For4erLauncher` на путь, куда вы клонировали репозиторий.

### Claude Desktop

`%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "for4er-launcher": {
      "command": "node",
      "args": ["C:\\Projects\\For4erLauncher\\src\\mcp\\server.cjs"],
      "env": {
        "FOR4ER_DATA_DIR": "C:\\Users\\<Пользователь>\\AppData\\Roaming\\For4erLauncher"
      }
    }
  }
}
```

### Claude Code

```bat
claude mcp add for4er-launcher -- node C:\Projects\For4erLauncher\src\mcp\server.cjs
```

### Cursor

`.cursor/mcp.json` (в проекте или глобально `%USERPROFILE%\.cursor\mcp.json`):

```json
{
  "mcpServers": {
    "for4er-launcher": {
      "command": "node",
      "args": ["C:\\Projects\\For4erLauncher\\src\\mcp\\server.cjs"]
    }
  }
}
```

### OpenCode

`opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "for4er-launcher": {
      "type": "local",
      "command": ["node", "C:\\Projects\\For4erLauncher\\src\\mcp\\server.cjs"],
      "enabled": true,
      "environment": {
        "FOR4ER_DATA_DIR": "C:\\Users\\<Пользователь>\\AppData\\Roaming\\For4erLauncher"
      }
    }
  }
}
```

### VS Code (Copilot, режим Agent)

`.vscode/mcp.json`:

```json
{
  "servers": {
    "for4er-launcher": {
      "type": "stdio",
      "command": "node",
      "args": ["C:\\Projects\\For4erLauncher\\src\\mcp\\server.cjs"]
    }
  }
}
```

### Проверка без ИИ-клиента

```bat
set FOR4ER_DATA_DIR=%TEMP%\for4er-mcp-test
node scripts\test-mcp.mjs
```

Тест сам выступит MCP-клиентом: создаст сборку Fabric 1.21.4 с Iris Shaders (+ Sodium как зависимость) и Lithium,
запустит игру, дождётся загрузки до звукового движка, остановит и удалит тестовую версию.

## Инструменты

| Инструмент | Назначение |
| --- | --- |
| `list_instances` | Все версии лаунчера: `instanceId`, название, версия Minecraft, загрузчик, установленные моды |
| `list_minecraft_versions` | Версии Minecraft из официального манифеста Mojang (`type`: release/snapshot/all, `search`, `limit`, `refresh`) |
| `list_loader_versions` | Доступные версии Fabric / Quilt / Forge / NeoForge для версии игры; без `loaderType` — сводка по всем |
| `search_mods` | Поиск модов (Modrinth по умолчанию, CurseForge при наличии API-ключа) по `instanceId` или `mcVersion` + `loaderType` |
| `assemble_modpack` | **Главный инструмент:** создать версию (загрузчик и его версия подбираются автоматически) и установить моды по `query` и/или `projectId`, с зависимостями |
| `create_version` | Создать пустую версию (ванильную или с загрузчиком) |
| `get_job` | Статус, прогресс, лог и результат фоновых задач `assemble_modpack` / `create_version` |
| `install_mod` / `install_mods` | Установить один или несколько модов в существующую версию (по `projectId` или `query`) |
| `list_installed_mods` | Файлы модов в версии |
| `remove_mod` / `toggle_mod` | Удалить мод / включить-выключить (`.disabled`) |
| `delete_instance` | Удалить версию со всеми файлами |
| `launch_game` | Запустить версию (офлайн-аккаунт: выбранный, `accountName` или `MCP_Player`) |
| `get_game_state`, `get_game_log` | Состояние процесса и последние строки `logs/latest.log` |
| `stop_game` | Остановить запущенную игру |

### Особенности работы

- **Долгие операции.** `assemble_modpack` и `create_version` выполняются в фоне. Если операция не успела за
  `waitSeconds` (по умолчанию 25, максимум 50), инструмент вернёт `{ "jobId": "job_1", "status": "running", "hint": ... }`.
  Продолжайте вызывать `get_job` с этим `jobId`, пока `status` не станет `done` или `error`.
- **Моды.** Для `query` берётся первый результат поиска, уже отфильтрованный по версии игры и загрузчику.
  Обязательные зависимости ставятся автоматически. Если мод не найден — он попадает в `problems`, остальные
  моды продолжают устанавливаться.
- **CurseForge.** Нужен бесплатный API-ключ в настройках лаунчера; без него `search_mods` вернёт `needKey: true`.
  Modrinth работает без ключа.
- **Аккаунты.** `launch_game` использует офлайн-аккаунты (лицензионные серверы всё равно требуют Microsoft-вход
  в самом лаунчере). Если указан `accountName`, аккаунт с таким ником будет создан при отсутствии.
- **Синхронизация с лаунчером.** Лаунчер следит за папкой версий (опрос раз в ~2.5 с) и сам обновляет список
  версий и установленных модов, поэтому сборка, созданная агентом, видна в открытом окне без перезапуска.
- **Логи сервера** пишутся в `stderr`, `stdout` зарезервирован под протокол MCP.

## Примеры запросов агенту

- «Собери сборку Fabric для последней версии Minecraft с Sodium, Iris, Lithium и Fabric API и проверь, что она запускается.»
- «Какая сейчас последняя версия Minecraft? Сделай ванильную версию 1.20.1 и запусти её.»
- «Сравни, какие версии Forge и NeoForge доступны для 1.21.4, и собери сборку на NeoForge с JEI.»
- «Покажи установленные моды в версии `fabric-1-21-4`, выключи Lithium и запусти игру.»
- «Удали тестовую сборку `MCP Test Pack`.»

## Архитектура

- `src/mcp/server.cjs` — точка входа (`#!/usr/bin/env node`), регистрация инструментов, менеджер фоновых задач.
- Использует то же ядро `src/main/core/` (`createCore`), что и Electron-лаунчер, без зависимости от Electron.
- Берёт ту же папку данных и настройку «Папка Minecraft» (`settings.minecraftDir` в `config.json`), что и лаунчер.
- Пакет `@modelcontextprotocol/sdk` + `zod`; в репозитории сервер можно запустить через `npm run mcp` или
  `node src/mcp/server.cjs`, а после `npm link` — как команду `for4er-mcp`.
