import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  PackageOpen,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { InstalledMod, InstanceMeta, ModSearchItem, ModSearchResult, ModSource, Settings as SettingsType, TaskState } from '../types';
import { call, errMessage } from '../api';
import { formatBytes, formatNumber, loaderName, plural } from '../format';
import { LoaderBadge, Notice, ProgressBar, Spinner, Toggle } from './ui';

const PAGE = 20;

function hueFrom(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
  return h;
}

function ModIcon({ url, title, size = 54 }: { url: string; title: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const hue = hueFrom(title || 'mod');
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
  const moddable = useMemo(
    () => instances.filter((i) => i.loader && ['fabric', 'quilt', 'forge', 'neoforge'].includes(i.loader.type)),
    [instances]
  );

  const [targetId, setTargetId] = useState<string | null>(() => {
    if (initialInstanceId && moddable.some((i) => i.id === initialInstanceId)) return initialInstanceId;
    return moddable[0]?.id || null;
  });

  useEffect(() => {
    if (targetId && moddable.some((i) => i.id === targetId)) return;
    setTargetId(moddable[0]?.id || null);
  }, [moddable, targetId]);

  const target = moddable.find((i) => i.id === targetId) || null;

  const [source, setSource] = useState<ModSource>('modrinth');
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');

  const [items, setItems] = useState<ModSearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [needKey, setNeedKey] = useState(false);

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

  const refreshInstalled = useCallback(
    async (id: string) => {
      try {
        const list = await call<InstalledMod[]>('listInstalledMods', id);
        setInstalled(list);
      } catch {
        setInstalled([]);
      } finally {
        setInstalledLoaded(true);
      }
    },
    []
  );

  const fetchFirstPage = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!targetId) return;
      const seq = ++reqSeq.current;
      if (!opts.silent) {
        setLoading(true);
        setItems([]);
        setTotal(0);
      }
      setError('');
      setNeedKey(false);
      try {
        const res = await call<ModSearchResult>('searchMods', {
          instanceId: targetId,
          source,
          query,
          offset: 0,
          limit: PAGE,
        });
        if (seq !== reqSeq.current) return;
        if (res.needKey) {
          setNeedKey(true);
          setItems([]);
          setTotal(0);
        } else {
          setItems(res.items);
          setTotal(res.total);
        }
      } catch (e) {
        if (seq !== reqSeq.current) return;
        setError(errMessage(e));
        if (!opts.silent) setItems([]);
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [targetId, source, query]
  );

  // при смене версии/источника/запроса
  useEffect(() => {
    if (!targetId) return;
    setInstalledLoaded(false);
    refreshInstalled(targetId);
  }, [targetId, refreshInstalled]);

  useEffect(() => {
    if (!targetId) return;
    fetchFirstPage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, source, query, fetchFirstPage]);

  // после сохранения ключа CurseForge перезапрашиваем, если была заглушка
  const cfKey = settings.curseforgeApiKey || '';
  const prevKeyRef = useRef(cfKey);
  useEffect(() => {
    if (prevKeyRef.current !== cfKey) {
      prevKeyRef.current = cfKey;
      if (targetId && source === 'curseforge') fetchFirstPage();
    }
  }, [cfKey, source, targetId, fetchFirstPage]);

  // внешние изменения (например, сборка через MCP-сервер): обновляем список установленных и флаги
  const firstTickRef = useRef(externalTick);
  useEffect(() => {
    if (externalTick === firstTickRef.current) return;
    firstTickRef.current = externalTick;
    if (!targetId) return;
    refreshInstalled(targetId);
    fetchFirstPage({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTick]);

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
      });
      if (res.needKey) {
        setNeedKey(true);
      } else {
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
      const res = await call<{
        installed: { title: string; fileName: string; version?: string; projectId: string | number; source: ModSource }[];
        warnings: string[];
        list: InstalledMod[];
      }>('installMod', { instanceId: targetId, source: item.source, projectId: item.id });
      setInstalled(res.list);
      setInstalledLoaded(true);
      const first = res.installed[0];
      const deps = Math.max(0, res.installed.length - 1);
      if (first) {
        onToast(
          deps > 0
            ? `Установлено: ${first.title} + ${deps} ${plural(deps, 'зависимость', 'зависимости', 'зависимостей')}`
            : `Установлено: ${first.title}`,
          'ok'
        );
      } else {
        onToast('Мод установлен', 'ok');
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

  const toggleMod = async (m: InstalledMod) => {
    if (!targetId || busyFile) return;
    setBusyFile(m.fileName);
    try {
      const res = await call<{ list: InstalledMod[] }>('toggleMod', { instanceId: targetId, fileName: m.fileName });
      setInstalled(res.list);
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setBusyFile(null);
    }
  };

  const removeMod = async (m: InstalledMod) => {
    if (!targetId || busyFile) return;
    setBusyFile(m.fileName);
    try {
      const res = await call<{ list: InstalledMod[] }>('removeMod', { instanceId: targetId, fileName: m.fileName });
      setInstalled(res.list);
      onToast(`Мод удалён: ${m.displayName}`, 'ok');
      fetchFirstPage({ silent: true });
    } catch (e) {
      onToast(errMessage(e), 'error');
    } finally {
      setBusyFile(null);
    }
  };

  const modTaskActive = task.active && task.channel === 'mod';
  const canMore = !loading && !loadingMore && !error && !needKey && items.length > 0 && items.length < total;

  return (
    <section className="mods-view">
      <header className="mods-head">
        <button type="button" className="icon-btn back-btn" onClick={onBack} title="Назад к запуску">
          <ArrowLeft size={19} />
        </button>
        <div className="mods-head-titles">
          <h1>Моды</h1>
          <p>
            {target
              ? `Minecraft ${target.mcVersion} · ${target.loader ? `${loaderName(target.loader.type)} ${target.loader.version}` : ''}`
              : 'Скачивание модов в один клик'}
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
              title="В какую версию устанавливать моды"
            >
              {moddable.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} · {i.mcVersion} {i.loader ? loaderName(i.loader.type) : ''}
                </option>
              ))}
            </select>
          </div>
        )}
        {target && (
          <button
            type="button"
            className="icon-btn"
            title="Открыть папку mods"
            onClick={() => call('openModsFolder', target.id).catch((e) => onToast(errMessage(e), 'error'))}
          >
            <FolderOpen size={17} />
          </button>
        )}
      </header>

      {!target ? (
        <div className="mods-empty">
          <div className="mods-empty-icon">
            <PackageOpen size={40} />
          </div>
          <h2>Нет версий с загрузчиком модов</h2>
          <p>
            Моды можно устанавливать только в версии с Fabric, Quilt, Forge или NeoForge. Создайте такую версию — и
            возвращайтесь сюда за модами.
          </p>
          <button type="button" className="btn btn-primary btn-lg" onClick={onCreate}>
            Создать версию
          </button>
        </div>
      ) : (
        <>
          <div className="mods-toolbar">
            <div className="segmented segmented--source" role="tablist">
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
                placeholder={source === 'modrinth' ? 'Поиск модов на Modrinth…' : 'Поиск модов на CurseForge…'}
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
                aria-label="Поиск модов"
              />
              {queryInput && (
                <button type="button" className="mods-search-clear" title="Очистить" onClick={() => setQueryInput('')}>
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          {modTaskActive && (
            <div className="mods-task">
              <Spinner size={15} />
              <span className="mods-task-text">{task.detail || 'Загрузка мода…'}</span>
              <div className="mods-task-bar">
                <ProgressBar task={task} thin />
              </div>
            </div>
          )}

          <div className="mods-content">
            <div className="mods-results">
              {needKey ? (
                <div className="mods-info-panel">
                  <div className="mods-info-icon">
                    <KeyRound size={26} />
                  </div>
                  <h2>Для CurseForge нужен API-ключ</h2>
                  <p>
                    CurseForge не отдаёт каталог модов без ключа. Получить бесплатный ключ можно за пару минут в
                    консоли разработчика:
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
                  <p className="mods-info-note">
                    А пока можно скачивать моды с Modrinth — там ключ не нужен, ассортимент почти такой же.
                  </p>
                </div>
              ) : error ? (
                <div className="mods-info-panel mods-info-panel--error">
                  <div className="mods-info-icon mods-info-icon--error">
                    <TriangleAlert size={26} />
                  </div>
                  <h2>Не удалось загрузить моды</h2>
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
                      ? 'Попробуйте изменить запрос — названия модов чаще всего на английском (например, JEI, Sodium, Iris).'
                      : `Для Minecraft ${target.mcVersion} (${target.loader ? loaderName(target.loader.type) : ''}) пока нет подходящих модов в этом источнике.`}
                  </p>
                </div>
              ) : (
                <div className="mod-list">
                  <div className="mod-list-head">
                    <span>
                      {query ? `Результаты по запросу «${query}»` : 'Популярные моды'} · {formatNumber(total)}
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
                              title="Открыть страницу мода в браузере"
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
                            <button type="button" className="btn btn-installed btn-sm" disabled title="Мод уже установлен в эту версию">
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
                    <button type="button" className="btn btn-secondary btn-block mods-more" onClick={loadMore} disabled={loadingMore}>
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
                    <div className="mods-installed-empty-title">Пока нет модов</div>
                    <div className="mods-installed-empty-text">
                      Нажмите «Установить» у мода слева — файл появится в папке <code>mods</code> этой версии.
                    </div>
                  </div>
                ) : (
                  installed.map((m) => (
                    <div className={`installed-mod ${m.disabled ? 'is-disabled' : ''}`} key={m.fileName}>
                      <div className="installed-mod-text">
                        <div className="installed-mod-name" title={m.baseName}>
                          {m.displayName}
                        </div>
                        <div className="installed-mod-meta">
                          {formatBytes(m.size)} · {m.disabled ? 'выключен' : 'включён'}
                        </div>
                      </div>
                      <Toggle
                        checked={!m.disabled}
                        disabled={busyFile === m.fileName}
                        title={m.disabled ? 'Включить мод' : 'Выключить мод'}
                        onChange={() => toggleMod(m)}
                      />
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        title="Удалить мод"
                        disabled={busyFile === m.fileName}
                        onClick={() => removeMod(m)}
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
        </>
      )}
    </section>
  );
}
