/** "Dec 9, 2026, 8:15 AM" in the visitor's own time zone. */
export function formatWhen(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
}

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function timeAgo(iso) {
  if (!iso) return '—';
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return '—';
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export const OPEN = 'Open';
export const COLLECTED = 'Collected';
export const VERIFIED = 'Cleaning Verified';
export const DUPLICATE = 'Duplicate';

export const STATUS_LABEL = {
  [OPEN]: 'To collect',
  [COLLECTED]: 'Collected · awaiting BSI check',
  [VERIFIED]: 'Cleaning Verified',
  [DUPLICATE]: 'Duplicate alert',
};

export function statusClass(status) {
  const tone = status === VERIFIED
    ? 'is-verified'
    : status === COLLECTED
      ? 'is-collected'
      : status === DUPLICATE
        ? 'is-duplicate'
        : 'is-open';
  return `ra-status ${tone}`;
}

/** Field accounts: Implementor (and older Resident accounts) use the Implementor Dashboard. */
export function isFieldUser(user) {
  const role = String(user?.role || '').trim().toLowerCase();
  return role === 'implementor' || role === 'resident';
}
