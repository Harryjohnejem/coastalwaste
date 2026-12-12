import { useCallback, useEffect, useState } from 'react';
import Modal from '../common/Modal';
import { CameraTile } from '../resident/LiveCameraCard';
import { getCleaningTasks, returnCleaningTask, verifyCleaningTask } from '../../api/cleaningTasks';
import { confirmThenRun } from '../../stores/useNoticeStore';
import { useWasteLoadStore } from '../../stores/useWasteLoadStore';
import { formatWhen } from '../resident/format';

const POLL_MS = 3000;

/** Date and time to the second (the Before frame and the limit time are seconds apart). */
function whenSec(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
}

/** When this camera reached its limit, and when its saved frame was grabbed. */
function beforeCaption(task) {
  const limitAt = `${task.camera_code} reached the limit ${whenSec(task.triggered_at)}`;
  const photo = task.before_photo;
  if (!photo) return `${limitAt} · compare with the live feed`;
  const gap = photo.captured_at && task.triggered_at
    ? Math.round((new Date(photo.captured_at) - new Date(task.triggered_at)) / 1000)
    : 0;
  const frame = Math.abs(gap) <= 2
    ? 'frame at that moment'
    : `frame ${Math.abs(gap)}s ${gap > 0 ? 'after' : 'before'} (${whenSec(photo.captured_at).split(', ').pop()})`;
  const boxes = Array.isArray(photo.boxes) ? ` · ${photo.boxes.length} waste items detected` : '';
  return `${limitAt} · ${frame}${boxes}`;
}

