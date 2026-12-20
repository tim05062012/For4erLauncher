import React, { useEffect, useRef, useState } from 'react';
import { Check, CircleCheck, Copy, LogIn, ShieldCheck, UserRound } from 'lucide-react';
import type { AuthState } from '../types';
import { errMessage } from '../api';
import { Modal, Notice, Spinner } from './ui';

interface Props {
  auth: AuthState;
  onClose: () => void;
  onAddOffline: (name: string) => Promise<void>;
  onStartMicrosoft: () => Promise<void>;
  onCancelMicrosoft: () => void;
  onOpenExternal: (url: string) => void;
  onCopy: (text: string) => void;
}

function MicrosoftLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect x="1" y="1" width="8.5" height="8.5" fill="#f25022" />
      <rect x="10.5" y="1" width="8.5" height="8.5" fill="#7fba00" />
      <rect x="1" y="10.5" width="8.5" height="8.5" fill="#00a4ef" />
      <rect x="10.5" y="10.5" width="8.5" height="8.5" fill="#ffb900" />
    </svg>
  );
}

export function AccountModal({
  auth,
  onClose,
  onAddOffline,
  onStartMicrosoft,
  onCancelMicrosoft,
  onOpenExternal,
  onCopy,
}: Props) {
  const [tab, setTab] = useState<'offline' | 'microsoft'>('offline');
  const [name, setName] = useState('');
  const [busyOffline, setBusyOffline] = useState(false);
  const [offlineError, setOfflineError] = useState('');
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState('');
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const authBusy = auth.phase === 'code' || auth.phase === 'exchanging';
  const closable = true;

  const submitOffline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyOffline) return;
    const value = name.trim();
    if (!value) {
      setOfflineError('Введите ник');
      return;
    }
    setOfflineError('');
    setBusyOffline(true);
    try {
      await onAddOffline(value);
    } catch (err) {
      setOfflineError(errMessage(err));
    } finally {
      setBusyOffline(false);
    }
  };

  const startMicrosoft = async () => {
    if (starting || authBusy) return;
    setStartError('');
    setStarting(true);
    try {
      await onStartMicrosoft();
    } catch (err) {
      setStartError(errMessage(err));
    } finally {
      setStarting(false);
    }
  };

  const copyCode = () => {
    if (!auth.userCode) return;
    onCopy(auth.userCode);
    setCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Modal
      title="Добавить аккаунт"
      subtitle="Пиратский ник или вход через Microsoft"
      icon={<UserRound size={19} />}
      onClose={onClose}
      width={520}
      closable={closable}
    >
      <div className="segmented" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'offline'}
          className={`segmented-btn ${tab === 'offline' ? 'is-active' : ''}`}
          disabled={authBusy}
          onClick={() => setTab('offline')}
        >
          <UserRound size={15} /> Пиратский
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'microsoft'}
          className={`segmented-btn ${tab === 'microsoft' ? 'is-active' : ''}`}
          disabled={authBusy}
          onClick={() => setTab('microsoft')}
        >
          <MicrosoftLogo size={13} /> Microsoft (лицензия)
        </button>
      </div>

      {tab === 'offline' && (
        <form className="form-stack" onSubmit={submitOffline}>
          <div>
            <label className="field-label" htmlFor="offline-nick">
              Ник в игре
            </label>
            <input
              id="offline-nick"
              className="input input-lg"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              maxLength={16}
              placeholder="Например, Steve"
              value={name}
              disabled={busyOffline}
              onChange={(e) => {
                setName(e.target.value);
                if (offlineError) setOfflineError('');
              }}
            />
          </div>
          <div className="field-hint">
            От 3 до 16 символов: латинские буквы, цифры и «_». Такой аккаунт работает в одиночной игре и на серверах без
            проверки лицензии.
          </div>
          {offlineError && <Notice kind="error">{offlineError}</Notice>}
          <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busyOffline}>
            {busyOffline ? <Spinner size={18} /> : <UserRound size={18} />}
            {busyOffline ? 'Добавляем…' : 'Добавить аккаунт'}
          </button>
        </form>
      )}

      {tab === 'microsoft' && (
        <div className="form-stack">
          {auth.phase === 'success' ? (
            <div className="auth-success">
              <div className="auth-success-icon">
                <CircleCheck size={38} />
              </div>
              <div className="auth-success-title">Аккаунт добавлен!</div>
              <div className="auth-success-name">{auth.account?.name || 'Minecraft'}</div>
              <p className="auth-success-text">Теперь вы можете запускать игру с лицензионного аккаунта.</p>
              <button type="button" className="btn btn-primary btn-lg btn-block" onClick={onClose}>
                Продолжить
              </button>
            </div>
          ) : authBusy ? (
            auth.phase === 'code' ? (
              <div className="auth-code-box">
                <div className="auth-code-steps">
                  <div className="auth-step">
                    <span className="auth-step-num">1</span>
                    <span>
                      Откройте{' '}
                      <button
                        type="button"
                        className="link-btn link-btn--inline"
                        onClick={() => onOpenExternal(auth.verificationUri || 'https://www.microsoft.com/link')}
                      >
                        microsoft.com/link
                      </button>{' '}
                      в браузере
                    </span>
                  </div>
                  <div className="auth-step">
                    <span className="auth-step-num">2</span>
                    <span>Введите этот код и войдите в аккаунт Microsoft</span>
                  </div>
                </div>
                <div className="auth-code-row">
                  <div className="auth-code" aria-label="Код подтверждения">
                    {auth.userCode}
                  </div>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={copyCode} title="Скопировать код">
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                    {copied ? 'Скопировано' : 'Копировать'}
                  </button>
                </div>
                <div className="auth-waiting">
                  <Spinner size={16} />
                  <span>Ожидаем подтверждение входа… Код действует примерно 15 минут.</span>
                </div>
                <div className="auth-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onOpenExternal(auth.verificationUri || 'https://www.microsoft.com/link')}
                  >
                    <LogIn size={16} /> Открыть страницу входа
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={onCancelMicrosoft}>
                    Отмена
                  </button>
                </div>
              </div>
            ) : (
              <div className="auth-waiting auth-waiting--center">
                <Spinner size={26} />
                <div>
                  <div className="auth-waiting-title">Выполняем вход…</div>
                  <div className="auth-waiting-text">Получаем данные аккаунта Minecraft</div>
                </div>
              </div>
            )
          ) : (
            <>
              <div className="auth-info-card">
                <div className="auth-info-icon">
                  <ShieldCheck size={20} />
                </div>
                <div>
                  <div className="auth-info-title">Официальный вход Microsoft</div>
                  <p className="auth-info-text">
                    Понадобится аккаунт Microsoft с приобретённой Minecraft: Java Edition. Пароль вводится только на сайте
                    Microsoft — лаунчер его не видит.
                  </p>
                </div>
              </div>
              {(auth.phase === 'error' || startError) && (
                <Notice kind="error">{auth.phase === 'error' ? auth.error : startError}</Notice>
              )}
              <button
                type="button"
                className="btn btn-primary btn-lg btn-block btn-ms"
                onClick={startMicrosoft}
                disabled={starting}
              >
                {starting ? <Spinner size={18} /> : <MicrosoftLogo size={16} />}
                {starting ? 'Подключаемся к Microsoft…' : auth.phase === 'error' ? 'Попробовать снова' : 'Войти через Microsoft'}
              </button>
              <div className="field-hint field-hint--center">
                Откроется страница Microsoft с одноразовым кодом — его нужно ввести на сайте.
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
