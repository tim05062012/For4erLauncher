import React, { useEffect } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import type { LoaderType, TaskState } from '../types';
import { loaderName } from '../format';

export function Spinner({ size = 18, className = '' }: { size?: number; className?: string }) {
  return <LoaderCircle size={size} className={`spin ${className}`} strokeWidth={2.4} />;
}

export function LoaderBadge({ type, size = 38 }: { type: LoaderType | null | undefined; size?: number }) {
  const t = (type || 'vanilla') as LoaderType;
  const letters: Record<string, string> = {
    vanilla: 'MC',
    fabric: 'F',
    quilt: 'Q',
    forge: 'FG',
    neoforge: 'NF',
  };
  return (
    <span
      className={`loader-badge loader-badge--${t}`}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.3)) }}
      title={loaderName(t)}
    >
      {letters[t] || 'MC'}
    </span>
  );
}

export function progressPercent(task: TaskState): number | null {
  if (task.bytesTotal > 0) {
    return Math.max(0, Math.min(100, (task.bytesDone / task.bytesTotal) * 100));
  }
  if (task.total > 0) {
    return Math.max(0, Math.min(100, (task.current / task.total) * 100));
  }
  return null;
}

export function ProgressBar({ task, thin = false }: { task: TaskState; thin?: boolean }) {
  const pct = progressPercent(task);
  return (
    <div className={`progress ${thin ? 'progress--thin' : ''} ${pct === null ? 'progress--indeterminate' : ''}`}>
      <div className="progress-fill" style={pct === null ? undefined : { width: `${pct}%` }} />
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  title,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      disabled={disabled}
      className={`toggle ${checked ? 'toggle--on' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function Modal({
  title,
  subtitle,
  icon,
  onClose,
  children,
  width = 560,
  closable = true,
  className = '',
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
  width?: number;
  closable?: boolean;
  className?: string;
}) {
  useEffect(() => {
    if (!closable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closable, onClose]);

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && closable) onClose();
      }}
    >
      <div className={`modal ${className}`} style={{ width }} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div className="modal-head-left">
            {icon && <div className="modal-icon">{icon}</div>}
            <div>
              <h2 className="modal-title">{title}</h2>
              {subtitle && <p className="modal-subtitle">{subtitle}</p>}
            </div>
          </div>
          {closable && (
            <button type="button" className="icon-btn modal-close" onClick={onClose} title="Закрыть">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Notice({
  kind = 'info',
  children,
  className = '',
}: {
  kind?: 'info' | 'error' | 'warn' | 'ok';
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={`notice notice--${kind} ${className}`}>{children}</div>;
}
