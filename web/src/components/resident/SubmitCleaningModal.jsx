import { useEffect, useMemo, useState } from 'react';
import Modal from '../common/Modal';
import { submitCleaning } from '../../api/cleaningTasks';
import { confirmThenRun } from '../../stores/useNoticeStore';
import { preparePhoto } from '../../lib/photoCheck';
import { formatWhen, OPEN } from './format';
import PhotoPicker from './PhotoPicker';

/**
 * "Report Collected" for implementors: pick the open cleaning task, attach a
 * photo of the area after collection (required) and an optional note. The
 * task becomes Collected; the BSI then checks the live camera feed and sets
 * Cleaning Verified, or returns it for re-cleaning.
 */
export default function SubmitCleaningModal({ open, onClose, tasks = [], initialTaskId = null, onSubmitted }) {
  const rows = useMemo(() => tasks.filter((t) => t.status === OPEN), [tasks]);
  const [selectedId, setSelectedId] = useState(null);
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // Each time it opens: the task the resident came from, else the newest pending one.
  useEffect(() => {
    if (!open) return;
    const first = rows.find((t) => t.id === initialTaskId) || rows[0];
    setSelectedId(first ? first.id : null);
    setFile(null);
    setNote('');
    // Only when the window opens, not on every poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTaskId]);

  const selected = rows.find((t) => t.id === selectedId) || null;

  const submit = async () => {
    if (!selected || !file || busy) return;
    setBusy(true);
    const outcome = await confirmThenRun({
      title: `Report task #${selected.id} as collected?`,
      message: 'Send this only after the waste was physically collected. Your photo, name and the time are saved, and the BSI is notified to check the live camera feed.',
      confirmLabel: 'Report Collected',
      variant: 'info',
      busyTitle: 'Sending report',
      busyMessage: 'Uploading the photo of the area after collection.',
      busyLabel: 'Sending…',
      successTitle: 'Reported as Collected',
      successMessage: () => `Task #${selected.id} is Collected. The BSI will check the live camera feed and verify the cleaning.`,
      errorTitle: 'Report not sent',
      work: async () => submitCleaning(selected.id, await preparePhoto(file), note.trim()),
    });
    setBusy(false);
    if (outcome.ok) {
      setFile(null);
      setNote('');
      onSubmitted?.();
      onClose?.();
    }
  };

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} labelledBy="sc-title">
      <div className="vc-modal">
        <div className="modal-head">
          <h3 id="sc-title">Report Collected</h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        </div>
        <div className="vc-body rv-body">
          <p className="vc-lead">
            These areas reached the cleanup limit. Collect the waste, select the task, attach a <b>photo of the area
            after collection</b> and press <b>Report Collected</b>. The BSI then checks the <b>live camera feed</b> and
            sets <b>Cleaning Verified</b>, or returns the task for re-cleaning.
          </p>
          {rows.length === 0 ? (
            <p className="vc-msg">Nothing to report. No cleaning task is waiting for collection.</p>
          ) : (
            <div className="vc-scroll rv-scroll">
              <table className="vc-table">
                <thead>
                  <tr>
                    <th className="vc-check" aria-label="Select" />
                    <th>Task</th>
                    <th>Alert time</th>
                    <th>Area</th>
                    <th>Waste</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} className={t.id === selectedId ? 'is-selected' : ''} onClick={() => setSelectedId(t.id)}>
                      <td className="vc-check" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="radio"
                          name="sc-task"
                          checked={t.id === selectedId}
                          onChange={() => setSelectedId(t.id)}
                          aria-label={`Select task ${t.id}`}
                        />
                      </td>
                      <td>#{t.id}</td>
                      <td>{formatWhen(t.triggered_at)}</td>
                      <td>
                        <b>{t.location || '—'}</b>
                        <div className="vc-muted">{t.camera_code}</div>
                      </td>
                      <td>{t.waste_count} / {t.cleanup_limit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {selected ? (
            <div className="rv-photo">
              <PhotoPicker
                variant="rv"
                file={file}
                onPick={setFile}
                disabled={busy}
                label={`Photo of the area after collection · task #${selected.id}`}
              />
              <textarea
                className="rv-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
                rows={2}
                disabled={busy}
                placeholder="Remarks (optional), e.g. Collected 2 sacks of plastic near the shore."
              />
            </div>
          ) : null}
        </div>
        <div className="modal-foot vc-foot">
          <span className="vc-muted">
            {rows.length} to collect · {selected ? `task #${selected.id} selected` : 'none selected'}{file ? ' · photo attached' : ' · photo required'}
          </span>
          <div className="vc-actions">
            <button type="button" className="deck-btn" onClick={onClose} disabled={busy}>Close</button>
            <button type="button" className="deck-btn primary" disabled={!selected || !file || busy} onClick={submit}>
              Report Collected
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
