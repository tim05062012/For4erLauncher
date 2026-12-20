import React, { useEffect, useRef } from 'react';
import { ChevronDown, Eraser, Terminal } from 'lucide-react';

export function ConsolePanel({
  open,
  logs,
  onClose,
  onClear,
}: {
  open: boolean;
  logs: string[];
  onClose: () => void;
  onClear: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
  }, [logs, open]);

  if (!open) return null;
  return (
    <div className="console-panel">
      <div className="console-head">
        <div className="console-title">
          <Terminal size={15} />
          <span>Консоль</span>
          <span className="console-count">{logs.length}</span>
        </div>
        <div className="spacer" />
        <button type="button" className="icon-btn" title="Очистить консоль" onClick={onClear}>
          <Eraser size={15} />
        </button>
        <button type="button" className="icon-btn" title="Свернуть консоль" onClick={onClose}>
          <ChevronDown size={17} />
        </button>
      </div>
      <div className="console-body" ref={bodyRef}>
        {logs.length === 0 ? (
          <div className="console-empty">Здесь появится журнал запуска, установки версий и загрузки модов…</div>
        ) : (
          logs.map((line, i) => {
            const cls = /error|exception|fatal|не удалось|ошибк/i.test(line)
              ? 'console-line--error'
              : /\bwarn\b|предупрежд/i.test(line)
              ? 'console-line--warn'
              : '';
            return (
              <div key={i} className={`console-line ${cls}`}>
                {line}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
