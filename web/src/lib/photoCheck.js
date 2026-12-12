import shrinkImage from './shrinkImage';

/**
 * Photo checks for "Report Collected".
 *
 * 1. Fingerprint (difference hash, 256 bits): the photo is squeezed to 17×16
 *    gray cells and each cell is compared with its right neighbour. The same
 *    photo gives (almost) the same bits even after resizing or re-saving, so
 *    the server can refuse a photo that was already sent. Two different shots
 *    of the same area differ in many bits.
 * 2. Time taken: read from the original file's EXIF (DateTimeOriginal), before
 *    the photo is shrunk (shrinking removes EXIF). When the photo has no EXIF
 *    time, the file's own date is sent instead and marked as such.
 */

const liveShots = new WeakSet();

/** A frame captured from the webcam inside the page, just now (no EXIF). */
export function markLivePhoto(file) {
  liveShots.add(file);
}

const COLS = 17;
const ROWS = 16;
const CELL = 8;

function loadImage(file) {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve({ el, url });
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file is not a photo the browser can open.'));
    };
    el.src = url;
  });
}

/** 64 hex characters (256 bits). Must match api/scripts/photo_hash.py. */
export function photoFingerprint(img) {
  const w = COLS * CELL;
  const h = ROWS * CELL;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const cells = new Float64Array(COLS * ROWS);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      cells[Math.floor(y / CELL) * COLS + Math.floor(x / CELL)] += gray;
    }
  }

  let hex = '';
  let nibble = 0;
  let bits = 0;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS - 1; c += 1) {
      nibble = (nibble << 1) | (cells[r * COLS + c] < cells[r * COLS + c + 1] ? 1 : 0);
      bits += 1;
      if (bits === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bits = 0;
      }
    }
  }
  return hex;
}

function ascii(view, start, length) {
  let out = '';
  for (let i = 0; i < length && start + i < view.byteLength; i += 1) {
    const code = view.getUint8(start + i);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/** { at: 'YYYY-MM-DD HH:MM:SS', offset: '+08:00' | null } from a JPEG's EXIF, or null. */
export async function readExifTime(file) {
  try {
    const view = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;
    let pos = 2;
    while (pos + 4 <= view.byteLength) {
      const marker = view.getUint16(pos);
      const size = view.getUint16(pos + 2);
      if (marker === 0xffe1 && ascii(view, pos + 4, 4) === 'Exif') {
        const tiff = pos + 10;
        const little = view.getUint16(tiff) === 0x4949;
        const u16 = (o) => view.getUint16(o, little);
        const u32 = (o) => view.getUint32(o, little);
        const readIfd = (offset) => {
          const tags = {};
          const start = tiff + offset;
          if (start + 2 > view.byteLength) return tags;
          const count = u16(start);
          for (let n = 0; n < count; n += 1) {
            const entry = start + 2 + n * 12;
            if (entry + 12 > view.byteLength) break;
            const tag = u16(entry);
            const type = u16(entry + 2);
            const len = u32(entry + 4);
            if (type === 2) {
              tags[tag] = ascii(view, len > 4 ? tiff + u32(entry + 8) : entry + 8, len);
            } else if (type === 4) {
              tags[tag] = u32(entry + 8);
            }
          }
          return tags;
        };
        const ifd0 = readIfd(u32(tiff + 4));
        const exif = ifd0[0x8769] ? readIfd(ifd0[0x8769]) : {};
        const raw = exif[0x9003] || exif[0x9004] || ifd0[0x0132];
        const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(raw || '');
        if (!match || match[1] === '0000') return null;
        const offset = /^[+-]\d{2}:\d{2}$/.test(exif[0x9011] || '') ? exif[0x9011] : null;
        return { at: `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`, offset };
      }
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) break;
      pos += 2 + size;
    }
  } catch {
    // No readable EXIF.
  }
  return null;
}

function localStamp(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

function localOffset(date) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes >= 0 ? '+' : '-';
  const abs = Math.abs(minutes);
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/**
 * Everything "Report Collected" sends with the photo:
 * { blob, hash, takenAt, takenOffset, takenSource: 'exif' | 'live' | 'file' | null }
 */
export async function preparePhoto(file) {
  const { el, url } = await loadImage(file);
  let hash;
  try {
    hash = photoFingerprint(el);
  } finally {
    URL.revokeObjectURL(url);
  }
  const exif = await readExifTime(file);
  let takenAt = exif?.at || null;
  let takenOffset = exif?.offset || null;
  let takenSource = exif ? 'exif' : null;
  if (!exif && file.lastModified) {
    const date = new Date(file.lastModified);
    takenAt = localStamp(date);
    takenOffset = localOffset(date);
    takenSource = liveShots.has(file) ? 'live' : 'file';
  }
  const blob = await shrinkImage(file);
  return { blob, hash, takenAt, takenOffset, takenSource };
}
