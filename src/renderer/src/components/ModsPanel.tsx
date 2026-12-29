import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Image as ImageIcon,
  KeyRound,
  Map as MapIcon,
  PackageOpen,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type {
  ContentCategories,
  ContentSort,
  ContentType,
  FilterCategory,
  InstalledMod,
  InstanceMeta,
  ModInstallResult,
  ModSearchItem,
  ModSearchResult,
  ModSource,
  Settings as SettingsType,
  TaskState,
} from '../types';
import { call, errMessage } from '../api';
import { formatBytes, formatNumber, loaderName, plural } from '../format';
import { LoaderBadge, Modal, Notice, ProgressBar, Spinner, Toggle } from './ui';

const PAGE = 20;

interface ContentTab {
  id: ContentType;
  label: string;
  placeholder: string;
  installedEmptyTitle: string;
  installedEmptyText: string;
  folderLabel: string;
}

const CONTENT_TABS: ContentTab[] = [
  {
    id: 'mod',
    label: 'Моды',
    placeholder: 'Поиск модов…',
    installedEmptyTitle: 'Пока нет модов',
    installedEmptyText: 'Нажмите «Установить» у мода слева — файл появится в папке mods этой версии.',
    folderLabel: 'mods',
  },
  {
    id: 'resourcepack',
    label: 'Ресурспаки',
    placeholder: 'Поиск ресурспаков…',
    installedEmptyTitle: 'Пока нет ресурспаков',
    installedEmptyText: 'Нажмите «Установить» у ресурспака слева — файл появится в папке resourcepacks этой версии.',
    folderLabel: 'resourcepacks',
  },
  {
    id: 'shader',
    label: 'Шейдеры',
    placeholder: 'Поиск шейдеров…',
    installedEmptyTitle: 'Пока нет шейдеров',
    installedEmptyText: 'Нажмите «Установить» у шейдера слева — файл появится в папке shaderpacks (нужен Iris или OptiFine).',
    folderLabel: 'shaderpacks',
  },
  {
    id: 'world',
    label: 'Карты',
    placeholder: 'Поиск карт и миров…',
    installedEmptyTitle: 'Пока нет карт и миров',
    installedEmptyText: 'Скачанные карты и ваши собственные миры из папки saves этой версии появятся здесь.',
    folderLabel: 'saves',
  },
];

const SORT_OPTIONS: { value: ContentSort; label: string }[] = [
  { value: 'relevance', label: 'По релевантности' },
  { value: 'downloads', label: 'По скачиваниям' },
  { value: 'newest', label: 'Новые' },
  { value: 'updated', label: 'Обновлённые' },
];

const TAB_ICONS: Record<ContentType, React.ComponentType<{ size?: number }>> = {
  mod: Puzzle,
  resourcepack: ImageIcon,
  shader: Sparkles,
  world: MapIcon,
};

