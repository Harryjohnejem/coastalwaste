import { useEffect, useRef, useState } from 'react';
import { markLivePhoto } from '../../lib/photoCheck';

/**
 * Photo for "Report Collected": two ways to attach it.
 *
 * - Take photo: on a phone/tablet it opens the phone camera (native, keeps
 *   EXIF time). On a laptop/PC it opens the webcam inside the page and
 *   captures a frame (saved as "taken in the app" with the current time).
 *   If the webcam cannot be opened (no camera, permission denied, or the page
 *   is not on localhost/HTTPS) it falls back to the phone/file camera input.
 * - Choose from gallery / files: any saved photo.
 */
function isTouchDevice() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(pointer: coarse)').matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function canUseWebcam() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export default function PhotoPicker({ file, onPick, disabled = false, variant = 'rd', label = 'Photo of the area after collection' }) {
  const cameraInput = useRef(null);
  const galleryInput = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [preview, setPreview] = useState('');
  const [webcam, setWebcam] = useState(false);
  const [devices, setDevices] = useState([]);
  const [deviceId, setDeviceId] = useState('');
  const [activeId, setActiveId] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!file) {
      setPreview('');
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setReady(false);
  };

  // Open (or switch) the webcam while the capture panel is shown.
  useEffect(() => {
    if (!webcam) return undefined;
    let cancelled = false;
    (async () => {
      stopStream();
      setError('');
      try {
        const video = deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } };
        const stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
        if (!cancelled) {
          setDevices(list);
          setActiveId(stream.getVideoTracks()[0]?.getSettings().deviceId || deviceId);
        }
      } catch (err) {
        if (cancelled) return;
        const name = err?.name || '';
        setError(
          name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow the camera in the browser, or choose a photo from the gallery / files.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No camera was found on this device. Choose a photo from the gallery / files instead.'
              : 'The camera could not be opened (it may be used by another app). Choose a photo from the gallery / files instead.',
        );
      }
    })();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [webcam, deviceId]);

  const fromInput = (e) => {
    const next = e.target.files?.[0] || null;
    e.target.value = '';
    if (next) onPick(next);
  };

  const takePhoto = () => {
    if (!isTouchDevice() && canUseWebcam()) {
      setDeviceId('');
      setWebcam(true);
    } else {
      cameraInput.current?.click();
    }
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const shot = new File([blob], `collected-${stamp()}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
      markLivePhoto(shot);
      setWebcam(false);
      onPick(shot);
    }, 'image/jpeg', 0.92);
  };

  return (
    <div className={`pp pp-${variant}`}>
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={fromInput} />
      <input ref={galleryInput} type="file" accept="image/*" hidden onChange={fromInput} />

      {webcam ? (
        <div className="pp-cam">
          <div className="pp-cam-frame">
            <video ref={videoRef} playsInline muted onLoadedData={() => setReady(true)} />
            {!ready && !error ? <span className="pp-cam-msg">Opening camera…</span> : null}
            {error ? <span className="pp-cam-msg is-error">{error}</span> : null}
          </div>
          <div className="pp-cam-bar">
            {devices.length > 1 ? (
              <select value={activeId} onChange={(e) => setDeviceId(e.target.value)} aria-label="Camera">
                {devices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
                ))}
              </select>
            ) : <span />}
            <div className="pp-cam-actions">
              <button type="button" className="pp-btn" onClick={() => setWebcam(false)}>Cancel</button>
              {error ? (
                <button type="button" className="pp-btn is-main" onClick={() => { setWebcam(false); galleryInput.current?.click(); }}>
                  Choose from files
                </button>
              ) : (
                <button type="button" className="pp-btn is-main" onClick={capture} disabled={!ready}>Capture</button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          <span className="pp-label">{label}</span>
          {preview ? <img className="pp-preview" src={preview} alt="Selected photo" /> : null}
          <div className="pp-actions">
            <button type="button" className="pp-btn is-main" onClick={takePhoto} disabled={disabled}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
              {file ? 'Retake photo' : 'Take photo'}
            </button>
            <button type="button" className="pp-btn" onClick={() => galleryInput.current?.click()} disabled={disabled}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 16l5-5 4 4 3-3 6 6" /><circle cx="16" cy="9" r="1.5" /></svg>
              {file ? 'Change from gallery / files' : 'Choose from gallery / files'}
            </button>
          </div>
          <span className="pp-file">{file ? `Attached: ${file.name}` : 'No photo yet · required'}</span>
        </>
      )}
    </div>
  );
}
