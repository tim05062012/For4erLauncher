import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { call, errMessage, on } from './api';
import type {
  AccountPublic,
  AppInfo,
  AuthEvent,
  AuthState,
  GameState,
  InstanceMeta,
  MigrationInfo,
  PathsInfo,
  Settings,
  Snapshot,
  TaskEvent,
  TaskState,
  Toast,
  UpdateState,
} from './types';
import { TitleBar, LogoMark } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { LaunchView } from './components/LaunchView';
import { ModsPanel } from './components/ModsPanel';
import { AccountModal } from './components/AccountModal';
import { CreateVersionModal } from './components/CreateVersionModal';
import { SettingsModal } from './components/SettingsModal';
import { ConfirmModal } from './components/ConfirmModal';
import { ConsolePanel } from './components/ConsolePanel';
import { Toasts } from './components/Toasts';
import { UpdateBanner } from './components/UpdateBanner';
import { Spinner } from './components/ui';
import { applyTheme, themeFromSettings, type ThemeColors } from './theme';

const EMPTY_TASK: TaskState = {
  taskId: null,
  channel: '',
  active: false,
  title: '',
  detail: '',
  bytesDone: 0,
  bytesTotal: 0,
  current: 0,
  total: 0,
};

const DEFAULT_SETTINGS: Settings = {
  memoryMb: 4096,
  javaPath: '',
  curseforgeApiKey: '',
  msaClientId: '',
  showConsole: false,
  autoUpdate: true,
  minecraftDir: '',
  themeAccent: '',
  themeAccent2: '',
  themeBg: '',
};

type ModalState =
  | { type: 'account' }
  | { type: 'create' }
  | { type: 'settings' }
  | { type: 'confirm-delete-instance'; instance: InstanceMeta }
  | { type: 'confirm-delete-account'; account: AccountPublic }
  | null;

