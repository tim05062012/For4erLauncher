import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, Plus, RefreshCw, Search } from 'lucide-react';
import type { InstanceMeta, LoaderType, LoadersMap, TaskState, VersionList } from '../types';
import { call, errMessage } from '../api';
import { formatBytes, formatDate, loaderName } from '../format';
import { LoaderBadge, Modal, Notice, ProgressBar, Spinner, progressPercent } from './ui';

let versionsCache: VersionList | null = null;
let versionsCacheAt = 0;
const VERSIONS_TTL = 5 * 60 * 1000;

const LOADER_CARDS: { id: LoaderType; name: string }[] = [
  { id: 'vanilla', name: 'Ванилла' },
  { id: 'fabric', name: 'Fabric' },
  { id: 'quilt', name: 'Quilt' },
  { id: 'forge', name: 'Forge' },
  { id: 'neoforge', name: 'NeoForge' },
];

function typeLabel(type: string): string {
  switch (type) {
    case 'release':
      return 'Релиз';
    case 'snapshot':
      return 'Снапшот';
    case 'old_beta':
      return 'Бета';
    case 'old_alpha':
      return 'Альфа';
    default:
      return type;
  }
}

function isUsable(map: LoadersMap | null, type: LoaderType): boolean {
  if (type === 'vanilla') return true;
  const av = map?.[type];
  return Boolean(av && av.ok && av.versions.length > 0);
}

interface Props {
  task: TaskState;
  logs: string[];
  onClose: () => void;
  onCreated: (instance: InstanceMeta, snapshot: any) => void;
}

