import { CATEGORY_BY_CLASS, LIVE_EXCLUDED_CLASSES, PARENT_CATEGORIES, WASTE_CLASSES } from '../constants';
import { createReport } from '../api/reports';

/**
 * Classes on the report: every known class (the model's and the waste
 * catalog's) except the excluded ones. Read each time, so new classes show.
 */
function datasetClasses() {
  return WASTE_CLASSES.filter((name) => !LIVE_EXCLUDED_CLASSES.includes(name));
}
/** Month rows on the form; older months are summed in one row so it fits one long bond page. */
const MONTH_ROW_COUNT = 12;

const BSI_TITLE = 'Barangay Sanitary Inspector';
const REPORT_LOCATION = 'Paco Beach, Barangay Gracia';
const OBSERVATION_HINT =
  'Observations regarding the monitoring results, detected waste trends, or notable incidents during the selected monitoring period may be recorded here by the Barangay Sanitary Inspector.';
const RECOMMENDATION_HINT =
  'Recommendations for coastal waste management, clean-up activities, and monitoring improvements may be provided here by the Barangay Sanitary Inspector.';

const REPORT_FOOTER =
  'This report contains all waste detections recorded during the selected monitoring period. For additional details, captured images, and interactive analytics, please access the Coastal Waste Monitoring and Reporting System dashboard.';

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function avgConfidence(detections) {
  const nums = (detections || [])
    .map((d) => Number(d.confidence))
    .filter((n) => !Number.isNaN(n));
  if (!nums.length) return null;
  const avg = nums.reduce((s, n) => s + (n <= 1 ? n * 100 : n), 0) / nums.length;
  return Math.round(avg * 10) / 10;
}

function qty(d) {
  const n = Number(d?.count ?? d?.quantity ?? 1);
  return Number.isNaN(n) ? 1 : n;
}

export function datasetClassOf(det) {
  const raw = String(det?.dataset_class || det?.waste_subtype || det?.class || '').trim();
  if (!raw) return '';
  return datasetClasses().find((name) => name.toLowerCase() === raw.toLowerCase()) || raw;
}

export function parentCategoryOf(det) {
  const name = datasetClassOf(det);
  if (name && CATEGORY_BY_CLASS[name]) return CATEGORY_BY_CLASS[name];
  return String(det?.waste_category || det?.parent_category || '').trim();
}

function namesInOrder(preferred, counts, { onlyPositiveExtras = false } = {}) {
  const extras = Object.keys(counts || {}).filter((name) => {
    if (preferred.includes(name)) return false;
    return onlyPositiveExtras ? (counts[name] || 0) > 0 : true;
  });
  return [...preferred, ...extras];
}

function categoryCounts(detections) {
  const counts = Object.fromEntries(PARENT_CATEGORIES.map((name) => [name, 0]));
  (detections || []).forEach((d) => {
    const name = parentCategoryOf(d);
    if (!name) return;
    counts[name] = (counts[name] || 0) + qty(d);
  });
  return counts;
}

function detectionDateKey(d) {
  const raw = d?.detected_at || d?.detected_at_iso || '';
  const iso = d?.detected_at_iso;
  const dt = iso ? new Date(iso) : new Date(String(raw).replace(' ', 'T'));
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(raw).slice(0, 10) || '—';
}

/**
 * Cameras named on the form. `selected` is what the report was made for
 * (All Cameras -> every camera; one camera -> that camera), so the form shows
 * it even when the period has no records. Without it, the cameras in the records.
 */
function cameraList(detections, selected) {
  const chosen = (Array.isArray(selected) ? selected : String(selected || '').split(','))
    .map((id) => String(id || '').trim())
    .filter(Boolean);
  if (chosen.length) return [...new Set(chosen)].sort().join(', ');
  const ids = [...new Set((detections || []).map((d) => d.camera_id).filter(Boolean))];
  return ids.length ? ids.sort().join(', ') : '—';
}

function classCounts(detections) {
  const counts = Object.fromEntries(datasetClasses().map((name) => [name, 0]));
  (detections || []).forEach((d) => {
    const name = datasetClassOf(d);
    if (!name) return;
    counts[name] = (counts[name] || 0) + qty(d);
  });
  return counts;
}

