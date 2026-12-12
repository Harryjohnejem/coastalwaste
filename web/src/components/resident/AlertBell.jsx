import { useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTED, formatWhen, OPEN, VERIFIED } from './format';

const isToday = (iso) => {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
};

/** One line per cleaning task that needs the implementor's attention, newest first. */
function alertsOf(tasks) {
  const rows = [];
  for (const t of tasks) {
    if (t.status === OPEN) {
      rows.push({
        task: t,
        tone: 'is-open',
        title: t.return_note ? 'Returned for re-cleaning' : 'Area needs collection',
        text: t.return_note ? `BSI: “${t.return_note}”` : `${t.waste_count} items · ${t.camera_code}`,
        at: t.returned_at || t.realerted_at || t.triggered_at,
      });
    } else if (t.status === COLLECTED) {
      rows.push({ task: t, tone: 'is-collected', title: 'Awaiting BSI check', text: `Collected · ${t.camera_code}`, at: t.submitted_at });
    } else if (t.status === VERIFIED && isToday(t.verified_at)) {
      rows.push({ task: t, tone: 'is-verified', title: 'Cleaning Verified', text: `by ${t.verified_by || 'BSI'} · ${t.camera_code}`, at: t.verified_at });
    }
  }
  const rank = { 'is-open': 0, 'is-collected': 1, 'is-verified': 2 };
  return rows.sort((a, b) => rank[a.tone] - rank[b.tone] || new Date(b.at) - new Date(a.at)).slice(0, 8);
}

/** Bell in the top bar: a short list of alerts; each one opens the task. */
export default function AlertBell({ tasks = [], onOpen, onSeeAll }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const items = useMemo(() => alertsOf(tasks), [tasks]);
  const toDo = tasks.filter((t) => t.status === OPEN).length;

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="rd-bell-wrap" ref={box}>
      <button
        type="button"
        className={`rd-bell${toDo ? ' has-alerts' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={toDo ? `${toDo} cleaning tasks to do` : 'Alerts'}
        title="Alerts"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 01-3.46 0" />
        </svg>
        {toDo ? <span className="rd-bell-count">{toDo}</span> : null}
      </button>

      {open ? (
        <div className="rd-bell-pop" role="menu">
          <div className="rd-bell-head">
            <b>Alerts</b>
            <span>{toDo ? `${toDo} to collect` : 'Nothing to collect'}</span>
          </div>
          {items.length === 0 ? (
            <p className="rd-bell-empty">No alerts right now. You will see a warning here when an area reaches the cleanup limit.</p>
          ) : (
            <ul>
              {items.map((row) => (
                <li key={`${row.task.id}-${row.tone}`}>
                  <button type="button" role="menuitem" className={`rd-bell-item ${row.tone}`} onClick={() => { setOpen(false); onOpen?.(row.task); }}>
                    <i aria-hidden="true" />
                    <span className="rd-bell-main">
                      <b>{row.title} · #{row.task.id}</b>
                      <span>{row.task.location || 'Paco Beach'} · {row.text}</span>
                    </span>
                    <time>{formatWhen(row.at)}</time>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="rd-bell-all" onClick={() => { setOpen(false); onSeeAll?.(); }}>
            See all cleaning tasks
          </button>
        </div>
      ) : null}
    </div>
  );
}
