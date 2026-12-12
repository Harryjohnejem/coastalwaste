import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import TideLine from '../components/layout/TideLine';
import ModeSwitch from '../components/common/ModeSwitch';
import AccountMenu from '../components/reports/AccountMenu';
import { CleanupCard, KpiCard, MeterRow, dateLabel, fmt, timeLabel } from '../components/reports/TodayReport';
import WasteAlertModal from '../components/resident/WasteAlertModal';
import LiveCameraCard from '../components/resident/LiveCameraCard';
import TaskDetail from '../components/resident/TaskDetail';
import TaskQuickView from '../components/resident/TaskQuickView';
import AlertBell from '../components/resident/AlertBell';
import { COLLECTED, formatWhen, isFieldUser, OPEN, STATUS_LABEL, statusClass, timeAgo, VERIFIED } from '../components/resident/format';
import { acknowledgeTask, getResidentOverview, getResidentTasks } from '../api/cleaningTasks';
import { useAuthStore } from '../stores/useAuthStore';
import usePageVisible from '../hooks/usePageVisible';

/** Tasks follow the cleanup alert at the same 2-second pace as the admin banner. */
const TASKS_POLL_MS = 2000;
/** Numbers follow the Main Dashboard (3 s; one shared 2-second server build). */
const OVERVIEW_POLL_MS = 3000;

const EMPTY = {
  generated_at: null,
  cameras_online: 0,
  cameras_total: 0,
  live_now: { count: 0, classes: [] },
  kpis: {},
  classes: [],
  cameras: [],
  attention: {},
  waste_load: null,
};

function isToday(iso) {
  if (!iso) return false;
  return new Date(iso).toDateString() === new Date().toDateString();
}

/** One list of cleaning tasks (To collect, Awaiting BSI check, or Cleaning Verified). */

function taskLine(t, repeats = 0) {
  if (t.status === VERIFIED) {
    return `Verified ${formatWhen(t.verified_at)}${t.verified_by ? ` by ${t.verified_by}` : ''}`;
  }
  if (t.status === COLLECTED) {
    return `Collected ${formatWhen(t.submitted_at)}${t.submitted_by ? ` · ${t.submitted_by}` : ''}`;
  }
  const back = t.return_note ? ' · returned for re-cleaning' : '';
  const merged = repeats ? ` · ${repeats} repeat alert${repeats === 1 ? '' : 's'} merged` : '';
  return `${formatWhen(t.triggered_at)} · ${t.waste_count} items · ${t.camera_code}${back}${merged}`;
}

function toneOf(status) {
  return status === VERIFIED ? 'is-verified' : status === COLLECTED ? 'is-collected' : 'is-open';
}

