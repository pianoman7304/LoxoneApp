import { useEffect, useRef } from 'react';

export function Confirm({ title, body, confirmLabel, danger, onConfirm, onCancel }: { title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; onConfirm(): void; onCancel(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && onCancel(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onCancel]);
  return (
    <div className="confirm-back" onClick={onCancel} role="presentation">
      <div className="confirm" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="note">{body}</div>
        <div className="btn-row">
          <button className="btn" onClick={onCancel}>Cancel</button>
          <button ref={ref} className={`btn ${danger ? 'danger' : 'primary'}`} onClick={onConfirm} data-testid="confirm-yes">{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
