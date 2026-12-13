export interface PreparedOcrImage {
  imageBase64: string;
  mimeType: string;
}

const MAX_RAW_FALLBACK_BYTES = 3_500_000;
const MAX_CANVAS_PIXELS = 2_800_000; // Crisp OCR ceiling (~11 MB RGBA) safe for Android/iOS GPU memory
const IMAGE_DECODE_TIMEOUT_MS = 15_000;

function releaseCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D | null): void {
  try {
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  } catch {
    // Ignore context clear errors
  }
  canvas.width = 0;
  canvas.height = 0;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Image processing cancelled.', 'AbortError');
  }
}

function computeBoundedDimensions(
  width: number,
  height: number,
  maxEdge: number,
  maxPixels = MAX_CANVAS_PIXELS
): { targetW: number; targetH: number } {
  const safeW = Math.max(1, width || 1);
  const safeH = Math.max(1, height || 1);
  const aspectRatio = safeH / safeW;
  // Allow tall portrait / scrolling screenshots to keep crisp horizontal text width
  const effectiveMaxEdge =
    aspectRatio > 1.8 && maxEdge >= 1400 ? Math.min(2600, Math.round(maxEdge * 1.55)) : maxEdge;
  const longest = Math.max(safeW, safeH);
  let scale = longest > effectiveMaxEdge ? effectiveMaxEdge / longest : 1;
  const projectedPixels = safeW * scale * (safeH * scale);
  if (projectedPixels > maxPixels) {
    scale *= Math.sqrt(maxPixels / projectedPixels);
  }
  return {
    targetW: Math.max(1, Math.round(safeW * scale)),
    targetH: Math.max(1, Math.round(safeH * scale)),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob && blob.size > 0 ? blob : null), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

function blobToDataUrl(blob: Blob, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Image processing cancelled.', 'AbortError'));
      return;
    }
    const reader = new FileReader();
    const onAbort = () => {
      try {
        reader.abort();
      } catch {
        // Ignore abort errors
      }
      reject(new DOMException('Image processing cancelled.', 'AbortError'));
    };
    const cleanup = () => {
      reader.onload = null;
      reader.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      cleanup();
      if (!result || result === 'data:,') {
        reject(new Error('Could not encode processed image.'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => {
      cleanup();
      reject(new Error('Could not read the processed image.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.readAsDataURL(blob);
  });
}

function drawAndFreeSourceToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
  releaseSource: () => void
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const { targetW, targetH } = computeBoundedDimensions(width, height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseSource();
    releaseCanvas(canvas, null);
    throw new Error('Could not prepare image canvas.');
  }

  try {
    // White background ensures transparent PNGs flatten cleanly into JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, 0, 0, targetW, targetH);
  } catch (err) {
    releaseCanvas(canvas, ctx);
    throw err;
  } finally {
    // Immediately drop decoded source bitmap/image BEFORE encoding canvas to keep peak RAM low
    releaseSource();
  }

  return { canvas, ctx };
}

async function encodeSourceToJpegBlob(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
  quality: number,
  releaseSource: () => void
): Promise<Blob> {
  const { canvas, ctx } = drawAndFreeSourceToCanvas(
    source,
    width,
    height,
    maxEdge,
    releaseSource
  );
  try {
    const blob = await canvasToBlob(canvas, quality);
    if (blob) return blob;
    throw new Error('Canvas failed to encode JPEG.');
  } finally {
    releaseCanvas(canvas, ctx);
  }
}

function readRawFileAsDataUrl(file: File, signal?: AbortSignal): Promise<PreparedOcrImage> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Image processing cancelled.', 'AbortError'));
      return;
    }
    const reader = new FileReader();
    const onAbort = () => {
      try {
        reader.abort();
      } catch {
        // Ignore abort errors
      }
      reject(new DOMException('Image processing cancelled.', 'AbortError'));
    };
    const cleanup = () => {
      reader.onload = null;
      reader.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    reader.onload = () => {
      const result = String(reader.result || '');
      cleanup();
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1 || result.slice(commaIdx + 1).trim().length <= 8) {
        reject(new Error('The selected image file looks empty or unreadable.'));
        return;
      }
      resolve({
        imageBase64: result,
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = () => {
      cleanup();
      reject(new Error('Could not read the selected image file.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    reader.readAsDataURL(file);
  });
}

function loadHtmlImageFromFile(
  file: File,
  signal?: AbortSignal
): Promise<{ img: HTMLImageElement; cleanup: () => void }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Image loading cancelled.', 'AbortError'));
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    let settled = false;
    let timerId: number | null = null;

    const release = () => {
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      img.onload = null;
      img.onerror = null;
      img.src = '';
      URL.revokeObjectURL(url);
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      release();
      reject(new DOMException('Image loading cancelled.', 'AbortError'));
    };

    timerId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      release();
      reject(new Error('Image decoding timed out.'));
    }, IMAGE_DECODE_TIMEOUT_MS);

    img.onload = () => {
      if (settled) {
        release();
        return;
      }
      settled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      signal?.removeEventListener('abort', onAbort);
      resolve({
        img,
        cleanup: release,
      });
    };

    img.onerror = () => {
      if (settled) return;
      settled = true;
      release();
      reject(new Error('Could not decode image.'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
    img.src = url;
  });
}

async function decodeBoundedBitmap(
  file: File,
  maxEdge: number,
  signal?: AbortSignal
): Promise<ImageBitmap | null> {
  throwIfAborted(signal);
  if (typeof createImageBitmap !== 'function') return null;

  let bitmap: ImageBitmap | null = null;
  // Only resize during native decode for genuinely large camera photos (>1.2 MB)
  // so 12MP–48MP mobile photos avoid huge RGBA allocations without upscaling/blurring
  // smaller social-media recipe cards or phone screenshots.
  if (file.size > 1_200_000) {
    try {
      bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
        resizeWidth: maxEdge,
        resizeQuality: 'high',
      });
    } catch {
      bitmap = null;
    }
  }

  if (!bitmap) {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      return null;
    }
  }

  if (signal?.aborted) {
    bitmap.close();
    throw new DOMException('Image decoding cancelled.', 'AbortError');
  }

  return bitmap;
}

/**
 * Downscales & JPEG-compresses a camera or gallery photo on-device before uploading
 * to OCR so large 5-15 MB phone photos shrink to ~70-150 KB without OOM crashes.
 */
export async function prepareImageForOcr(
  file: File,
  maxEdge = 1080,
  quality = 0.78,
  signal?: AbortSignal
): Promise<PreparedOcrImage> {
  throwIfAborted(signal);

  const edgeAttempts = Array.from(
    new Set([maxEdge, Math.min(maxEdge, 960), 720].filter((v) => v > 0))
  );

  for (const attemptEdge of edgeAttempts) {
    throwIfAborted(signal);
    const bitmap = await decodeBoundedBitmap(file, attemptEdge, signal);
    if (bitmap) {
      let released = false;
      const releaseBitmap = () => {
        if (!released) {
          released = true;
          bitmap.close();
        }
      };
      try {
        const blob = await encodeSourceToJpegBlob(
          bitmap,
          bitmap.width,
          bitmap.height,
          attemptEdge,
          quality,
          releaseBitmap
        );
        const imageBase64 = await blobToDataUrl(blob, signal);
        return { imageBase64, mimeType: 'image/jpeg' };
      } catch (err) {
        releaseBitmap();
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        // Retry at smaller dimensions if canvas allocation/encoding failed on mobile WebKit
      }
    }
  }

  try {
    const { img, cleanup } = await loadHtmlImageFromFile(file, signal);
    let released = false;
    const releaseImg = () => {
      if (!released) {
        released = true;
        cleanup();
      }
    };
    try {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const blob = await encodeSourceToJpegBlob(img, w, h, Math.min(maxEdge, 1080), quality, releaseImg);
      const imageBase64 = await blobToDataUrl(blob, signal);
      return { imageBase64, mimeType: 'image/jpeg' };
    } catch (err) {
      releaseImg();
      throw err;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (file.size <= MAX_RAW_FALLBACK_BYTES) {
      return readRawFileAsDataUrl(file, signal);
    }
    throw new Error(
      'Could not process that large photo on this device. Try taking a closer shot or choosing a smaller JPEG/PNG image.'
    );
  }
}

/**
 * Downscales a barcode photo into a memory-safe temporary Object URL before passing to ZXing,
 * preventing mobile browser crashes caused by drawing 12MP-48MP photos onto a full-res canvas.
 */
export async function prepareBarcodeImageUrl(
  file: File,
  maxEdge = 1500,
  signal?: AbortSignal
): Promise<{ url: string; cleanup: () => void }> {
  throwIfAborted(signal);

  const edgeAttempts = Array.from(new Set([maxEdge, 1100].filter((v) => v > 0)));
  for (const attemptEdge of edgeAttempts) {
    throwIfAborted(signal);
    const bitmap = await decodeBoundedBitmap(file, attemptEdge, signal);
    if (bitmap) {
      let released = false;
      const releaseBitmap = () => {
        if (!released) {
          released = true;
          bitmap.close();
        }
      };
      try {
        const blob = await encodeSourceToJpegBlob(
          bitmap,
          bitmap.width,
          bitmap.height,
          attemptEdge,
          0.88,
          releaseBitmap
        );
        throwIfAborted(signal);
        const url = URL.createObjectURL(blob);
        return { url, cleanup: () => URL.revokeObjectURL(url) };
      } catch (err) {
        releaseBitmap();
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
      }
    }
  }

  // Fallback through HTMLImageElement -> downscaled canvas before ever using raw ObjectURL
  try {
    const { img, cleanup } = await loadHtmlImageFromFile(file, signal);
    let released = false;
    const releaseImg = () => {
      if (!released) {
        released = true;
        cleanup();
      }
    };
    try {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const blob = await encodeSourceToJpegBlob(
        img,
        w,
        h,
        Math.min(maxEdge, 1280),
        0.88,
        releaseImg
      );
      throwIfAborted(signal);
      const url = URL.createObjectURL(blob);
      return { url, cleanup: () => URL.revokeObjectURL(url) };
    } catch (err) {
      releaseImg();
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
  }

  if (file.size <= MAX_RAW_FALLBACK_BYTES) {
    const url = URL.createObjectURL(file);
    return { url, cleanup: () => URL.revokeObjectURL(url) };
  }

  throw new Error(
    'That barcode photo is too large for your device memory. Try moving closer or choosing a smaller photo.'
  );
}

/**
 * Captures a resized JPEG frame from an active <video> element asynchronously via Blob,
 * invoking optional onFrameDrawn immediately after drawImage so camera hardware tracks
 * can be stopped before JPEG encoding & upload (minimising peak mobile RAM).
 */
export async function captureVideoFrameSafe(
  video: HTMLVideoElement,
  maxEdge = 960,
  quality = 0.78,
  onFrameDrawn?: () => void
): Promise<PreparedOcrImage> {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;
  const { targetW, targetH } = computeBoundedDimensions(width, height, maxEdge);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas, null);
    throw new Error('Could not prepare camera capture canvas.');
  }

  try {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(video, 0, 0, targetW, targetH);
  } catch (err) {
    releaseCanvas(canvas, ctx);
    throw err;
  }

  // Stop live camera stream immediately once the frame is in canvas
  onFrameDrawn?.();

  let blob: Blob | null = null;
  try {
    blob = await canvasToBlob(canvas, quality);
  } finally {
    releaseCanvas(canvas, ctx);
  }

  if (!blob) {
    throw new Error('Could not capture frame from camera.');
  }

  const imageBase64 = await blobToDataUrl(blob);
  return {
    imageBase64,
    mimeType: 'image/jpeg',
  };
}

/**
 * Synchronous frame capture helper kept for callers needing immediate DataURL.
 */
export function captureVideoFrameForOcr(
  video: HTMLVideoElement,
  maxEdge = 960,
  quality = 0.78
): PreparedOcrImage {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;
  const { targetW, targetH } = computeBoundedDimensions(width, height, maxEdge);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    releaseCanvas(canvas, null);
    throw new Error('Could not prepare camera capture canvas.');
  }

  try {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!dataUrl || dataUrl === 'data:,') {
      throw new Error('Could not capture frame from camera.');
    }
    return {
      imageBase64: dataUrl,
      mimeType: 'image/jpeg',
    };
  } finally {
    releaseCanvas(canvas, ctx);
  }
}

