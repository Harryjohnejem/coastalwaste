import client from './client';

/** Resident Dashboard: the same live numbers as the Main Dashboard (resident-safe subset). */
export async function getResidentOverview() {
  const { data } = await client.get('/resident/overview', { timeout: 20000 });
  return data;
}

/** Resident Dashboard: newest cleaning tasks with this resident's acknowledgement. */
export async function getResidentTasks() {
  const { data } = await client.get('/resident/tasks', { timeout: 15000 });
  return data;
}

/** The resident closed the warning modal for this task. */
export async function acknowledgeTask(id) {
  const { data } = await client.post(`/resident/tasks/${id}/acknowledge`, null, { timeout: 15000, priority: 'high' });
  return data;
}

/**
 * "Report Collected": photo from preparePhoto() (shrunk JPEG + fingerprint +
 * time taken) and an optional note.
 */
export async function submitCleaning(id, photo, note) {
  const form = new FormData();
  form.append('photo', photo.blob, 'collected-area.jpg');
  form.append('photo_hash', photo.hash);
  if (photo.takenAt) {
    form.append('taken_at', photo.takenAt);
    form.append('taken_source', photo.takenSource);
    if (photo.takenOffset) form.append('taken_offset', photo.takenOffset);
  }
  if (note) form.append('note', note);
  const { data } = await client.post(`/resident/tasks/${id}/submit`, form, { timeout: 60000, priority: 'high' });
  return data;
}

/** BSI / admin: every cleaning task. status: Open | Collected | Cleaning Verified | undefined (all). */
export async function getCleaningTasks(status) {
  const { data } = await client.get('/cleaning-tasks', { params: status ? { status } : {}, timeout: 15000 });
  return data;
}

/** BSI: after checking the live camera feed, confirm the implementor's collection. */
export async function verifyCleaningTask(id, note) {
  const { data } = await client.post(`/cleaning-tasks/${id}/verify`, note ? { note } : {}, { timeout: 30000, priority: 'high' });
  return data;
}

/** BSI: the live feed still shows waste; send the task back to the implementor. */
export async function returnCleaningTask(id, note) {
  const { data } = await client.post(`/cleaning-tasks/${id}/return`, { note }, { timeout: 30000, priority: 'high' });
  return data;
}
