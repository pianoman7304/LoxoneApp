import { useEffect, useRef } from 'react';
import { useConfirmPrompt } from '../app/confirm';

/**
 * Backdrop taps are ignored for `ms` after a sheet opens (P1-9, R3-07): the second tap of a double tap on a button lands on the
 * backdrop that just appeared and must not dismiss the sheet. Returns a handler for the backdrop's onClick.
 */
export function useBackdropGuard(onBackdrop: () => void, ms = 400, openKey: unknown = null): () => void {
  const openedAt = useRef(0);
  useEffect(() => { openedAt.current = performance.now(); }, [openKey]);
  return () => { if (performance.now() - openedAt.current >= ms) onBackdrop(); };
}

export function Confirm({ title, body, confirmLabel, danger, onConfirm, onCancel }: { title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; onConfirm(): void; onCancel(): void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const backdrop = useBackdropGuard(onCancel);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && onCancel(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onCancel]);
  return (
    <div className="confirm-back" onClick={backdrop} role="presentation" data-testid="confirm-back">
      <div className="confirm" role="alertdialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <div className="note">{body}</div>
        <div className="btn-row">
          <button className="btn" onClick={onCancel} data-testid="confirm-no">Cancel</button>
          <button ref={ref} className={`btn ${danger ? 'danger' : 'primary'} confirm-big`} onClick={onConfirm} data-testid="confirm-yes">{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/** Mounted once in the Shell: shows the sheet for `askConfirm`. */
export function ConfirmHost() {
  const prompt = useConfirmPrompt((s) => s.prompt);
  if (!prompt) return null;
  return <Confirm key={prompt.title} title={prompt.title} body={prompt.body} confirmLabel={prompt.confirmLabel} danger={prompt.danger} onCancel={() => prompt.resolve(false)} onConfirm={() => prompt.resolve(true)} />;
}