function TaskList({ empty, items, selectedId, onOpen, repeats = {}, page = false, emptyTone = '', group = false }) {
  if (items.length === 0) {
    return page ? (
      <div className={`tk-list-empty${emptyTone ? ` ${emptyTone}` : ''}`}>
        <span aria-hidden="true">{emptyTone === 'is-collected' ? '⧗' : '✓'}</span>
        <p>{empty}</p>
      </div>
    ) : <p className="tr-muted rd-empty">{empty}</p>;
  }
  if (page) {
    // Verified: grouped by the day the BSI verified it (Today, Yesterday, Dec 10…).
    const dayOf = (t) => {
      if (!group || !t.verified_at) return null;
      const d = new Date(t.verified_at);
      const today = new Date();
      const y = new Date(); y.setDate(today.getDate() - 1);
      if (d.toDateString() === today.toDateString()) return 'Today';
      if (d.toDateString() === y.toDateString()) return 'Yesterday';
      return d.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
    };
    const counts = items.reduce((acc, t) => { const k = dayOf(t); if (k) acc[k] = (acc[k] || 0) + 1; return acc; }, {});
    let lastDay = null;
    return (
      <ul className="tk-list">
        {items.flatMap((t) => {
          const day = dayOf(t);
          const head = day && day !== lastDay
            ? [<li key={`d-${day}`} className="tk-group"><span>{day}</span><b>{counts[day]}</b></li>]
            : [];
          lastDay = day;
          return [...head, renderItem(t)];
        })}
      </ul>
    );
    function renderItem(t) {
          const thumb = t.before_photo?.url || t.photo_url;
          const n = repeats[t.id] || 0;
          const when = t.status === VERIFIED ? t.verified_at : t.status === COLLECTED ? t.submitted_at : (t.realerted_at || t.triggered_at);
          return (
            <li key={t.id}>
              <button
                type="button"
                className={`tk-item ${toneOf(t.status)}${t.id === selectedId ? ' active' : ''}`}
                onClick={() => onOpen(t.id)}
                aria-expanded={t.id === selectedId}
                title={t.id === selectedId ? 'Click again to close' : 'Open this task'}
              >
                <span className="tk-thumb">
                  {thumb ? <img src={thumb} alt="" loading="lazy" /> : <i aria-hidden="true">📷</i>}
                  <b>{t.waste_count}</b>
                </span>
                <span className="tk-item-main">
                  <span className="tk-item-top">
                    <b>#{t.id} · {t.location || t.camera_code}</b>
                    <time>{timeAgo(when)}</time>
                  </span>
                  <span className="tk-item-sub">{t.status === OPEN ? `Alert ${formatWhen(when)}${t.return_note ? ' · returned by the BSI' : ''}` : taskLine(t)}</span>
                  <span className="tk-tags">
                    <span>{t.camera_code}</span>
                    <span>{t.waste_count} items · limit {t.cleanup_limit}</span>
                    {t.status === OPEN && t.return_note ? <span className="is-bad">Returned</span> : null}
                    {n ? <span className="is-warn">+{n} repeat</span> : null}
                    {t.status === VERIFIED && t.return_count ? <span className="is-warn">returned {t.return_count}×</span> : null}
                  </span>
                </span>
                <span className="tk-chev" aria-hidden="true">›</span>
              </button>
            </li>
          );
    }
  }
  return (
    <ul className="rd-task-ul">
      {items.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            className={`rd-task${t.id === selectedId ? ' active' : ''} ${toneOf(t.status)}`}
            onClick={() => onOpen(t.id)}
            aria-expanded={t.id === selectedId}
            title={t.id === selectedId ? 'Click again to close' : 'Open this task'}
          >
            {t.photo_url ? <img className="rd-task-thumb" src={t.photo_url} alt="" loading="lazy" /> : null}
            <span className="rd-task-main">
              <b>#{t.id} · {t.location || t.camera_code}</b>
              <span>{taskLine(t, repeats[t.id] || 0)}</span>
            </span>
            <span className={statusClass(t.status)}>{STATUS_LABEL[t.status] || t.status}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const TABS = [
  { key: OPEN, label: 'To collect', hint: 'Go and collect the waste', empty: 'Nothing to collect right now.' },
  { key: COLLECTED, label: 'Awaiting BSI', hint: 'Reported, BSI is checking', empty: 'No report waiting for the BSI. Reports you send appear here until the BSI checks them.' },
  { key: VERIFIED, label: 'Verified', hint: 'Cleaning confirmed', empty: 'No cleaning verified yet.' },
];

/** Poll fn every ms while the tab is visible; skip a tick while the last call is still running. */
function usePoll(fn, ms, visible) {
  const running = useRef(false);
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      await fn();
    } finally {
      running.current = false;
    }
  }, [fn]);
  useEffect(() => {
    if (!visible) return undefined;
    run();
    const id = setInterval(run, ms);
    window.addEventListener('focus', run);
    return () => {
      clearInterval(id);
      window.removeEventListener('focus', run);
    };
  }, [visible, ms, run]);
  return run;
}

/** One pop-up per alert: the task, plus its latest repeat alert and BSI return. */
function alertKey(t) {
  return `${t.id}|${t.realerted_at || ''}|${t.returned_at || ''}`;
}

/**
 * view="dashboard": the Implementor/Resident Dashboard.
 * view="tasks": its own page (/resident/tasks) with only "Cleaning tasks and
 * alerts", opened by "N areas need collection" (?task=<id> selects a task).
 */