const CLASS_ACTIONS = {
  'Plastic Wrapper':
    'Review camera frames where plastic wrappers repeat and check whether a nearby bin or a short waste-disposal reminder at that stretch of Paco Beach is practical.',
  'Plastic Cellophane':
    'Inspect the same shoreline segment on the next patrol for leftover film and note whether it is washing in or being left on site.',
  'Plastic Bottle':
    'Check whether bottle drop-off or a recycling point is available near the hotspot camera, then schedule a collection pass if bottles keep appearing.',
  'Plastic Bag':
    'Walk the monitored stretch after the next high-use period and collect bags before they move into the waterline.',
  Ecobag:
    'Confirm whether reusable bags are being discarded at the monitored point and include that location in the next cleanup round.',
  'Plastic Cup':
    'Look for nearby stalls or gathering spots that leave cups, and add that point to the inspection route.',
  'Plastic Spoon':
    'Collect plastic spoons on the next shoreline walk and keep them with other small plastic utensils.',
  'Styro Cup':
    'Include styro cups in the next shoreline walk; they fragment easily if left in place.',
  Styrofoam:
    'Prioritize foam pieces in the next collection — they break up quickly once they reach the water.',
  Can:
    'Add the hotspot camera location to the next metal/recyclable pickup rather than mixing cans with mixed trash.',
  Cardboard:
    'If cardboard is clustering near one camera, check for dumped packaging after events and collect it before rain.',
  'Paper Bag':
    'Collect paper bags on the next patrol; they are easier to recover while still dry.',
  'Paper Drink Carton':
    'Treat drink cartons as a separate recyclable stream at the next collection if they keep appearing at the same camera.',
  'Glass Bottle':
    'Handle glass bottles on a dedicated pickup so fragments are not left on the sand.',
  'Face Mask':
    'Bag masks separately during the next inspection; do not mix them with general recyclables.',
};

function recommendationFor(top, grand, comparison) {
  if (!top) {
    return 'Continue scheduled monitoring at Paco Beach and review camera views if waste is visible but not recorded.';
  }
  const specific = CLASS_ACTIONS[top] || `Focus the next inspection on recorded ${top} at Paco Beach.`;
  const volume =
    grand >= 20
      ? ' Recorded counts for this period are high enough to schedule a collection pass.'
      : ' Keep daily monitoring and collect when the same class appears again at the same camera.';
  let trend = '';
  if (comparison?.direction === 'up' && comparison.percent != null) {
    trend = ` Counts rose ${comparison.percent}% versus the previous equivalent period, so treat this as an increase to watch, not proof that one action will clear the shoreline.`;
  } else if (comparison?.direction === 'down' && comparison.percent != null) {
    trend = ` Counts fell ${comparison.percent}% versus the previous equivalent period; keep the same inspection points until the decline holds.`;
  }
  return `${specific}${volume}${trend}`;
}