export function CreateVersionModal({ task, logs, onClose, onCreated }: Props) {
  const [versions, setVersions] = useState<VersionList | null>(versionsCache);
  const [versionsLoading, setVersionsLoading] = useState(!versionsCache);
  const [versionsError, setVersionsError] = useState('');
  const [versionsNonce, setVersionsNonce] = useState(0);
  const forceVersionsRef = useRef(false);
  const versionsAliveRef = useRef(true);

  const [mcVersion, setMcVersion] = useState('');
  const [mcTouched, setMcTouched] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [dropPos, setDropPos] = useState<{ left: number; top: number; width: number; listMax: number } | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const pickerBtnRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [loaders, setLoaders] = useState<LoadersMap | null>(null);
  const [loadersLoading, setLoadersLoading] = useState(false);
  const [loadersNonce, setLoadersNonce] = useState(0);
  const [loadersError, setLoadersError] = useState('');
  const loadersForceRef = useRef(false);

  const [loaderType, setLoaderType] = useState<LoaderType>('vanilla');
  const [loaderVersion, setLoaderVersion] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);

  const [submitError, setSubmitError] = useState('');
  const [starting, setStarting] = useState(false);
  const submitting = starting || (task.active && task.channel === 'create');

  // --- загрузка списка версий Minecraft (кэш 5 минут; можно обновить принудительно)
  useEffect(() => {
    versionsAliveRef.current = true;
    const fresh = versionsCache && Date.now() - versionsCacheAt < VERSIONS_TTL;
    if (fresh && !forceVersionsRef.current) {
      setVersions(versionsCache);
      setVersionsLoading(false);
      return () => {
        versionsAliveRef.current = false;
      };
    }
    const force = forceVersionsRef.current;
    forceVersionsRef.current = false;
    if (!versionsCache) setVersionsLoading(true);
    setVersionsError('');
    call<VersionList>('listVersions', force)
      .then((res) => {
        if (!versionsAliveRef.current) return;
        versionsCache = res;
        versionsCacheAt = Date.now();
        setVersions(res);
        setVersionsLoading(false);
      })
      .catch((e) => {
        if (!versionsAliveRef.current) return;
        setVersionsError(errMessage(e));
        setVersionsLoading(false);
      });
    return () => {
      versionsAliveRef.current = false;
    };
  }, [versionsNonce]);

  // выбираем версию по умолчанию: самая свежая релизная версия (пока пользователь не выбрал вручную)
  useEffect(() => {
    if (!versions) return;
    const releases = versions.versions.filter((v) => v.type === 'release');
    const def = versions.latest.release || releases[0]?.id || versions.versions[0]?.id || '';
    if (!mcTouched) {
      if (def && def !== mcVersion) setMcVersion(def);
    } else if (mcVersion && !versions.versions.some((v) => v.id === mcVersion)) {
      setMcVersion(def);
    }
  }, [versions, mcTouched, mcVersion]);

  // --- загрузка загрузчиков при смене версии
  useEffect(() => {
    if (!mcVersion) return;
    let alive = true;
    setLoadersLoading(true);
    setLoadersError('');
    const force = loadersForceRef.current;
    loadersForceRef.current = false;
    call<LoadersMap>('listLoaders', mcVersion, force)
      .then((res) => {
        if (!alive) return;
        setLoaders(res);
        setLoadersLoading(false);
      })
      .catch((e) => {
        if (!alive) return;
        setLoaders(null);
        setLoadersError(errMessage(e));
        setLoadersLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [mcVersion, loadersNonce]);

  // если выбранный загрузчик стал недоступен — возвращаемся к ванилле
  useEffect(() => {
    if (!loaders) return;
    if (loaderType !== 'vanilla' && !isUsable(loaders, loaderType)) {
      setLoaderType('vanilla');
      setLoaderVersion('');
    }
  }, [loaders, loaderType]);

  // выбираем версию загрузчика по умолчанию
  useEffect(() => {
    if (loaderType === 'vanilla') {
      if (loaderVersion) setLoaderVersion('');
      return;
    }
    const av = loaders?.[loaderType];
    if (!av || !av.ok || av.versions.length === 0) return;
    if (!av.versions.some((v) => v.version === loaderVersion)) {
      const def = av.versions.find((v) => v.stable) || av.versions[0];
      setLoaderVersion(def.version);
    }
  }, [loaderType, loaders, loaderVersion]);

  // авто-название, пока пользователь его не менял
  useEffect(() => {
    if (nameTouched) return;
    if (!mcVersion) {
      setName('');
      return;
    }
    setName(loaderType === 'vanilla' ? mcVersion : `${mcVersion} ${loaderName(loaderType)}`);
  }, [mcVersion, loaderType, nameTouched]);

  // закрытие выпадающего списка версий по клику вне
  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) setPickerOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  // список версий рендерится поверх окна (position: fixed), чтобы не обрезаться модалкой
  useEffect(() => {
    if (!pickerOpen) return;
    const update = () => {
      const el = pickerBtnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const spaceBelow = window.innerHeight - r.bottom - 18;
      setDropPos({
        left: r.left,
        top: r.bottom + 6,
        width: r.width,
        listMax: Math.max(130, Math.min(246, spaceBelow - 100)),
      });
    };
    update();
    window.addEventListener('resize', update);
    document.addEventListener('scroll', update, true);
    const t = window.setTimeout(() => searchRef.current?.focus(), 40);
    return () => {
      window.removeEventListener('resize', update);
      document.removeEventListener('scroll', update, true);
      window.clearTimeout(t);
    };
  }, [pickerOpen]);

  const selectedVersionMeta = useMemo(
    () => versions?.versions.find((v) => v.id === mcVersion) || null,
    [versions, mcVersion]
  );

  const filteredVersions = useMemo(() => {
    if (!versions) return [];
    const q = pickerQuery.trim().toLowerCase();
    const list = versions.versions.filter((v) => {
      if (!showAllTypes && v.type !== 'release') return false;
      if (q && !v.id.toLowerCase().includes(q)) return false;
      return true;
    });
    return list.slice(0, 300);
  }, [versions, pickerQuery, showAllTypes]);

  const loaderOptions = loaderType !== 'vanilla' && loaders?.[loaderType]?.ok ? loaders[loaderType].versions : [];
  const selectedLoaderAv = loaderType !== 'vanilla' ? loaders?.[loaderType] : undefined;

  const canSubmit =
    !submitting &&
    !versionsLoading &&
    !loadersLoading &&
    Boolean(mcVersion) &&
    Boolean(name.trim()) &&
    (loaderType === 'vanilla' || (isUsable(loaders, loaderType) && Boolean(loaderVersion)));

  const submit = async () => {
    if (submitting) return;
    if (!mcVersion) {
      setSubmitError('Выберите версию Minecraft');
      return;
    }
    if (!name.trim()) {
      setSubmitError('Укажите название версии');
      return;
    }
    if (loaderType !== 'vanilla' && (!isUsable(loaders, loaderType) || !loaderVersion)) {
      setSubmitError('Выберите доступный загрузчик и его версию');
      return;
    }
    setSubmitError('');
    setStarting(true);
    try {
      const res = await call<{ instance: InstanceMeta; snapshot: any }>('createInstance', {
        name: name.trim(),
        mcVersion,
        loaderType,
        loaderVersion: loaderType === 'vanilla' ? '' : loaderVersion,
      });
      onCreated(res.instance, res.snapshot);
    } catch (e) {
      setSubmitError(errMessage(e));
    } finally {
      setStarting(false);
    }
  };

  const pct = progressPercent(task);
  const lastLogs = logs.slice(-7);

  return (
    <Modal
      title={submitting ? 'Создание версии' : 'Создать версию'}
      subtitle={
        submitting
          ? `«${name.trim() || 'Новая версия'}» — Minecraft ${mcVersion}${loaderType !== 'vanilla' ? ` · ${loaderName(loaderType)}` : ''}`
          : 'Любая версия Minecraft: ванильная или с загрузчиком модов'
      }
      icon={<Plus size={19} />}
      onClose={onClose}
      width={640}
      closable={!submitting}
    >
      {submitting ? (
        <div className="create-progress">
          <div className="create-progress-head">
            <div className="create-progress-spinner">
              <Spinner size={24} />
            </div>
            <div className="create-progress-titles">
              <div className="create-progress-title">{task.title || 'Создание версии'}</div>
              <div className="create-progress-detail">{task.detail || 'Подготовка…'}</div>
            </div>
            {pct !== null && <div className="create-progress-pct">{Math.round(pct)}%</div>}
          </div>
          <ProgressBar task={task} />
          <div className="create-progress-meta">
            {task.bytesTotal > 0 ? (
              <span>
                {formatBytes(task.bytesDone)} из {formatBytes(task.bytesTotal)}
              </span>
            ) : task.total > 0 ? (
              <span>
                Файлов: {task.current} из {task.total}
              </span>
            ) : (
              <span>Это может занять несколько минут — всё зависит от скорости интернета</span>
            )}
          </div>
          <div className="create-log" aria-label="Журнал установки">
            {lastLogs.length === 0 ? (
              <span className="create-log-empty">Здесь появится вывод установщика…</span>
            ) : (
              lastLogs.map((line, i) => (
                <div key={i} className="create-log-line">
                  {line}
                </div>
              ))
            )}
          </div>
          <div className="field-hint field-hint--center">Не закрывайте лаунчер — идёт загрузка и установка файлов.</div>
        </div>
      ) : (
        <div className="form-stack">
          {versionsLoading && (
            <div className="loading-row">
              <Spinner size={16} /> Загружаем список версий Minecraft…
            </div>
          )}
          {versionsError && (
            <Notice kind="error">
              <div>{versionsError}</div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => {
                  forceVersionsRef.current = true;
                  setVersionsError('');
                  setVersionsLoading(true);
                  setVersionsNonce((n) => n + 1);
                }}
              >
                <RefreshCw size={14} /> Повторить
              </button>
            </Notice>
          )}

          {versions && (
            <>
              <div className="field">
                <div className="field-label-row">
                  <label className="field-label">Версия Minecraft</label>
                  <button
                    type="button"
                    className="link-btn link-btn--xs"
                    disabled={versionsLoading}
                    onClick={() => {
                      forceVersionsRef.current = true;
                      setVersionsNonce((n) => n + 1);
                    }}
                    title="Обновить список версий с сайта Mojang"
                  >
                    {versionsLoading ? <Spinner size={12} /> : <RefreshCw size={12} />}
                    {versionsLoading ? 'Обновляем…' : 'Обновить список'}
                  </button>
                </div>
                <div className="picker" ref={pickerRef}>
                  <button
                    ref={pickerBtnRef}
                    type="button"
                    className={`picker-btn ${pickerOpen ? 'is-open' : ''}`}
                    onClick={() => {
                      setPickerOpen((v) => !v);
                      setPickerQuery('');
                    }}
                    aria-haspopup="listbox"
                    aria-expanded={pickerOpen}
                  >
                    <span className="picker-value">{mcVersion || 'Выберите версию'}</span>
                    {selectedVersionMeta && (
                      <span className={`type-badge type-badge--${selectedVersionMeta.type}`}>
                        {typeLabel(selectedVersionMeta.type)}
                      </span>
                    )}
                    <ChevronDown size={17} className={`picker-chevron ${pickerOpen ? 'is-open' : ''}`} />
                  </button>
                  {pickerOpen && dropPos && (
                    <div
                      className="picker-drop"
                      role="listbox"
                      style={{ position: 'fixed', left: dropPos.left, top: dropPos.top, width: dropPos.width, right: 'auto' }}
                    >
                      <div className="picker-search">
                        <Search size={15} />
                        <input
                          ref={searchRef}
                          placeholder="Поиск: 1.20.1, 26.4…"
                          value={pickerQuery}
                          onChange={(e) => setPickerQuery(e.target.value)}
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </div>
                      <label className="picker-all">
                        <input
                          type="checkbox"
                          checked={showAllTypes}
                          onChange={(e) => setShowAllTypes(e.target.checked)}
                        />
                        <span>Показывать снапшоты, бету и альфу</span>
                      </label>
                      <div className="picker-list" style={{ maxHeight: dropPos.listMax }}>
                        {filteredVersions.length === 0 && <div className="picker-empty">Ничего не найдено</div>}
                        {filteredVersions.map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            role="option"
                            aria-selected={v.id === mcVersion}
                            className={`picker-opt ${v.id === mcVersion ? 'is-active' : ''}`}
                            onClick={() => {
                              setMcVersion(v.id);
                              setMcTouched(true);
                              setPickerOpen(false);
                              setPickerQuery('');
                            }}
                          >
                            <span className="picker-opt-id">{v.id}</span>
                            <span className={`type-badge type-badge--${v.type}`}>{typeLabel(v.type)}</span>
                            <span className="picker-opt-date">{formatDate(v.releaseTime)}</span>
                            {v.id === mcVersion && <Check size={15} className="picker-opt-check" />}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="field">
                <div className="field-label-row">
                  <label className="field-label">Загрузчик модов</label>
                  {loadersLoading && (
                    <span className="field-inline-status">
                      <Spinner size={13} /> Проверяем доступные…
                    </span>
                  )}
                  {!loadersLoading && loaders && (
                    <button
                      type="button"
                      className="link-btn link-btn--xs"
                      onClick={() => {
                        loadersForceRef.current = true;
                        setLoadersNonce((n) => n + 1);
                      }}
                      title="Обновить список загрузчиков"
                    >
                      <RefreshCw size={12} /> Обновить
                    </button>
                  )}
                </div>
                <div className="loader-grid">
                  {LOADER_CARDS.map((l) => {
                    const usable = l.id === 'vanilla' || isUsable(loaders, l.id);
                    const disabled = l.id !== 'vanilla' && (loadersLoading || !loaders || !usable);
                    const active = loaderType === l.id;
                    const av = loaders?.[l.id];
                    let tip = l.name;
                    if (l.id !== 'vanilla' && loaders && !usable) {
                      tip = av && !av.ok && av.error ? av.error : `${l.name} недоступен для Minecraft ${mcVersion}`;
                    }
                    return (
                      <button
                        key={l.id}
                        type="button"
                        className={`loader-card loader-card--${l.id} ${active ? 'is-active' : ''} ${
                          disabled && !loadersLoading ? 'is-unavailable' : ''
                        }`}
                        disabled={disabled}
                        title={tip}
                        onClick={() => setLoaderType(l.id)}
                      >
                        <LoaderBadge type={l.id} size={30} />
                        <span className="loader-card-name">{l.name}</span>
                        {active && (
                          <span className="loader-card-check">
                            <Check size={11} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {loadersError && (
                  <Notice kind="warn" className="notice--tight">
                    Не удалось проверить загрузчики: {loadersError}. Доступна только ванильная версия.
                  </Notice>
                )}
              </div>

              {loaderType !== 'vanilla' && (
                <div className="field">
                  <label className="field-label" htmlFor="loader-version">
                    Версия {loaderName(loaderType)}
                  </label>
                  {loadersLoading ? (
                    <div className="loading-row loading-row--sm">
                      <Spinner size={15} /> Получаем список версий {loaderName(loaderType)}…
                    </div>
                  ) : selectedLoaderAv && !selectedLoaderAv.ok ? (
                    <Notice kind="warn" className="notice--tight">
                      Не удалось получить версии {loaderName(loaderType)}: {selectedLoaderAv.error || 'ошибка сети'}
                    </Notice>
                  ) : loaderOptions.length === 0 ? (
                    <Notice kind="warn" className="notice--tight">
                      Для Minecraft {mcVersion} нет сборок {loaderName(loaderType)}.
                    </Notice>
                  ) : (
                    <>
                      <select
                        id="loader-version"
                        className="select"
                        value={loaderVersion}
                        onChange={(e) => setLoaderVersion(e.target.value)}
                      >
                        {loaderOptions.map((o, idx) => (
                          <option key={o.version} value={o.version}>
                            {o.label}
                            {idx === 0 ? ' — новейшая' : ''}
                            {!o.stable && !/beta/i.test(o.label) ? ' (beta)' : ''}
                          </option>
                        ))}
                      </select>
                      <div className="field-hint">
                        Доступно вариантов: {loaderOptions.length}. По умолчанию выбрана самая свежая стабильная сборка.
                      </div>
                    </>
                  )}
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="version-name">
                  Название версии
                </label>
                <input
                  id="version-name"
                  className="input"
                  maxLength={48}
                  placeholder="Например, 1.21.4 Fabric"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setNameTouched(true);
                    if (submitError) setSubmitError('');
                  }}
                />
                <div className="field-hint">Так версия будет называться в списке слева. Название можно изменить здесь.</div>
              </div>
            </>
          )}

          {submitError && (
            <div className="submit-error" role="alert">
              <div className="submit-error-head">
                <AlertTriangle size={16} />
                <span>Не удалось создать версию</span>
              </div>
              <pre className="submit-error-text">{submitError}</pre>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Отмена
            </button>
            <button type="button" className="btn btn-primary btn-submit" onClick={submit} disabled={!canSubmit}>
              {starting ? <Spinner size={17} /> : <Plus size={18} strokeWidth={2.6} />}
              {starting ? 'Создаём…' : 'Создать версию'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