export const MAX_RECIPE_PHOTO_DATA_URL_CHARS = 140_000;
export const TARGET_RECIPE_PHOTO_DATA_URL_CHARS = 118_000;

/**
 * Validates and sanitizes a recipe dish photo reference.
 * Accepts either a safe public https:// URL (<= 500 chars) or a strict raster
 * data URL (jpeg/webp/png) within the cloud-sync size ceiling.
 */
export function sanitizeRecipePhotoUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^https:\/\//i.test(trimmed)) {
    if (trimmed.length > 500) return undefined;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return undefined;
      return parsed.toString();
    } catch {
      return undefined;
    }
  }
  if (/^data:image\/(?:jpeg|jpg|webp|png);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) {
    const compact = trimmed.replace(/\s+/g, '');
    if (compact.length > MAX_RECIPE_PHOTO_DATA_URL_CHARS) return undefined;
    return compact;
  }
  return undefined;
}

/**
 * Adaptively resizes and compresses a dish photo (from camera, gallery, or Paprika)
 * so the resulting JPEG data URL fits comfortably under ~118 KB for offline storage
 * and cross-device Firestore sync while staying crisp on mobile and desktop screens.
 */
export async function prepareRecipeDishPhoto(
  input: File | Blob,
  maxDataUrlChars = TARGET_RECIPE_PHOTO_DATA_URL_CHARS,
  signal?: AbortSignal
): Promise<string> {
  throwIfAborted(signal);
  const file =
    input instanceof File
      ? input
      : new File([input], 'dish.jpg', { type: input.type || 'image/jpeg' });

  const profiles: Array<{ edge: number; quality: number }> = [
    { edge: 960, quality: 0.78 },
    { edge: 840, quality: 0.72 },
    { edge: 720, quality: 0.66 },
    { edge: 600, quality: 0.60 },
    { edge: 480, quality: 0.56 },
    { edge: 380, quality: 0.50 },
  ];

  let smallestCandidate: string | null = null;

  for (const { edge, quality } of profiles) {
    throwIfAborted(signal);
    const prepared = await prepareImageForOcr(file, edge, quality, signal);
    const candidate = prepared.imageBase64.replace(/\s+/g, '');
    if (!smallestCandidate || candidate.length < smallestCandidate.length) {
      smallestCandidate = candidate;
    }
    if (candidate.length <= maxDataUrlChars) {
      const valid = sanitizeRecipePhotoUrl(candidate);
      if (valid) return valid;
    }
  }

  const fallbackValid = smallestCandidate ? sanitizeRecipePhotoUrl(smallestCandidate) : undefined;
  if (fallbackValid) return fallbackValid;

  throw new Error('Could not compress that photo enough for saving. Try a simpler photo.');
}

