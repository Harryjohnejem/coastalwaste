import { useEffect, useState } from 'react';
import { submitCleaning } from '../../api/cleaningTasks';
import { preparePhoto } from '../../lib/photoCheck';
import PhotoPicker from './PhotoPicker';
import { COLLECTED, formatWhen, OPEN, STATUS_LABEL, statusClass, timeAgo, VERIFIED } from './format';

/** Alert → Collected → Verified, with the time of each step that is done. */
function Progress({ task }) {
  const collected = task.status === COLLECTED || task.status === VERIFIED;
  const verified = task.status === VERIFIED;
  const steps = [
    { label: 'Alert raised', when: task.realerted_at || task.triggered_at, done: true },
    {
      label: 'Collected',
      when: collected ? task.submitted_at : null,
      who: task.submitted_by,
      done: collected,
      hint: task.status === OPEN ? 'You, after collecting' : null,
    },
    {
      label: 'Verified by BSI',
      when: verified ? task.verified_at : null,
      who: task.verified_by,
      done: verified,
      hint: verified ? null : task.status === COLLECTED ? 'BSI is checking now…' : 'On the live camera feed',
    },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <ol className="tk-steps" aria-label="Task progress">
      {steps.map((s, i) => (
        <li key={s.label} className={s.done ? 'is-done' : i === current ? 'is-now' : ''}>
          <i aria-hidden="true">{s.done ? '✓' : i + 1}</i>
          <span>
            <b>{s.label}</b>
            <small>{s.done ? `${formatWhen(s.when)}${s.who ? ` · ${s.who}` : ''}` : s.hint}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Photo({ label, url, alt, empty, tone }) {
  return (
    <figure className={`tk-photo${tone ? ` ${tone}` : ''}`}>
      <figcaption>{label}</figcaption>
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" title="Open the full picture">
          <img src={url} alt={alt} loading="lazy" />
        </a>
      ) : (
        <span className="tk-photo-empty">{empty}</span>
      )}
    </figure>
  );
}

/** Re-render every 30 s so "waiting 12 min" keeps counting. */
function useTick(on) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => setN((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, [on]);
}

function waited(iso) {
  if (!iso) return '—';
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'less than a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${min % 60} min`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ${h % 24} h`;
}

const SOURCE = { exif: 'camera time', live: 'taken in the app' };

/** Awaiting BSI: the report that was sent, how long it has waited, and what happens next. */
function AwaitingBsi({ task, done }) {
  useTick(true);
  return (
    <>
      <div className="tk-wait" role="status">
        <span className="tk-wait-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 2h12M6 22h12M7 2v4.5a5 5 0 0 0 2 4L12 12l3-1.5a5 5 0 0 0 2-4V2M7 22v-4.5a5 5 0 0 1 2-4L12 12l3 1.5a5 5 0 0 1 2 4V22" />
          </svg>
        </span>
        <div className="tk-wait-main">
          <b>Waiting for the BSI to verify</b>
          <span>{done || 'The BSI compares your photo with the live camera feed. The result shows here automatically.'}</span>
        </div>
        <div className="tk-wait-clock">
          <small>Waiting</small>
          <b>{waited(task.submitted_at)}</b>
        </div>
      </div>

      <dl className="tk-facts">
        <div>
          <dt>Reported by</dt>
          <dd className="is-text">{task.submitted_by || '—'}</dd>
          <em>Implementor</em>
        </div>
        <div>
          <dt>Report sent</dt>
          <dd className="is-text">{formatWhen(task.submitted_at)}</dd>
          <em>{timeAgo(task.submitted_at)}</em>
        </div>
        <div>
          <dt>Photo taken</dt>
          <dd className="is-text">{task.photo_taken_at ? formatWhen(task.photo_taken_at) : 'Unknown'}</dd>
          <em className={task.photo_time_warning ? 'is-bad' : ''}>
            {task.photo_time_warning ? 'Check the time' : SOURCE[task.photo_time_source] || (task.photo_taken_at ? 'file time' : 'no time in the photo')}
          </em>
        </div>
        <div>
          <dt>Waste at the alert</dt>
          <dd>{task.waste_count} <small>items</small></dd>
          <em>{task.camera_code} · limit {task.cleanup_limit}</em>
        </div>
      </dl>

      <section className="tk-compare">
        <header>
          <h4>Your report</h4>
          <span>Before (camera at the alert) and after your collection</span>
        </header>
        <div className="tk-photos">
          <Photo
            label="Before · camera at the alert"
            url={task.before_photo?.url}
            alt={`What ${task.camera_code} saw when the cleanup limit was reached`}
            empty="No camera frame saved for this alert"
          />
          <Photo
            label="After · your photo"
            url={task.photo_url}
            alt={`After collection, task ${task.id}`}
            empty="No photo"
            tone="is-pending"
          />
        </div>
        <p className="tk-remark">
          <b>Remarks</b>
          <span>{task.note ? `“${task.note}”` : 'No remarks were added.'}</span>
        </p>
        {task.photo_time_warning ? <p className="tk-callout is-bad tk-mini">{task.photo_time_warning}</p> : null}
      </section>

      <section className="tk-next">
        <h4>What happens next</h4>
        <div className="tk-next-grid">
          <div className="is-good">
            <i aria-hidden="true">✓</i>
            <b>Cleaning Verified</b>
            <span>The area is clean on the live camera. The task closes and moves to Verified.</span>
          </div>
          <div className="is-bad">
            <i aria-hidden="true">↩</i>
            <b>Returned for re-cleaning</b>
            <span>Waste is still on the camera. The task goes back to To collect with the BSI&apos;s note, and the alert shows again.</span>
          </div>
        </div>
      </section>
    </>
  );
}

/** Time between two moments, e.g. "1 h 12 min". */
function between(a, b) {
  if (!a || !b) return '—';
  const min = Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));
  if (min < 1) return 'under 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h${min % 60 ? ` ${min % 60} min` : ''}`;
  const d = Math.floor(h / 24);
  return `${d} day${d === 1 ? '' : 's'}${h % 24 ? ` ${h % 24} h` : ''}`;
}

/** Verified: the result, how long the cleanup took, and Before vs After. */
function VerifiedView({ task }) {
  const start = task.triggered_at;
  const returns = task.return_count || 0;
  return (
    <>
      <div className="tk-done">
        <span className="tk-done-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" />
            <path d="m8.5 12 2.4 2.4 4.6-4.8" />
          </svg>
        </span>
        <div className="tk-done-main">
          <b>Cleaning Verified{task.verified_by ? ` by ${task.verified_by}` : ''}</b>
          <span>
            The BSI checked the area on the live camera feed · {formatWhen(task.verified_at)}
            {task.live_count_at_verify != null ? ` · ${task.live_count_at_verify} item${task.live_count_at_verify === 1 ? '' : 's'} on camera at the check` : ''}. Thank you!
          </span>
          {task.verify_note ? <q>{task.verify_note}</q> : null}
        </div>
        <div className="tk-done-total">
          <small>Alert to verified</small>
          <b>{between(start, task.verified_at)}</b>
        </div>
      </div>

      <dl className="tk-facts">
        <div>
          <dt>Time to collect</dt>
          <dd className="is-text">{between(start, task.submitted_at)}</dd>
          <em>alert → report{task.submitted_by ? ` · ${task.submitted_by}` : ''}</em>
        </div>
        <div>
          <dt>Time to verify</dt>
          <dd className="is-text">{between(task.submitted_at, task.verified_at)}</dd>
          <em>report → BSI check</em>
        </div>
        <div>
          <dt>Waste removed</dt>
          <dd>{task.waste_count} <small>items</small></dd>
          <em>{task.camera_code} · limit {task.cleanup_limit}</em>
        </div>
        <div>
          <dt>Records closed</dt>
          <dd>{task.records_verified ?? 0}</dd>
          <em className={returns ? 'is-warn' : ''}>{returns ? `returned ${returns} time${returns === 1 ? '' : 's'} first` : 'verified on first report'}</em>
        </div>
      </dl>

      <section className="tk-compare is-verified">
        <header>
          <h4>Before and after</h4>
          <span>Camera at the alert · photo after collection</span>
        </header>
        <div className="tk-photos">
          <Photo
            label={`Before · ${task.waste_count} items`}
            url={task.before_photo?.url}
            alt={`What ${task.camera_code} saw when the cleanup limit was reached`}
            empty="No camera frame saved for this alert"
          />
          <Photo
            label="After · cleaned"
            url={task.photo_url}
            alt={`After collection, task ${task.id}`}
            empty="No photo"
            tone="is-after"
          />
        </div>
        {task.note ? (
          <p className="tk-remark"><b>Remarks</b><span>“{task.note}”</span></p>
        ) : null}
      </section>
    </>
  );
}

/**
 * One cleaning task: where to go (Before), progress, and "Report Collected"
 * with a photo. The report makes the task Collected; the BSI then checks the
 * live camera feed and sets Cleaning Verified (or returns it for re-cleaning).
 */
export default function TaskDetail({ task, onSubmitted }) {
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const pick = (next) => {
    setError('');
    setDone('');
    setFile(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!file) {
      setError('Take or choose a photo of the area after collection first.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await submitCleaning(task.id, await preparePhoto(file), note.trim());
      setDone('Reported as Collected. The BSI will check the live camera feed and verify the cleaning. Thank you!');
      setFile(null);
      setNote('');
      onSubmitted?.();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'The photo could not be sent. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const isOpen = task.status === OPEN;
  const returned = isOpen && task.return_note;
  const alertAt = task.realerted_at || task.triggered_at;
  const over = Math.max(0, (task.waste_count || 0) - (task.cleanup_limit || 0));

  return (
    <div className={`tk-detail ${isOpen ? 'is-open' : task.status === COLLECTED ? 'is-collected' : 'is-verified'}`}>
      <header className="tk-head">
        <div className="tk-head-main">
          <span className="tk-kicker">Cleaning task #{task.id}</span>
          <h3>{task.location || 'Paco Beach'}</h3>
          <p>
            {task.camera_code}{task.camera_name ? ` · ${task.camera_name}` : ''} · {task.realerted_at ? 'latest alert' : 'alert'} {timeAgo(alertAt)}
          </p>
        </div>
        <span className={statusClass(task.status)}>{STATUS_LABEL[task.status] || task.status}</span>
      </header>

      <Progress task={task} />

      {task.status === COLLECTED ? <AwaitingBsi task={task} done={done} /> : task.status === VERIFIED ? <VerifiedView task={task} /> : (
      <>

      {returned ? (
        <div className="tk-callout is-bad" role="alert">
          <b>Returned for re-cleaning{task.returned_by ? ` by ${task.returned_by}` : ' by the BSI'}</b>
          <span>{formatWhen(task.returned_at)}{task.return_count > 1 ? ` · returned ${task.return_count} times` : ''}</span>
          <q>{task.return_note}</q>
        </div>
      ) : null}

      <dl className="tk-facts">
        <div>
          <dt>Waste detected</dt>
          <dd>{task.waste_count} <small>items</small></dd>
          <em className={over && isOpen ? 'is-bad' : ''}>limit {task.cleanup_limit}{over ? ` · ${over} over` : ''}</em>
        </div>
        <div>
          <dt>{task.realerted_at ? 'Latest alert' : 'Alert time'}</dt>
          <dd className="is-text">{formatWhen(alertAt)}</dd>
          <em>{timeAgo(alertAt)}</em>
        </div>
        <div>
          <dt>Camera</dt>
          <dd className="is-text">{task.camera_code}</dd>
          <em>{task.camera_name || task.location || 'Paco Beach'}</em>
        </div>
        {task.status === VERIFIED ? (
          <div>
            <dt>Waste records closed</dt>
            <dd>{task.records_verified ?? 0}</dd>
            <em>by the BSI</em>
          </div>
        ) : (
          <div>
            <dt>{task.submitted_at && !isOpen ? 'Collected by' : 'Assigned to'}</dt>
            <dd className="is-text">{task.submitted_at && !isOpen ? (task.submitted_by || '—') : 'Implementor'}</dd>
            <em>{task.submitted_at && !isOpen ? timeAgo(task.submitted_at) : 'field collection'}</em>
          </div>
        )}
      </dl>

      <div className="tk-photos">
        <Photo
          label="Before · camera at the alert"
          url={task.before_photo?.url}
          alt={`What ${task.camera_code} saw when the cleanup limit was reached`}
          empty="No camera frame saved for this alert"
        />
        <Photo
          label={returned ? 'Last report · returned' : 'After collection'}
          url={task.photo_url}
          alt={`After collection, task ${task.id}`}
          empty={isOpen ? 'Your photo will appear here after you report' : 'No photo'}
          tone={returned ? 'is-returned' : task.photo_url ? 'is-after' : ''}
        />
      </div>
      {task.note && task.photo_url ? <p className="tk-note">Remarks: “{task.note}”</p> : null}

      {isOpen ? (
        <form className="tk-report" onSubmit={submit}>
          <div className="tk-report-head">
            <h4>Report Collected</h4>
            <span>Send only after the waste was physically collected.</span>
          </div>
          <ol className="tk-howto">
            <li>Go to <b>{task.location || 'the area'}</b> ({task.camera_code}) and collect the waste.</li>
            <li>Take a photo of the same area after collecting.</li>
            <li>Send the report. The BSI checks it on the live camera feed.</li>
          </ol>
          <PhotoPicker file={file} onPick={pick} disabled={busy} label="Photo of the area after collection" />
          <label className="rd-note">
            <span>Remarks (optional)</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
              disabled={busy}
              placeholder="e.g. Collected 2 sacks of plastic near the shore."
            />
          </label>
          {error ? <p className="tr-error rd-msg" role="alert">{error}</p> : null}
          {done ? <p className="tr-good rd-msg" role="status">{done}</p> : null}
          <button type="submit" className="tk-submit" disabled={busy || !file} title={file ? '' : 'Attach a photo first'}>
            {busy ? 'Sending…' : 'Send report · Collected'}
          </button>
        </form>
      ) : (
        <div className="tk-callout is-good">
          <b>Cleaning Verified{task.verified_by ? ` by ${task.verified_by}` : ''}</b>
          <span>Checked on the live camera feed · {formatWhen(task.verified_at)}. Thank you!</span>
          {task.verify_note ? <q>{task.verify_note}</q> : null}
        </div>
      )}
      </>
      )}
    </div>
  );
}