export default function App() {
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState('');
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [accounts, setAccounts] = useState<AccountPublic[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [instances, setInstances] = useState<InstanceMeta[]>([]);
  const [selectedInstanceId, setSelectedInstanceId] = useState<string | null>(null);
  const [game, setGame] = useState<GameState>({ running: false, instanceId: null, pid: null });
  const [task, setTask] = useState<TaskState>(EMPTY_TASK);
  const [logs, setLogs] = useState<string[]>([]);
  const [modal, setModal] = useState<ModalState>(null);
  const [view, setView] = useState<'launch' | 'mods'>('launch');
  const [auth, setAuth] = useState<AuthState>({ phase: 'idle' });
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState<string | null>(null);
  const [instancesTick, setInstancesTick] = useState(0);
  const [pathsInfo, setPathsInfo] = useState<PathsInfo | null>(null);
  const [themePreview, setThemePreview] = useState<ThemeColors | null>(null);

  // кастомизация цветов: применяем сохранённую тему или предпросмотр из настроек
  useEffect(() => {
    applyTheme(themePreview || themeFromSettings(settings));
  }, [themePreview, settings.themeAccent, settings.themeAccent2, settings.themeBg]);

  const taskIdRef = useRef<string | null>(null);
  const toastSeq = useRef(0);
  const avatarTried = useRef<Set<string>>(new Set());
  const MAX_LOGS = 600;
  const logBufRef = useRef<string[]>([]);
  const logTimerRef = useRef<number | null>(null);
  const pushLogLine = useCallback((line: string) => {
    logBufRef.current.push(line);
    if (logBufRef.current.length > MAX_LOGS) logBufRef.current = logBufRef.current.slice(-MAX_LOGS);
    if (logTimerRef.current == null) {
      logTimerRef.current = window.setTimeout(() => {
        logTimerRef.current = null;
        const batch = logBufRef.current;
        logBufRef.current = [];
        if (batch.length) setLogs((prev) => [...prev, ...batch].slice(-MAX_LOGS));
      }, 100);
    }
  }, []);
  const clearLogs = useCallback(() => {
    logBufRef.current = [];
    setLogs([]);
  }, []);

  const pushToast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = ++toastSeq.current;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, kind === 'error' ? 6500 : 3800);
  }, []);

  const dismissToast = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id));

  const applySnapshot = useCallback((snap: Snapshot, list?: InstanceMeta[]) => {
    if (!snap) return;
    if (snap.settings) setSettings({ ...DEFAULT_SETTINGS, ...snap.settings });
    if (Array.isArray(snap.accounts)) setAccounts(snap.accounts);
    setSelectedAccountId(snap.selectedAccountId ?? null);
    if (snap.game) setGame(snap.game);
    if (snap.paths) setPathsInfo(snap.paths);
    if (list) setInstances(list);
    if (snap.selectedInstanceId) setSelectedInstanceId(snap.selectedInstanceId);
  }, []);

  // ------------------------------------------------------------- начальная загрузка
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [info, snap, instRes] = await Promise.all([
          call<AppInfo>('appInfo'),
          call<Snapshot>('getState'),
          call<{ instances: InstanceMeta[] }>('listInstances'),
        ]);
        if (!alive) return;
        setAppInfo(info);
        setInstances(instRes.instances || []);
        applySnapshot(snap, instRes.instances || []);
        setGame(snap.game || { running: false, instanceId: null, pid: null });
        setBooted(true);
        // состояние обновлений (проверка могла уже пройти до отрисовки окна)
        call<UpdateState | null>('getUpdateState')
          .then((u) => {
            if (alive && u) setUpdate(u);
          })
          .catch(() => {});
      } catch (e) {
        if (!alive) return;
        setBootError(errMessage(e));
        setBooted(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [applySnapshot]);

  // ------------------------------------------------------------- события main-процесса
  useEffect(() => {
    if (!booted || bootError) return;

    const offTask = on('task:event', (ev: TaskEvent) => {
      if (!ev || !ev.type) return;
      if (ev.type === 'log') {
        if (ev.line !== undefined) {
          pushLogLine(String(ev.line));
        }
        return;
      }
      if (ev.type === 'start') {
        taskIdRef.current = ev.taskId;
        setTask({
          taskId: ev.taskId,
          channel: ev.channel,
          active: true,
          title: ev.title || '',
          detail: '',
          bytesDone: 0,
          bytesTotal: 0,
          current: 0,
          total: 0,
        });
        if (ev.channel === 'launch') setLaunchError(null);
        return;
      }
      if (ev.taskId !== taskIdRef.current) return;
      if (ev.type === 'progress') {
        setTask((prev) =>
          prev.taskId === ev.taskId
            ? {
                ...prev,
                title: ev.title ?? prev.title,
                detail: ev.detail ?? prev.detail,
                bytesDone: ev.bytesDone ?? prev.bytesDone,
                bytesTotal: ev.bytesTotal ?? prev.bytesTotal,
                current: ev.current ?? prev.current,
                total: ev.total ?? prev.total,
              }
            : prev
        );
      } else if (ev.type === 'end') {
        setTask((prev) => (prev.taskId === ev.taskId ? { ...prev, active: false, ok: ev.ok, error: ev.error } : prev));
        if (ev.channel === 'launch' && ev.ok === false) {
          setLaunchError(ev.error || 'Не удалось запустить игру');
        }
      }
    });

    const offAuth = on('auth:event', (ev: AuthEvent) => {
      if (!ev || !ev.state) return;
      if (ev.state === 'waiting') return;
      if (ev.state === 'exchanging') {
        setAuth((prev) => (prev.phase === 'code' ? { ...prev, phase: 'exchanging' } : prev));
        return;
      }
      if (ev.state === 'success' && ev.account) {
        setAuth((prev) => ({ ...prev, phase: 'success', account: ev.account }));
        call<Snapshot>('getState')
          .then((snap) => applySnapshot(snap))
          .catch(() => {});
        return;
      }
      if (ev.state === 'error') {
        setAuth((prev) => ({ ...prev, phase: 'error', error: ev.message || 'Не удалось войти через Microsoft' }));
        return;
      }
      if (ev.state === 'cancelled') {
        setAuth((prev) => (prev.phase === 'success' ? prev : { phase: 'idle' }));
      }
    });

    const offGame = on('game:state', (state: GameState) => {
      if (state && typeof state.running === 'boolean') setGame(state);
    });
    const offWin = on('window:state', (s: { maximized?: boolean }) => setMaximized(Boolean(s && s.maximized)));
    const offUpdate = on('update:state', (u: UpdateState) => {
      if (u && u.status) setUpdate(u);
    });
    const offInstances = on('instances:changed', (payload: { instances?: InstanceMeta[] }) => {
      if (payload && Array.isArray(payload.instances)) {
        setInstances(payload.instances);
        setInstancesTick((t) => t + 1);
      }
    });

    return () => {
      offTask();
      offAuth();
      offGame();
      offWin();
      offUpdate();
      offInstances();
    };
  }, [booted, bootError, applySnapshot, pushLogLine]);

  // ------------------------------------------------------------- выбор версии по умолчанию
  useEffect(() => {
    if (!booted || bootError) return;
    if (instances.length === 0) return;
    if (!selectedInstanceId || !instances.some((i) => i.id === selectedInstanceId)) {
      const first = instances[0].id;
      setSelectedInstanceId(first);
      call('selectInstance', first).catch(() => {});
    }
  }, [booted, bootError, instances, selectedInstanceId]);

  // ------------------------------------------------------------- аватары Microsoft-аккаунтов
  useEffect(() => {
    for (const a of accounts) {
      if (a.type !== 'microsoft') continue;
      if (avatarTried.current.has(a.id)) continue;
      avatarTried.current.add(a.id);
      call<string | null>('getAvatar', a.id)
        .then((url) => {
          if (url) setAvatars((prev) => ({ ...prev, [a.id]: url }));
        })
        .catch(() => {});
    }
  }, [accounts]);

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId]
  );
  const selectedInstance = useMemo(
    () => instances.find((i) => i.id === selectedInstanceId) || null,
    [instances, selectedInstanceId]
  );

  // ------------------------------------------------------------- аккаунты
  const openAccountModal = () => {
    setAuth({ phase: 'idle' });
    setModal({ type: 'account' });
  };

  const closeAccountModal = () => {
    setModal((m) => (m && m.type === 'account' ? null : m));
    if (auth.phase === 'code' || auth.phase === 'exchanging') {
      call('cancelMicrosoftLogin').catch(() => {});
    }
    setAuth({ phase: 'idle' });
  };

  const selectAccount = async (id: string) => {
    try {
      const snap = await call<Snapshot>('selectAccount', id);
      applySnapshot(snap);
    } catch (e) {
      pushToast(errMessage(e), 'error');
    }
  };

  const addOffline = async (name: string) => {
    const snap = await call<Snapshot>('addOfflineAccount', name);
    applySnapshot(snap);
    setModal(null);
    setAuth({ phase: 'idle' });
    pushToast(`Аккаунт «${name}» добавлен`, 'ok');
  };

  const startMicrosoft = async () => {
    setAuth({ phase: 'idle' });
    const info = await call<{ userCode: string; verificationUri: string; expiresIn: number }>('startMicrosoftLogin');
    setAuth({
      phase: 'code',
      userCode: info.userCode,
      verificationUri: info.verificationUri,
      expiresIn: info.expiresIn,
    });
  };

  const cancelMicrosoft = () => {
    call('cancelMicrosoftLogin').catch(() => {});
    setAuth({ phase: 'idle' });
  };

  const confirmDeleteAccount = async (account: AccountPublic) => {
    try {
      const snap = await call<Snapshot>('removeAccount', account.id);
      applySnapshot(snap);
      setAvatars((prev) => {
        if (!(account.id in prev)) return prev;
        const next = { ...prev };
        delete next[account.id];
        return next;
      });
      avatarTried.current.delete(account.id);
      pushToast(`Аккаунт «${account.name}» удалён`, 'ok');
    } catch (e) {
      pushToast(errMessage(e), 'error');
    }
  };

  // ------------------------------------------------------------- версии
  const selectInstance = async (id: string) => {
    setSelectedInstanceId(id);
    try {
      const snap = await call<Snapshot>('selectInstance', id);
      if (snap && snap.selectedInstanceId) setSelectedInstanceId(snap.selectedInstanceId);
    } catch {
      /* не критично */
    }
  };

  const onInstanceCreated = (instance: InstanceMeta, snap: Snapshot) => {
    if (snap) applySnapshot(snap);
    setInstances((prev) => [instance, ...prev.filter((i) => i.id !== instance.id)]);
    setSelectedInstanceId(instance.id);
    setModal(null);
    pushToast(`Версия «${instance.name}» создана`, 'ok');
  };

  const confirmDeleteInstance = async (inst: InstanceMeta) => {
    try {
      const snap = await call<Snapshot>('deleteInstance', inst.id);
      const rest = instances.filter((i) => i.id !== inst.id);
      setInstances(rest);
      applySnapshot({ ...snap, selectedInstanceId: snap.selectedInstanceId || rest[0]?.id || null });
      pushToast(`Версия «${inst.name}» удалена`, 'ok');
    } catch (e) {
      pushToast(errMessage(e), 'error');
      throw e;
    }
  };

  // ------------------------------------------------------------- запуск игры
  const launch = async () => {
    if (task.active && task.channel === 'launch') return;
    if (!selectedInstance) {
      setModal({ type: 'create' });
      return;
    }
    if (!selectedAccount) {
      pushToast('Сначала добавьте аккаунт', 'info');
      openAccountModal();
      return;
    }
    if (game.running) return;
    setLaunchError(null);
    try {
      await call('launchGame', { instanceId: selectedInstance.id, accountId: selectedAccount.id });
    } catch (e) {
      setLaunchError(errMessage(e));
      pushToast('Не удалось запустить игру', 'error');
    }
  };

  const stopGame = async () => {
    try {
      await call('stopGame');
    } catch (e) {
      pushToast(errMessage(e), 'error');
    }
  };

  // ------------------------------------------------------------- настройки
  const saveSettings = async (patch: Partial<Settings> & { migrate?: boolean }) => {
    const res = await call<Snapshot & { migration?: MigrationInfo | null }>('updateSettings', patch);
    applySnapshot(res);
    setThemePreview(null);
    setModal(null);
    const mig = res.migration;
    if (mig && mig.warnings && mig.warnings.length) {
      pushToast(`Настройки сохранены, но не всё перенесено: ${mig.warnings[0]}`, 'info');
    } else if (mig && mig.movedCount) {
      pushToast('Папка Minecraft изменена, файлы и версии перенесены', 'ok');
    } else {
      pushToast('Настройки сохранены', 'ok');
    }
  };

  const toggleConsole = () => {
    call<Snapshot>('updateSettings', { showConsole: !settings.showConsole })
      .then((snap) => applySnapshot(snap))
      .catch((e) => pushToast(errMessage(e), 'error'));
  };

  // ------------------------------------------------------------- обновления
  const installUpdate = async () => {
    try {
      const res = await call<{ started?: boolean; manual?: boolean; url?: string }>('installUpdate');
      if (res && res.manual) {
        setUpdateDismissed(null);
        pushToast('Страница релиза открыта в браузере', 'info');
      }
    } catch (e) {
      pushToast(errMessage(e), 'error');
    }
  };

  const openUpdateRelease = () => {
    call('openUpdateRelease').catch((e) => pushToast(errMessage(e), 'error'));
  };

  const checkUpdatesNow = async (): Promise<UpdateState | null> => {
    const u = await call<UpdateState>('update:check');
    if (u) setUpdate(u);
    return u;
  };

  const dismissUpdate = () => {
    if (update && update.version) setUpdateDismissed(update.version);
  };

  // ------------------------------------------------------------- прочие действия
  const openExternal = (url: string) => {
    call('openExternal', url).catch((e) => pushToast(errMessage(e), 'error'));
  };
  const copyText = (text: string) => {
    call('copyText', text).catch(() => {});
  };
  const openInstanceFolder = (inst: InstanceMeta) => {
    call('openInstanceFolder', inst.id).catch((e) => pushToast(errMessage(e), 'error'));
  };
  const openDataFolder = () => {
    call('openDataFolder').catch((e) => pushToast(errMessage(e), 'error'));
  };

  // ------------------------------------------------------------- загрузка / ошибка старта
  if (!booted) {
    return (
      <div className="app app--splash">
        <div className="bg-layer" aria-hidden="true">
          <div className="bg-glow bg-glow--1" />
          <div className="bg-glow bg-glow--2" />
        </div>
        <div className="splash">
          <LogoMark size={64} />
          <div className="splash-title">FOR4ER</div>
          <div className="splash-sub">LAUNCHER</div>
          <Spinner size={22} className="splash-spinner" />
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="app app--splash">
        <div className="bg-layer" aria-hidden="true">
          <div className="bg-glow bg-glow--1" />
          <div className="bg-glow bg-glow--2" />
        </div>
        <div className="splash">
          <LogoMark size={54} />
          <div className="splash-error-title">Не удалось запустить лаунчер</div>
          <div className="splash-error-text">{bootError}</div>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Попробовать снова
          </button>
        </div>
      </div>
    );
  }

  const consoleOpen = settings.showConsole;

  return (
    <div className="app">
      <div className="bg-layer" aria-hidden="true">
        <div className="bg-glow bg-glow--1" />
        <div className="bg-glow bg-glow--2" />
        <div className="bg-glow bg-glow--3" />
        <div className="bg-grid" />
      </div>

      <TitleBar maximized={maximized} />

      <div className="layout">
        <Sidebar
          accounts={accounts}
          selectedAccount={selectedAccount}
          avatars={avatars}
          onSelectAccount={selectAccount}
          onAddAccount={openAccountModal}
          onRemoveAccount={(acc) => setModal({ type: 'confirm-delete-account', account: acc })}
          instances={instances}
          selectedInstanceId={selectedInstanceId}
          onSelectInstance={selectInstance}
          onCreate={() => setModal({ type: 'create' })}
          onDeleteInstance={(inst) => setModal({ type: 'confirm-delete-instance', instance: inst })}
          onOpenFolder={openInstanceFolder}
          onOpenMods={() => setView('mods')}
          onOpenSettings={() => setModal({ type: 'settings' })}
          onOpenDataFolder={openDataFolder}
          view={view}
          game={game}
          appVersion={appInfo?.version || '1.0.0'}
        />

        <main className={`main ${consoleOpen ? 'main--console-open' : ''} ${view === 'mods' ? 'main--mods' : ''}`}>
          <UpdateBanner
            update={update}
            dismissed={Boolean(update && update.version && updateDismissed === update.version)}
            onInstall={installUpdate}
            onDismiss={dismissUpdate}
            onOpenRelease={openUpdateRelease}
          />
          {view === 'launch' ? (
            <LaunchView
              instance={selectedInstance}
              account={selectedAccount}
              instances={instances}
              game={game}
              task={task}
              consoleOpen={consoleOpen}
              launchError={launchError}
              onLaunch={launch}
              onStop={stopGame}
              onOpenCreate={() => setModal({ type: 'create' })}
              onOpenAccount={openAccountModal}
              onOpenFolder={() => selectedInstance && openInstanceFolder(selectedInstance)}
              onToggleConsole={toggleConsole}
              onDismissError={() => setLaunchError(null)}
            />
          ) : (
            <ModsPanel
              instances={instances}
              settings={settings}
              initialInstanceId={selectedInstanceId}
              task={task}
              externalTick={instancesTick}
              onBack={() => setView('launch')}
              onCreate={() => setModal({ type: 'create' })}
              onOpenSettings={() => setModal({ type: 'settings' })}
              onOpenExternal={openExternal}
              onToast={pushToast}
            />
          )}

          <ConsolePanel open={consoleOpen} logs={logs} onClose={toggleConsole} onClear={clearLogs} />
        </main>
      </div>

      {modal?.type === 'account' && (
        <AccountModal
          auth={auth}
          onClose={closeAccountModal}
          onAddOffline={addOffline}
          onStartMicrosoft={startMicrosoft}
          onCancelMicrosoft={cancelMicrosoft}
          onOpenExternal={openExternal}
          onCopy={copyText}
        />
      )}

      {modal?.type === 'create' && (
        <CreateVersionModal task={task} logs={logs} onClose={() => setModal(null)} onCreated={onInstanceCreated} />
      )}

      {modal?.type === 'settings' && (
        <SettingsModal
          settings={settings}
          appInfo={appInfo}
          paths={pathsInfo}
          task={task}
          update={update}
          onClose={() => {
            setThemePreview(null);
            setModal(null);
          }}
          onThemePreview={(theme) => setThemePreview(theme)}
          onSave={saveSettings}
          onCheckUpdates={checkUpdatesNow}
          onInstallUpdate={installUpdate}
          onOpenRelease={openUpdateRelease}
          onOpenExternal={openExternal}
          onOpenFolder={openDataFolder}
        />
      )}

      {modal?.type === 'confirm-delete-instance' && (
        <ConfirmModal
          title="Удалить версию?"
          message={
            <>
              Версия <b>«{modal.instance.name}»</b> будет удалена вместе с файлами, сохранениями и модами в её папке. Это
              действие нельзя отменить.
            </>
          }
          confirmLabel="Удалить версию"
          onConfirm={() => confirmDeleteInstance(modal.instance)}
          onClose={() => setModal(null)}
        />
      )}

      {modal?.type === 'confirm-delete-account' && (
        <ConfirmModal
          title="Удалить аккаунт?"
          message={
            <>
              Аккаунт <b>«{modal.account.name}»</b> будет удалён из лаунчера.
              {modal.account.type === 'microsoft'
                ? ' Чтобы снова играть с него, потребуется повторный вход через Microsoft.'
                : ' Вы сможете снова добавить его в любой момент.'}
            </>
          }
          confirmLabel="Удалить аккаунт"
          onConfirm={() => confirmDeleteAccount(modal.account)}
          onClose={() => setModal(null)}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
