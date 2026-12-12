import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { formatWhen } from './format';

/**
 * Centered warning for an implementor when the cleanup threshold opens a new
 * cleaning task (or the BSI returns one for re-cleaning). It stays until the
 * implementor opens the task or acknowledges
 * it (no click-outside or Escape close), and it shows once per task.
 */
export default function WasteAlertModal({ task, more = 0, onView, onAcknowledge, busy = false }) {
  useEffect(() => {
    if (!task) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [task]);

  if (!task) return null;

  const place = task.location || 'the monitored area';
  const camera = task.camera_name || task.camera_code;

  return createPortal(
    <div className="ra-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="ra-title" aria-describedby="ra-desc">
      <div className="ra-modal">
        <div className="ra-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            <path d="M12 9v4M12 17h.01" />
          </svg>
        </div>
        <p className="ra-kicker">Waste Accumulation Warning</p>
        <h2 id="ra-title" className="ra-title">WARNING: WASTE ACCUMULATION DETECTED!</h2>
        <p id="ra-desc" className="ra-bisaya">
          Daghan na og basura sa monitored area. Kinahanglan na kini limpyohan.
        </p>

        <dl className="ra-facts">
          <div>
            <dt>Location</dt>
            <dd>{place}</dd>
          </div>
          <div>
            <dt>Camera</dt>
            <dd>{camera}</dd>
          </div>
          <div>
            <dt>{task.realerted_at ? 'Latest alert' : 'Alert time'}</dt>
            <dd>
              {formatWhen(task.realerted_at || task.triggered_at)}
              {task.realerted_at ? <span className="ra-muted"> (still not collected · first alert {formatWhen(task.triggered_at)})</span> : null}
            </dd>
          </div>
          <div>
            <dt>Waste detected</dt>
            <dd>
              {task.waste_count} items
              {task.cleanup_limit ? <span className="ra-muted"> (cleanup limit {task.cleanup_limit})</span> : null}
            </dd>
          </div>
        </dl>

        {task.return_note ? (
          <p className="ra-instruction">
            Returned for re-cleaning by the BSI: “{task.return_note}”
          </p>
        ) : null}
        <p className="ra-instruction">
          Please proceed to the affected area, collect the waste, then press Report Collected with a photo.
        </p>

        <div className="ra-actions">
          <button type="button" className="ra-btn-primary" onClick={onView} disabled={busy} autoFocus>
            View Cleaning Task
          </button>
          <button type="button" className="ra-btn-secondary" onClick={onAcknowledge} disabled={busy}>
            Okay, I understand
          </button>
        </div>
        {more > 0 ? (
          <p className="ra-more">
            {more} more waste accumulation {more === 1 ? 'alert is' : 'alerts are'} waiting.
          </p>
        ) : null}
        <p className="ra-task-id">Cleaning task #{task.id}</p>
      </div>
    </div>,
    document.body,
  );
}
