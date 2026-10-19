import { useEffect, useRef, useState } from 'react';
import { useVisuPrompt } from '../app/visu';

/** Bottom sheet that asks for the visualization password of a secured control. Memory only. */
export function VisuPasswordSheet() {
  const prompt = useVisuPrompt((s) => s.prompt);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (prompt) { setPw(''); setError(null); setBusy(false); setTimeout(() => input.current?.focus(), 30); } }, [prompt]);
  useEffect(() => {
    if (!prompt) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && prompt.resolve(null);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prompt]);
  if (!prompt) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true); setError(null);
    let ok: boolean;
    try { ok = await prompt.verify(pw); } catch { setError('Could not check the password. Try again.'); setBusy(false); return; }
    if (!ok) { setError('Incorrect password.'); setBusy(false); setPw(''); input.current?.focus(); return; }
    prompt.resolve(pw);
  };

  return (
    <div className="confirm-back" role="presentation" onClick={() => prompt.resolve(null)}>
      <form className="confirm" role="dialog" aria-modal="true" aria-label="Visualization password" onClick={(e) => e.stopPropagation()} onSubmit={submit} data-testid="visu-sheet">
        <h3>Password required</h3>
        <p className="note">“{prompt.controlName}” is protected. Enter the visualization password. It is kept in memory for 5 minutes and never saved.</p>
        <div className="field">
          <label htmlFor="visu-pw">Visualization password</label>
          <input id="visu-pw" ref={input} className="input" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="visu-input" />
        </div>
        {error && <p className="error-text" role="alert" data-testid="visu-error">{error}</p>}
        <div className="btn-row">
          <button type="button" className="btn" onClick={() => prompt.resolve(null)}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !pw} data-testid="visu-submit">{busy ? 'Checking…' : 'Continue'}</button>
        </div>
      </form>
    </div>
  );
}
