/**
 * Website imports bring headshots in at whatever size the club's site served,
 * up to 1 MB each. The team sheet draws a headshot at most 88px tall, 176px in
 * the 2x download and about 264px on a 3x phone, so anything over 600px on its
 * longest side is never seen. This scales such photos down to 600px.
 *
 * Chosen so the look does not change on any device:
 *   - never cropped (aspect ratio kept), never scaled up;
 *   - photos already 600px or smaller are returned untouched;
 *   - a photo with any transparency (a cut-out) stays lossless PNG;
 *   - an opaque photo becomes a 0.9-quality JPEG;
 *   - if the result is not smaller than the original, the original is kept;
 *   - any failure returns the original.
 */
export const HEADSHOT_MAX = 600;

export function shrinkImage(dataUrl: string, max = HEADSHOT_MAX): Promise<string> {
  if (!dataUrl.startsWith('data:image/')) return Promise.resolve(dataUrl);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const long = Math.max(w, h);
        if (!w || !h || long <= max) return resolve(dataUrl);
        const k = max / long;
        const c = document.createElement('canvas');
        c.width = Math.round(w * k);
        c.height = Math.round(h * k);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(dataUrl);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const { data } = ctx.getImageData(0, 0, c.width, c.height);
        let transparent = false;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] < 250) { transparent = true; break; }
        }
        const out = transparent ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.9);
        resolve(out.length < dataUrl.length ? out : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
