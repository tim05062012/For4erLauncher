import React, { useState } from 'react';
import { Minimize2, Minus, Square, X } from 'lucide-react';
import { call } from '../api';

export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="lg-top" x1="4" y1="2" x2="28" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#e9d5ff" />
          <stop offset="1" stopColor="#a855f7" />
        </linearGradient>
        <linearGradient id="lg-left" x1="4" y1="9" x2="16" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#a855f7" />
          <stop offset="1" stopColor="#5b21b6" />
        </linearGradient>
        <linearGradient id="lg-right" x1="16" y1="16" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#3b0f7a" />
        </linearGradient>
      </defs>
      <path d="M16 2.2 28 9v14l-12 6.8L4 23V9l12-6.8Z" fill="url(#lg-left)" />
      <path d="M16 16 28 9v14l-12 6.8V16Z" fill="url(#lg-right)" />
      <path d="M16 2.2 28 9l-12 7L4 9l12-6.8Z" fill="url(#lg-top)" />
      <path d="M16 2.2 28 9v14l-12 6.8L4 23V9l12-6.8Z" stroke="rgba(255,255,255,.28)" strokeWidth=".8" strokeLinejoin="round" />
      <path d="M16 16v13.8M4 9l12 7 12-7" stroke="rgba(10,4,20,.35)" strokeWidth="1" />
      <rect x="15.2" y="17.2" width="1.6" height="4.2" rx=".6" fill="#f5d0fe" opacity=".9" />
    </svg>
  );
}

export function TitleBar({ maximized }: { maximized: boolean }) {
  const [closing, setClosing] = useState(false);
  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <LogoMark size={22} />
        <div className="brand">
          <span className="brand-main">FOR4ER</span>
          <span className="brand-sub">LAUNCHER</span>
        </div>
      </div>
      <div className="titlebar-drag" />
      <div className="win-controls">
        <button type="button" className="win-btn" title="Свернуть" onClick={() => call('minimize').catch(() => {})}>
          <Minus size={16} />
        </button>
        <button
          type="button"
          className="win-btn"
          title={maximized ? 'Восстановить' : 'Развернуть'}
          onClick={() => call('toggleMaximize').catch(() => {})}
        >
          {maximized ? <Minimize2 size={14} /> : <Square size={12} />}
        </button>
        <button
          type="button"
          className="win-btn win-btn--close"
          title="Закрыть"
          disabled={closing}
          onClick={() => {
            setClosing(true);
            call('close').catch(() => setClosing(false));
          }}
        >
          <X size={16} />
        </button>
      </div>
    </header>
  );
}
