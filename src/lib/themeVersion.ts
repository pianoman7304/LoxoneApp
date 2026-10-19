import { useEffect, useState } from 'react';
import { useApp } from '../app/appStore';

/** Changes when the in-app theme (data-theme) or the OS colour scheme changes: canvases re-read their CSS colours (F23, R2-15). */
export function useThemeVersion(): number {
  const theme = useApp((s) => s.settings.theme);
  const [n, setN] = useState(0);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const h = () => setN((x) => x + 1);
    mq.addEventListener('change', h);
    const mo = new MutationObserver(h);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mq.removeEventListener('change', h); mo.disconnect(); };
  }, []);
  return n * 10 + (theme === 'system' ? 0 : theme === 'dark' ? 1 : 2);
}
