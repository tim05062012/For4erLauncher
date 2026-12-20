import React from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import type { Toast } from '../types';

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.kind}`}>
          <span className="toast-icon">
            {t.kind === 'ok' ? <CircleCheck size={17} /> : t.kind === 'error' ? <CircleAlert size={17} /> : <Info size={17} />}
          </span>
          <span className="toast-text">{t.text}</span>
          <button type="button" className="toast-close" onClick={() => onDismiss(t.id)} title="Закрыть">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
