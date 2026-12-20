import React from 'react';
import { AlertTriangle, CheckCircle2, FolderOpen, Play, Square, UserRound, X } from 'lucide-react';
import type { AccountPublic, GameState, InstanceMeta, TaskState } from '../types';
import { formatBytes, loaderName } from '../format';
import { LoaderBadge, ProgressBar, Spinner, progressPercent } from './ui';

interface Props {
  instance: InstanceMeta | null;
  account: AccountPublic | null;
  instances: InstanceMeta[];
  game: GameState;
  task: TaskState;
  consoleOpen: boolean;
  launchError: string | null;
  onLaunch: () => void;
  onStop: () => void;
  onOpenCreate: () => void;
  onOpenAccount: () => void;
  onOpenFolder: () => void;
  onToggleConsole: () => void;
  onDismissError: () => void;
}

export function LaunchView({
  instance,
  account,
  instances,
  game,
  task,
  consoleOpen,
  launchError,
  onLaunch,
  onStop,
  onOpenCreate,
  onOpenAccount,
  onOpenFolder,
  onToggleConsole,
  onDismissError,
}: Props) {
  const launching = task.active && task.channel === 'launch';
  const running = game.running;
  const runningInstance = running ? instances.find((i) => i.id === game.instanceId) : null;
  const stopping = running && task.active && task.channel === 'launch' && task.title === 'Остановка игры';
  const pct = progressPercent(task);

  const handleClick = () => {
    if (launching) return;
    if (running) {
      onStop();
      return;
    }
    if (!instance) {
      onOpenCreate();
      return;
    }
    if (!account) {
      onOpenAccount();
      return;
    }
    onLaunch();
  };

  let buttonInner: React.ReactNode;
  if (running) {
    buttonInner = (
      <>
        <span className="launch-btn-icon launch-btn-icon--stop">
          <Square size={24} fill="currentColor" strokeWidth={0} />
        </span>
        <span className="launch-btn-label">ОСТАНОВИТЬ</span>
        <span className="launch-btn-label launch-btn-label--small">ИГРУ</span>
      </>
    );
  } else if (launching) {
    buttonInner = (
      <>
        <span className="launch-btn-icon">
          <Spinner size={34} />
        </span>
        <span className="launch-btn-label">ЗАПУСК</span>
        <span className="launch-btn-label launch-btn-label--dots">•••</span>
      </>
    );
  } else {
    buttonInner = (
      <>
        <span className="launch-btn-icon">
          <Play size={34} fill="currentColor" strokeWidth={1.5} />
        </span>
        <span className="launch-btn-label">ЗАПУСТИТЬ</span>
        <span className="launch-btn-label launch-btn-label--small">ИГРУ</span>
      </>
    );
  }

  return (
    <section className={`launch-view ${consoleOpen ? 'launch-view--console' : ''}`}>
      <div className="launch-head">
        <div className="eyebrow">
          {running ? 'ИГРА ЗАПУЩЕНА' : launching ? 'ПОДГОТОВКА К ЗАПУСКУ' : !instance ? 'ПЕРВЫЙ ШАГ' : 'ВЫБРАННАЯ ВЕРСИЯ'}
        </div>
        <h1 className="launch-title" title={instance?.name}>
          {running ? runningInstance?.name || instance?.name || 'Minecraft' : instance ? instance.name : 'Начните играть'}
        </h1>
        {instance && !running ? (
          <div className="chips">
            <span className="chip">
              <span className="chip-dot" /> Minecraft {instance.mcVersion}
            </span>
            <span className="chip">
              <LoaderBadge type={instance.loader?.type} size={18} />
              {instance.loader ? `${loaderName(instance.loader.type)} ${instance.loader.version}` : 'Ванилла'}
            </span>
            {!account && (
              <button type="button" className="chip chip--warn chip-btn" onClick={onOpenAccount}>
                <UserRound size={13} /> Аккаунт не выбран
              </button>
            )}
          </div>
        ) : running ? (
          <div className="chips">
            <span className="chip chip--live">
              <span className="live-dot" /> Процесс запущен
            </span>
            {runningInstance && (
              <span className="chip">
                <span className="chip-dot" /> Minecraft {runningInstance.mcVersion}
              </span>
            )}
          </div>
        ) : (
          <p className="launch-sub">
            {!instance
              ? 'Создайте версию Minecraft — ванильную или с Fabric, Quilt, Forge, NeoForge — и нажмите большую кнопку.'
              : null}
          </p>
        )}
      </div>

      <div className="launch-stage">
        <div className="launch-orb launch-orb--1" />
        <div className="launch-orb launch-orb--2" />
        <div className={`launch-rings ${running ? 'launch-rings--running' : ''} ${launching ? 'launch-rings--busy' : ''}`}>
          <div className="launch-ring launch-ring--outer" />
          <div className="launch-ring launch-ring--inner" />
        </div>
        <button
          type="button"
          className={`launch-btn ${running ? 'launch-btn--running' : ''} ${launching ? 'launch-btn--launching' : ''} ${
            !instance && !running ? 'launch-btn--empty' : ''
          }`}
          onClick={handleClick}
          disabled={launching || stopping}
          title={
            running
              ? 'Остановить игру'
              : !instance
              ? 'Создать версию'
              : !account
              ? 'Добавить аккаунт'
              : 'Запустить игру'
          }
        >
          {buttonInner}
        </button>
      </div>

      <div className="launch-foot">
        {launching ? (
          <div className="launch-progress">
            <div className="launch-progress-top">
              <span className="launch-progress-title">
                {task.title || 'Запуск игры'}
                {pct !== null && <span className="launch-progress-pct">{Math.round(pct)}%</span>}
              </span>
              <span className="launch-progress-detail">{task.detail || 'Подготовка…'}</span>
            </div>
            <ProgressBar task={task} />
            <div className="launch-progress-meta">
              {task.bytesTotal > 0 ? (
                <span>
                  {formatBytes(task.bytesDone)} из {formatBytes(task.bytesTotal)}
                </span>
              ) : task.total > 0 ? (
                <span>
                  {task.current} из {task.total}
                </span>
              ) : (
                <span>Подождите немного…</span>
              )}
              <button type="button" className="link-btn" onClick={onToggleConsole}>
                {consoleOpen ? 'Скрыть консоль' : 'Показать консоль'}
              </button>
            </div>
          </div>
        ) : running ? (
          <div className="launch-running-card">
            <div className="launch-running-text">
              <CheckCircle2 size={17} />
              <span>
                Minecraft запущена{account ? ` за ${account.name}` : ''}. Можно играть — окно игры уже открыто.
              </span>
            </div>
            <span className="launch-running-hint">
              Нажмите кнопку, чтобы остановить игру
              <span className="launch-hints-sep">•</span>
              <button type="button" className="link-btn" onClick={onToggleConsole}>
                {consoleOpen ? 'Скрыть консоль' : 'Консоль'}
              </button>
            </span>
          </div>
        ) : instance ? (
          <div className="launch-hints">
            <button type="button" className="link-btn" onClick={onOpenFolder}>
              <FolderOpen size={14} /> Папка версии
            </button>
            <span className="launch-hints-sep">•</span>
            <button type="button" className="link-btn" onClick={onToggleConsole}>
              {consoleOpen ? 'Скрыть консоль' : 'Консоль'}
            </button>
            <span className="launch-hints-sep">•</span>
            <span className="launch-hints-account">
              {account ? (
                <>
                  Играть будет <b>{account.name}</b> ({account.type === 'microsoft' ? 'лицензия' : 'пиратский'})
                </>
              ) : (
                'Аккаунт не выбран'
              )}
            </span>
          </div>
        ) : (
          <div className="launch-hints">
            <span className="launch-hints-account">Нажмите на кнопку выше, чтобы создать первую версию</span>
          </div>
        )}

        {launchError && !launching && (
          <div className="launch-error" role="alert">
            <div className="launch-error-head">
              <AlertTriangle size={17} />
              <span>Не удалось запустить игру</span>
              <div className="spacer" />
              <button type="button" className="icon-btn" onClick={onDismissError} title="Скрыть">
                <X size={15} />
              </button>
            </div>
            <pre className="launch-error-text">{launchError}</pre>
            <div className="launch-error-actions">
              {instance && account && !running && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={onLaunch}>
                  Попробовать снова
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={onToggleConsole}>
                {consoleOpen ? 'Скрыть консоль' : 'Открыть консоль'}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