export function buildMonitoringNotes(detections, options = {}) {
  const list = (detections || []).filter((d) => datasetClassOf(d));
  const totals = classCounts(list);
  const ranked = namesInOrder(datasetClasses(), totals, { onlyPositiveExtras: true })
    .filter((name) => totals[name] > 0)
    .sort((a, b) => totals[b] - totals[a]);
  const grand = ranked.reduce((sum, name) => sum + totals[name], 0);
  const avg = avgConfidence(list);
  const periodLabel = options.periodLabel || 'the selected monitoring period';
  const comparison = options.comparison || null;

  if (!list.length || grand === 0) {
    return {
      observation: `No recorded waste detections for ${periodLabel} at Paco Beach, Barangay Gracia. Charts and exports for this view are empty because no matching database records were found.`,
      recommendation:
        'Continue scheduled coastal monitoring. If waste is visible on the live cameras, review detection settings and confirm the cameras are recording before assuming the shoreline is clear.',
    };
  }

  const categories = categoryCounts(list);
  const top = ranked[0];
  const topShare = grand > 0 ? Math.round((totals[top] / grand) * 100) : 0;
  const cameras = [...new Set(list.map((d) => d.camera_id).filter(Boolean))];
  const cameraText = cameras.length ? cameras.join(', ') : 'the configured cameras';
  const notVisible = list.filter((d) => d.status === 'No Longer Visible' || d.status === 'Confirmed Cleaned').length;
  const verified = list.filter((d) => d.status === 'Cleaning Verified').length;
  const trendText =
    comparison?.direction === 'up' && comparison.percent != null
      ? `That is ${comparison.percent}% more than the previous equivalent period (${comparison.previous} recorded).`
      : comparison?.direction === 'down' && comparison.percent != null
        ? `That is ${comparison.percent}% fewer than the previous equivalent period (${comparison.previous} recorded).`
        : comparison?.label === 'No previous records to compare'
          ? 'There were no matching records in the previous equivalent period, so a percentage change is not shown.'
          : comparison?.direction === 'same'
            ? 'The count is unchanged versus the previous equivalent period.'
            : '';

  const observation = [
    `For ${periodLabel}, ${list.length} recorded detection${list.length === 1 ? '' : 's'} (${grand} item${grand === 1 ? '' : 's'}) were logged at Paco Beach from ${cameraText}.`,
    top ? `${top} was the most frequent classification (${totals[top]} records, ${topShare}% of this view).` : '',
    namesInOrder(PARENT_CATEGORIES, categories, { onlyPositiveExtras: true })
      .filter((name) => categories[name] > 0)
      .map((name) => `${name} ${categories[name]}`)
      .join(', ')
      ? `Categories in this view: ${namesInOrder(PARENT_CATEGORIES, categories, { onlyPositiveExtras: true })
          .filter((name) => categories[name] > 0)
          .map((name) => `${name} ${categories[name]}`)
          .join(', ')}.`
      : '',
    avg != null
      ? `Mean detector confidence on these records was ${avg}% (score of the saved detection, not model accuracy).`
      : '',
    trendText,
    notVisible
      ? `${notVisible} record${notVisible === 1 ? '' : 's'} ${notVisible === 1 ? 'is' : 'are'} marked No Longer Visible because the object left the camera view — that is inferred disappearance, not verified physical cleaning.`
      : '',
    verified
      ? `${verified} record${verified === 1 ? '' : 's'} ${verified === 1 ? 'has' : 'have'} Cleaning Verified, after the implementor reported the waste collected and the BSI verified it on the live camera feed.`
      : 'No record has Cleaning Verified in this period; no collection report was verified by the BSI.',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    observation,
    recommendation: recommendationFor(top, grand, comparison),
  };
}

export function buildDailyNotes(detections) {
  const groups = {};
  (detections || []).forEach((d) => {
    const key = detectionDateKey(d);
    if (!key || key === '—') return;
    if (!groups[key]) groups[key] = [];
    groups[key].push(d);
  });
  return Object.keys(groups)
    .sort()
    .reverse()
    .map((date) => {
      const notes = buildMonitoringNotes(groups[date]);
      const count = groups[date].reduce((s, d) => s + qty(d), 0);
      return { date, count, ...notes };
    });
}

function durationLabel(detections) {
  const times = (detections || [])
    .map((d) => {
      const iso = d.detected_at_iso;
      const t = iso ? new Date(iso) : new Date(String(d.detected_at || '').replace(' ', 'T'));
      return t.getTime();
    })
    .filter((n) => !Number.isNaN(n));
  if (times.length < 2) return '—';
  const ms = Math.max(...times) - Math.min(...times);
  const hours = Math.max(1, Math.round(ms / 36e5));
  return `${hours} hour${hours === 1 ? '' : 's'}`;
}

export function nextReportNumber() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const t = String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
  return `CWMR-${y}${m}${day}-${t}`;
}

/** The shared station account is the BSI's, so the form names the position instead of "Admin". */
function generatedByLabel(name) {
  const value = String(name || '').trim();
  return !value || /^(admin|administrator)$/i.test(value) || value.includes('@') ? BSI_TITLE : value;
}

