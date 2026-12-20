import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Settings, Trash2, UserRound } from 'lucide-react';
import type { AccountPublic } from '../types';
import { AccountAvatar } from './AccountAvatar';

interface Props {
  accounts: AccountPublic[];
  selected: AccountPublic | null;
  avatars: Record<string, string>;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onSettings: () => void;
  onRemove: (account: AccountPublic) => void;
}

export function AccountMenu({ accounts, selected, avatars, onSelect, onAdd, onSettings, onRemove }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const typeLabel = (a: AccountPublic) => (a.type === 'microsoft' ? 'Microsoft • лицензия' : 'Пиратский аккаунт');

  return (
    <div className="account-menu" ref={wrapRef}>
      <button
        type="button"
        className={`account-card ${open ? 'account-card--open' : ''}`}
        onClick={() => {
          if (accounts.length === 0) onAdd();
          else setOpen((v) => !v);
        }}
      >
        <AccountAvatar account={selected} avatarUrl={selected ? avatars[selected.id] : null} size={42} />
        <div className="account-card-text">
          <div className="account-card-name">{selected ? selected.name : 'Добавить аккаунт'}</div>
          <div className="account-card-sub">
            {selected ? (
              <>
                <span className={`dot ${selected.type === 'microsoft' ? 'dot--green' : 'dot--violet'}`} />
                {typeLabel(selected)}
              </>
            ) : (
              'Нажмите, чтобы создать'
            )}
          </div>
        </div>
        <ChevronDown size={17} className={`account-chevron ${open ? 'account-chevron--open' : ''}`} />
      </button>

      {open && (
        <div className="account-dropdown">
          <div className="account-dropdown-label">Аккаунты</div>
          <div className="account-list">
            {accounts.map((a) => {
              const active = selected && selected.id === a.id;
              return (
                <div
                  key={a.id}
                  className={`account-row ${active ? 'account-row--active' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    onSelect(a.id);
                    setOpen(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      onSelect(a.id);
                      setOpen(false);
                    }
                  }}
                >
                  <AccountAvatar account={a} avatarUrl={avatars[a.id]} size={28} />
                  <div className="account-row-text">
                    <div className="account-row-name">{a.name}</div>
                    <div className="account-row-type">{a.type === 'microsoft' ? 'Лицензия' : 'Пиратский'}</div>
                  </div>
                  {active && <Check size={15} className="account-row-check" />}
                  <button
                    type="button"
                    className="icon-btn icon-btn--danger account-row-del"
                    title="Удалить аккаунт"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      onRemove(a);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="account-dropdown-sep" />
          <button
            type="button"
            className="menu-item menu-item--accent"
            onClick={() => {
              setOpen(false);
              onAdd();
            }}
          >
            <Plus size={16} /> Добавить аккаунт
          </button>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              setOpen(false);
              onSettings();
            }}
          >
            <Settings size={15} /> Настройки
          </button>
        </div>
      )}
    </div>
  );
}

export function AccountHint() {
  return (
    <div className="account-hint">
      <UserRound size={13} /> Аккаунт можно сменить в любой момент
    </div>
  );
}
