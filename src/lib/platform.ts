import { Capacitor } from '@capacitor/core';

export const SUPER_ADMIN_EMAIL = 'kecoruzejeb66@gmail.com';
export const SUPER_ADMIN_PHONE = '08062410733';

export function isNativeAndroidApp(): boolean {
  try {
    if ((import.meta.env.VITE_IS_APK as string | undefined) === 'true') return true;
    if (Capacitor.isNativePlatform()) return true;
    if (
      typeof window !== 'undefined' &&
      (window.location.protocol === 'capacitor:' ||
        window.location.protocol === 'ionic:' ||
        (window.location.hostname === 'localhost' && window.location.port === ''))
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function getApkDownloadUrl(override?: string): string {
  const fromEnv = (import.meta.env.VITE_APK_DOWNLOAD_URL as string | undefined)?.trim();
  if (override && override.startsWith('http')) return override;
  if (fromEnv && fromEnv.startsWith('http') && !fromEnv.includes('OWNER/REPO')) return fromEnv;
  return (
    fromEnv ||
    'https://github.com/hash3mediamail-dotcom/Gggg/releases/latest/download/hash3-media.apk'
  );
}

export function isSuperAdminIdentity(email?: string | null, phone?: string | null): boolean {
  const cleanEmail = (email || '').trim().toLowerCase();
  const cleanPhone = (phone || '').replace(/[^0-9]/g, '');
  return cleanEmail === SUPER_ADMIN_EMAIL || cleanPhone === SUPER_ADMIN_PHONE;
}

export const SEEDED_TEST_USERNAMES = [
  'ahmad99',
  'olowojphi',
  'kshh',
  'mansurpop',
  'muktasar',
  'mustaiba',
  'yusuf hore',
  'kamalu99',
  'mazapop',
  'rose',
];

export function isSeededTestUsername(username?: string | null): boolean {
  if (!username) return false;
  return SEEDED_TEST_USERNAMES.includes(username.trim().toLowerCase());
}

export function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const days = Math.floor(hr / 24);
  if (days < 7) return `${days}d`;
  return new Date(iso).toLocaleDateString();
}

export function formatFeedDayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.floor((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays <= 0) {
    const rel = formatRelativeTime(iso);
    return rel === 'Just now' ? 'Today · Just now' : `Today · ${rel} ago`;
  }
  if (diffDays === 1) return 'Yesterday';
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export async function downloadMediaFile(url: string, suggestedName: string) {
  try {
    const response = await fetch(url);
    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = suggestedName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
  } catch {
    const link = document.createElement('a');
    link.href = url;
    link.download = suggestedName;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
}

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'H3';
}
