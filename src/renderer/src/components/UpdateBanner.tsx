import React from 'react';
import { RefreshCw, Sparkles, TriangleAlert, X } from 'lucide-react';
import type { TaskState, UpdateState } from '../types';
import { formatBytes } from '../format';
import { ProgressBar } from './ui';

interface Props {
  update: UpdateState | null;
  dismissed: boolean;
  onInstall: () => void;
  onDismiss: () => void;
  onOpenRelease: () => void;
}

function firstLine(text: string, max = 110): string {
  const line = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#*\-\s]+/, '').trim())
    .find(Boolean);
  if (!line) return '';
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

export function UpdateBanner({ update, dismissed, onInstall, onDismiss, onOpenRelease }: Props) {
  if (!update) return null;
  const { status, available, version } = update;
  const busy = status === 'downloading' || status === 'ready' || status === 'restarting';
  if (!busy && !(available && !dismissed && (status === 'available' || status === 'error'))) return null;

  let tone: 'accent' | 'error' = 'accent';
  let icon: React.ReactNode = <Sparkles size={17} />;
  let title = '';
  let sub = '';
  let progress: React.ReactNode = null;

  if (status === 'available') {
    title = `Доступно обновление ${version}`;
    sub = update.canSelfUpdate
      ? 'Лаунчер скачает и установит его автоматически и перезапустится'
      : 'Скачайте новую версию со страницы релизов на GitHub';
    const note = firstLine(update.notes);
    if (note) sub = `${sub} · ${note}`;
  } else if (status === 'downloading') {
    icon = <RefreshCw size={16} className="spin" />;
    const p = update.progress;
    title = `Скачивание обновления ${version || ''}…`;
    if (p && p.percent !== null && p.percent !== undefined) {
      sub = `${p.percent}% · ${formatBytes(p.done)} из ${formatBytes(p.total)}`.trim();
    } else if (p) {
      sub = `Скачано ${formatBytes(p.done)}`;
    } else {
      sub = 'Подготовка загрузки…';
    }
    const fakeTask: TaskState = {
      taskId: null,
      channel: 'update',
      active: true,
      title: '',
      detail: '',
      bytesDone: p?.done || 0,
      bytesTotal: p?.total || 0,
      current: 0,
      total: 0,
    };
    progress = (
      <div className="update-banner-bar">
        <ProgressBar task={fakeTask} thin />
      </div>
    );
  } else if (status === 'ready') {
    icon = <RefreshCw size={16} className="spin" />;
    title = 'Обновление загружено';
    sub = 'Применяем и перезапускаем лаунчер…';
  } else if (status === 'restarting') {
    icon = <RefreshCw size={16} className="spin" />;
    title = 'Перезапуск лаунчера…';
    sub = `Устанавливаем версию ${version || ''}`;
  } else if (status === 'error') {
    tone = 'error';
    icon = <TriangleAlert size={17} />;
    title = 'Не удалось установить обновление';
    sub = update.error || 'Неизвестная ошибка';
  }

  const canAct = status === 'available' || status === 'error';

  return (
    <div className={`update-banner update-banner--${tone}`} role="status">
      <span className="update-banner-icon">{icon}</span>
      <div className="update-banner-text">
        <div className="update-banner-title">{title}</div>
        {sub && <div className="update-banner-sub" title={sub}>{sub}</div>}
        {progress}
      </div>
      <div className="update-banner-actions">
        {canAct && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onInstall}>
            {update.canSelfUpdate ? (status === 'error' ? 'Повторить' : 'Обновить') : 'Скачать'}
          </button>
        )}
        {canAct && !update.canSelfUpdate && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenRelease}>
            Релиз
          </button>
        )}
        {canAct && (
          <button type="button" className="icon-btn" title="Скрыть до следующей версии" onClick={onDismiss}>
            <X size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
