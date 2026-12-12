/**
 * Phone photos are often 3–8 MB; the server accepts up to 2 MB. Draw the photo
 * on a canvas no larger than maxSide and save it as JPEG, lowering the quality
 * until it fits.
 */
export default async function shrinkImage(file, { maxSide = 1600, maxBytes = 1_800_000 } = {}) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('This file is not a photo the browser can open.'));
      el.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

    let quality = 0.85;
    for (;;) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (!blob) throw new Error('The photo could not be prepared.');
      if (blob.size <= maxBytes || quality <= 0.4) return blob;
      quality -= 0.15;
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}