/** The whole camera frame when the limit was reached (no boxes drawn, so the waste stays visible). */
function BeforeFrame({ photo }) {
  const [ratio, setRatio] = useState(16 / 9);
  return (
    <a className="bv-shot" style={{ aspectRatio: ratio }} href={photo.url} target="_blank" rel="noreferrer" title="Open the full frame">
      <img
        src={photo.url}
        alt="Camera frame when the cleanup limit was reached"
        onLoad={(e) => e.currentTarget.naturalHeight && setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
      />
    </a>
  );
}

/**
 * BSI verification (panel flow). The implementor reported the waste as
 * Collected; the BSI watches the same live feed and boxes as Live Monitoring,
 * compares the alert frame (before) with the implementor's photo (after),
 * then either verifies (task + waste records become Cleaning Verified) or
 * returns the task for re-cleaning with a reason.
 */
/** When the implementor's photo was taken, and a warning when it does not fit the alert. */
function photoTime(task) {
  const source = { exif: 'camera time', live: 'taken in the app' }[task.photo_time_source] || 'file time';
  return {
    when: task.photo_taken_at ? `${formatWhen(task.photo_taken_at)} (${source})` : null,
    warning: {
      before_alert: 'Photo taken BEFORE the alert — it may be an old photo. Check the live feed carefully.',
      future: 'Photo time is later than the report — the phone clock may be wrong.',
      missing: 'The photo has no time saved — rely on the live feed.',
    }[task.photo_time_warning] || null,
  };
}

export default function BsiVerifyModal({ open, onClose, cameras = [], load: loadProp = null, onChanged }) {
  const [tasks, setTasks] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const storeLoad = useWasteLoadStore((s) => s.load);
  const load = loadProp || storeLoad;

  const refresh = useCallback(async () => {
    try {
      const data = await getCleaningTasks('Collected');
      setTasks(data?.tasks || []);
    } catch {
      // Keep the last list; the next poll tries again.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    setNote('');
    refresh();
    const id = setInterval(refresh, POLL_MS);
    return () => clearInterval(id);
  }, [open, refresh]);

  useEffect(() => {
    if (!tasks.some((t) => t.id === selectedId)) setSelectedId(tasks[0]?.id ?? null);
  }, [tasks, selectedId]);

  const selected = tasks.find((t) => t.id === selectedId) || null;
  // The live feed is always the camera of the selected report (one active
  // task per camera), so choosing a report is also choosing the camera.
  const taskCamera = selected
    ? cameras.find((c) => c.code === selected.camera_code) || { code: selected.camera_code, name: selected.camera_name }
    : null;
  const otherCameras = cameras.filter((c) => c.code !== taskCamera?.code);
  // Camera switch: another angle of the same area. Back to the alert camera
  // whenever another report is chosen.
  const [otherCode, setOtherCode] = useState(null);
  useEffect(() => {
    setOtherCode(null);
  }, [selected?.id]);
  const camera = otherCameras.find((c) => c.code === otherCode) || taskCamera;
  const onTaskCamera = camera === taskCamera;
  const countOf = (code) => {
    const row = code ? (load?.cameras || []).find((c) => c.code === code) : null;
    return row && row.source === 'live' ? Number(row.count) : null;
  };
  // Shown under the video (the camera on screen) …
  const liveCount = countOf(camera?.code);
  // … but Verify always warns about the alert camera.
  const taskLiveCount = countOf(taskCamera?.code);
  const limit = Number(load?.limit || selected?.cleanup_limit || 5);
  const warnAt = Number(load?.warn_at || Math.ceil(limit * 0.7));
  const liveLevel = (count) => (count == null ? 'normal' : count >= limit ? 'full' : count >= warnAt ? 'warning' : 'normal');
  const taskLevel = liveLevel(taskLiveCount);

  const done = async () => {
    setNote('');
    await refresh();
    onChanged?.();
  };

  const verify = async () => {
    if (!selected || busy) return;
    setBusy(true);
    const stillThere = taskLiveCount != null && taskLiveCount > 0;
    const level = liveLevel(taskLiveCount);
    const n = `${taskLiveCount} waste item${taskLiveCount === 1 ? '' : 's'}`;
    const outcome = await confirmThenRun({
      title: level === 'full'
        ? `Waste is still at the cleanup limit on ${selected.camera_code}`
        : level === 'warning'
          ? `Waste is still building up on ${selected.camera_code}`
          : `Verify cleaning for task #${selected.id}?`,
      message: level === 'full'
        ? `The live feed still shows ${n} (limit ${limit}). If you verify task #${selected.id} now, the camera starts again from normal and alerts at once: a NEW cleaning task opens for the implementor and the alert e-mails are sent. If the area is not clean, use Return for re-cleaning instead.`
        : level === 'warning'
          ? `The live feed still shows ${n} (warning at ${warnAt}, limit ${limit}). If you verify now, a "Waste building up" alert and e-mail are sent again. Verify only if you checked the feed and the area is clean; otherwise use Return for re-cleaning.`
          : stillThere
            ? `The live feed of ${selected.camera_code} still shows ${n}. Verify only if you checked the feed and the area is clean (e.g. the boxes are not waste). Otherwise use Return for re-cleaning.`
            : `You checked the live feed of ${selected.camera_code}. The task and its waste records become Cleaning Verified on every dashboard, under your name.`,
      confirmLabel: level === 'normal' ? 'Verify cleaning' : 'Verify anyway',
      variant: level === 'full' ? 'danger' : stillThere ? 'warning' : 'info',
      busyTitle: 'Verifying',
      busyMessage: 'Saving the verification.',
      busyLabel: 'Verifying…',
      successTitle: 'Cleaning Verified',
      successMessage: (r) => {
        const n = Number(r?.records_verified || 0);
        return `Task #${selected.id} is Cleaning Verified. ${n} waste record${n === 1 ? '' : 's'} updated on every dashboard.`;
      },
      errorTitle: 'Not verified',
      work: () => verifyCleaningTask(selected.id, note.trim()),
    });
    setBusy(false);
    if (outcome.ok) await done();
  };

  const giveBack = async () => {
    if (!selected || busy) return;
    if (note.trim().length < 3) return;
    setBusy(true);
    const outcome = await confirmThenRun({
      title: `Return task #${selected.id} for re-cleaning?`,
      message: 'The task goes back to Open and the implementor sees your reason. The waste records stay as they are.',
      confirmLabel: 'Return for re-cleaning',
      variant: 'danger',
      busyTitle: 'Returning',
      busyMessage: 'Sending the task back to the implementor.',
      busyLabel: 'Returning…',
      successTitle: 'Returned for re-cleaning',
      successMessage: () => `Task #${selected.id} is Open again. The implementor was asked to clean it again.`,
      errorTitle: 'Not returned',
      work: () => returnCleaningTask(selected.id, note.trim()),
    });
    setBusy(false);
    if (outcome.ok) await done();
  };

  const shot = selected ? photoTime(selected) : { when: null, warning: null };

  return (
    <Modal open={open} onClose={busy ? undefined : onClose} labelledBy="bv-title">
      <div className="vc-modal bv-modal">
        <div className="modal-head">
          <h3 id="bv-title">Verify cleaning <span>· live feed check</span></h3>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        </div>
        <div className="vc-body bv-body">
          <p className="vc-lead">
            The implementor reported these areas as <b>Collected</b>. Check the <b>live camera feed</b> and compare
            the camera frame at the alert (before) with the implementor&apos;s photo (after). Then <b>Verify cleaning</b>, or
            <b> Return for re-cleaning</b> with a reason.
          </p>

          {!loaded ? (
            <p className="vc-msg">Loading…</p>
          ) : tasks.length === 0 ? (
            <p className="vc-msg">Nothing to verify. No task is waiting for a BSI check.</p>
          ) : (
            <>
              <div className="bv-picker">
                <span className="bv-label">Reports to verify ({tasks.length})</span>
                <div className="bv-tabs" role="tablist" aria-label="Report to verify">
                  {tasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={t.id === selectedId}
                      className={`bv-tab${t.id === selectedId ? ' is-active' : ''}`}
                      onClick={() => setSelectedId(t.id)}
                      disabled={busy}
                    >
                      <b>{t.camera_code}</b>
                      <span>Task #{t.id}{t.location ? ` · ${t.location}` : ''}</span>
                    </button>
                  ))}
                </div>
              </div>

              {selected ? (
                <div className="bv-grid">
                  <section className="bv-panel">
                    <header className="bv-head">
                      <span className="bv-label">Live feed now · {camera?.code}</span>
                      {otherCameras.length ? (
                        <div className="bv-seg" role="tablist" aria-label="Camera on screen">
                          {[taskCamera, ...otherCameras].map((c) => {
                            const active = c.code === camera?.code;
                            const isAlert = c.code === taskCamera?.code;
                            return (
                              <button
                                key={c.code}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                className={`bv-seg-btn${active ? ' is-active' : ''}`}
                                onClick={() => setOtherCode(isAlert ? null : c.code)}
                                title={`${c.code}${c.name ? ` · ${c.name}` : ''}${isAlert ? ' (alert camera)' : ''}`}
                              >
                                {isAlert ? <i className="bv-seg-dot" aria-hidden="true" /> : null}
                                {c.code}
                                {isAlert ? <small>Alert</small> : null}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="bv-tag is-alert">Alert camera</span>
                      )}
                    </header>
                    {camera ? <CameraTile key={camera.code} camera={camera} preferSub={false} /> : null}
                    <div className="bv-meta">
                      <span><b>{camera?.code}</b>{camera?.name ? ` · ${camera.name}` : ''}</span>
                      {!onTaskCamera ? <span className="vc-muted">Alert is from {taskCamera?.code}</span> : null}
                    </div>
                    <p className={`bv-banner ${liveCount == null ? 'is-muted' : liveCount > 0 ? 'is-bad' : 'is-good'}`}>
                      {liveCount == null
                        ? `${camera?.code} check: detector count not available — look at the video.`
                        : liveCount > 0
                          ? `${camera?.code} check: ${liveCount} waste item${liveCount === 1 ? '' : 's'} still on camera.`
                          : `${camera?.code} check: no waste on camera now.`}
                    </p>
                  </section>

                  <section className="bv-panel">
                    <header className="bv-head">
                      <span className="bv-label">Task #{selected.id}</span>
                      {selected.return_count ? (
                        <span className="bv-tag is-warn">Returned {selected.return_count}×</span>
                      ) : null}
                    </header>
                    <dl className="bv-facts">
                      <div><dt>Location</dt><dd>{selected.location || '—'}</dd></div>
                      <div><dt>Camera</dt><dd>{selected.camera_code}{selected.camera_name ? ` · ${selected.camera_name}` : ''}</dd></div>
                      <div><dt>Alert</dt><dd>{formatWhen(selected.triggered_at)} · {selected.waste_count} items (limit {selected.cleanup_limit})</dd></div>
                      <div><dt>Collected by</dt><dd>{selected.submitted_by || '—'} · {formatWhen(selected.submitted_at)}</dd></div>
                      {selected.return_count && selected.return_note ? (
                        <div><dt>Last return</dt><dd>“{selected.return_note}”</dd></div>
                      ) : null}
                    </dl>

                    <div className="bv-evidence">
                      <figure className="bv-ev">
                        <figcaption className="bv-label">Before · alert</figcaption>
                        <div className="bv-frame">
                          {selected.before_photo ? (
                            <BeforeFrame key={selected.before_photo.url} photo={selected.before_photo} />
                          ) : (
                            <span className="bv-empty">No camera frame was saved when this alert started</span>
                          )}
                        </div>
                        <p className="bv-cap">{beforeCaption(selected)}</p>
                      </figure>
                      <figure className="bv-ev">
                        <figcaption className="bv-label">After · implementor</figcaption>
                        <div className="bv-frame">
                          {selected.photo_url ? (
                            <a href={selected.photo_url} target="_blank" rel="noreferrer" title="Open the full photo">
                              <img src={selected.photo_url} alt={`After collection, task ${selected.id}`} />
                            </a>
                          ) : (
                            <span className="bv-empty">No photo</span>
                          )}
                        </div>
                        <p className="bv-cap">{shot.when ? `Taken ${shot.when}` : 'No time saved in the photo'}</p>
                      </figure>
                    </div>

                    {selected.note ? (
                      <p className="bv-banner is-muted">Note from {selected.submitted_by || 'the implementor'}: “{selected.note}”</p>
                    ) : null}
                    {shot.warning ? <p className="bv-banner is-warn" role="alert">⚠ {shot.warning}</p> : null}

                    <label className="bv-remarks">
                      <span className="bv-label">BSI remarks</span>
                      <textarea
                        className="rv-note"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={500}
                        rows={2}
                        disabled={busy}
                        placeholder="Optional for Verify, required for Return (e.g. Plastic bottles still near the rocks)."
                      />
                    </label>
                  </section>
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="modal-foot vc-foot">
          <span className="vc-muted">{tasks.length} awaiting BSI check</span>
          <div className="vc-actions">
            <button type="button" className="deck-btn" onClick={onClose} disabled={busy}>Close</button>
            <button
              type="button"
              className="deck-btn bv-return"
              disabled={!selected || busy || note.trim().length < 3}
              title={note.trim().length < 3 ? 'Write the reason in BSI remarks first' : 'Send back to the implementor'}
              onClick={giveBack}
            >
              Return for re-cleaning
            </button>
            {taskLevel !== 'normal' ? (
              <span className={`bv-verify-warn is-${taskLevel}`} role="alert">
                {taskCamera?.code}: {taskLiveCount}/{limit} on camera · {taskLevel === 'full' ? 'verifying opens a new task' : 'verifying alerts again'}
              </span>
            ) : null}
            <button
              type="button"
              className={`deck-btn primary${taskLevel === 'full' ? ' bv-verify-risk' : ''}`}
              disabled={!selected || busy}
              onClick={verify}
              title={taskLevel === 'full' ? 'Waste is still at the cleanup limit on the live feed' : ''}
            >
              {taskLevel === 'normal' ? 'Verify cleaning' : 'Verify anyway…'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