function ModIcon({ url, title, size = 54 }: { url: string; title: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const hue = useMemo(() => hueFrom(title || 'mod'), [title]);
  if (url && !failed) {
    return (
      <span className="mod-icon" style={{ width: size, height: size }}>
        <img src={url} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span
      className="mod-icon mod-icon--fallback"
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * 0.4),
        background: `linear-gradient(140deg, hsl(${hue} 72% 56%), hsl(${(hue + 50) % 360} 68% 30%))`,
      }}
    >
      {(title || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

function hueFrom(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

interface Props {
  instances: InstanceMeta[];
  settings: SettingsType;
  initialInstanceId: string | null;
  task: TaskState;
  externalTick?: number;
  onBack: () => void;
  onCreate: () => void;
  onOpenSettings: () => void;
  onOpenExternal: (url: string) => void;
  onToast: (text: string, kind?: 'ok' | 'error' | 'info') => void;
}

export function ModsPanel({
  instances,
  settings,
  initialInstanceId,
  task,
  externalTick = 0,
  onBack,
  onCreate,
  onOpenSettings,
  onOpenExternal,
  onToast,
}: Props) {
  const [contentType, setContentType] = useState<ContentType>('mod');
  const [source, setSource] = useState<ModSource>('modrinth');
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ContentSort>('relevance');
  const [selectedCategories, setSelectedCategories] = useState<FilterCategory[]>([]);

  const tab = CONTENT_TABS.find((t) => t.id === contentType) || CONTENT_TABS[0];
  const TabIcon = TAB_ICONS[contentType];

  const moddable = useMemo(
    () => instances.filter((i) => i.loader && ['fabric', 'quilt', 'forge', 'neoforge'].includes(i.loader.type)),
    [instances]
  );
  const selectable = useMemo(
    () => (contentType === 'mod' ? moddable : instances),
    [contentType, moddable, instances]
  );

  const [targetId, setTargetId] = useState<string | null>(() => {
    const initialModdable = instances.filter(
      (i) => i.loader && ['fabric', 'quilt', 'forge', 'neoforge'].includes(i.loader.type)
    );
    if (initialInstanceId && initialModdable.some((i) => i.id === initialInstanceId)) return initialInstanceId;
    return initialModdable[0]?.id || null;
  });

  // выбираем подходящую версию для текущей вкладки (для модов — только с загрузчиком)
  useEffect(() => {
    if (targetId && selectable.some((i) => i.id === targetId)) return;
    setTargetId(selectable[0]?.id || null);
  }, [selectable, targetId]);

  const target = targetId && selectable.some((i) => i.id === targetId) ? selectable.find((i) => i.id === targetId) || null : null;

  const [items, setItems] = useState<ModSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [needKey, setNeedKey] = useState(false);
  const [unsupported, setUnsupported] = useState<string>('');

  const [installed, setInstalled] = useState<InstalledMod[]>([]);
  const [installedLoaded, setInstalledLoaded] = useState(false);
  const [installingId, setInstallingId] = useState<string | number | null>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);

  const reqSeq = useRef(0);

  // debounce поискового запроса
  useEffect(() => {
    const t = window.setTimeout(() => setQuery(queryInput.trim()), 380);
    return () => window.clearTimeout(t);
  }, [queryInput]);

  const refreshInstalled = useCallback(async (id: string, ct: ContentType) => {
    try {
      const list = await call<InstalledMod[]>('listInstalledMods', id, ct);
      setInstalled(list);
    } catch {
      setInstalled([]);
    } finally {
      setInstalledLoaded(true);
    }
  }, []);

  const catsKey = useMemo(() => selectedCategories.map((c) => c.value).join(','), [selectedCategories]);
  const catsValues = useMemo(() => selectedCategories.map((c) => c.value), [selectedCategories]);

  const fetchFirstPage = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!targetId) return;
      const seq = ++reqSeq.current;
      if (!opts.silent) {
        setLoading(true);
        setItems([]);
        setTotal(0);
        setError('');
        setNeedKey(false);
        setUnsupported('');
      } else {
        setError('');
      }
      try {
        const res = await call<ModSearchResult>('searchMods', {
          instanceId: targetId,
          source,
          query,
          offset: 0,
          limit: PAGE,
          contentType,
          categories: catsValues,
          sort,
        });
        if (seq !== reqSeq.current) return;
        setNeedKey(Boolean(res.needKey));
        setUnsupported(res.unsupported ? res.note || 'Этот источник не поддерживает данный тип контента.' : '');
        setItems(res.unsupported || res.needKey ? [] : res.items);
        setTotal(res.unsupported || res.needKey ? 0 : res.total);
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setError(errMessage(e));
        if (!opts.silent) setItems([]);
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [targetId, source, query, contentType, sort, catsKey]
  );

  // смена версии/вкладки/источника — обновляем установленные
  useEffect(() => {
    setInstalledLoaded(false);
    setInstalled([]);
    if (!targetId) return;
    refreshInstalled(targetId, contentType);
  }, [targetId, contentType, refreshInstalled]);

  // поиск при изменении параметров
  useEffect(() => {
    if (!targetId) {
      setItems([]);
      setTotal(0);
      setLoading(false);
      setError('');
      setNeedKey(false);
      setUnsupported('');
      return;
    }
    fetchFirstPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, source, query, contentType, sort, catsKey, fetchFirstPage]);

  // сброс фильтров при смене типа контента или источника
  useEffect(() => {
    setSelectedCategories((prev) => (prev.length ? [] : prev));
  }, [contentType, source]);

  // после сохранения ключа CurseForge перезапрашиваем
  const cfKey = settings.curseforgeApiKey || '';
  const prevKeyRef = useRef(cfKey);
  useEffect(() => {
    if (prevKeyRef.current !== cfKey) {
      prevKeyRef.current = cfKey;
      if (targetId && source === 'curseforge') fetchFirstPage();
    }
  }, [cfKey, source, targetId, fetchFirstPage]);

  // внешние изменения (например, сборка через MCP-сервер)
  const firstTickRef = useRef(externalTick);
  useEffect(() => {
    if (externalTick === firstTickRef.current) return;
    firstTickRef.current = externalTick;
    if (!targetId) return;
    refreshInstalled(targetId, contentType);
    fetchFirstPage({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTick]);

  // ---------------------------------------------------------------- фильтры

  const [filterOpen, setFilterOpen] = useState(false);
  const [categoriesData, setCategoriesData] = useState<ContentCategories | null>(null);
  const [categoriesFor, setCategoriesFor] = useState('');
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const [categoriesError, setCategoriesError] = useState('');
  const [draftCats, setDraftCats] = useState<string[]>([]);
  const [catSearch, setCatSearch] = useState('');

  const loadCategories = useCallback(
    async (src: ModSource, ct: ContentType) => {
      const key = `${src}:${ct}`;
      setCategoriesFor(key);
      setCategoriesLoading(true);
      setCategoriesError('');
      try {
        const data = await call<ContentCategories>('getContentCategories', { source: src, contentType: ct });
        setCategoriesData(data);
      } catch (e) {
        setCategoriesData(null);
        setCategoriesError(errMessage(e));
      } finally {
        setCategoriesLoading(false);
      }
    },
    []
  );

  const openFilters = () => {
    setDraftCats(selectedCategories.map((c) => c.value));
    setCatSearch('');
    setFilterOpen(true);
    const key = `${source}:${contentType}`;
    if (categoriesFor !== key || !categoriesData) loadCategories(source, contentType);
  };

  const catMultiple = categoriesData ? categoriesData.multiple !== false : true;

  const toggleDraft = (value: string) => {
    setDraftCats((prev) => {
      if (!catMultiple) return prev.includes(value) ? [] : [value];
      return prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value];
    });
  };

  const applyFilters = () => {
    const map = new Map<string, string>();
    for (const g of categoriesData?.groups || []) for (const c of g.categories) map.set(c.value, c.label);
    setSelectedCategories(draftCats.map((value) => ({ value, label: map.get(value) || value })));
    setFilterOpen(false);
  };

  const removeCategory = (value: string) => {
    setSelectedCategories((prev) => prev.filter((c) => c.value !== value));
  };

  // ------------------------------------------------------------- действия

  const loadMore = async () => {
    if (!targetId || loading || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await call<ModSearchResult>('searchMods', {
        instanceId: targetId,
        source,
        query,
        offset: items.length,
        limit: PAGE,
        contentType,
        categories: catsValues,
        sort,
      });
      if (res.needKey) {
        setNeedKey(true);
      } else if (!res.unsupported) {
        setItems((prev) => {
          const seen = new Set(prev.map((p) => `${p.source}:${p.id}`));
          return [...prev, ...res.items.filter((i) => !seen.has(`${i.source}:${i.id}`))];
        });
        setTotal(res.total);
      }
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const install = async (item: ModSearchItem) => {
    if (!targetId || installingId !== null) return;
    setInstallingId(item.id);
    try {
      const res = await call<ModInstallResult>('installMod', {
        instanceId: targetId,
        source: item.source,
        projectId: item.id,
        contentType,
      });
      setInstalled(res.list);
      setInstalledLoaded(true);
      const first = res.installed[0];
      const deps = contentType === 'mod' ? Math.max(0, res.installed.length - 1) : 0;
      if (contentType === 'world') {
        onToast(first ? `Карта «${first.title}» установлена в saves/${first.fileName}` : 'Карта установлена', 'ok');
      } else if (first) {
        onToast(
          deps > 0
            ? `Установлено: ${first.title} + ${deps} ${plural(deps, 'зависимость', 'зависимости', 'зависимостей')}`
            : `Установлено: ${first.title}`,
          'ok'
        );
      } else {
        onToast('Установлено', 'ok');
      }
      if (res.warnings && res.warnings.length > 0) {
        onToast(`Не всё установлено: ${res.warnings[0]}`, 'info');
      }
      await fetchFirstPage({ silent: true });
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setInstallingId(null);
    }
  };

  const toggleItem = async (m: InstalledMod) => {
    if (!targetId || busyFile) return;
    setBusyFile(m.fileName);
    try {
      const res = await call<{ list: InstalledMod[] }>('toggleMod', {
        instanceId: targetId,
        fileName: m.fileName,
        contentType,
      });
      setInstalled(res.list);
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setBusyFile(null);
    }
  };

  const removeItem = async (m: InstalledMod) => {
    if (!targetId || busyFile) return;
    setBusyFile(m.fileName);
    try {
      const res = await call<{ list: InstalledMod[] }>('removeMod', {
        instanceId: targetId,
        fileName: m.fileName,
        contentType,
      });
      setInstalled(res.list);
      onToast(contentType === 'world' ? `Мир удалён: ${m.displayName}` : `Удалено: ${m.displayName}`, 'ok');
      fetchFirstPage({ silent: true });
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setBusyFile(null);
    }
  };

  const changeContent = (ct: ContentType) => {
    if (ct === contentType) return;
    setContentType(ct);
    if (ct === 'world' && source === 'modrinth' && cfKey.trim()) {
      // карты есть только на CurseForge — если ключ уже сохранён, сразу переключаем источник
      setSource('curseforge');
    }
  };

  const modTaskActive = task.active && task.channel === 'mod';
  const canMore = !loading && !loadingMore && !error && !needKey && !unsupported && items.length > 0 && items.length < total;
  const filtersAvailable = !(source === 'modrinth' && contentType === 'world');

  const visibleGroups = useMemo(() => {
    if (!categoriesData) return [];
    const q = catSearch.trim().toLowerCase();
    return categoriesData.groups
      .map((g) => ({
        header: g.header,
        categories: q ? g.categories.filter((c) => c.label.toLowerCase().includes(q) || c.value.toLowerCase().includes(q)) : g.categories,
      }))
      .filter((g) => g.categories.length > 0);
  }, [categoriesData, catSearch]);

  const totalCats = useMemo(
    () => (categoriesData ? categoriesData.groups.reduce((s, g) => s + g.categories.length, 0) : 0),
    [categoriesData]
  );

  const loaderPart = target?.loader ? `${loaderName(target.loader.type)} ${target.loader.version}` : 'Ванилла';

  return (
    <section className="mods-view">
      <header className="mods-head">
        <button type="button" className="icon-btn back-btn" onClick={onBack} title="Назад к запуску">
          <ArrowLeft size={19} />
        </button>
        <div className="mods-head-titles">
          <h1>Моды и контент</h1>
          <p>
            {target
              ? `Minecraft ${target.mcVersion} · ${loaderPart}`
              : instances.length === 0
              ? 'Моды, ресурспаки, шейдеры и карты в один клик'
              : 'Выберите тип контента и версию'}
          </p>
        </div>
        <div className="spacer" />
        {target && (
          <div className="mods-target">
            <span className="field-label">Версия</span>
            <select
              className="select select-sm"
              value={targetId || ''}
              onChange={(e) => setTargetId(e.target.value)}
              title="В какую версию устанавливать контент"
              aria-label="Версия для установки"
            >
              {selectable.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                  {i.name.includes(i.mcVersion) ? '' : ` · ${i.mcVersion}`} ·{' '}
                  {i.loader ? `${loaderName(i.loader.type)} ${i.loader.version}` : 'Ванилла'}
                </option>
              ))}
            </select>
          </div>
        )}
        {target && (
          <button
            type="button"
            className="icon-btn"
            title={`Открыть папку ${tab.folderLabel}`}
            onClick={() =>
              call('openModsFolder', target.id, contentType).catch((e) => onToast(errMessage(e), 'error'))
            }
          >
            <FolderOpen size={17} />
          </button>
        )}
      </header>

      {instances.length === 0 ? (
        <div className="mods-empty">
          <div className="mods-empty-icon">
            <PackageOpen size={40} />
          </div>
          <h2>Пока нет версий</h2>
          <p>
            Создайте версию Minecraft — и сюда можно будет устанавливать моды, ресурспаки, шейдеры и карты.
            Ресурспаки и карты работают даже на ванильных версиях.
          </p>
          <button type="button" className="btn btn-primary btn-lg" onClick={onCreate}>
            Создать версию
          </button>
        </div>
      ) : (
        <>
          <div className="content-tabs" role="tablist" aria-label="Тип контента">
            {CONTENT_TABS.map((t) => {
              const Icon = TAB_ICONS[t.id];
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={contentType === t.id}
                  className={`content-tab ${contentType === t.id ? 'is-active' : ''}`}
                  onClick={() => changeContent(t.id)}
                >
                  <Icon size={15} />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="mods-toolbar">
            <div className="segmented segmented--source" role="tablist" aria-label="Источник">
              <button
                type="button"
                role="tab"
                aria-selected={source === 'modrinth'}
                className={`segmented-btn ${source === 'modrinth' ? 'is-active' : ''}`}
                onClick={() => setSource('modrinth')}
              >
                Modrinth
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={source === 'curseforge'}
                className={`segmented-btn ${source === 'curseforge' ? 'is-active' : ''}`}
                onClick={() => setSource('curseforge')}
              >
                CurseForge
                {!cfKey.trim() && <span className="segmented-dot" title="Нужен API-ключ" />}
              </button>
            </div>
            <div className="mods-search">
              <Search size={17} className="mods-search-icon" />
              <input
                placeholder={
                  source === 'curseforge'
                    ? tab.placeholder.replace('…', ' на CurseForge…')
                    : tab.placeholder.replace('…', ' на Modrinth…')
                }
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setQuery(queryInput.trim());
                    if (query === queryInput.trim()) fetchFirstPage();
                  }
                }}
                spellCheck={false}
                autoComplete="off"
                aria-label="Поиск"
              />
              {queryInput && (
                <button type="button" className="mods-search-clear" title="Очистить" onClick={() => setQueryInput('')}>
                  <X size={15} />
                </button>
              )}
            </div>
            <select
              className="select select-sm content-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value as ContentSort)}
              aria-label="Сортировка"
              title="Сортировка результатов"
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className={`btn btn-secondary btn-sm filters-btn ${selectedCategories.length ? 'is-active' : ''}`}
              onClick={openFilters}
              disabled={!filtersAvailable}
              title={
                filtersAvailable
                  ? 'Фильтры по категориям'
                  : 'Для карт на Modrinth фильтров нет — доступен только CurseForge'
              }
            >
              <SlidersHorizontal size={15} />
              Фильтры
              {selectedCategories.length > 0 && <span className="count-pill">{selectedCategories.length}</span>}
            </button>
          </div>

          {selectedCategories.length > 0 && (
            <div className="active-filters">
              <span className="active-filters-label">Фильтры:</span>
              {selectedCategories.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className="filter-pill"
                  title={`Убрать фильтр «${c.label}»`}
                  onClick={() => removeCategory(c.value)}
                >
                  {c.label}
                  <X size={12} />
                </button>
              ))}
              <button type="button" className="link-btn link-btn--xs" onClick={() => setSelectedCategories([])}>
                Сбросить
              </button>
            </div>
          )}

          {modTaskActive && (
            <div className="mods-task">
              <Spinner size={15} />
              <span className="mods-task-text">{task.detail || 'Загрузка…'}</span>
              <div className="mods-task-bar">
                <ProgressBar task={task} thin />
              </div>
            </div>
          )}

          {!target ? (
            <div className="mods-info-panel mods-info-panel--grow">
              <div className="mods-info-icon">
                <Puzzle size={26} />
              </div>
              <h2>Нет версий с загрузчиком модов</h2>
              <p>
                Моды можно ставить только в версии с Fabric, Quilt, Forge или NeoForge. А вот ресурспаки, шейдеры и
                карты (миры) доступны и для ванильных версий — переключитесь на нужную вкладку выше.
              </p>
              <div className="mods-info-actions">
                <button type="button" className="btn btn-primary" onClick={onCreate}>
                  Создать версию
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setContentType('resourcepack')}>
                  <ImageIcon size={15} /> К ресурспакам
                </button>
              </div>
            </div>
          ) : (
            <div className="mods-content">
              <div className="mods-results">
                {needKey ? (
                  <div className="mods-info-panel">
                    <div className="mods-info-icon">
                      <KeyRound size={26} />
                    </div>
                    <h2>Для CurseForge нужен API-ключ</h2>
                    <p>
                      {contentType === 'world'
                        ? 'Готовые карты (миры) есть только на CurseForge, а он не отдаёт каталог без ключа. Получить бесплатный ключ можно за пару минут в консоли разработчика:'
                        : 'CurseForge не отдаёт каталог без ключа. Получить бесплатный ключ можно за пару минут в консоли разработчика:'}
                    </p>
                    <ol className="mods-steps">
                      <li>
                        Откройте{' '}
                        <button
                          type="button"
                          className="link-btn link-btn--inline"
                          onClick={() => onOpenExternal('https://console.curseforge.com/')}
                        >
                          console.curseforge.com
                        </button>{' '}
                        и войдите в аккаунт CurseForge.
                      </li>
                      <li>В разделе API Keys нажмите «Create API Key» и скопируйте ключ.</li>
                      <li>Откройте настройки лаунчера и вставьте ключ в поле «CurseForge API-ключ».</li>
                    </ol>
                    <div className="mods-info-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onOpenExternal('https://console.curseforge.com/')}
                      >
                        <ExternalLink size={16} /> Открыть console.curseforge.com
                      </button>
                      <button type="button" className="btn btn-secondary" onClick={onOpenSettings}>
                        <Settings size={16} /> Открыть настройки
                      </button>
                    </div>
                    {contentType !== 'world' && (
                      <p className="mods-info-note">
                        А пока можно скачивать контент с Modrinth — там ключ не нужен, ассортимент почти такой же.
                      </p>
                    )}
                  </div>
                ) : unsupported ? (
                  <div className="mods-info-panel">
                    <div className="mods-info-icon">
                      <MapIcon size={26} />
                    </div>
                    <h2>Карты доступны на CurseForge</h2>
                    <p>{unsupported}</p>
                    <div className="mods-info-actions">
                      <button type="button" className="btn btn-primary" onClick={() => setSource('curseforge')}>
                        <MapIcon size={16} /> Перейти на CurseForge
                      </button>
                    </div>
                  </div>
                ) : error ? (
                  <div className="mods-info-panel mods-info-panel--error">
                    <div className="mods-info-icon mods-info-icon--error">
                      <TriangleAlert size={26} />
                    </div>
                    <h2>Не удалось загрузить результаты</h2>
                    <p>{error}</p>
                    <div className="mods-info-actions">
                      <button type="button" className="btn btn-primary" onClick={() => fetchFirstPage()}>
                        <RefreshCw size={16} /> Повторить
                      </button>
                    </div>
                  </div>
                ) : loading ? (
                  <div className="mod-list">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <div className="mod-card mod-card--skeleton" key={i}>
                        <div className="skeleton skeleton--icon" />
                        <div className="mod-card-body">
                          <div className="skeleton skeleton--line" style={{ width: '38%' }} />
                          <div className="skeleton skeleton--line" style={{ width: '92%' }} />
                          <div className="skeleton skeleton--line" style={{ width: '70%' }} />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : items.length === 0 ? (
                  <div className="mods-info-panel">
                    <div className="mods-info-icon">
                      <Search size={24} />
                    </div>
                    <h2>Ничего не найдено</h2>
                    <p>
                      {query
                        ? 'Попробуйте изменить запрос или сбросить фильтры — названия большинства проектов на английском (например, Sodium, Iris, Faithful, JEI).'
                        : selectedCategories.length
                        ? 'С выбранными фильтрами ничего не нашлось. Попробуйте убрать часть категорий.'
                        : `Для Minecraft ${target.mcVersion} (${loaderPart}) пока нет подходящего контента в этом источнике.`}
                    </p>
                    {selectedCategories.length > 0 && (
                      <div className="mods-info-actions">
                        <button type="button" className="btn btn-secondary" onClick={() => setSelectedCategories([])}>
                          Сбросить фильтры
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mod-list">
                    <div className="mod-list-head">
                      <span>
                        {query ? `Результаты по запросу «${query}»` : 'Популярное'} · {formatNumber(total)}
                      </span>
                    </div>
                    {items.map((item) => {
                      const busy = installingId === item.id;
                      const anyBusy = installingId !== null;
                      return (
                        <article className="mod-card" key={`${item.source}:${item.id}`}>
                          <ModIcon url={item.iconUrl} title={item.title} />
                          <div className="mod-card-body">
                            <div className="mod-card-title-row">
                              <button
                                type="button"
                                className="mod-card-title"
                                title="Открыть страницу в браузере"
                                onClick={() => item.projectUrl && onOpenExternal(item.projectUrl)}
                              >
                                {item.title}
                                <ExternalLink size={12} />
                              </button>
                              {item.author && <span className="mod-card-author">от {item.author}</span>}
                            </div>
                            <p className="mod-card-desc">{item.description || 'Без описания'}</p>
                            <div className="mod-card-meta">
                              <span className="mod-card-downloads" title="Скачиваний">
                                <Download size={13} /> {formatNumber(item.downloads)}
                              </span>
                              {item.categories.slice(0, 3).map((c) => (
                                <span className="mini-tag" key={c}>
                                  {c}
                                </span>
                              ))}
                            </div>
                          </div>
                          <div className="mod-card-action">
                            {item.installed ? (
                              <button
                                type="button"
                                className="btn btn-installed btn-sm"
                                disabled
                                title="Уже установлено в эту версию"
                              >
                                <Check size={15} /> Установлен
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm btn-install"
                                disabled={anyBusy}
                                onClick={() => install(item)}
                              >
                                {busy ? <Spinner size={15} /> : <Download size={15} />}
                                {busy ? 'Ставим…' : 'Установить'}
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                    {canMore && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-block mods-more"
                        onClick={loadMore}
                        disabled={loadingMore}
                      >
                        {loadingMore ? <Spinner size={16} /> : <RefreshCw size={15} />}
                        {loadingMore ? 'Загружаем…' : `Показать ещё (${formatNumber(total - items.length)})`}
                      </button>
                    )}
                  </div>
                )}
              </div>

              <aside className="mods-installed">
                <div className="mods-installed-head">
                  <span className="sidebar-label">Установленные</span>
                  <span className="count-pill">{installed.length}</span>
                </div>
                <div className="mods-installed-list">
                  {!installedLoaded ? (
                    <div className="mods-installed-empty">
                      <Spinner size={16} />
                    </div>
                  ) : installed.length === 0 ? (
                    <div className="mods-installed-empty">
                      <PackageOpen size={26} />
                      <div className="mods-installed-empty-title">{tab.installedEmptyTitle}</div>
                      <div className="mods-installed-empty-text">{tab.installedEmptyText}</div>
                    </div>
                  ) : (
                    installed.map((m) => (
                      <div className={`installed-mod ${m.disabled ? 'is-disabled' : ''}`} key={m.fileName}>
                        {m.kind === 'dir' && (
                          <span className="installed-mod-dir" title="Папка мира в saves">
                            <FolderOpen size={15} />
                          </span>
                        )}
                        <div className="installed-mod-text">
                          <div className="installed-mod-name" title={m.baseName}>
                            {m.displayName}
                          </div>
                          <div className="installed-mod-meta">
                            {formatBytes(m.size)} ·{' '}
                            {m.kind === 'dir' ? 'папка мира' : m.disabled ? 'выключен' : 'включён'}
                          </div>
                        </div>
                        {m.kind !== 'dir' && m.toggleable !== false && (
                          <Toggle
                            checked={!m.disabled}
                            disabled={busyFile === m.fileName}
                            title={m.disabled ? 'Включить' : 'Выключить'}
                            onChange={() => toggleItem(m)}
                          />
                        )}
                        <button
                          type="button"
                          className="icon-btn icon-btn--danger"
                          title={m.kind === 'dir' ? 'Удалить мир' : 'Удалить'}
                          disabled={busyFile === m.fileName}
                          onClick={() => removeItem(m)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
                {installed.length > 0 && (
                  <div className="mods-installed-foot">
                    <LoaderBadge type={target.loader?.type} size={22} />
                    <span>
                      {target.name} · {target.mcVersion}
                    </span>
                  </div>
                )}
              </aside>
            </div>
          )}

          {filterOpen && (
            <Modal
              title={`Фильтры: ${tab.label}`}
              subtitle={
                source === 'modrinth'
                  ? 'Modrinth · можно выбрать несколько категорий'
                  : `CurseForge · ${catMultiple ? 'можно выбрать несколько' : 'одна категория'}`
              }
              icon={<SlidersHorizontal size={19} />}
              onClose={() => setFilterOpen(false)}
              width={580}
            >
              <div className="filter-modal">
                {categoriesLoading ? (
                  <div className="loading-row">
                    <Spinner size={16} /> Загружаем категории…
                  </div>
                ) : categoriesError ? (
                  <Notice kind="error">
                    <div>{categoriesError}</div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ marginTop: 8 }}
                      onClick={() => loadCategories(source, contentType)}
                    >
                      <RefreshCw size={14} /> Повторить
                    </button>
                  </Notice>
                ) : categoriesData && categoriesData.needKey ? (
                  <Notice kind="warn">
                    Для фильтров CurseForge нужен API-ключ — вставьте его в настройках. Modrinth работает без ключа.
                  </Notice>
                ) : categoriesData && categoriesData.unsupported ? (
                  <Notice kind="warn">{categoriesData.note || 'Для этого типа контента фильтров нет.'}</Notice>
                ) : totalCats === 0 ? (
                  <Notice kind="info">Для этого типа контента категорий не найдено.</Notice>
                ) : (
                  <>
                    {totalCats > 12 && (
                      <div className="filter-search">
                        <Search size={15} />
                        <input
                          placeholder="Поиск категории…"
                          value={catSearch}
                          onChange={(e) => setCatSearch(e.target.value)}
                          spellCheck={false}
                          autoFocus
                        />
                      </div>
                    )}
                    <div className="filter-groups">
                      {visibleGroups.length === 0 && <div className="filter-empty">Ничего не найдено</div>}
                      {visibleGroups.map((g) => (
                        <div className="filter-group" key={g.header}>
                          <div className="filter-group-head">{g.header}</div>
                          <div className="filter-chips">
                            {g.categories.map((c) => {
                              const active = draftCats.includes(c.value);
                              return (
                                <button
                                  key={c.value}
                                  type="button"
                                  className={`filter-chip ${active ? 'is-active' : ''}`}
                                  onClick={() => toggleDraft(c.value)}
                                >
                                  {active && <Check size={12} strokeWidth={3} />}
                                  {c.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <div className="modal-actions filter-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setDraftCats([])}
                    disabled={draftCats.length === 0}
                  >
                    Сбросить
                  </button>
                  <div className="spacer" />
                  <button type="button" className="btn btn-ghost" onClick={() => setFilterOpen(false)}>
                    Отмена
                  </button>
                  <button type="button" className="btn btn-primary" onClick={applyFilters}>
                    <Check size={16} />
                    Применить{draftCats.length ? ` (${draftCats.length})` : ''}
                  </button>
                </div>
              </div>
            </Modal>
          )}
        </>
      )}
    </section>
  );
}
