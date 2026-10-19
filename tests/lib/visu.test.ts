import { describe, expect, it } from 'vitest';
import { VisuAttemptGuard, VisuPasswordCache, askVisuPassword, clearVisuOnBackground, useVisuPrompt, visuCache, visuScope } from '../../src/app/visu';

describe('visualization password cache (P0-4)', () => {
  it('is keyed by host + user: another account never sees it', () => {
    const c = new VisuPasswordCache();
    c.set(visuScope('10.0.0.5', 'oli'), 'pw');
    expect(c.get(visuScope('10.0.0.5', 'oli'))).toBe('pw');
    expect(c.get(visuScope('10.0.0.5', 'guest'))).toBeNull();
    expect(c.get(visuScope('10.0.0.5', 'oli'))).toBeNull(); // the mismatch cleared it
  });
  it('expires after 5 minutes', () => {
    let t = 0;
    const c = new VisuPasswordCache(5 * 60_000, () => t);
    c.set('s', 'pw');
    t = 299_000; expect(c.get('s')).toBe('pw');
    t = 301_000; expect(c.get('s')).toBeNull();
  });
  it('is wiped when the page is hidden or leaves', () => {
    const doc = new EventTarget() as unknown as Document & { visibilityState: string };
    const win = new EventTarget() as unknown as Window;
    (doc as { visibilityState: string }).visibilityState = 'visible';
    const off = clearVisuOnBackground(doc, win);
    visuCache.set('s', 'pw');
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(visuCache.get('s')).toBe('pw'); // still visible
    (doc as { visibilityState: string }).visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(visuCache.get('s')).toBeNull();
    visuCache.set('s', 'pw');
    win.dispatchEvent(new Event('pagehide'));
    expect(visuCache.get('s')).toBeNull();
    off();
  });
});

describe('attempt guard: 3 tries, then a 30 s cooldown (P0-4)', () => {
  it('counts per scope and cools down', () => {
    let t = 0;
    const g = new VisuAttemptGuard(3, 30_000, () => t);
    expect(g.triesLeft('a')).toBe(3);
    g.fail('a'); g.fail('a');
    expect(g.triesLeft('a')).toBe(1);
    expect(g.blockedForSec('a')).toBe(0);
    g.fail('a');
    expect(g.blockedForSec('a')).toBe(30);
    expect(g.triesLeft('b')).toBe(3); // another account is not affected
    t = 12_000; expect(g.blockedForSec('a')).toBe(18);
    t = 30_000; expect(g.blockedForSec('a')).toBe(0);
    expect(g.triesLeft('a')).toBe(3);
  });
  it('a correct password resets the counter', () => {
    const g = new VisuAttemptGuard();
    g.fail('a'); g.fail('a'); g.reset('a');
    expect(g.triesLeft('a')).toBe(3);
  });
});

describe('only one prompt at a time', () => {
  it('opening a second prompt cancels the first instead of orphaning it', async () => {
    const first = askVisuPassword('Tor', 's', async () => true);
    const second = askVisuPassword('Alarm', 's', async () => true);
    expect(await first).toBeNull();
    expect(useVisuPrompt.getState().prompt?.controlName).toBe('Alarm');
    useVisuPrompt.getState().prompt!.resolve('pw');
    expect(await second).toBe('pw');
    expect(useVisuPrompt.getState().prompt).toBeNull();
  });
});
