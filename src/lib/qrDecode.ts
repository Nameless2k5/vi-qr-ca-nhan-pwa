import jsQR from 'jsqr';

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

function loadImageFromFile(file: File): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      resolve({ img, cleanup: () => URL.revokeObjectURL(url) });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Không thể đọc file ảnh này.'));
    };
    img.src = url;
  });
}

function tryJsQrPass(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number
): string | null {
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);

  const imageData = ctx.getImageData(0, 0, dw, dh);
  const decoded = jsQR(imageData.data, dw, dh, {
    inversionAttempts: 'attemptBoth',
  });
  const text = decoded?.data?.trim();
  return text ? text : null;
}

/**
 * Decodes a QR code from an uploaded image file 100% offline.
 * Uses native BarcodeDetector when available, and falls back to multi-pass
 * jsQR decoding so iOS Safari / iPhone PWAs and Firefox work reliably.
 */
export async function decodeQrFromImageFile(file: File): Promise<string | null> {
  // Fast path: native BarcodeDetector (Chrome/Edge/Android)
  const win = window as Window & { BarcodeDetector?: BarcodeDetectorCtor };
  if (typeof win.BarcodeDetector === 'function' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const detector = new win.BarcodeDetector({ formats: ['qr_code'] });
        const results = await detector.detect(bitmap);
        const raw = results[0]?.rawValue?.trim();
        if (raw) return raw;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to jsQR fallback
    }
  }

  // Universal offline fallback: jsQR (iOS Safari, iPhone PWA, Firefox, desktop)
  const { img, cleanup } = await loadImageFromFile(file);
  try {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (w <= 0 || h <= 0) return null;

    // Pass 1: full image scaled to <= 1200px (fast & accurate for typical screenshots)
    const pass1 = tryJsQrPass(img, 0, 0, w, h, 1200);
    if (pass1) return pass1;

    // Pass 2: center 80% crop to trim iPhone status bars / app chrome around QR
    const cx = Math.round(w * 0.1);
    const cy = Math.round(h * 0.1);
    const cw = Math.max(1, Math.round(w * 0.8));
    const ch = Math.max(1, Math.round(h * 0.8));
    const pass2 = tryJsQrPass(img, cx, cy, cw, ch, 1200);
    if (pass2) return pass2;

    // Pass 3: full image at higher resolution for dense high-version VietQR / vCard
    if (Math.max(w, h) > 1200) {
      const pass3 = tryJsQrPass(img, 0, 0, w, h, 2048);
      if (pass3) return pass3;
    }

    return null;
  } finally {
    cleanup();
  }
}
