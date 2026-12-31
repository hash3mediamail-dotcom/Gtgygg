import { API_BASE, getAuthToken } from './api';

/**
 * Compresses oversized phone photos on the client (max 1440px edge, ~0.82 quality)
 * and normalizes Android WebView generic/HEIC photo blobs into WebP/JPEG when possible.
 */
async function compressImageIfNeeded(file: File, maxEdge = 1440, quality = 0.82): Promise<Blob> {
  if (file.type === 'image/gif') {
    return file;
  }
  const isStandardWebImage =
    file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp';
  if (isStandardWebImage && file.size < 260 * 1024) {
    return file;
  }
  try {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = objectUrl;
    });
    URL.revokeObjectURL(objectUrl);

    let { width, height } = img;
    if (width > maxEdge || height > maxEdge) {
      if (width >= height) {
        height = Math.round((height * maxEdge) / width);
        width = maxEdge;
      } else {
        width = Math.round((width * maxEdge) / height);
        height = maxEdge;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality)
    );
    if (blob && blob.size > 0 && (blob.size < file.size || !isStandardWebImage)) {
      return blob;
    }
    const jpgBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    if (jpgBlob && jpgBlob.size > 0 && (jpgBlob.size < file.size || !isStandardWebImage)) {
      return jpgBlob;
    }
    return file;
  } catch {
    return file;
  }
}

function blobToDataUrl(blob: Blob, fallbackMime: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === 'string' ? reader.result : '';
      if (!raw) {
        reject(new Error('Could not read selected file.'));
        return;
      }
      if (raw.startsWith('data:application/octet-stream;') || raw.startsWith('data:;')) {
        const commaIdx = raw.indexOf(',');
        resolve(`data:${fallbackMime};base64,${commaIdx >= 0 ? raw.slice(commaIdx + 1) : ''}`);
        return;
      }
      resolve(raw);
    };
    reader.onerror = () => reject(new Error('Could not read selected file.'));
    reader.readAsDataURL(blob);
  });
}

export const VIDEO_EXTENSIONS_REGEX =
  /\.(mp4|mov|webm|m4v|3gp|3g2|mkv|avi|wmv|flv|f4v|mpeg|mpg|ts|mts|m2ts|ogv|asf|vob|divx|rm|rmvb|mxf)$/i;

export const VIDEO_ACCEPT_ATTR =
  'video/*,.mp4,.mov,.webm,.m4v,.3gp,.3g2,.mkv,.avi,.wmv,.flv,.f4v,.mpeg,.mpg,.ts,.mts,.m2ts,.ogv,.asf,.vob,.divx,.rm,.rmvb,.mxf';

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || VIDEO_EXTENSIONS_REGEX.test(file.name || '');
}

function resolveUploadContentType(
  payloadBlob: Blob,
  file: File,
  kind: 'photo' | 'video' | 'audio'
): string {
  const rawCandidate = (payloadBlob.type || file.type || '').trim().toLowerCase();
  // Strip ";codecs=opus" etc. so reverse proxies and body-parsers accept every voice note cleanly
  const candidate = rawCandidate.split(';')[0].trim();
  if (candidate && candidate !== 'application/octet-stream') {
    if (kind === 'audio' && candidate === 'video/webm') return 'audio/webm';
    return candidate;
  }
  const name = (file.name || '').toLowerCase();
  if (kind === 'video' || VIDEO_EXTENSIONS_REGEX.test(name)) {
    if (name.endsWith('.webm')) return 'video/webm';
    if (name.endsWith('.mov')) return 'video/quicktime';
    if (name.endsWith('.3gp')) return 'video/3gpp';
    if (name.endsWith('.3g2')) return 'video/3gpp2';
    if (name.endsWith('.mkv')) return 'video/x-matroska';
    if (name.endsWith('.avi')) return 'video/x-msvideo';
    if (name.endsWith('.wmv')) return 'video/x-ms-wmv';
    if (name.endsWith('.flv')) return 'video/x-flv';
    if (name.endsWith('.f4v')) return 'video/x-f4v';
    if (name.endsWith('.mpeg') || name.endsWith('.mpg')) return 'video/mpeg';
    if (name.endsWith('.ts') || name.endsWith('.mts') || name.endsWith('.m2ts')) return 'video/mp2t';
    if (name.endsWith('.ogv')) return 'video/ogg';
    if (name.endsWith('.asf')) return 'video/x-ms-asf';
    if (name.endsWith('.vob')) return 'video/x-ms-vob';
    if (name.endsWith('.divx')) return 'video/divx';
    if (name.endsWith('.mxf')) return 'application/mxf';
    return 'video/mp4';
  }
  if (kind === 'audio' || /\.(mp3|m4a|wav|ogg|opus|aac|webm|3gp|amr|flac)$/i.test(name)) {
    if (name.endsWith('.m4a')) return 'audio/mp4';
    if (name.endsWith('.wav')) return 'audio/wav';
    if (name.endsWith('.ogg') || name.endsWith('.opus')) return 'audio/ogg';
    if (name.endsWith('.aac')) return 'audio/aac';
    if (name.endsWith('.webm')) return 'audio/webm';
    if (name.endsWith('.3gp')) return 'audio/3gpp';
    if (name.endsWith('.amr')) return 'audio/amr';
    if (name.endsWith('.flac')) return 'audio/flac';
    return 'audio/mpeg';
  }
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

/**
 * Fast binary upload to /api/upload/raw with automatic photo optimization, cookie credentials,
 * and automatic JSON fallback (/api/upload) for Android WebViews where binary upload fails.
 * Returns the uploaded `/media/...` URL.
 */
export async function fastUploadFile(
  file: File,
  kind: 'photo' | 'video' | 'audio'
): Promise<string> {
  const payloadBlob = kind === 'photo' ? await compressImageIfNeeded(file) : file;
  const contentType = resolveUploadContentType(payloadBlob, file, kind);

  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'X-Upload-Kind': kind,
    'X-File-Name': encodeURIComponent(file.name || 'upload'),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let lastError = 'Upload failed.';
  try {
    const res = await fetch(`${API_BASE}/api/upload/raw`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: payloadBlob,
    });

    if (res.ok) {
      const data = (await res.json()) as { url: string };
      return data.url;
    }

    const errData = await res.json().catch(() => ({} as { error?: string }));
    lastError = errData.error || `Upload failed (${res.status}).`;
    if (res.status === 401) {
      throw new Error(lastError);
    }
  } catch (err) {
    if (err instanceof Error && err.message.toLowerCase().includes('sign in')) {
      throw err;
    }
    lastError = err instanceof Error ? err.message : lastError;
  }

  // Fallback to base64 JSON upload (/api/upload) up to 5.5 MB binary (stays under 8 MB server cap)
  if (payloadBlob.size <= 5.5 * 1024 * 1024) {
    const dataUrl = await blobToDataUrl(payloadBlob, contentType);
    const jsonHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (token) jsonHeaders.Authorization = `Bearer ${token}`;

    const fallbackRes = await fetch(`${API_BASE}/api/upload`, {
      method: 'POST',
      credentials: 'include',
      headers: jsonHeaders,
      body: JSON.stringify({ dataUrl, kind }),
    });
    if (fallbackRes.ok) {
      const data = (await fallbackRes.json()) as { url: string };
      return data.url;
    }
    const errData = await fallbackRes.json().catch(() => ({} as { error?: string }));
    throw new Error(errData.error || lastError);
  }

  throw new Error(lastError);
}
