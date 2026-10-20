import { useEffect, useRef, useState } from 'react';
import { VisuCooldownError, useVisuPrompt, visuGuard } from '../app/visu';
import { useBackdropGuard } from './Confirm';

/** Bottom sheet that asks for the visualization password of a secured control. Memory only. */
export function VisuPasswordSheet() {
  const prompt = useVisuPrompt((s) => s.prompt);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const backdrop = useBackdropGuard(() => prompt?.resolve(null), 400, prompt);

  useEffect(() => { if (prompt) { setPw(''); setError(null); setBusy(false); setWait(visuGuard.blockedForSec(prompt.scope)); setTimeout(() => input.current?.focus(), 30); } }, [prompt]);
  // cooldown after three wrong passwords: count down, then allow again
  useEffect(() => {
    if (!prompt || wait <= 0) return;
    const t = setInterval(() => setWait(visuGuard.blockedForSec(prompt.scope)), 500);
    return () => clearInterval(t);
  }, [prompt, wait > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!prompt) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && prompt.resolve(null);
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [prompt]);
  if (!prompt) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || busy || wait > 0) return;
    setBusy(true); setError(null);
    let ok: boolean;
    try { ok = await prompt.verify(pw); } catch (err) {
      setBusy(false);
      if (err instanceof VisuCooldownError) { setWait(err.seconds); setPw(''); return; }
      setError(err instanceof Error && err.message ? err.message : 'Could not check the password. Try again.');
      return;
    }
    if (!ok) {
      setBusy(false); setPw('');
      const w = visuGuard.blockedForSec(prompt.scope);
      setWait(w);
      setError(w > 0 ? null : `Incorrect password. ${visuGuard.triesLeft(prompt.scope)} ${visuGuard.triesLeft(prompt.scope) === 1 ? 'try' : 'tries'} left.`);
      input.current?.focus();
      return;
    }
    prompt.resolve(pw);
  };

  return (
    <div className="confirm-back" role="presentation" onClick={backdrop} data-testid="visu-back">
      <form className="confirm" role="dialog" aria-modal="true" aria-label="Visualization password" onClick={(e) => e.stopPropagation()} onSubmit={submit} data-testid="visu-sheet">
        <h3>Password required</h3>
        <p className="note">“{prompt.controlName}” is protected. Enter the visualization password. It is kept in memory for 5 minutes and never saved.</p>
        <div className="field">
          <label htmlFor="visu-pw">Visualization password</label>
          <input id="visu-pw" ref={input} className="input" type="password" autoComplete="off" autoCapitalize="none" autoCorrect="off" value={pw} onChange={(e) => setPw(e.target.value)} data-testid="visu-input" />
        </div>
        {wait > 0 && <p className="error-text" role="alert" data-testid="visu-cooldown">Too many wrong passwords. Try again in {wait} s.</p>}
        {error && <p className="error-text" role="alert" data-testid="visu-error">{error}</p>}
        <div className="btn-row">
          <button type="button" className="btn" onClick={() => prompt.resolve(null)}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !pw || wait > 0} data-testid="visu-submit">{busy ? 'Checking…' : 'Continue'}</button>
        </div>
      </form>
    </div>
  );
}
