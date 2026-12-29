# For4er Launcher

Простой лаунчер Minecraft для Windows в чёрно-фиолетовом стиле: минимум лишнего, всё нужное — на одном экране.

Репозиторий: [github.com/tim05062012/For4erLauncher](https://github.com/tim05062012/For4erLauncher) · [Последний релиз](https://github.com/tim05062012/For4erLauncher/releases/latest) · [MCP-сервер для ИИ](docs/MCP.md)

![For4er Launcher](docs/screenshot.png)

| Создание версии | Моды, ресурспаки, шейдеры, карты и фильтры |
| --- | --- |
| ![Создать версию](docs/create.png) | ![Моды и контент](docs/content.png) |

| Другая палитра (пример — «Изумрудный») |
| --- |
| ![Тема «Изумрудный»](docs/theme.png) |

## Что умеет

- **Огромная кнопка «Запустить игру»** по центру. Во время запуска она показывает прогресс, а у запущенной игры превращается в «Остановить игру».
- **Аккаунты (слева вверху):**
  - пиратские (офлайн) — любой ник 3–16 символов;
  - лицензионные Microsoft — вход по коду через официальный сайт Microsoft (device code flow), токены хранятся локально и обновляются автоматически.
- **Создание версий:** любая версия Minecraft из официального списка (релизы, снапшоты, старые альфы/беты) с любым загрузчиком — **Ванилла, Fabric, Quilt, Forge, NeoForge** — и выбором версии загрузчика.
  - Ванильные файлы, библиотеки и ресурсы скачиваются один раз и общие для всех версий.
  - Forge и NeoForge ставятся официальными установщиками, Fabric/Quilt — по официальным профилям метаданных.
- **Моды и контент в конкретную версию** (раздел «Моды и контент»):
  - **Моды** — Modrinth (работает без ключей) и CurseForge (по бесплатному API-ключу); обязательные зависимости ставятся автоматически;
  - **Ресурспаки** → папка `resourcepacks` (подходят и для ванильных версий);
  - **Шейдеры** → папка `shaderpacks` (для Iris/OptiFine; ставятся и на ванильную версию);
  - **Карты (миры)** → распаковываются в `saves` (готовые карты есть только на CurseForge; поддерживаются `.zip` с `level.dat`, существующие миры не перезаписываются);
  - **Фильтры и сортировка:** категории (у Modrinth можно выбрать несколько, у CurseForge — одну; список берётся из актуальных тегов источника), сортировка по релевантности / скачиваниям / новизне / обновлению; активные фильтры видны чипами и сбрасываются в один клик;
  - установленные моды, ресурспаки и шейдеры можно включать/выключать (`.disabled`) и удалять, миры — удалять; список установленного и результаты поиска обновляются автоматически.
- **Цвета интерфейса:** в настройках — 7 готовых палитр (Фиолетовый, Синий, Розовый, Изумрудный, Оранжевый, Ледяной, Красный) плюс три своих цвета: основной акцент, дополнительный акцент и фон. Цвета применяются сразу (живой предпросмотр), сохраняются в `config.json` (`themeAccent`, `themeAccent2`, `themeBg`) и восстанавливаются при следующем запуске; фон автоматически приглушается до тёмного, чтобы текст оставался читаемым.
- **Запуск:** лаунчер сам находит подходящую Java или скачивает Temurin JRE нужной версии (8 / 17 / 21 / 25+), поддерживает выбор объёма памяти, показывает консоль и понятные ошибки запуска.
- **Автообновление:** портативный `For4erLauncher.exe` сам проверяет новые релизы на GitHub (при запуске, раз в 2 часа и при возвращении к окну), показывает баннер «Доступно обновление» и по кнопке скачивает, проверяет SHA-256, подменяет exe и перезапускается.
- **MCP-сервер для ИИ-агентов:** Claude, Cursor, OpenCode, VS Code и другие могут через MCP собирать сборки — выбирать версию и загрузчик, создавать версию, искать (с фильтрами по категориям и сортировкой) и ставить моды, ресурспаки, шейдеры и карты, запускать игру и читать лог. Сборки сразу появляются в открытом лаунчере. Подробности — в [docs/MCP.md](docs/MCP.md).
- **Новые версии подхватываются сами:** список Minecraft, версии Fabric/Quilt/Forge/NeoForge и совместимые файлы модов запрашиваются из официальных источников при каждом создании версии/поиске (плюс кнопки «Обновить список»), а новая версия лаунчера приезжает автообновлением.
- **Своя папка Minecraft** — в настройках можно указать любую папку (например, `D:\Minecraft` или существующую `.minecraft`): туда переносятся `libraries`, `assets`, `versions`, `runtimes` и папка `instances` с версиями и сохранениями. При смене папки файлы автоматически переносятся (мгновенно на том же диске, копированием — на другой); при желании перенос можно отключить. Совместимые файлы из существующей `.minecraft` переиспользуются.
- **Свойства запуска:** у каждой версии своя папка (сохранения, настройки, `mods`, `resourcepacks`), поэтому версии с разными наборами модов не конфликтуют.

## Запуск готовой сборки

- **`release\For4erLauncher.exe`** — портативная сборка в одном файле (после `npm run dist`). Просто запустите exe. Именно она поддерживает **автообновление**: при выходе новой версии в GitHub Releases в лаунчере появится баннер «Доступно обновление …» с кнопкой «Обновить» — лаунчер сам скачает новый exe, заменит себя и перезапустится.
- **`release\win-unpacked\For4er Launcher.exe`** — распакованная сборка (после `npm run pack`), запускается без распаковки во временную папку и работает чуть быстрее. Она тоже сообщает о новых версиях, но кнопка ведёт на страницу релизов для ручного скачивания (автоустановка — только в портативной сборке).

Скачать готовую сборку можно также со страницы [Releases](https://github.com/tim05062012/For4erLauncher/releases/latest).

Сборка не подписана сертификатом, поэтому Windows SmartScreen при первом запуске может показать предупреждение — выберите «Подробнее» → «Выполнить в любом случае».

Данные лаунчера по умолчанию хранятся в `%APPDATA%\For4erLauncher`:

```
%APPDATA%\For4erLauncher\
  config.json            # аккаунты, настройки (включая minecraftDir), выбранная версия
  instances\<версия>\    # папка конкретной версии (mods, saves, options.txt, логи)
  mc\libraries\          # общие библиотеки (Maven-раскладка)
  mc\assets\             # общие ресурсы Minecraft
  mc\versions\           # клиенты и метаданные версий
  mc\runtimes\           # скачанные лаунчером Java (Temurin JRE)
  cache\                 # установщики, аватары, временные загрузки, скачанные обновления
```

Если в настройках указана **своя папка Minecraft** (например, `D:\Minecraft`), общие файлы и версии лежат в ней:

```
D:\Minecraft\
  libraries\  assets\  versions\  runtimes\  launcher_profiles.json
  instances\<версия>\
```

В `%APPDATA%\For4erLauncher` при этом остаются только `config.json`, `cache\` и `logs\`.

## Запуск из исходников

Требуется Node.js 20+ и Windows.

```bat
npm install
npm run build
npm start
```

Если npm 11+ не запустил postinstall-скрипты Electron, выполните:

```bat
npm install-scripts approve electron esbuild
npm rebuild electron esbuild
```

(или просто скачайте Electron вручную — см. раздел «Разработка»).

Полезные команды:

| Команда | Что делает |
| --- | --- |
| `npm start` | запуск лаунчера из исходников (нужна собранная раздача `dist/renderer`) |
| `npm run build` | сборка интерфейса (Vite) в `dist/renderer` |
| `npm run pack` | сборка распакованного приложения в `release/win-unpacked` |
| `npm run dist` | сборка портативного `release/For4erLauncher.exe` (electron-builder, portable) |
| `npm run publish:release -- --notes-file=docs/release-notes/v1.0.0.md` | публикация релиза на GitHub (`update.json`, тег, ассеты) |
| `npm run mcp` | запуск MCP-сервера вручную (stdio) |
| `npm run test:updater` | тесты автообновления (сравнение версий, скачивание, подмена exe) |
| `npm run test:mcp` | интеграционный тест MCP-сервера (сборка модпака, запуск игры) |
| `npm run test:mcdir` | тесты смены папки Minecraft (перенос файлов, откат, проверки) |
| `npm run test:content` | тесты контента: ресурспаки, шейдеры, карты, фильтры/сортировка Modrinth |
| `npm run test:mcp:content` | MCP-тест сборки ванильной версии с ресурспаком и шейдером |
| `npm run icon` | перегенерация иконок в `resources/` из встроенного SVG |

## Автообновление

- Координаты репозитория хранятся в `src/main/update-config.js` (`tim05062012/For4erLauncher`).
- Лаунчер определяет, что запущен из портативного `For4erLauncher.exe` (переменная `PORTABLE_EXECUTABLE_FILE`), и включает самообновление.
- Проверка идёт через GitHub API (`/repos/.../releases/latest`, при недоступности — через `update.json` из последнего релиза): при запуске, раз в 2 часа и при фокусе окна (не чаще раза в 30 минут). Отключается галочкой «Проверять автоматически» в настройках.
- Если версия новее текущей, вверху главной панели появляется баннер «Доступно обновление X.Y.Z» (и статус в настройках). По кнопке «Обновить» лаунчер скачивает `For4erLauncher.exe` в `cache/updates`, проверяет SHA-256, запускает PowerShell-скрипт подмены (через WMI `Win32_Process.Create`, чтобы он пережил выход лаунчера), выходит — скрипт ждёт завершения процесса, заменяет exe и запускает новую версию. Журнал подмены: `cache/updates/update-*.log`.
- Для сборок `win-unpacked` и dev-режима доступна только подсказка о новой версии с кнопкой «Скачать» (открывает страницу релиза/ассет).

### Как выпустить новую версию

1. Обновите `version` в `package.json` (например `1.0.1`) и добавьте описание в `docs/release-notes/v1.0.1.md`.
2. Соберите и опубликуйте:
   ```bat
   npm run dist
   node scripts/publish-release.cjs --notes-file=docs/release-notes/v1.0.1.md
   ```
   Скрипт создаст git-тег `v1.0.1`, отправит его в `origin`, сгенерирует `release/update.json` и `release/SHA256SUMS.txt` и создаст/обновит GitHub Release с ассетами `For4erLauncher.exe`, `update.json`, `SHA256SUMS.txt`.
3. Либо запустите GitHub Actions workflow **Release** вручную (Actions → Release → Run workflow → тег) — он собирает exe на `windows-latest` и публикует релиз так же.

Уже установленные портативные лаунчеры подхватят релиз автоматически.

## MCP-сервер для ИИ-агентов

`src/mcp/server.cjs` — MCP-сервер (stdio), который даёт нейросетям инструменты для сборки модпаков в вашем лаунчере:
`list_instances`, `list_minecraft_versions`, `list_loader_versions`, `search_mods`, `install_mod`, `install_mods`,
`assemble_modpack` (создать версию + установить моды с зависимостями), `get_job`, `list_installed_mods`, `remove_mod`,
`toggle_mod`, `delete_instance`, `launch_game`, `get_game_log`, `get_game_state`, `stop_game`.

Пример конфигурации для Claude Desktop / Cursor:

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

Сервер работает с той же папкой данных (`%APPDATA%\For4erLauncher` или `FOR4ER_DATA_DIR`), а открытый лаунчер сам подхватывает созданные извне версии и моды (опрос раз в ~2.5 с). Готовые конфиги для Claude Desktop, Claude Code, Cursor, OpenCode и VS Code, описание инструментов и примеры запросов — в [docs/MCP.md](docs/MCP.md).

## Настройки

- **Оперативная память** — от 1 до 16 ГБ (передаётся как `-Xmx`).
- **Java** — по умолчанию автоматически: лаунчер ищет установленные JDK/JRE в системе (Program Files, Adoptium, Corretto, Zulu, Microsoft, JAVA_HOME, PATH и др.); если подходящей версии нет — скачивает Temurin JRE с Adoptium. Можно указать свой `java.exe`/`javaw.exe`.
- **Папка Minecraft** — по умолчанию общие файлы лежат в `%APPDATA%\For4erLauncher\mc`, версии — в `%APPDATA%\For4erLauncher\instances`. Можно нажать «Обзор…» и выбрать свою папку (например, `D:\Minecraft`): layout станет как в `.minecraft` — `libraries`, `assets`, `versions`, `runtimes`, `launcher_profiles.json` и `instances` прямо в выбранной папке. При сохранении существующие файлы и версии переносятся в новую папку (галочка «Перенести существующие файлы и версии»); кнопка «Сбросить» возвращает всё в папку по умолчанию. Настройка хранится в `config.json` (`settings.minecraftDir`) и учитывается также MCP-сервером.
- **CurseForge API-ключ** — необязателен. Как получить бесплатно:
  1. Откройте [console.curseforge.com](https://console.curseforge.com/) и войдите.
  2. Создайте ключ («Create API Key») и скопируйте его.
  3. Вставьте ключ в настройках лаунчера в поле «CurseForge API-ключ».
- **Цвета интерфейса** — 7 готовых палитр и три настраиваемых цвета (основной акцент, дополнительный акцент, фон). Предпросмотр применяется сразу, «Отмена» возвращает прежние цвета, «Сбросить» — стандартный фиолетовый.
- **Client ID приложения Azure** (в разделе «Дополнительно») — используется для входа Microsoft. По умолчанию взят публичный client id из открытого исходного кода [Prism Launcher](https://github.com/PrismLauncher/PrismLauncher) (`c36a9fb6-4f2a-41ff-90bd-ae7cc92031eb`). При желании можно указать собственное приложение Azure с включённым «Allow public client flows» (device code flow).

## Как это работает

- Версия Minecraft выбирается из официального `version_manifest_v2.json` (Mojang). Все версии, включая новые (26.x), подтягиваются динамически.
- Для каждой версии создаётся папка `instances\<id>` с `instance.json` и `version.json` (при необходимости с `inheritsFrom`); при запуске версии объединяются, дубликаты библиотек по Maven-координатам разрешаются в пользу загрузчика.
- Загрузчики:
  - Fabric: `meta.fabricmc.net` → профиль `profile/json` + библиотеки из Maven Fabric;
  - Quilt: `meta.quiltmc.org` → аналогичный профиль;
  - Forge: установщик с `maven.minecraftforge.net` запускается с `--installClient` в общую папку `mc`; перед запуском лаунчер сам докачивает библиотеки установщика (с повторами и принудительным IPv4), чтобы установка не падала на медленных зеркалах;
  - NeoForge: установщик с `maven.neoforged.net`, та же схема.
- При запуске лаунчер проверяет целостность файлов (клиент, библиотеки, ресурсы), распаковывает natives, собирает classpath и аргументы из `version.json`, подставляет данные аккаунта и запускает игру через `javaw.exe`.
- Для версий с `inheritsFrom` (Fabric/Quilt/Forge/NeoForge) jar базового клиента кладётся в папку версии под именем `<id версии>.jar` — это важно для `-DignoreList` в Forge/NeoForge.
- Аккаунты Microsoft: device code flow (`login.microsoftonline.com/consumers/oauth2/v2.0/devicecode`), затем Xbox Live → XSTS → `api.minecraftservices.com` → профиль. Пароль Microsoft вводится только на сайте Microsoft.
- Моды Modrinth: `api.modrinth.com/v2` (поиск с фильтрами по версии игры и загрузчику, выбор последней совместимой версии файла, рекурсивная установка обязательных зависимостей). CurseForge: официальный `api.curseforge.com/v1` с ключом пользователя.

## Разработка

```
src/
  main/
    index.js            # окно Electron, жизненный цикл
    ipc.js              # IPC-обработчики и задачи с прогрессом
    core/               # ядро без зависимости от Electron (используется и в CLI-тестах)
      http.js           # HTTP-клиент: IPv4, повторы, редиректы, загрузка с прогрессом и SHA
      versions.js       # манифест и метаданные версий Minecraft
      loaders.js        # Fabric / Quilt / Forge / NeoForge
      resolve.js        # слияние version.json, план библиотек, правила (rules)
      installer.js      # установка ванилы, создание версий, установщики Forge/NeoForge
      java.js           # поиск Java, скачивание Temurin JRE, запуск установщиков
      launch.js         # сборка аргументов, natives, classpath, запуск и остановка игры
      updater.js        # автообновление: проверка GitHub-релиза, скачивание, подмена exe
      minecraft-dir.js  # своя папка Minecraft: проверка пути, перенос файлов, переключение путей
      accounts.js       # офлайн- и Microsoft-аккаунты
      mods.js           # Modrinth и CurseForge
      config.js         # config.json
    update-config.js    # owner/repo GitHub для автообновления и публикации
  mcp/server.cjs        # MCP-сервер для ИИ-агентов (stdio, без Electron)
  preload/index.cjs     # contextBridge API (без nodeIntegration в рендерере)
  renderer/             # React + TypeScript + Vite (чёрно-фиолетовый интерфейс)
    src/theme.ts        # кастомизация цветов: палитры, вычисление CSS-переменных
    src/components/ModsPanel.tsx  # «Моды и контент»: моды, ресурспаки, шейдеры, карты, фильтры
.github/workflows/release.yml  # ручная сборка и публикация релиза в GitHub Actions
scripts/
  core-cli.cjs          # ручная проверка ядра без Electron
  ui-shot.mjs           # скриншот окна через Playwright
  ui-walkthrough*.mjs   # сценарии проверки интерфейса
  ui-update.mjs         # тест баннера обновления и полного цикла самообновления
  ui-sync.mjs           # тест живой синхронизации с внешними изменениями (MCP)
  ui-content.mjs        # тест фильтров, ресурспаков, шейдеров, карт и кастомизации цветов
  test-updater.cjs      # тесты сервиса обновлений
  test-mcp.mjs          # интеграционный тест MCP-сервера
  test-mcp-content.mjs  # MCP-тест контента: ресурспак + шейдер на ванильной версии
  test-content.cjs      # тесты контент-типов, фильтров и распаковки карт
  generate-update-manifest.cjs / publish-release.cjs  # публикация релизов
docs/MCP.md             # настройка MCP для Claude Desktop, Cursor, OpenCode, VS Code
```

Проверка ядра вручную (пример):

```bat
node scripts/core-cli.cjs "%TEMP%\for4er-test" versions
node scripts/core-cli.cjs "%TEMP%\for4er-test" loaders 1.21.4
node scripts/core-cli.cjs "%TEMP%\for4er-test" create "Fabric 1.21.4" 1.21.4 fabric
node scripts/core-cli.cjs "%TEMP%\for4er-test" launch fabric-1-21-4 TestPlayer 20
node scripts/core-cli.cjs "%TEMP%\for4er-test" mods-search fabric-1-21-4 modrinth sodium
```

Переменная окружения `FOR4ER_DATA_DIR` задаёт альтернативную папку данных (удобно для тестов).

## Примечания и ограничения

- Проект не связан с Mojang, Microsoft, CurseForge или Modrinth.
- Пиратский аккаунт подходит для одиночной игры и серверов без проверки лицензии; на лицензионных серверах нужен аккаунт Microsoft с купленной Minecraft: Java Edition.
- CurseForge не выдаёт каталог без API-ключа — используется официальный API с ключом пользователя. Modrinth работает без ключей.
- Java 8 не запускает современные версии Minecraft, а Java 21+ может быть несовместима со старыми — лаунчер сам подбирает/скачивает нужную версию.
- Для скачивания Minecraft и Java нужен интернет; на сетях со сломанным IPv6 лаунчер принудительно использует IPv4 (в том числе для Java-установщиков через `JAVA_TOOL_OPTIONS`).
- Сторонние ссылки открываются только в системном браузере, рендерер изолирован (`contextIsolation`, `sandbox`, CSP).
