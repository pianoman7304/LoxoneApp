import { useEffect, useState } from 'react';
import { connection } from '../app/connection';
import { useApp } from '../app/appStore';

interface Entry { ts: number; what: string; trigger?: string; impacts?: string[]; triggerType?: string }

export function HistoryTimeline({ uuid }: { uuid: string }) {
  const [items, setItems] = useState<Entry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const phase = useApp((s) => s.conn.phase);
  useEffect(() => {
    const s = connection.currentSession;
    if (!s || phase !== 'connected') return;
    let off = false;
    s.getHistory(uuid).then((r) => { if (!off) setItems(r as Entry[]); }).catch((e) => { if (!off) setErr((e as Error).message); });
    return () => { off = true; };
  }, [uuid, phase]);
  return (
    <div className="panel" data-testid="history">
      <h3>Why did this happen?</h3>
      {err ? <p className="note">History unavailable ({err}).</p> : items === null ? <div className="skeleton" style={{ height: 80 }} /> : items.length === 0 ? <p className="note">No recent events.</p> : (
        <ol className="timeline">
          {[...items].sort((a, b) => b.ts - a.ts).slice(0, 12).map((e, i) => (
            <li key={i}>
              <div className="what">{e.what}</div>
              <div className="why">{[e.trigger, new Date(e.ts * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}</div>
              {e.impacts && e.impacts.length > 0 && <div className="why">{e.impacts.join(', ')}</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
