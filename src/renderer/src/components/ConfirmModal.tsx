import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Modal, Spinner } from './ui';

export function ConfirmModal({
  title,
  message,
  confirmLabel = 'Удалить',
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      icon={<AlertTriangle size={19} />}
      onClose={busy ? () => {} : onClose}
      width={440}
      closable={!busy}
    >
      <div className="confirm-body">
        <div className="confirm-text">{message}</div>
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={confirm} disabled={busy}>
            {busy && <Spinner size={15} />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