export default function ResidentDashboard({ view = 'dashboard' }) {
  const user = useAuthStore((s) => s.user);
  const visible = usePageVisible();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const tasksPage = view === 'tasks';
  const goTasks = (id) => navigate(id ? `/resident/tasks?task=${id}` : '/resident/tasks');

  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState('');
  const [tasks, setTasks] = useState([]);
  const [tasksLoaded, setTasksLoaded] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  // Closed in this tab before the server confirmed it, so the modal does not flash back.
  const [dismissed, setDismissed] = useState(() => new Set());
  const [ackBusy, setAckBusy] = useState(false);
  const tasksRef = useRef(null);
  const detailRef = useRef(null);

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await getResidentOverview());
      setOverviewError('');
    } catch (err) {
      if (err.response?.status !== 401) setOverviewError('Could not refresh the numbers. Showing the last ones.');
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const data = await getResidentTasks();
      setTasks(data?.tasks || []);
    } catch {
      // Keep the last list; the next poll tries again.
    } finally {
      setTasksLoaded(true);
    }
  }, []);

  const refreshOverview = usePoll(loadOverview, OVERVIEW_POLL_MS, visible);
  const refreshTasks = usePoll(loadTasks, TASKS_POLL_MS, visible);

  // Newest open task this resident has not acknowledged yet. A repeat alert or a
  // BSI return makes a new key, so the pop-up shows again in an open tab too.
  const pending = useMemo(
    () => tasks.filter((t) => t.status === OPEN && !t.acknowledged && !dismissed.has(alertKey(t))),
    [tasks, dismissed],
  );
  const alertTask = pending[0] || null;
  const openTasks = tasks.filter((t) => t.status === OPEN);
  const collectedTasks = tasks.filter((t) => t.status === COLLECTED);
  // Repeat alerts of the same camera are kept as "Duplicate" and counted on the task they belong to.
  const repeats = tasks.reduce((acc, t) => {
    if (t.duplicate_of) acc[t.duplicate_of] = (acc[t.duplicate_of] || 0) + 1;
    return acc;
  }, {});
  const doneTasks = tasks.filter((t) => t.status === VERIFIED);
  const verifiedToday = doneTasks.filter((t) => isToday(t.verified_at)).length;
  const selected = tasks.find((t) => t.id === selectedId) || null;
  const tabItems = { [OPEN]: openTasks, [COLLECTED]: collectedTasks, [VERIFIED]: doneTasks };
  // One list at a time, so the page does not grow with every task. Opens on the
  // first tab that has work, and follows the task chosen (e.g. from the alert).
  const [tab, setTab] = useState(null);
  const activeTab = tab || (openTasks.length ? OPEN : collectedTasks.length ? COLLECTED : VERIFIED);
  useEffect(() => {
    if (selected && TABS.some((tb) => tb.key === selected.status)) setTab(selected.status);
  }, [selected?.id, selected?.status]);

  const acknowledge = async (task) => {
    setDismissed((prev) => new Set(prev).add(alertKey(task)));
    setAckBusy(true);
    try {
      await acknowledgeTask(task.id);
    } catch {
      // The local mark keeps it closed in this tab.
    } finally {
      setAckBusy(false);
    }
  };

  const openTask = (id) => {
    setSelectedId(id);
    requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  // In the task list: click the open task again to close it. Closing plays a
  // short fade/slide out first; opening fades/slides in (CSS).
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);
  useEffect(() => () => clearTimeout(closeTimer.current), []);
  const toggleTask = (id) => {
    clearTimeout(closeTimer.current);
    if (id === selectedId && !closing) {
      setClosing(true);
      closeTimer.current = setTimeout(() => {
        setSelectedId(null);
        setClosing(false);
      }, 200);
      return;
    }
    setClosing(false);
    openTask(id);
  };

  // A new task opens at its top, not where the last one was scrolled to.
  useEffect(() => {
    if (detailRef.current) detailRef.current.scrollTop = 0;
  }, [selectedId]);

  const scrollToTasks = () => tasksRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Tasks page: open the task named in the link (or the first one to collect) once.
  const picked = useRef(false);
  useEffect(() => {
    if (!tasksPage || picked.current || !tasksLoaded) return;
    picked.current = true;
    const wanted = Number(params.get('task'));
    const first = tasks.find((t) => t.id === wanted) || tasks.find((t) => t.status === OPEN);
    if (first) setSelectedId(first.id);
  }, [tasksPage, tasksLoaded, tasks, params]);


  // Quick view (no scrolling): from "N areas need collection" and the bell.
  const [quick, setQuick] = useState({ open: false, ids: [], taskId: null });
  const openQuick = (list, taskId) => setQuick({ open: true, ids: list.map((t) => t.id), taskId });
  const quickTasks = quick.ids.map((id) => tasks.find((t) => t.id === id)).filter(Boolean);

  if (user && !isFieldUser(user)) {
    // Staff accounts belong on the main dashboard.
    return <Navigate to="/" replace />;
  }

  const dashTitle = String(user?.role || '').toLowerCase() === 'resident' ? 'Resident Dashboard' : 'Implementor Dashboard';
  const report = overview || EMPTY;
  const k = report.kpis || {};
  const cameras = report.cameras || [];
  const cameraTotal = cameras.reduce((sum, c) => sum + (c.count || 0), 0);
  const attention = report.attention || {};
  const liveClasses = (report.live_now?.classes || []).slice().sort((a, b) => b.count - a.count);
  const todayClasses = (report.classes || []).slice().sort((a, b) => b.count - a.count).slice(0, 6);
  const classMax = Math.max(1, ...todayClasses.map((c) => c.count));

  return (
    <>
      <TideLine />
      <div className="today-page resident-dash">
        <div className="today-report">
          <div className="tr-shell">
            <div className="tr-top">
              <div className="tr-crumbs">
                <img className="tr-logo" src="/brgy-gracia-seal.jpg" alt="Barangay Gracia seal" />
                <span>Brgy. Gracia</span>
                <span aria-hidden="true">/</span>
                {tasksPage ? (
                  <>
                    <button type="button" className="rd-crumb-link" onClick={() => navigate('/resident')}>{dashTitle}</button>
                    <span aria-hidden="true">/</span>
                    <b>Cleaning tasks</b>
                  </>
                ) : <b>{dashTitle}</b>}
              </div>
              <div className="tr-top-right">
                <span className="tr-updated">
                  {report.generated_at
                    ? `Updated ${timeLabel(report.generated_at)}`
                    : <><span className="tr-spinner" aria-hidden="true" /> Loading…</>}
                </span>
                <ModeSwitch className="tr-mode" />
                <AlertBell
                  tasks={tasks}
                  onOpen={(t) => openQuick([t], t.id)}
                  onSeeAll={() => (tasksPage ? scrollToTasks() : goTasks())}
                />
                <AccountMenu />
              </div>
            </div>

            <div className="tr-title-row">
              <div className="tr-title">
                <span className="tr-badge" aria-hidden="true">
                  {/* Field card: same line style as the Main Dashboard's report sheet. */}
                  <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="6" y="9" width="36" height="30" rx="4" />
                    <circle cx="17" cy="21" r="4.5" />
                    <path d="M9.5 34c1.2-4.3 4-6.5 7.5-6.5s6.3 2.2 7.5 6.5" />
                    <path d="M28 18h9M28 24h9M28 30h6" />
                  </svg>
                </span>
                <div>
                  <div className="tr-title-line">
                    <h2>{tasksPage ? 'Cleaning Tasks and Alerts' : dashTitle}</h2>
                    <span className="tr-live">
                      <i />
                      {report.generated_at ? `Live · ${report.cameras_online}/${report.cameras_total} cameras` : 'Connecting…'}
                    </span>
                  </div>
                  <p>{tasksPage
                    ? 'Opened by the same cleanup alert the BSI receives. You report Collected; the BSI verifies on the live camera feed.'
                    : `Paco Beach · ${dateLabel(report.generated_at)} · Hello, ${user?.name || 'Implementor'}`}</p>
                </div>
              </div>
              <div className="tr-actions">
                {tasksPage ? (
                  <button type="button" className="tr-btn is-dark" onClick={() => navigate('/resident')}>
                    ← Back to dashboard
                  </button>
                ) : openTasks.length ? (
                  <button type="button" className="tr-btn rd-btn-alert" onClick={() => goTasks(openTasks[0].id)}>
                    {openTasks.length === 1 ? '1 area needs collection' : `${openTasks.length} areas need collection`}
                  </button>
                ) : null}
              </div>
            </div>

            {overviewError ? <p className="tr-error">{overviewError}</p> : null}

            {tasksPage ? null : (
            <div className="tr-kpis">
              <KpiCard
                tone="blue"
                label="DETECTIONS TODAY"
                value={fmt(k.detections?.value)}
                delta={k.detections?.delta_percent}
                note="vs same time yesterday"
                spark={k.detections?.spark}
              />
              <KpiCard
                tone="amber"
                label="STILL ON THE BEACH"
                value={fmt(k.present?.value)}
                chip={k.present?.long_present ? { text: `${fmt(k.present.long_present)} over 1 h`, bad: true } : { text: 'all recent', bad: false }}
                note={k.present?.long_present ? 'waiting for cleanup' : 'nothing waiting over an hour'}
                spark={k.present?.spark}
              />
              <KpiCard
                tone="slate"
                label="CLEANING TASKS TO DO"
                value={fmt(openTasks.length)}
                chip={openTasks.length ? { text: 'please collect', bad: true } : { text: 'all clear', bad: false }}
                note={collectedTasks.length ? `${fmt(collectedTasks.length)} awaiting BSI check` : 'from the cleanup alert'}
                spark={[]}
              />
              <KpiCard
                tone="teal"
                label="CLEANINGS VERIFIED TODAY"
                value={fmt(verifiedToday)}
                chip={{ text: 'by BSI · live feed', bad: false }}
                note={`${fmt(k.verified?.value)} waste records verified today`}
                spark={k.cleaned?.spark}
              />
            </div>
            )}

            {tasksPage ? null : (() => {
              const next = openTasks[0];
              const waiting = collectedTasks[0];
              const tone = next ? 'is-open' : waiting ? 'is-collected' : 'is-clear';
              const thumb = next?.before_photo?.url;
              return (
                <section className={`rd-status ${tone}`} aria-live="polite">
                  {thumb ? (
                    <button type="button" className="rd-status-thumb" onClick={() => goTasks(next.id)} title="Open this task">
                      <img src={thumb} alt="" />
                      <b>{next.waste_count}</b>
                    </button>
                  ) : (
                    <span className="rd-status-icon" aria-hidden="true">{next ? '!' : waiting ? '⧗' : '✓'}</span>
                  )}
                  <div className="rd-status-main">
                    {next ? (
                      <>
                        <small>{next.return_note ? 'Returned by the BSI · collect again' : 'Cleanup needed'}</small>
                        <b>Task #{next.id} · {next.location || 'Paco Beach'} · {next.camera_code}</b>
                        <span>
                          {next.waste_count} waste items (limit {next.cleanup_limit}) · alert {timeAgo(next.realerted_at || next.triggered_at)}
                          {openTasks.length > 1 ? ` · ${openTasks.length - 1} more area${openTasks.length === 2 ? '' : 's'} waiting` : ''}
                          {next.return_note ? ` · BSI note: “${next.return_note}”` : ''}
                        </span>
                      </>
                    ) : waiting ? (
                      <>
                        <small>Awaiting BSI</small>
                        <b>Task #{waiting.id} was reported Collected · the BSI is checking</b>
                        <span>Sent {timeAgo(waiting.submitted_at)}{collectedTasks.length > 1 ? ` · ${collectedTasks.length} reports waiting` : ''}. Nothing else to collect right now.</span>
                      </>
                    ) : (
                      <>
                        <small>All clear</small>
                        <b>No area needs collection right now</b>
                        <span>{verifiedToday ? `${verifiedToday} cleaning${verifiedToday === 1 ? '' : 's'} verified today. ` : ''}You will get a pop-up and an email when an area reaches the cleanup limit.</span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="rd-status-btn"
                    onClick={() => goTasks(next?.id || waiting?.id)}
                  >
                    {next ? 'Open task ›' : waiting ? 'View report ›' : 'View tasks ›'}
                  </button>
                </section>
              );
            })()}

            <div className={`tr-grid${tasksPage ? ' rd-tasks-page' : ' rd-dash-grid'}`}>
              <div className="tr-main">
                {tasksPage ? null : <LiveCameraCard cameras={cameras} />}

                {/* On the dashboard the tasks have their own page (/resident/tasks). */}
                {tasksPage ? (
                <section className="rd-tasks tk-page" ref={tasksRef}>
                  <div className="tk-stats" role="tablist" aria-label="Cleaning tasks">
                    {TABS.map((tb) => {
                      const n = tabItems[tb.key].length;
                      const sub = tb.key === VERIFIED ? `${verifiedToday} today` : tb.hint;
                      return (
                        <button
                          key={tb.key}
                          type="button"
                          role="tab"
                          aria-selected={activeTab === tb.key}
                          className={`tk-stat ${toneOf(tb.key)}${activeTab === tb.key ? ' is-active' : ''}`}
                          onClick={() => { setTab(tb.key); setClosing(false); setSelectedId(tabItems[tb.key][0]?.id ?? null); }}
                        >
                          <span className="tk-stat-label"><i aria-hidden="true" />{tb.label}</span>
                          <b>{n}</b>
                          <small>{sub}</small>
                        </button>
                      );
                    })}
                  </div>

                  <div className="tk-grid">
                    <div className="tr-card tk-list-card">
                      <header className="tk-list-head">
                        <h3>{TABS.find((tb) => tb.key === activeTab)?.label}</h3>
                        <span>{tabItems[activeTab].length} task{tabItems[activeTab].length === 1 ? '' : 's'} · newest first</span>
                      </header>
                      <div className="tk-list-scroll">
                        {!tasksLoaded ? (
                          <p className="tr-muted rd-empty">Loading…</p>
                        ) : tasks.length === 0 ? (
                          <div className="tk-list-empty">
                            <span aria-hidden="true">✓</span>
                            <p>No waste accumulation alerts yet. When an area reaches the cleanup limit, a warning appears in the middle of this page.</p>
                          </div>
                        ) : (
                          <TaskList
                            page
                            group={activeTab === VERIFIED}
                            emptyTone={toneOf(activeTab)}
                            empty={TABS.find((tb) => tb.key === activeTab)?.empty}
                            items={tabItems[activeTab]}
                            selectedId={closing ? null : selectedId}
                            onOpen={toggleTask}
                            repeats={activeTab === OPEN ? repeats : {}}
                          />
                        )}
                      </div>
                    </div>
                    <div className="tr-card tk-detail-card" ref={detailRef}>
                      {selected && selected.status === activeTab ? (
                        <div key={selected.id} className={`rd-anim${closing ? ' is-out' : ''}`}>
                          <TaskDetail task={selected} onSubmitted={refreshTasks} />
                        </div>
                      ) : activeTab === COLLECTED && tasksLoaded && collectedTasks.length === 0 ? (
                        <div className="tk-pick tk-flow rd-anim">
                          <span className="tk-pick-icon is-amber" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M6 2h12M6 22h12M7 2v4.5a5 5 0 0 0 2 4L12 12l3-1.5a5 5 0 0 0 2-4V2M7 22v-4.5a5 5 0 0 1 2-4L12 12l3 1.5a5 5 0 0 1 2 4V22" />
                            </svg>
                          </span>
                          <h4>No report is waiting for the BSI</h4>
                          <p>A task comes here after you send its Report Collected. It stays here until the BSI checks the live camera feed.</p>
                          <ol className="tk-flow-steps">
                            <li className="is-open"><i>1</i><b>To collect</b><span>Collect the waste and send a photo</span></li>
                            <li className="is-collected"><i>2</i><b>Awaiting BSI</b><span>The BSI compares it with the live camera</span></li>
                            <li className="is-verified"><i>3</i><b>Verified</b><span>Or returned to To collect with a note</span></li>
                          </ol>
                          {openTasks.length ? (
                            <button type="button" className="tk-pick-btn is-red" onClick={() => { setTab(OPEN); openTask(openTasks[0].id); }}>
                              {openTasks.length === 1 ? '1 task to collect' : `${openTasks.length} tasks to collect`} · open #{openTasks[0].id}
                            </button>
                          ) : null}
                        </div>
                      ) : activeTab === VERIFIED && tasksLoaded && doneTasks.length === 0 ? (
                        <div className="tk-pick rd-anim">
                          <span className="tk-pick-icon is-teal" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z" />
                              <path d="m8.5 12 2.4 2.4 4.6-4.8" />
                            </svg>
                          </span>
                          <h4>No cleaning verified yet</h4>
                          <p>When the BSI confirms an area is clean on the live camera feed, the task is listed here with its Before and After.</p>
                        </div>
                      ) : (
                        <div className="tk-pick rd-anim">
                          <span className="tk-pick-icon" aria-hidden="true">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
                              <rect x="9" y="3" width="6" height="4" rx="1" />
                              <path d="m9 14 2 2 4-4" />
                            </svg>
                          </span>
                          <h4>Select a cleaning task</h4>
                          <p>Choose a task on the left to see the camera frame at the alert, then report it as Collected with a photo.</p>
                          {tabItems[activeTab][0] ? (
                            <button type="button" className="tk-pick-btn" onClick={() => openTask(tabItems[activeTab][0].id)}>
                              Open #{tabItems[activeTab][0].id} · {tabItems[activeTab][0].location || tabItems[activeTab][0].camera_code}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
                ) : null}
              </div>

              {tasksPage ? null : (
              <aside className="tr-side">
                <CleanupCard load={report.waste_load} />

                <section className="tr-card">
                  <header className="tr-card-head">
                    <h3>Waste on camera now</h3>
                    <span className="tr-muted">{fmt(report.live_now?.count)} items</span>
                  </header>
                  {liveClasses.length ? (
                    <ul className="rd-chips">
                      {liveClasses.map((c) => (
                        <li key={c.name}><span>{c.name}</span><b>{fmt(c.count)}</b></li>
                      ))}
                    </ul>
                  ) : (
                    <p className="tr-muted tr-live-empty">Nothing on camera right now.</p>
                  )}
                  <div className="tr-section-label rd-gap">FOUND TODAY</div>
                  {todayClasses.length ? (
                    todayClasses.map((c) => (
                      <MeterRow key={c.name} label={c.name} value={c.count} max={classMax} tone="teal" />
                    ))
                  ) : (
                    <p className="tr-muted">No waste found today yet.</p>
                  )}
                </section>

                <section className="tr-card">
                  <header className="tr-card-head">
                    <h3>Where it was found</h3>
                    <span className="tr-muted">{fmt(cameraTotal)} on camera now</span>
                  </header>
                  <div className="tr-section-label">BY CAMERA — PACO BEACH</div>
                  {cameras.length === 0 ? <p className="tr-muted">No cameras yet.</p> : null}
                  {cameras.map((c) => (
                    <div key={c.code}>
                      <MeterRow
                        label={`${c.code}${c.name ? ` · ${c.name}` : ''}`}
                        value={c.count}
                        max={Math.max(1, ...cameras.map((x) => x.count))}
                        tone="teal"
                      />
                      <div className={`tr-stream${c.streaming && c.detection_on !== false ? ' is-on' : ''}`}>
                        <i aria-hidden="true" />
                        {!c.streaming
                          ? 'Stream offline'
                          : c.detection_on === false
                            ? 'Detection off'
                            : `Streaming · ${fmt(c.today)} found today`}
                      </div>
                    </div>
                  ))}
                  <div className="tr-section-label">NEEDS ATTENTION</div>
                  <MeterRow
                    label={`Still on the beach over ${attention.long_present_minutes || 60} min`}
                    value={attention.long_present || 0}
                    max={Math.max(1, attention.long_present || 0)}
                    tone="amber"
                  />
                </section>
              </aside>
              )}
            </div>
          </div>
        </div>
      </div>

      <TaskQuickView
        open={quick.open}
        tasks={quickTasks}
        initialId={quick.taskId}
        onClose={() => setQuick((q) => ({ ...q, open: false }))}
        onSubmitted={() => { refreshTasks?.(); refreshOverview?.(); }}
        onShowInList={(id) => { setQuick((q) => ({ ...q, open: false })); if (tasksPage) openTask(id); else goTasks(id); }}
      />

      <WasteAlertModal
        task={alertTask}
        more={Math.max(0, pending.length - 1)}
        busy={ackBusy}
        onView={async () => {
          if (!alertTask) return;
          const t = alertTask;
          await acknowledge(t);
          openQuick([t], t.id);
        }}
        onAcknowledge={() => alertTask && acknowledge(alertTask)}
      />
    </>
  );
}
