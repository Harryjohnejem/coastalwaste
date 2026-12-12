import { useEffect, useState } from 'react';
import Modal from '../common/Modal';
import PhotoPicker from './PhotoPicker';
import { submitCleaning } from '../../api/cleaningTasks';
import { preparePhoto } from '../../lib/photoCheck';
import { confirmThenRun } from '../../stores/useNoticeStore';
import { COLLECTED, formatWhen, OPEN, STATUS_LABEL, statusClass, VERIFIED } from './format';

/**
 * One cleaning task in one window: where to go (the whole camera frame when
 * the limit was reached) on the left, and the report itself on the right
 * (photo after collection + note + send). Opened from "N areas need
 * collection", the alert bell and the alert pop-up. Prev / Next pages
 * through the tasks it was given.
 */
export default function TaskQuickView({ open, tasks = [], initialId = null, onClose, onSubmitted, onShowInList }) {
  const [id, setId] = useState(initialId);
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setId(initialId ?? tasks[0]?.id ?? null);
    // Only when it opens or the chosen task changes, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialId]);
  useEffect(() => {
    setFile(null);
    setNote('');
  }, [id, open]);

  const index = Math.max(0, tasks.findIndex((t) => t.id === id));
  const task = tasks[index] || null;
  if (!task) return null;

  const go = (step) => setId(tasks[(index + step + tasks.length) % tasks.length].id);
  const before = task.before_photo;
  const isOpen = task.status === OPEN;
  const title = isOpen
    ? (task.return_note ? 'Returned for re-cleaning' : 'Area needs collection')
    : task.status === COLLECTED ? 'Collected · awaiting BSI check' : 'Cleaning Verified';

  const send = async () => {
    if (!isOpen || !file || busy) return;
    setBusy(true);
    const outcome = await confirmThenRun({
      title: `Report task #${task.id} as collected?`,
      message: 'Send this only after the waste was physically collected. Your photo, name and the time are saved, and the BSI is notified to check the live camera feed.',
      confirmLabel: 'Send report',
      variant: 'info',
      busyTitle: 'Sending report',
      busyMessage: 'Uploading the photo of the area after collection.',
      busyLabel: 'Sending…',
      successTitle: 'Reported as Collected',
      successMessage: () => `Task #${task.id} is Collected. The BSI will check the live camera feed and verify the cleaning.`,
      errorTitle: 'Report not sent',
      work: async () => submitCleaning(task.id, await preparePhoto(file), note.trim()),
    });
    setBusy(false);
    if (outcome.ok) {
      setFile(null);
      setNote('');
      onSubmitted?.();
    }
  };

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} labelledBy="tq-title">
      <div className="vc-modal tq-modal">
        <div className="modal-head tq-head">
          <div className="tq-head-main">
            <h3 id="tq-title">{title}</h3>
            <span className="tq-sub">
              {task.location || 'Paco Beach'} · Task #{task.id} · {task.camera_code}{task.camera_name ? ` · ${task.camera_name}` : ''}
              {tasks.length > 1 ? ` · ${index + 1} of ${tasks.length}` : ''}
            </span>
          </div>
          <span className={statusClass(task.status)}>{STATUS_LABEL[task.status] || task.status}</span>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        </div>

        <div className="vc-body tq-body">
          {isOpen && task.return_note ? (
            <p className="tq-callout is-bad" role="alert">
              <b>Returned by the BSI{task.returned_by ? ` (${task.returned_by})` : ''}</b> · {formatWhen(task.returned_at)} — “{task.return_note}”
            </p>
          ) : null}

          <div className="tq-grid">
            <section className="tq-col">
              <span className="tq-label">Before · camera at the alert</span>
              <figure className="tq-frame">
                {before ? (
                  <a href={before.url} target="_blank" rel="noreferrer" title="Open the full frame">
                    <img src={before.url} alt={`What ${task.camera_code} saw when the cleanup limit was reached`} />
                  </a>
                ) : (
                  <span className="tq-empty">No camera frame saved for this alert</span>
                )}
              </figure>
              <dl className="tq-facts">
                <div><dt>{task.realerted_at ? 'Latest alert' : 'Alert time'}</dt><dd>{formatWhen(task.realerted_at || task.triggered_at)}</dd></div>
                <div><dt>Waste detected</dt><dd>{task.waste_count} items <small>· limit {task.cleanup_limit}</small></dd></div>
              </dl>
            </section>

            <section className="tq-col tq-report">
              <span className="tq-label">After collection</span>
              {isOpen ? (
                <>
                  <ol className="tq-steps">
                    <li>Go to <b>{task.location || 'the area'}</b> ({task.camera_code}) and collect the waste.</li>
                    <li>Take a photo of the same area after collecting.</li>
                    <li>Send the report. The BSI checks it on the live camera feed.</li>
                  </ol>
                  <PhotoPicker variant="rv" file={file} onPick={setFile} disabled={busy} label="Photo of the area after collection" />
                  <textarea
                    className="rv-note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                    rows={2}
                    disabled={busy}
                    placeholder="Remarks (optional), e.g. Collected 2 sacks of plastic near the shore."
                  />
                </>
              ) : (
                <>
                  <figure className="tq-frame">
                    {task.photo_url ? (
                      <a href={task.photo_url} target="_blank" rel="noreferrer" title="Open the full photo">
                        <img src={task.photo_url} alt={`After collection, task ${task.id}`} />
                      </a>
                    ) : (
                      <span className="tq-empty">No photo</span>
                    )}
                  </figure>
                  <dl className="tq-facts">
                    <div><dt>Collected by</dt><dd>{task.submitted_by || '—'} · {formatWhen(task.submitted_at)}</dd></div>
                    {task.status === VERIFIED ? (
                      <div><dt>Verified by</dt><dd>{task.verified_by || '—'} · {formatWhen(task.verified_at)}</dd></div>
                    ) : null}
                  </dl>
                  <p className={`tq-callout ${task.status === COLLECTED ? 'is-info' : 'is-good'}`}>
                    {task.status === COLLECTED
                      ? 'Sent. The BSI is checking the live camera feed — you will see the result here.'
                      : 'The BSI verified this cleaning on the live camera feed. Thank you!'}
                  </p>
                </>
              )}
            </section>
          </div>
        </div>

        <div className="modal-foot tq-foot">
          <div className="tq-nav">
            {tasks.length > 1 ? (
              <>
                <button type="button" className="deck-btn" onClick={() => go(-1)} disabled={busy}>‹ Prev</button>
                <button type="button" className="deck-btn" onClick={() => go(1)} disabled={busy}>Next ›</button>
              </>
            ) : null}
            <button type="button" className="tq-link" onClick={() => onShowInList?.(task.id)} disabled={busy}>Show in task list</button>
          </div>
          <div className="vc-actions">
            <button type="button" className="deck-btn" onClick={onClose} disabled={busy}>Close</button>
            {isOpen ? (
              <button type="button" className="deck-btn primary" onClick={send} disabled={!file || busy} title={file ? '' : 'Attach a photo first'}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}
