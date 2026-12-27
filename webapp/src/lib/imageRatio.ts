export type AspectRatioChoice = '9:16' | '16:9' | '1:1' | '3:4' | '4:3';

/**
 * Detect the closest standard image aspect ratio (16:9 landscape, 9:16 portrait, or 1:1 square)
 * from raw image dimensions.
 */
export function detectTargetAspectRatio(width: number, height: number): AspectRatioChoice {
  if (!width || !height || width <= 0 || height <= 0) return '9:16';
  const ratio = width / height;
  if (ratio >= 1.18) return '16:9';
  if (ratio <= 0.85) return '9:16';
  return '1:1';
}

/**
 * Detect the closest video aspect ratio (9:16, 3:4, 1:1, 4:3, 16:9) from raw video dimensions.
 */
export function detectVideoAspectRatio(width: number, height: number): AspectRatioChoice {
  if (!width || !height || width <= 0 || height <= 0) return '9:16';
  const ratio = width / height;
  if (ratio <= 0.65) return '9:16';
  if (ratio <= 0.88) return '3:4';
  if (ratio <= 1.15) return '1:1';
  if (ratio <= 1.55) return '4:3';
  return '16:9';
}

export function getOrientationLabel(width: number, height: number): string {
  const target = detectVideoAspectRatio(width, height);
  if (target === '16:9') return 'แนวนอน (16:9)';
  if (target === '4:3') return 'แนวนอน (4:3)';
  if (target === '9:16') return 'แนวตั้ง (9:16)';
  if (target === '3:4') return 'แนวตั้ง (3:4)';
  return 'จัตุรัส (1:1)';
}

export function getNumericAspectRatio(ratio: AspectRatioChoice): number {
  if (ratio === '16:9') return 16 / 9;
  if (ratio === '4:3') return 4 / 3;
  if (ratio === '9:16') return 9 / 16;
  if (ratio === '3:4') return 3 / 4;
  return 1;
}

export function getImageDimensions(
  src: string
): Promise<{ width: number; height: number } | null> {
  if (typeof window === 'undefined' || !src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve({ width: img.naturalWidth, height: img.naturalHeight });
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Center-crop an image to match the exact target aspect ratio (16:9, 9:16, or 1:1).
 * Returns the original src if it already matches within 1% tolerance or cannot be processed.
 */
export function cropImageToAspectRatio(
  src: string,
  targetRatio: AspectRatioChoice
): Promise<{ dataUrl: string; width: number; height: number; wasCropped: boolean }> {
  if (typeof window === 'undefined' || !src) {
    return Promise.resolve({ dataUrl: src, width: 0, height: 0, wasCropped: false });
  }

  return new Promise((resolve) => {
    const img = new window.Image();
    if (!src.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) {
        resolve({ dataUrl: src, width: 0, height: 0, wasCropped: false });
        return;
      }

      const targetAR = getNumericAspectRatio(targetRatio);
      const currentAR = w / h;

      // Already matches target ratio within 1%
      if (Math.abs(currentAR - targetAR) / targetAR < 0.01) {
        resolve({ dataUrl: src, width: w, height: h, wasCropped: false });
        return;
      }

      let sx = 0;
      let sy = 0;
      let cropW = w;
      let cropH = h;

      if (currentAR > targetAR) {
        // Too wide -> crop left & right
        cropH = h;
        cropW = Math.max(1, Math.round(h * targetAR));
        sx = Math.max(0, Math.round((w - cropW) / 2));
      } else {
        // Too tall -> crop top & bottom
        cropW = w;
        cropH = Math.max(1, Math.round(w / targetAR));
        sy = Math.max(0, Math.round((h - cropH) / 2));
      }

      try {
        const canvas = document.createElement('canvas');
        canvas.width = cropW;
        canvas.height = cropH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ dataUrl: src, width: w, height: h, wasCropped: false });
          return;
        }
        ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
        const croppedUrl = canvas.toDataURL('image/png');
        resolve({ dataUrl: croppedUrl, width: cropW, height: cropH, wasCropped: true });
      } catch {
        resolve({ dataUrl: src, width: w, height: h, wasCropped: false });
      }
    };
    img.onerror = () => resolve({ dataUrl: src, width: 0, height: 0, wasCropped: false });
    img.src = src;
  });
}