/**
 * Compresses a raw base64 or data-URL dish photo string (e.g. embedded Paprika photo_data
 * or InAppCameraModal output) into a sync-friendly JPEG data URL.
 */
export async function compressBase64DishPhoto(
  rawBase64OrDataUrl: string,
  mimeType = 'image/jpeg',
  signal?: AbortSignal
): Promise<string | undefined> {
  throwIfAborted(signal);
  const trimmed = String(rawBase64OrDataUrl || '').trim();
  if (!trimmed) return undefined;

  const isDataUrl = /^data:image\//i.test(trimmed);
  const cleanMime = isDataUrl
    ? trimmed.slice(5, trimmed.indexOf(';')).toLowerCase() || 'image/jpeg'
    : mimeType || 'image/jpeg';
  const base64Body = isDataUrl ? trimmed.slice(trimmed.indexOf(',') + 1) : trimmed;
  const compactBody = base64Body.replace(/\s+/g, '');
  if (compactBody.length < 32) return undefined;

  // Already a small valid raster data URL — keep without extra recompression
  const candidateDataUrl = `data:${cleanMime};base64,${compactBody}`;
  if (
    candidateDataUrl.length <= TARGET_RECIPE_PHOTO_DATA_URL_CHARS &&
    /^image\/(?:jpeg|jpg|webp|png)$/i.test(cleanMime)
  ) {
    return sanitizeRecipePhotoUrl(candidateDataUrl);
  }

  try {
    const binary = atob(compactBody);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: cleanMime });
    return await prepareRecipeDishPhoto(blob, TARGET_RECIPE_PHOTO_DATA_URL_CHARS, signal);
  } catch {
    return undefined;
  }
}

