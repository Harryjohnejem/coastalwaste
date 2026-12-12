import { useEffect, useState } from 'react';
import StreamPlayer from '../stage/StreamPlayer';
import DetectionOverlay from '../stage/DetectionOverlay';
import { freshOverlayBoxes, streamMseUrl } from '../stage/Viewport';
import { useStreamOverlay } from '../../hooks/useYoloOverlay';

/** True when go2rtc returns a real picture for this stream (within 6 s). */
async function streamWorks(name) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(`/go2rtc/api/frame.jpeg?src=${encodeURIComponent(name)}`, { cache: 'no-store', signal: ctrl.signal });
    return r.ok && (await r.blob()).size > 1000;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Light sub-streams (Tapo /stream2) that go2rtc has, named "<stream>_sub",
 * and that really give a picture. Checked once per page load.
 */
let subStreams = null;
function loadSubStreams() {
  if (!subStreams) {
    subStreams = fetch('/go2rtc/api/streams', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : {}))
      .then(async (list) => {
        const names = Object.keys(list || {}).filter((name) => name.endsWith('_sub'));
        const ok = await Promise.all(names.map(streamWorks));
        return new Set(names.filter((_, i) => ok[i]));
      })
      .catch(() => new Set());
  }
  return subStreams;
}

/**
 * One camera, as Live Monitoring shows it: the go2rtc live video with the
 * detector's bounding boxes drawn on top from the same overlay feed (box
 * positions are in percent, so they fit any resolution). Read-only.
 * Small tiles use the camera's light sub-stream when go2rtc has one, so the
 * video stays smooth on phones and Wi-Fi; otherwise the main stream.
 */
export function CameraTile({ camera, preferSub = true }) {
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [subs, setSubs] = useState(null);
  useEffect(() => {
    if (!preferSub) return undefined;
    let alive = true;
    loadSubStreams().then((set) => alive && setSubs(set));
    return () => {
      alive = false;
    };
  }, [preferSub]);
  const main = camera.go2rtc_src;
  const src = preferSub && main && subs?.has(`${main}_sub`) ? `${main}_sub` : main;
  const tile = { id: camera.code, go2rtc_src: src, name: camera.name };
  // Wait for the sub-stream check so the video does not start twice.
  const checking = preferSub && subs === null && Boolean(main);
  const url = checking ? null : streamMseUrl(tile);
  const detectionOn = camera.detection_on !== false;
  const { boxes, meta } = useStreamOverlay({ enabled: detectionOn && Boolean(camera.code), cameraId: camera.code });
  const shown = freshOverlayBoxes(boxes, meta, camera.code, meta?.hudConf ?? 0.8);

  return (
    <figure className="rd-cam">
      <div className="rd-cam-screen grid-tile-feed">
        {/* Video + boxes share one 16:9 frame, so a taller tile crops the sides
            evenly and the boxes stay on the waste. */}
        <div className="rd-cam-frame">
        {url ? (
          <StreamPlayer
            key={`${camera.code}-${attempt}`}
            url={url}
            protocol="MSE"
            cameraLabel={camera.code}
            maxLiveLag={1.2}
            onStatusChange={(status) => setLive(status === 'LIVE')}
            onConnectClick={() => setAttempt((n) => n + 1)}
          />
        ) : (
          <div className="rd-cam-off"><span>{checking ? 'Connecting…' : `No stream set for ${camera.code}`}</span></div>
        )}
        <div className="grid-tile-hud">
          <DetectionOverlay boxes={shown} visible={detectionOn} showConfidence />
        </div>
        </div>
        {live ? <span className="rd-cam-live"><i /> LIVE</span> : null}
        {live && detectionOn && meta?.connected === false ? <span className="rd-cam-note">Detection offline</span> : null}
      </div>
      <figcaption>
        <b>{camera.code}</b>
        <span>{camera.name || 'Camera'} · {shown.length} on camera now</span>
      </figcaption>
    </figure>
  );
}

export default function LiveCameraCard({ cameras = [] }) {
  return (
    <section className="tr-card rd-live">
      <header className="tr-card-head">
        <div>
          <h3>Live view — Paco Beach</h3>
          <p className="tr-muted">The same live video and waste boxes the BSI sees on Live Monitoring.</p>
        </div>
      </header>
      {cameras.length ? (
        <div className="rd-cam-grid">
          {cameras.map((c) => <CameraTile key={c.code} camera={c} />)}
        </div>
      ) : (
        <p className="tr-muted">No cameras yet.</p>
      )}
    </section>
  );
}
