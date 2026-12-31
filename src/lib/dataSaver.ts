export const DAILY_DATA_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MB/day per device
export const DAILY_DATA_LIMIT_MB = 100;

const STORAGE_KEY = 'hash3_daily_data_usage_v1';

interface StoredUsage {
  date: string;
  bytes: number;
}

let proxyConnectedFlag = false;
let observerStarted = false;
const listeners = new Set<() => void>();

function todayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function readStoredUsage(): StoredUsage {
  const today = todayDateKey();
  if (typeof window === 'undefined') {
    return { date: today, bytes: 0 };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { date: today, bytes: 0 };
    const parsed = JSON.parse(raw) as Partial<StoredUsage>;
    if (parsed.date !== today || typeof parsed.bytes !== 'number' || !Number.isFinite(parsed.bytes)) {
      const reset = { date: today, bytes: 0 };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(reset));
      return reset;
    }
    return { date: today, bytes: Math.max(0, Math.floor(parsed.bytes)) };
  } catch {
    return { date: today, bytes: 0 };
  }
}

function writeStoredUsage(usage: StoredUsage) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // Ignore storage quota errors
  }
}

function emitChange() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore listener error
    }
  }
}

export function subscribeDataSaver(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setProxyConnectedForDataSaver(connected: boolean) {
  if (proxyConnectedFlag !== connected) {
    proxyConnectedFlag = connected;
    emitChange();
  }
}

export function isProxyConnectedForDataSaver(): boolean {
  return proxyConnectedFlag;
}

export function getDailyDataUsage() {
  const usage = readStoredUsage();
  const usedMb = Number((usage.bytes / (1024 * 1024)).toFixed(2));
  const remainingBytes = Math.max(0, DAILY_DATA_LIMIT_BYTES - usage.bytes);
  const remainingMb = Number((remainingBytes / (1024 * 1024)).toFixed(2));
  const capReached = !proxyConnectedFlag && usage.bytes >= DAILY_DATA_LIMIT_BYTES;
  return {
    date: usage.date,
    bytes: usage.bytes,
    usedMb,
    remainingMb,
    limitMb: DAILY_DATA_LIMIT_MB,
    proxyConnected: proxyConnectedFlag,
    capReached,
  };
}

export function isDailyDataCapReached(): boolean {
  return getDailyDataUsage().capReached;
}

export function recordDataBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return;
  const current = readStoredUsage();
  const next: StoredUsage = {
    date: todayDateKey(),
    bytes: current.bytes + Math.floor(bytes),
  };
  writeStoredUsage(next);
  emitChange();
}

export function syncServerDailyUsageBytes(serverUsedMb: number, proxyConnected?: boolean) {
  if (typeof proxyConnected === 'boolean') {
    proxyConnectedFlag = proxyConnected;
  }
  if (!Number.isFinite(serverUsedMb) || serverUsedMb < 0) {
    emitChange();
    return;
  }
  const serverBytes = Math.floor(serverUsedMb * 1024 * 1024);
  const current = readStoredUsage();
  if (serverBytes > current.bytes) {
    writeStoredUsage({ date: todayDateKey(), bytes: serverBytes });
  }
  emitChange();
}

function isMediaResourceUrl(url: string): boolean {
  return (
    url.includes('/media/') ||
    url.includes('/storage/v1/object/public/') ||
    /\.(mp4|m4v|webm|mov|3gp|mkv|mp3|m4a|wav|ogg|aac)(\?|$)/i.test(url)
  );
}

/**
 * Passively tracks real media bytes downloaded by the browser/WebView without
 * any polling or extra network requests, enforcing the 100 MB/day cap per device.
 */
export function startMediaByteObserver() {
  if (observerStarted || typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') {
    return;
  }
  observerStarted = true;
  try {
    const observer = new PerformanceObserver((list) => {
      let addedBytes = 0;
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (!entry.name || !isMediaResourceUrl(entry.name)) continue;
        const size = entry.transferSize > 0 ? entry.transferSize : entry.encodedBodySize || 0;
        if (size > 0) addedBytes += size;
      }
      if (addedBytes > 0) {
        recordDataBytes(addedBytes);
      }
    });
    observer.observe({ type: 'resource', buffered: true });
  } catch {
    // Older WebViews without PerformanceResourceTiming buffered support still enforce server-side cap
  }
}
