import { useCallback, useEffect, useState } from 'react';
import { evaluateModelOnApproved, getModelMetrics } from '../../api/trainingJobs';
import { actionErrorMessage } from '../../stores/useNoticeStore';

const pct = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(1)}%`);
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function Tiles({ m, live = false }) {
  return (
    <div className={`mm-tiles${live ? ' is-live' : ''}`}>
      {[
        ['mAP@50', m?.map50],
        ['Precision', m?.precision],
        ['Recall', m?.recall],
        ['F1', m?.f1],
      ].map(([label, value]) => (
        <div key={label} className="mm-tile">
          <span>{label}</span>
          <b>{pct(value)}</b>
          <i style={{ width: value == null ? 0 : `${Math.max(0, Math.min(100, value * 100))}%` }} />
        </div>
      ))}
    </div>
  );
}

/**
 * Model metrics for "Approved by class" (both measured, nothing predicted):
 * the latest Roboflow model, and the before-training check of the running
 * model on the review samples. While a check runs it is followed every 1.5 s
 * and the four boxes change as each image is done.
 */
export function useModelMetrics(open) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await getModelMetrics());
      setError('');
    } catch (err) {
      setError(actionErrorMessage(err, 'Could not load the model metrics.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    load();
  }, [open, load]);

  useEffect(() => {
    if (!open || !data?.running) return undefined;
    const timer = setInterval(load, 1500);
    return () => clearInterval(timer);
  }, [open, data?.running, load]);

  const check = async (perClass) => {
    setStarting(true);
    setError('');
    try {
      setData(await evaluateModelOnApproved(perClass));
    } catch (err) {
      setError(actionErrorMessage(err, 'Could not start the check.'));
    } finally {
      setStarting(false);
    }
  };

  return { data, loading, error, starting, check };
}

export function LatestModelMetrics({ metrics }) {
  const current = metrics.data?.current || null;
  return (
    <div className="mm-latest">
      <div className="mm-label">
        <b>Latest Roboflow model</b>
        <span>
          {current
            ? `Roboflow v${current.version} · its validation set · ${Number(current.images || 0).toLocaleString('en-US')} images${current.trained_at ? ` · trained ${when(current.trained_at)}` : ''}`
            : metrics.loading ? 'Loading…' : 'Not available from Roboflow right now.'}
        </span>
      </div>
      <Tiles m={current} />
    </div>
  );
}

export function BeforeTrainingMetrics({ metrics, sampleLimit }) {
  const { data, error, starting, check } = metrics;
  const current = data?.current || null;
  const base = data?.baseline || null;
  const running = Boolean(data?.running);
  const progress = base?.progress;
  const live = running || base?.partial;
  const usedLimit = base?.per_class_limit;
  const splits = current?.splits;
  const splitTotal = splits ? Number(splits.train || 0) + Number(splits.valid || 0) + Number(splits.test || 0) : 0;
  const validShare = splitTotal ? Number(splits.valid || 0) / splitTotal : null;
  const validPerClass = validShare === null ? null : Math.round(sampleLimit * validShare);
  const weakest = (base?.per_class || [])
    .filter((c) => c.recall !== null && c.recall !== undefined)
    .sort((a, b) => a.recall - b.recall)
    .slice(0, 3);
  const thin = (base?.per_class || []).filter((c) => c.objects < 10);
  const stale = !live && base?.ok && usedLimit && usedLimit !== sampleLimit;

  let line;
  if (live && progress) {
    line = `Checking${usedLimit ? ` up to ${usedLimit.toLocaleString('en-US')} per class` : ''}: image ${progress.done} of ${progress.total} · ${base.objects} boxes so far`;
  } else if (running) {
    line = 'Starting the check…';
  } else if (base?.ok) {
    line = `Running model (${base.model_file}) on ${base.images} review samples${usedLimit ? ` (up to ${usedLimit.toLocaleString('en-US')} per class)` : ''} · ${base.objects} boxes · ${when(base.evaluated_at)}`;
  } else if (base && !base.ok) {
    line = `Last check failed: ${base.error}`;
  } else {
    line = 'Not checked yet. Runs the model in use on the approved and exported review samples.';
  }

  return (
    <section className="mm" aria-label="Before training">
      <div className="mm-row">
        <div className="mm-label">
          <b>Before training</b>
          <span aria-live="polite">{line}</span>
          {live && progress ? (
            <div className="mm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <i style={{ width: `${(progress.done / progress.total) * 100}%` }} />
            </div>
          ) : null}
          <button type="button" className="mm-btn" onClick={() => check(sampleLimit)} disabled={running || starting}>
            {running || starting ? 'Checking…' : `Check now · ${sampleLimit.toLocaleString('en-US')} per class`}
          </button>
        </div>
        <Tiles m={base?.ok ? base : null} live={live} />
      </div>

      {stale ? (
        <p className="mm-warn">These numbers are for {usedLimit.toLocaleString('en-US')} per class. Press Check now to measure {sampleLimit.toLocaleString('en-US')} per class.</p>
      ) : null}
      {base?.ok && !live && weakest.length ? (
        <p className="mm-note">
          Hardest for the model in use: {weakest.map((c) => `${c.name} ${pct(c.recall)} found (${c.objects} boxes)`).join(' · ')}.
          {' '}These samples include cases the model missed, so they score lower than Roboflow&apos;s validation set.
        </p>
      ) : null}
      {sampleLimit < 100 ? (
        <p className="mm-warn">
          {sampleLimit} per class is small: Roboflow keeps only about {validPerClass ?? Math.round(sampleLimit * 0.2)} per class for
          validation{validShare !== null ? ` (${Math.round(validShare * 100)}% of the images in v${current.version})` : ''}, so the mAP after
          training can change a lot from one run to the next. 100 or more per class gives steadier numbers.
        </p>
      ) : null}
      {base?.ok && !live && thin.length ? (
        <p className="mm-warn">Few boxes for {thin.map((c) => `${c.name} (${c.objects})`).join(', ')}: their numbers are rough.</p>
      ) : null}
      {error ? <p className="mm-warn">{error}</p> : null}
    </section>
  );
}
