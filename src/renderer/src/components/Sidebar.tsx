import React from 'react';
import { Download, FolderOpen, Plus, Settings, Trash2 } from 'lucide-react';
import type { AccountPublic, GameState, InstanceMeta } from '../types';
import { loaderName } from '../format';
import { AccountMenu } from './AccountMenu';
import { LoaderBadge } from './ui';

interface Props {
  accounts: AccountPublic[];
  selectedAccount: AccountPublic | null;
  avatars: Record<string, string>;
  onSelectAccount: (id: string) => void;
  onAddAccount: () => void;
  onRemoveAccount: (a: AccountPublic) => void;
  instances: InstanceMeta[];
  selectedInstanceId: string | null;
  onSelectInstance: (id: string) => void;
  onCreate: () => void;
  onDeleteInstance: (inst: InstanceMeta) => void;
  onOpenFolder: (inst: InstanceMeta) => void;
  onOpenMods: () => void;
  onOpenSettings: () => void;
  onOpenDataFolder: () => void;
  view: 'launch' | 'mods';
  game: GameState;
  appVersion: string;
}

export function Sidebar({
  accounts,
  selectedAccount,
  avatars,
  onSelectAccount,
  onAddAccount,
  onRemoveAccount,
  instances,
  selectedInstanceId,
  onSelectInstance,
  onCreate,
  onDeleteInstance,
  onOpenFolder,
  onOpenMods,
  onOpenSettings,
  onOpenDataFolder,
  view,
  game,
  appVersion,
}: Props) {
  return (
    <aside className="sidebar">
      <AccountMenu
        accounts={accounts}
        selected={selectedAccount}
        avatars={avatars}
        onSelect={onSelectAccount}
        onAdd={onAddAccount}
        onSettings={onOpenSettings}
        onRemove={onRemoveAccount}
      />

      <div className="sidebar-section-head">
        <span className="sidebar-label">Версии</span>
        <span className="count-pill">{instances.length}</span>
        <div className="spacer" />
        <button type="button" className="icon-btn" title="Создать версию" onClick={onCreate}>
          <Plus size={17} />
        </button>
      </div>

      <div className="version-list">
        {instances.length === 0 && (
          <div className="version-empty">
            <div className="version-empty-icon">
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 8.5v7a2 2 0 0 1-1 1.73l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 15.5v-7a2 2 0 0 1 1-1.73l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8.5Z" />
                <path d="m3.3 7.5 8.7 5 8.7-5" />
                <path d="M12 22.5v-10" />
              </svg>
            </div>
            <div className="version-empty-title">Пока пусто</div>
            <div className="version-empty-text">Создайте первую версию Minecraft — ванильную или с загрузчиком модов</div>
          </div>
        )}
        {instances.map((inst) => {
          const active = inst.id === selectedInstanceId;
          const running = game.running && game.instanceId === inst.id;
          return (
            <div
              key={inst.id}
              role="button"
              tabIndex={0}
              className={`version-item ${active ? 'is-active' : ''}`}
              onClick={() => onSelectInstance(inst.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectInstance(inst.id);
                }
              }}
              title={`${inst.name} — Minecraft ${inst.mcVersion}`}
            >
              <LoaderBadge type={inst.loader?.type} size={38} />
              <div className="version-text">
                <div className="version-name">{inst.name}</div>
                <div className="version-sub">
                  {inst.mcVersion} · {inst.loader ? `${loaderName(inst.loader.type)} ${inst.loader.version}` : 'Ванилла'}
                </div>
              </div>
              {running && <span className="version-running" title="Игра запущена" />}
              <div className="version-actions">
                <button
                  type="button"
                  className="icon-btn"
                  title="Открыть папку версии"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenFolder(inst);
                  }}
                >
                  <FolderOpen size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn icon-btn--danger"
                  title="Удалить версию"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteInstance(inst);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="sidebar-actions">
        <button type="button" className="btn btn-primary btn-block btn-create" onClick={onCreate}>
          <Plus size={18} strokeWidth={2.6} />
          Создать версию
        </button>
        <button
          type="button"
          className={`btn btn-secondary btn-block btn-mods ${view === 'mods' ? 'btn-mods--active' : ''}`}
          onClick={onOpenMods}
        >
          <Download size={17} strokeWidth={2.4} />
          Моды и контент
        </button>
      </div>

      <div className="sidebar-footer">
        <button type="button" className="btn btn-ghost btn-footer" onClick={onOpenSettings}>
          <Settings size={16} />
          Настройки
        </button>
        <button type="button" className="icon-btn" title="Открыть папку лаунчера" onClick={onOpenDataFolder}>
          <FolderOpen size={16} />
        </button>
        <span className="sidebar-version">v{appVersion}</span>
      </div>
    </aside>
  );
}