/** "2026-12" -> "December 2026" */
function monthText(key) {
  const d = new Date(`${key}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? key : d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/** "Plastic Bottle", "Can" -> "Plastic bottle, can", as on the printed form. */
function exampleText(names) {
  return names.map((name, i) => (i === 0 ? name.charAt(0).toUpperCase() + name.slice(1).toLowerCase() : name.toLowerCase())).join(', ');
}

/**
 * Every number and text of the monitoring report. The digital form on the Main
 * Dashboard, the printed form and the e-mailed PDF all come from here.
 */
export function buildReportData({
  generatedBy,
  cameras,
  monitoringPeriod,
  remarks,
  recommendations,
  stats = {},
  detections = [],
}) {
  const now = new Date();
  const list = (detections || []).filter((d) => datasetClassOf(d));
  const avg = avgConfidence(detections);
  const categoryTotals = categoryCounts(list);
  const grand = Object.values(categoryTotals).reduce((s, n) => s + (n || 0), 0);
  const period = monitoringPeriod
    || now.toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' });
  const auto = buildMonitoringNotes(list, { periodLabel: period });
  const categories = namesInOrder(PARENT_CATEGORIES, categoryTotals, { onlyPositiveExtras: true });

  // Common examples: the classes the detector records, plus any other class found in the records.
  const examples = Object.fromEntries(categories.map((category) => [
    category,
    datasetClasses().filter((name) => CATEGORY_BY_CLASS[name] === category),
  ]));
  const byMonth = {};
  list.forEach((d) => {
    const category = parentCategoryOf(d);
    if (!category) return;
    const name = datasetClassOf(d);
    const known = examples[category] || (examples[category] = []);
    if (!known.some((item) => item.toLowerCase() === name.toLowerCase())) known.push(name);
    const key = detectionDateKey(d).slice(0, 7);
    if (!byMonth[key]) byMonth[key] = {};
    byMonth[key][category] = (byMonth[key][category] || 0) + qty(d);
  });

  // Oldest to newest. Too many months: the latest ones, after one "Earlier" row,
  // so TOTAL still covers every month.
  const keys = Object.keys(byMonth).sort();
  const shown = keys.length <= MONTH_ROW_COUNT ? keys : keys.slice(keys.length - (MONTH_ROW_COUNT - 1));
  const earlier = keys.slice(0, keys.length - shown.length);
  const monthRow = (label, monthKeys) => {
    const counts = Object.fromEntries(categories.map((category) => [
      category,
      monthKeys.reduce((sum, key) => sum + (byMonth[key][category] || 0), 0),
    ]));
    return { label, counts, total: Object.values(counts).reduce((sum, n) => sum + n, 0) };
  };
  const months = shown.map((key) => monthRow(monthText(key), [key]));
  const totals = classCounts(list);
  if (earlier.length) months.unshift(monthRow(`Earlier (${earlier.length} month${earlier.length === 1 ? '' : 's'})`, earlier));

  return {
    cameras: cameraList(detections, cameras),
    location: REPORT_LOCATION,
    // The place has its own cell, so it is not repeated in the period.
    period: period.replace(`${REPORT_LOCATION} · `, ''),
    generatedAt: now.toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short' }),
    generatedBy: generatedByLabel(generatedBy),
    averageConfidence: avg != null ? `${avg}%` : '—',
    duration: durationLabel(detections),
    categories,
    summary: categories.map((category) => ({
      category,
      examples: exampleText(examples[category] || []),
      total: categoryTotals[category] || 0,
    })),
    grandTotal: grand,
    today: Number(stats.detections ?? 0),
    events: list.length,
    months,
    // Shown only on the digital form (Main Dashboard).
    classes: namesInOrder(datasetClasses(), totals, { onlyPositiveExtras: true }).map((name) => ({
      name,
      category: CATEGORY_BY_CLASS[name]
        || list.map((d) => (datasetClassOf(d) === name ? parentCategoryOf(d) : '')).find(Boolean)
        || '',
      count: totals[name] || 0,
    })),
    allTime: Number(stats.total_detections ?? grand),
    notVisible: list.filter((d) => d.status === 'No Longer Visible' || d.status === 'Confirmed Cleaned').length,
    verified: list.filter((d) => d.status === 'Cleaning Verified').length,
    observations: remarks || auto.observation,
    recommendations: recommendations || auto.recommendation,
  };
}

/** Styles of the printed form. */
const REPORT_SHEET_CSS = `
  .cwr, .cwr * { box-sizing: border-box; }
  .cwr { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; font-size: 10.5px; line-height: 1.3; }
  .cwr table { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 0 0 14px; }
  .cwr td, .cwr th { border: 1px solid #000; padding: 2.5px 5px; vertical-align: middle; color: #000; font-size: 10.5px; overflow-wrap: break-word; }
  .cwr th { font-weight: 700; text-align: center; }
  .cwr-head { text-align: center; padding-bottom: 6px; font-weight: 700; font-size: 11.5px; line-height: 1.5; }
  .cwr-head img { width: 104px; height: 104px; display: block; margin: 0 auto 6px; }
  .cwr .cwr-bar { text-align: center; font-weight: 700; font-size: 11px; padding: 3px 5px; }
  .cwr .cwr-green { background: #6aa84f; }
  .cwr .cwr-blue { background: #6fa8dc; }
  .cwr .cwr-rose { background: #dd7e6b; }
  .cwr .cwr-royal { background: #6d9eeb; }
  .cwr .cwr-gray { background: #cccccc; }
  .cwr .cwr-yellow th { background: #ffcf5c; }
  .cwr .cwr-light th { background: #d9d9d9; }
  .cwr .cwr-label { font-weight: 700; }
  .cwr .cwr-center { text-align: center; }
  .cwr .cwr-widths td { height: 0; padding: 0; border: 0; font-size: 0; line-height: 0; }
  .cwr .cwr-total td { font-weight: 700; }
  .cwr .cwr-text { height: 52px; vertical-align: top; border-bottom: 0; padding: 5px; line-height: 1.4; }
  .cwr .cwr-hint { border-top: 0; font-style: italic; font-size: 9px; padding: 2px 5px 3px; }
  .cwr-foot { font-weight: 700; font-style: italic; font-size: 9.5px; line-height: 1.4; }
`;

const PAGE_CSS = `
  /* Margin 0 leaves no room for the browser's own header/footer (about:blank, 1/1); the padding is the margin instead. */
  @page { size: 8.5in 13in; margin: 0; }
  body { margin: 0; padding: 9mm 12mm; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .cwr { max-width: 192mm; margin: 0 auto; }
`;

/**
 * Column widths: <col> for the browser, plus a zero-height row of cells,
 * because the PDF library for e-mail (Dompdf) only reads widths from cells.
 */
function columns(widths) {
  return `<colgroup>${widths.map((w) => `<col style="width:${w}%" />`).join('')}</colgroup>
      <tr class="cwr-widths">${widths.map((w) => `<td style="width:${w}%"></td>`).join('')}</tr>`;
}

function textSection(title, tone, text, hint) {
  return `<table>
      <tr><td class="cwr-bar cwr-${tone}">${title}</td></tr>
      <tr><td class="cwr-text">${esc(text)}</td></tr>
      <tr><td class="cwr-hint">${esc(hint)}</td></tr>
    </table>`;
}

/** The printed form itself, from buildReportData(). Every value is escaped. */
function buildReportSheetHtml(data, reportNumber) {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const number = (n) => Number(n || 0).toLocaleString('en-US');
  const four = columns([17, 33, 22, 28]);
  const row = (a, av, b, bv, labelClass = '') =>
    `<tr><td class="${labelClass}">${a}</td><td class="cwr-center">${esc(av)}</td><td class="${labelClass}">${b}</td><td class="cwr-center">${esc(bv)}</td></tr>`;
  const { categories } = data;
  const cells = (counts) => categories.map((c) => `<td class="cwr-center">${number(counts[c])}</td>`).join('');
  const totals = Object.fromEntries(data.summary.map((s) => [s.category, s.total]));
  const monthColumns = columns([22, ...categories.map(() => 60 / categories.length), 18]);

  return `<div class="cwr">
    <div class="cwr-head">
      <img src="${esc(origin)}/brgy-gracia-seal.jpg" alt="Barangay Gracia seal" />
      <div>Barangay Gracia • Paco Beach • Tagoloan, Misamis Oriental</div>
      <div>Computer Vision-Based Coastal Waste Monitoring and Reporting System</div>
    </div>
    <table>${columns([72, 28])}
      <tr><td class="cwr-bar cwr-gray">Generated Monitoring Report</td><td class="cwr-bar cwr-gray">Report No. : ${esc(reportNumber)}</td></tr>
    </table>
    <table>${four}
      <tr><td colspan="4" class="cwr-bar cwr-green">MONITORING INFORMATION</td></tr>
      ${row('Camera ID', data.cameras, 'Monitoring Location', data.location, 'cwr-label')}
      ${row('Monitoring Period', data.period, 'Date Generated', data.generatedAt, 'cwr-label')}
      ${row('Generated By', data.generatedBy, 'Report ID', reportNumber, 'cwr-label')}
      ${row('Average Confidence', data.averageConfidence, 'Monitoring Duration', data.duration, 'cwr-label')}
    </table>
    <table>${columns([17, 55, 28])}
      <tr><td colspan="3" class="cwr-bar cwr-blue">WASTE DETECTION SUMMARY</td></tr>
      <tr class="cwr-yellow"><th>Waste Category</th><th>Common Examples</th><th>Total Detections</th></tr>
      ${data.summary.map((s) => `<tr><td>${esc(s.category)}</td><td>${esc(s.examples)}</td><td class="cwr-center">${number(s.total)}</td></tr>`).join('')}
      <tr class="cwr-total"><td colspan="2">GRAND TOTAL</td><td class="cwr-center">${number(data.grandTotal)}</td></tr>
    </table>
    <table>${four}
      <tr><td colspan="4" class="cwr-bar cwr-rose">DETECTION STATISTICS</td></tr>
      <tr class="cwr-light"><th>Description</th><th>Value</th><th>Description</th><th>Value</th></tr>
      ${row('Total Detections', number(data.grandTotal), 'Average Confidence', data.averageConfidence)}
      ${row("Today's Detections", number(data.today), 'Detection Events', number(data.events))}
      ${row('Monitoring Duration', data.duration, 'Camera Used', data.cameras)}
    </table>
    <table>${monthColumns}
      <tr><td colspan="${categories.length + 2}" class="cwr-bar cwr-green">DETECTION SUMMARY BY MONTH</td></tr>
      <tr><th>Month</th>${categories.map((c) => `<th>${esc(c)}</th>`).join('')}<th>Total</th></tr>
      ${data.months.map((m) => `<tr><td class="cwr-center">${esc(m.label)}</td>${cells(m.counts)}<td class="cwr-center">${number(m.total)}</td></tr>`).join('')
        || `<tr><td colspan="${categories.length + 2}" class="cwr-center">No dated records in this report.</td></tr>`}
      <tr class="cwr-total"><td class="cwr-center">TOTAL</td>${cells(totals)}<td class="cwr-center">${number(data.grandTotal)}</td></tr>
    </table>
    ${textSection('OBSERVATIONS', 'gray', data.observations, OBSERVATION_HINT)}
    ${textSection('RECOMMENDATIONS', 'royal', data.recommendations, RECOMMENDATION_HINT)}
    <div class="cwr-foot">${esc(REPORT_FOOTER)}</div>
  </div>`;
}

/** The form as a full page: print, save as PDF, or attach to an e-mail. */
export function buildOfficialReportHtml({ reportNumber, ...inputs }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${esc(reportNumber)} — Coastal Waste Monitoring Report</title>
  <style>${REPORT_SHEET_CSS}${PAGE_CSS}</style>
</head>
<body>
  ${buildReportSheetHtml(buildReportData(inputs), reportNumber)}
</body>
</html>`;
}

/** Opens the print dialog from inside the report window, so the dashboard is never held up. */
const SELF_PRINT = '<script>window.addEventListener("load",function(){setTimeout(function(){window.focus();window.print();},150);});</script>';

export function printOfficialReport(html) {
  const page = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${SELF_PRINT}</body>`) : html + SELF_PRINT;
  const blob = new Blob([page], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank', 'width=920,height=720');
  if (!w) {
    URL.revokeObjectURL(url);
    return false;
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export async function saveAndPrintReport(payload, html) {
  const opened = printOfficialReport(html);
  if (!opened) {
    throw new Error('The browser blocked the report window. Allow pop-ups for this site, then try again.');
  }
  // Record the report in the background; the PDF window does not wait for the server.
  createReport(payload).catch(() => null);
  return true;
}
