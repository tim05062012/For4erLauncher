import React, { useState } from 'react';
import {
  CircleCheck,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  KeyRound,
  RefreshCw,
  Save,
  Settings as SettingsIcon,
  SlidersHorizontal,
  TriangleAlert,
} from 'lucide-react';
import type { AppInfo, Settings, UpdateState } from '../types';
import { call, errMessage } from '../api';
import { formatBytes, formatGb } from '../format';
import { Modal, Notice, ProgressBar, Spinner } from './ui';

interface Props {
  settings: Settings;
  appInfo: AppInfo | null;
  update: UpdateState | null;
  onClose: () => void;
  onSave: (patch: Partial<Settings>) => Promise<void>;
  onOpenExternal: (url: string) => void;
  onOpenFolder: () => void;
  onCheckUpdates: () => Promise<UpdateState | null>;
  onInstallUpdate: () => Promise<void> | void;
  onOpenRelease: () => void;
}

const MEM_PRESETS = [2048, 4096, 6144, 8192];
const BUSY_UPDATE = ['downloading', 'ready', 'restarting'];

export function SettingsModal({
  settings,
  appInfo,
  update,
  onClose,
  onSave,
  onOpenExternal,
  onOpenFolder,
  onCheckUpdates,
  onInstallUpdate,
  onOpenRelease,
}: Props) {
  const [memory, setMemory] = useState(() => Math.min(16384, Math.max(1024, settings.memoryMb || 4096)));
  const [javaPath, setJavaPath] = useState(settings.javaPath || '');
  const [cfKey, setCfKey] = useState(settings.curseforgeApiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [clientId, setClientId] = useState(settings.msaClientId || '');
  const [autoUpdate, setAutoUpdate] = useState(settings.autoUpdate !== false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');

  const updateBusy = Boolean(update && BUSY_UPDATE.includes(update.status));
  const isAvailable = Boolean(update && update.available && (update.status === 'available' || update.status === 'error'));

  const browse = async () => {
    if (browsing) return;
    setBrowsing(true);
    try {
      const p = await call<string | null>('browseJava');
      if (p) setJavaPath(p);
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBrowsing(false);
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await onSave({
        memoryMb: memory,
        javaPath: javaPath.trim(),
        curseforgeApiKey: cfKey.trim(),
        msaClientId: clientId.trim(),
        autoUpdate,
      });
    } catch (e) {
      setError(errMessage(e));
      setSaving(false);
    }
  };

  const checkNow = async () => {
    if (checking || updateBusy) return;
    setChecking(true);
    setCheckError('');
    try {
      await onCheckUpdates();
    } catch (e) {
      setCheckError(errMessage(e));
    } finally {
      setChecking(false);
    }
  };

  const versionText = update?.currentVersion || appInfo?.version || '1.0.0';
  const checkingNow = checking || (update && update.status === 'checking');

  let updateStatus: React.ReactNode = null;
  if (checkingNow) {
    updateStatus = (
      <div className="settings-update-status settings-update-status--muted">
        <Spinner size={15} /> Проверяем наличие обновлений…
      </div>
    );
  } else if (update && update.status === 'downloading' && update.progress) {
    updateStatus = (
      <div className="settings-update-status">
        <div className="settings-update-line">
          <Spinner size={15} />
          <span>
            Скачиваем обновление {update.version}…{' '}
            {update.progress.percent !== null && update.progress.percent !== undefined
              ? `${update.progress.percent}%`
              : formatBytes(update.progress.done)}
          </span>
        </div>
        <ProgressBar
          task={{
            taskId: null,
            channel: 'update',
            active: true,
            title: '',
            detail: '',
            bytesDone: update.progress.done,
            bytesTotal: update.progress.total || 0,
            current: 0,
            total: 0,
          }}
          thin
        />
      </div>
    );
  } else if (update && (update.status === 'ready' || update.status === 'restarting')) {
    updateStatus = (
      <Notice kind="info" className="notice--tight">
        <Spinner size={14} /> Обновление {update.version} загружено — перезапускаем лаунчер…
      </Notice>
    );
  } else if (isAvailable) {
    updateStatus = (
      <div className="settings-update-available">
        <div className="settings-update-line">
          {update!.status === 'error' ? <TriangleAlert size={16} /> : <Download size={16} />}
          <div>
            <b>Доступна версия {update!.version}</b>
            {update!.status === 'error' && update!.error && (
              <div className="settings-update-err">{update!.error}</div>
            )}
          </div>
        </div>
        <div className="settings-update-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              setCheckError('');
              onInstallUpdate();
            }}
          >
            {update!.canSelfUpdate ? (update!.status === 'error' ? 'Повторить' : 'Обновить сейчас') : 'Скачать'}
          </button>
          {!update!.canSelfUpdate && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenRelease}>
              Страница релиза
            </button>
          )}
        </div>
        {!update!.canSelfUpdate && (
          <div className="field-hint">
            Автоустановка работает в портативной сборке For4erLauncher.exe — там обновление скачивается и ставится само.
          </div>
        )}
      </div>
    );
  } else if (update && update.status === 'latest') {
    updateStatus = (
      <div className="settings-update-status settings-update-status--ok">
        <CircleCheck size={16} /> Установлена последняя версия
      </div>
    );
  } else if (update && update.status === 'error' && (update.error || checkError)) {
    updateStatus = (
      <div className="settings-update-status settings-update-status--error">
        <TriangleAlert size={16} /> {checkError || update.error}
      </div>
    );
  } else {
    updateStatus = (
      <div className="settings-update-status settings-update-status--muted">
        Проверим, есть ли новая версия на GitHub.
      </div>
    );
  }

  return (
    <Modal
      title="Настройки"
      subtitle="Память, Java, интеграции и обновления"
      icon={<SettingsIcon size={19} />}
      onClose={onClose}
      width={600}
      closable={!saving}
    >
      <div className="form-stack settings-stack">
        <section className="settings-section">
          <div className="settings-section-head">
            <HardDrive size={16} />
            <span>Оперативная память для игры</span>
            <div className="spacer" />
            <span className="settings-value">{formatGb(memory)}</span>
          </div>
          <input
            type="range"
            className="range"
            min={1024}
            max={16384}
            step={512}
            value={memory}
            onChange={(e) => setMemory(Number(e.target.value))}
            aria-label="Оперативная память"
          />
          <div className="mem-presets">
            {MEM_PRESETS.map((m) => (
              <button
                key={m}
                type="button"
                className={`preset-chip ${memory === m ? 'is-active' : ''}`}
                onClick={() => setMemory(m)}
              >
                {formatGb(m)}
              </button>
            ))}
            <span className="mem-scale">{formatGb(1024)}</span>
            <span className="mem-scale mem-scale--right">{formatGb(16384)}</span>
          </div>
          <div className="field-hint">Выделяется игре при запуске (-Xmx). Для 1.21+ с модами рекомендуем 4–8 ГБ.</div>
        </section>

        <section className="settings-section">
          <div className="settings-section-head">
            <SlidersHorizontal size={16} />
            <span>Java</span>
          </div>
          <div className="input-row">
            <input
              className="input"
              placeholder="Автоматически — лаунчер сам подберёт или скачает Java"
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
              spellCheck={false}
            />
            <button type="button" className="btn btn-secondary" onClick={browse} disabled={browsing}>
              {browsing ? <Spinner size={15} /> : <FolderOpen size={15} />}
              Обзор…
            </button>
            {javaPath && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setJavaPath('')}>
                Сбросить
              </button>
            )}
          </div>
          <div className="field-hint">
            Оставьте поле пустым — лаунчер сам найдёт установленную Java или скачает нужную версию (Temurin JRE с
            adoptium.net) для выбранной версии Minecraft.
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-section-head">
            <KeyRound size={16} />
            <span>CurseForge API-ключ</span>
          </div>
          <div className="input-row">
            <div className="input-with-btn">
              <input
                className="input"
                type={showKey ? 'text' : 'password'}
                placeholder="Вставьте сюда API-ключ CurseForge"
                value={cfKey}
                onChange={(e) => setCfKey(e.target.value)}
                spellCheck={false}
                autoComplete="off"
              />
              <button
                type="button"
                className="input-inline-btn"
                title={showKey ? 'Скрыть ключ' : 'Показать ключ'}
                onClick={() => setShowKey((v) => !v)}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          <div className="field-hint">
            Нужен только для скачивания модов с CurseForge — Modrinth работает без ключа.{' '}
            <button
              type="button"
              className="link-btn link-btn--inline"
              onClick={() => onOpenExternal('https://console.curseforge.com/')}
            >
              Получить бесплатный ключ на console.curseforge.com
            </button>
          </div>
        </section>

        <section className="settings-section settings-section--update">
          <div className="settings-section-head">
            <RefreshCw size={16} />
            <span>Обновления лаунчера</span>
            <div className="spacer" />
            <span className="settings-value settings-value--sm">v{versionText}</span>
          </div>
          {updateStatus}
          <div className="settings-update-row">
            <label className="settings-check">
              <input
                type="checkbox"
                checked={autoUpdate}
                onChange={(e) => setAutoUpdate(e.target.checked)}
              />
              <span>Проверять автоматически</span>
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={checkNow}
              disabled={Boolean(checkingNow) || updateBusy}
            >
              {checkingNow ? <Spinner size={14} /> : <RefreshCw size={14} />}
              {checkingNow ? 'Проверяем…' : 'Проверить обновления'}
            </button>
          </div>
          <div className="field-hint">
            Лаунчер сам проверяет релизы на GitHub при запуске и раз в пару часов. Новые версии Minecraft и загрузчиков
            подтягиваются из официальных источников автоматически.
          </div>
        </section>

        <details className="advanced">
          <summary>Дополнительно: вход через Microsoft</summary>
          <div className="field" style={{ marginTop: 10 }}>
            <label className="field-label" htmlFor="msa-client-id">
              Client ID приложения Azure
            </label>
            <input
              id="msa-client-id"
              className="input"
              placeholder="По умолчанию (публичный client id Prism Launcher)"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
            <div className="field-hint">
              Используется для входа по лицензионному аккаунту. Меняйте, только если вы зарегистрировали собственное
              приложение в Microsoft Azure с поддержкой публичных клиентов (device code flow).
            </div>
          </div>
        </details>

        <section className="settings-folder">
          <div className="settings-folder-text">
            <span className="settings-folder-label">Папка лаунчера</span>
            <span className="settings-folder-path" title={appInfo?.dataDir || ''}>
              {appInfo?.dataDir || '…'}
            </span>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenFolder}>
            <FolderOpen size={15} /> Открыть
          </button>
        </section>

        {error && <Notice kind="error">{error}</Notice>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Отмена
          </button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? <Spinner size={16} /> : <Save size={16} />}
            {saving ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
