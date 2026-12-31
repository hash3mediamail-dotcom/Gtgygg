import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  User,
  Shield,
  Bell,
  Lock,
  BookOpen,
  HelpCircle,
  Wallet,
  Flag,
  ChevronRight,
  ChevronLeft,
  Moon,
  LogOut,
  Mail,
  Send,
  CreditCard,
  CheckCircle2,
  Camera,
  Download,
  Globe,
  KeyRound,
  Copy,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile } from '../lib/fastUpload';
import {
  GUIDE_STEPS,
  SUPPORT_EMAIL,
  SUPPORT_TELEGRAM_HANDLE,
  SUPPORT_TELEGRAM_URL,
  TERMS_AND_RULES_SECTIONS,
} from '../lib/content';
import type { LedgerEntry, PayoutMethod, PayoutMethodType, PostVisibility, Profile } from '../types/hash3';
import { Avatar } from './Avatar';

type SettingsTab =
  | 'menu'
  | 'name'
  | 'privacy'
  | 'notifications'
  | 'password'
  | 'guide'
  | 'terms'
  | 'contact'
  | 'balance'
  | 'payout'
  | 'report';

const NOTIF_PREFS_KEY = 'hash3_notif_prefs_v1';
const DARK_MODE_KEY = 'hash3_dark_mode_v1';

interface NotificationPrefs {
  post_alerts: boolean;
  admin_announcements: boolean;
  sound_vibration: boolean;
}

function readNotifPrefs(): NotificationPrefs {
  try {
    const raw = localStorage.getItem(NOTIF_PREFS_KEY);
    if (raw) return JSON.parse(raw) as NotificationPrefs;
  } catch {
    // Ignore storage error
  }
  return { post_alerts: true, admin_announcements: true, sound_vibration: true };
}

interface SettingsViewProps {
  user: Profile;
  monetizationEnabled?: boolean;
  onUserUpdated: (user: Profile) => void;
  onLogout: () => void;
  onNotify: (msg: string) => void;
}

const MENU_ROWS: Array<{
  id: Exclude<SettingsTab, 'menu'>;
  title: string;
  subtitle: string;
  icon: typeof User;
  iconBg: string;
  iconColor: string;
}> = [
  {
    id: 'name',
    title: 'Account',
    subtitle: 'Edit name, bio & profile details',
    icon: User,
    iconBg: 'bg-[#EFF6FF]',
    iconColor: 'text-[#1877F2]',
  },
  {
    id: 'privacy',
    title: 'Privacy',
    subtitle: 'Account privacy & content visibility',
    icon: Shield,
    iconBg: 'bg-[#F3E8FF]',
    iconColor: 'text-[#7C3AED]',
  },
  {
    id: 'notifications',
    title: 'Notifications',
    subtitle: 'Post alerts & admin announcements',
    icon: Bell,
    iconBg: 'bg-[#FFF7ED]',
    iconColor: 'text-[#F59E0B]',
  },
  {
    id: 'password',
    title: 'Security',
    subtitle: 'Change password & Authenticator App (2FA)',
    icon: Lock,
    iconBg: 'bg-[#ECFDF5]',
    iconColor: 'text-[#10B981]',
  },
  {
    id: 'guide',
    title: 'Guide',
    subtitle: 'How Hash3 Media works step by step',
    icon: BookOpen,
    iconBg: 'bg-[#ECFEFF]',
    iconColor: 'text-[#0891B2]',
  },
  {
    id: 'terms',
    title: 'Terms & Rules',
    subtitle: 'Community standards & usage rules',
    icon: Shield,
    iconBg: 'bg-[#F1F5F9]',
    iconColor: 'text-[#475569]',
  },
  {
    id: 'contact',
    title: 'Help & Contact',
    subtitle: 'Support email & official Telegram',
    icon: HelpCircle,
    iconBg: 'bg-[#FEF9C3]',
    iconColor: 'text-[#CA8A04]',
  },
  {
    id: 'balance',
    title: 'Monetization Balance',
    subtitle: 'View earnings & request cashout',
    icon: Wallet,
    iconBg: 'bg-[#EFF6FF]',
    iconColor: 'text-[#0D62E8]',
  },
  {
    id: 'payout',
    title: 'Linked Card / Payout Method',
    subtitle: 'ATM card, PayPal or Solana address',
    icon: CreditCard,
    iconBg: 'bg-[#EEF2FF]',
    iconColor: 'text-[#4F46E5]',
  },
  {
    id: 'report',
    title: 'Report',
    subtitle: 'Send feedback or report an issue',
    icon: Flag,
    iconBg: 'bg-[#FEE2E2]',
    iconColor: 'text-[#DC2626]',
  },
];

export function SettingsView({
  user,
  monetizationEnabled = false,
  onUserUpdated,
  onLogout,
  onNotify,
}: SettingsViewProps) {
  const [tab, setTab] = useState<SettingsTab>('menu');
  const [firstName, setFirstName] = useState(user.first_name);
  const [lastName, setLastName] = useState(user.last_name);
  const [bio, setBio] = useState(user.bio || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [reportSubject, setReportSubject] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [reportType, setReportType] = useState('general');
  const [payoutType, setPayoutType] = useState<PayoutMethodType>('bank_card');
  const [payoutLabel, setPayoutLabel] = useState('');
  const [payoutDetail, setPayoutDetail] = useState('');
  const [payoutMethods, setPayoutMethods] = useState<PayoutMethod[]>([]);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  const [withdrawAmount, setWithdrawAmount] = useState('150');
  const [notifPrefs, setNotifPrefs] = useState<NotificationPrefs>(() => readNotifPrefs());
  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem(DARK_MODE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [error, setError] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState<'avatar' | 'cover' | null>(null);
  const [savingDefaultVis, setSavingDefaultVis] = useState(false);
  const [downloadingIcon, setDownloadingIcon] = useState(false);
  const [totpSetupData, setTotpSetupData] = useState<{
    secret: string;
    otpauth_uri: string;
    qr_data_url: string;
  } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [totpBusy, setTotpBusy] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  async function uploadProfileImage(file: File, target: 'avatar' | 'cover') {
    setError('');
    setUploadingPhoto(target);
    try {
      const url = await fastUploadFile(file, 'photo');
      const payload = target === 'avatar' ? { avatar_url: url } : { cover_url: url };
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onUserUpdated(res.user);
      onNotify(target === 'avatar' ? 'Profile picture updated.' : 'Cover photo updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingPhoto(null);
    }
  }

  async function updateDefaultPostVisibility(next: PostVisibility) {
    setError('');
    setSavingDefaultVis(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ default_post_visibility: next }),
      });
      onUserUpdated(res.user);
      onNotify(
        next === 'public'
          ? 'Default post privacy set to Public.'
          : 'Default post privacy set to Private (followers only).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update default post privacy.');
    } finally {
      setSavingDefaultVis(false);
    }
  }

  async function handleDownloadAppIconPng() {
    setDownloadingIcon(true);
    try {
      const resp = await fetch('/icon-512.svg');
      const svgText = await resp.text();
      const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not render icon.'));
        img.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.drawImage(img, 0, 0, 512, 512);
      URL.revokeObjectURL(url);
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png')
      );
      if (!pngBlob) throw new Error('Could not export PNG.');
      const dlUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = 'hash3-media-icon-512.png';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
      onNotify('Hash3 Media icon downloaded (512x512 PNG).');
    } catch {
      onNotify('Could not download icon. Try again.');
    } finally {
      setDownloadingIcon(false);
    }
  }

  useEffect(() => {
    document.documentElement.classList.toggle('h3-dark', darkMode);
    try {
      localStorage.setItem(DARK_MODE_KEY, darkMode ? '1' : '0');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  function updateNotifPref(key: keyof NotificationPrefs, value: boolean) {
    const next = { ...notifPrefs, [key]: value };
    setNotifPrefs(next);
    try {
      localStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    onNotify('Notification settings saved.');
  }

  useEffect(() => {
    if (tab === 'balance' || tab === 'payout') {
      apiFetch<{ ledger: LedgerEntry[]; payout_methods: PayoutMethod[] }>('/api/monetization')
        .then((res) => {
          setLedger(res.ledger);
          setPayoutMethods(res.payout_methods);
        })
        .catch(() => {});
    }
  }, [tab]);

  async function saveName(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ first_name: firstName, last_name: lastName, bio }),
      });
      onUserUpdated(res.user);
      onNotify('Profile name updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/profile/password', {
        method: 'POST',
        body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      onNotify('Password updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password change failed.');
    }
  }

  async function startTotpSetup() {
    setError('');
    setTotpBusy(true);
    try {
      const res = await apiFetch<{
        secret: string;
        otpauth_uri: string;
        qr_data_url: string;
      }>('/api/profile/2fa/setup', { method: 'POST' });
      setTotpSetupData(res);
      setTotpCodeInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start authenticator setup.');
    } finally {
      setTotpBusy(false);
    }
  }

  async function enableTotp(e: FormEvent) {
    e.preventDefault();
    setError('');
    setTotpBusy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCodeInput.trim() }),
      });
      onUserUpdated(res.user);
      setTotpSetupData(null);
      setTotpCodeInput('');
      onNotify('Authenticator App (2FA) enabled. You will enter a code on every login.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid authenticator code.');
    } finally {
      setTotpBusy(false);
    }
  }

  async function disableTotp(e: FormEvent) {
    e.preventDefault();
    setError('');
    setTotpBusy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCodeInput.trim() }),
      });
      onUserUpdated(res.user);
      setTotpCodeInput('');
      onNotify('Authenticator App (2FA) disabled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not disable authenticator.');
    } finally {
      setTotpBusy(false);
    }
  }

  async function submitReport(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          target_type: reportType,
          subject: reportSubject,
          details: reportDetails,
        }),
      });
      setReportSubject('');
      setReportDetails('');
      onNotify('Report sent to the admin team.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send report.');
    }
  }

  async function savePayout(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ payout_method: PayoutMethod }>('/api/payout-methods', {
        method: 'POST',
        body: JSON.stringify({
          method_type: payoutType,
          label: payoutLabel,
          details: { destination: payoutDetail },
        }),
      });
      setPayoutMethods((prev) => [res.payout_method, ...prev]);
      setPayoutLabel('');
      setPayoutDetail('');
      onNotify('Payout method linked.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not link payout method.');
    }
  }

  async function submitWithdraw(e: FormEvent) {
    e.preventDefault();
    setError('');
    const method = payoutMethods[0];
    if (!method) {
      setError('Link a payout method first.');
      return;
    }
    try {
      const res = await apiFetch<{ user: Profile }>('/api/withdrawals', {
        method: 'POST',
        body: JSON.stringify({
          method_type: method.method_type,
          destination: method.details.destination || method.label,
          amount_usd: Number(withdrawAmount),
        }),
      });
      onUserUpdated(res.user);
      onNotify('Withdrawal request submitted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Withdrawal failed.');
    }
  }

  const visibleRows = MENU_ROWS.filter((row) =>
    monetizationEnabled ? true : row.id !== 'balance' && row.id !== 'payout'
  );
  const activeRow = visibleRows.find((r) => r.id === tab);

  return (
    <div className="space-y-4">
      {/* Header matching Mockup 4 */}
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          {tab !== 'menu' && (
            <button
              type="button"
              onClick={() => {
                setTab('menu');
                setError('');
              }}
              aria-label="Back to Settings"
              className="w-9 h-9 rounded-full bg-white border border-[#E4E6EB] hover:bg-[#F0F2F5] flex items-center justify-center text-[#0B1B3F]"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <h2 className="text-2xl font-extrabold tracking-tight text-[#0B1B3F]">
            {tab === 'menu' ? 'Settings' : activeRow?.title || 'Settings'}
          </h2>
        </div>
      </div>

      {/* Main Menu View matching Mockup 4 */}
      {tab === 'menu' ? (
        <>
          {/* Soft Blue Profile Card */}
          <button
            type="button"
            onClick={() => setTab('name')}
            className="w-full p-4 rounded-2xl bg-gradient-to-r from-[#DCEAFF] via-[#EBF3FF] to-[#D9E8FF] border border-[#CFE0FF] flex items-center justify-between gap-3 text-left shadow-sm hover:opacity-95 transition-opacity"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="p-0.5 rounded-full bg-white shadow-sm shrink-0">
                <Avatar name={user.full_name} src={user.avatar_url} size="lg" />
              </div>
              <div className="min-w-0">
                <p className="text-lg font-extrabold text-[#0B1B3F] truncate">{user.full_name}</p>
                <p className="text-xs text-[#475569] truncate">@{user.username}</p>
                <div className="mt-1.5 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/85 text-[11px] font-semibold text-[#1877F2]">
                  {user.is_verified && <CheckCircle2 className="w-3 h-3" />}
                  {user.email || user.phone || 'Hash3 Member'}
                </div>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-[#475569] shrink-0" />
          </button>

          {/* Grouped Clean White Icon List Card */}
          <div className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_4px_rgba(15,23,42,0.04)] divide-y divide-[#F0F2F5] overflow-hidden">
            {visibleRows.map((row) => {
              const Icon = row.icon;
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    setTab(row.id);
                    setError('');
                  }}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors text-left"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-10 h-10 rounded-xl ${row.iconBg} ${row.iconColor} flex items-center justify-center shrink-0`}
                    >
                      <Icon className="w-5 h-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[14.5px] font-bold text-[#0B1B3F] truncate">{row.title}</p>
                      <p className="text-xs text-[#64748B] truncate">{row.subtitle}</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#94A3B8] shrink-0" />
                </button>
              );
            })}
          </div>

          {/* Dark Mode Toggle Card */}
          <div className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_4px_rgba(15,23,42,0.04)] px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <span className="w-10 h-10 rounded-xl bg-[#EEF2FF] text-[#475569] flex items-center justify-center shrink-0">
                <Moon className="w-5 h-5" />
              </span>
              <div>
                <p className="text-[14.5px] font-bold text-[#0B1B3F]">Dark Mode</p>
                <p className="text-xs text-[#64748B]">Switch to dark theme</p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={darkMode}
              aria-label="Toggle Dark Mode"
              onClick={() => setDarkMode((v) => !v)}
              className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center ${
                darkMode ? 'bg-[#1877F2] justify-end' : 'bg-[#CBD5E1] justify-start'
              }`}
            >
              <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
            </button>
          </div>

          {/* Full-Width Log Out Button */}
          <div className="pt-1">
            <button
              type="button"
              onClick={onLogout}
              className="w-full min-h-[48px] rounded-2xl bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Log Out
            </button>
          </div>

          <p className="text-center text-[11px] text-[#64748B] pt-2">
            Hash3 Media · Powered by Hash3 Group Company
          </p>
        </>
      ) : (
        /* Detail Panel for Selected Setting */
        <div className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_4px_rgba(15,23,42,0.04)] p-5">
          {error && (
            <div className="mb-4 px-3.5 py-2.5 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
              {error}
            </div>
          )}

          {tab === 'name' && (
            <form onSubmit={saveName} className="space-y-4 max-w-md">
              <p className="text-xs text-[#64748B]">
                Upload your profile picture and cover photo, or update your display name and bio.
              </p>

              {/* Cover + Avatar Quick Upload */}
              <div className="rounded-2xl border border-[#E4E6EB] overflow-hidden">
                <div className="relative h-24 bg-gradient-to-br from-[#1877F2] via-[#0D62E8] to-[#073DA6]">
                  {user.cover_url && (
                    <img
                      src={resolveMediaUrl(user.cover_url)}
                      alt="Cover preview"
                      className="w-full h-full object-cover"
                    />
                  )}
                  <button
                    type="button"
                    disabled={uploadingPhoto !== null}
                    onClick={() => coverInputRef.current?.click()}
                    className="absolute bottom-2 right-2 px-2.5 py-1 rounded-lg bg-black/60 hover:bg-black/75 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <Camera className="w-3 h-3" />
                    {uploadingPhoto === 'cover' ? 'Uploading...' : 'Cover Photo'}
                  </button>
                  <input
                    ref={coverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const file = e.target.files?.[0];
                      if (file) uploadProfileImage(file, 'cover');
                      e.target.value = '';
                    }}
                  />
                </div>
                <div className="px-3.5 pb-3.5 flex items-end gap-3 -mt-8 relative">
                  <div className="relative shrink-0">
                    <Avatar
                      name={user.full_name}
                      src={user.avatar_url}
                      size="lg"
                      className="border-4 border-white shadow-sm"
                    />
                    <button
                      type="button"
                      disabled={uploadingPhoto !== null}
                      onClick={() => avatarInputRef.current?.click()}
                      aria-label="Upload profile picture"
                      className="absolute bottom-0 right-0 w-7 h-7 rounded-full bg-[#E4E6EB] border-2 border-white flex items-center justify-center text-[#0B1B3F]"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        const file = e.target.files?.[0];
                        if (file) uploadProfileImage(file, 'avatar');
                        e.target.value = '';
                      }}
                    />
                  </div>
                  <div className="pb-1 min-w-0">
                    <p className="text-xs font-bold text-[#0B1B3F] truncate">
                      {uploadingPhoto === 'avatar' ? 'Uploading photo...' : 'Tap camera to change photo'}
                    </p>
                  </div>
                </div>
              </div>

              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="First Name"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
              />
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Last Name"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
              />
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Short bio"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CED0D4] text-sm resize-none focus:border-[#1877F2] focus:outline-none"
              />
              <button type="submit" className="min-h-[44px] px-6 rounded-xl bg-[#1877F2] text-white text-sm font-semibold">
                Save Changes
              </button>
            </form>
          )}

          {tab === 'password' && (
            <div className="space-y-6 max-w-md">
              <form onSubmit={changePassword} className="space-y-3.5">
                <p className="text-xs text-[#64748B]">Keep your account secure with a strong password.</p>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (6+ characters)"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm"
                />
                <button type="submit" className="min-h-[44px] px-6 rounded-xl bg-[#1877F2] text-white text-sm font-semibold">
                  Update Password
                </button>
              </form>

              {/* Authenticator App (TOTP 2FA) */}
              <div className="pt-5 border-t border-[#E4E6EB] space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1B3F] flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-[#1877F2]" />
                      Authenticator App (2FA)
                    </h3>
                    <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">
                      When enabled, every login requires a 6-digit code from Google Authenticator, Authy, or 2FAS before opening your account.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 ${
                      user.totp_enabled
                        ? 'bg-[#DCFCE7] text-[#166534]'
                        : 'bg-[#F1F5F9] text-[#475569]'
                    }`}
                  >
                    {user.totp_enabled ? 'Enabled' : 'Off'}
                  </span>
                </div>

                {user.totp_enabled ? (
                  <form onSubmit={disableTotp} className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E4E6EB] space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#166534]">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      Your account is protected with an Authenticator App.
                    </div>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={totpCodeInput}
                      onChange={(e) => setTotpCodeInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                      placeholder="Enter 6-digit code to disable"
                      className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#CED0D4] bg-white text-sm font-mono tracking-widest"
                    />
                    <button
                      type="submit"
                      disabled={totpBusy || totpCodeInput.length !== 6}
                      className="min-h-[40px] px-4 rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-xs font-bold disabled:opacity-50"
                    >
                      {totpBusy ? 'Disabling...' : 'Disable Authenticator'}
                    </button>
                  </form>
                ) : !totpSetupData ? (
                  <button
                    type="button"
                    disabled={totpBusy}
                    onClick={startTotpSetup}
                    className="min-h-[42px] px-5 rounded-xl bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
                  >
                    <KeyRound className="w-4 h-4" />
                    {totpBusy ? 'Generating Secret...' : 'Set Up Authenticator App'}
                  </button>
                ) : (
                  <form onSubmit={enableTotp} className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#CFE0FF] space-y-3.5">
                    <p className="text-xs font-bold text-[#0B1B3F]">
                      1. Scan this QR code in your Authenticator app, or copy the setup key:
                    </p>
                    <div className="flex flex-col sm:flex-row items-center gap-4">
                      <img
                        src={totpSetupData.qr_data_url}
                        alt="Authenticator QR Code"
                        className="w-40 h-40 rounded-xl border border-[#E4E6EB] bg-white p-1.5 shrink-0"
                      />
                      <div className="w-full min-w-0 space-y-2">
                        <p className="text-[11px] font-semibold text-[#64748B]">Manual Setup Key</p>
                        <div className="p-2.5 rounded-lg bg-white border border-[#E4E6EB] font-mono text-xs break-all text-[#0B1B3F]">
                          {totpSetupData.secret}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(totpSetupData.secret).catch(() => {});
                            onNotify('Setup key copied.');
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-white border border-[#CED0D4] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0B1B3F] inline-flex items-center gap-1.5"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Copy Setup Key
                        </button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <p className="text-xs font-bold text-[#0B1B3F]">
                        2. Enter the 6-digit code from your app to activate:
                      </p>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={totpCodeInput}
                        onChange={(e) => setTotpCodeInput(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                        placeholder="000000"
                        className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] bg-white text-base font-mono tracking-[0.3em] text-center focus:border-[#1877F2] focus:outline-none"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={totpBusy || totpCodeInput.length !== 6}
                        className="min-h-[42px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold"
                      >
                        {totpBusy ? 'Verifying...' : 'Verify & Enable Authenticator'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTotpSetupData(null);
                          setTotpCodeInput('');
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-[#E4E6EB] text-[#050505] text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {tab === 'notifications' && (
            <div className="space-y-4 max-w-md">
              <p className="text-xs text-[#64748B] leading-relaxed">
                On the Android App you receive alerts for every post. On the Web App you receive post alerts and Admin Announcements.
              </p>
              <div className="divide-y divide-[#E4E6EB] border border-[#E4E6EB] rounded-2xl overflow-hidden">
                <label className="px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#F8FAFC]">
                  <div>
                    <p className="text-sm font-semibold text-[#0B1B3F]">Post Alerts</p>
                    <p className="text-xs text-[#64748B]">Notify when new posts, likes, or comments arrive.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifPrefs.post_alerts}
                    onChange={(e) => updateNotifPref('post_alerts', e.target.checked)}
                    className="w-4 h-4 accent-[#1877F2]"
                  />
                </label>
                <label className="px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#F8FAFC]">
                  <div>
                    <p className="text-sm font-semibold text-[#0B1B3F]">Admin Announcements</p>
                    <p className="text-xs text-[#64748B]">Important updates and broadcasts from Hash3 Media.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifPrefs.admin_announcements}
                    onChange={(e) => updateNotifPref('admin_announcements', e.target.checked)}
                    className="w-4 h-4 accent-[#1877F2]"
                  />
                </label>
                <label className="px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer hover:bg-[#F8FAFC]">
                  <div>
                    <p className="text-sm font-semibold text-[#0B1B3F]">Sound &amp; Vibration</p>
                    <p className="text-xs text-[#64748B]">Play notification chime on incoming alerts.</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={notifPrefs.sound_vibration}
                    onChange={(e) => updateNotifPref('sound_vibration', e.target.checked)}
                    className="w-4 h-4 accent-[#1877F2]"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'report' && (
            <form onSubmit={submitReport} className="space-y-3.5 max-w-md">
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] bg-white text-sm"
              >
                <option value="general">General Feedback / Issue</option>
                <option value="user">Report User</option>
                <option value="post">Report Post</option>
                <option value="group">Report Group</option>
                <option value="channel">Report Channel</option>
                <option value="payment">Payment / Withdrawal Issue</option>
              </select>
              <input
                type="text"
                required
                value={reportSubject}
                onChange={(e) => setReportSubject(e.target.value)}
                placeholder="Subject"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm"
              />
              <textarea
                rows={4}
                required
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Describe the issue clearly for the admin team..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#CED0D4] text-sm resize-none"
              />
              <button type="submit" className="min-h-[44px] px-6 rounded-xl bg-[#1877F2] text-white text-sm font-semibold">
                Send Report
              </button>
            </form>
          )}

          {tab === 'guide' && (
            <div className="space-y-3 max-w-xl">
              {GUIDE_STEPS.map((g) => (
                <div key={g.title} className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E6EB]">
                  <p className="text-xs font-bold text-[#0B1B3F]">{g.title}</p>
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed">{g.body}</p>
                </div>
              ))}
            </div>
          )}

          {tab === 'privacy' && (
            <div className="space-y-5 text-sm text-[#0B1B3F] max-w-xl leading-relaxed">
              {/* Default Post Privacy Selector */}
              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#E4E6EB] space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1B3F]">Default Post Privacy</h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Every post you publish uses this setting automatically. It stays hidden on the Create Post page until you change it here.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={savingDefaultVis}
                    onClick={() => updateDefaultPostVisibility('public')}
                    className={`p-3 rounded-xl border-2 text-left transition-colors ${
                      user.default_post_visibility === 'public'
                        ? 'border-[#1877F2] bg-[#E7F3FF]'
                        : 'border-[#E4E6EB] bg-white hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0B1B3F]">
                      <Globe className="w-4 h-4 text-[#1877F2]" />
                      Public Posts
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      Everyone on Hash3 Media can see your posts
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={savingDefaultVis}
                    onClick={() => updateDefaultPostVisibility('followers')}
                    className={`p-3 rounded-xl border-2 text-left transition-colors ${
                      user.default_post_visibility === 'followers'
                        ? 'border-[#1877F2] bg-[#E7F3FF]'
                        : 'border-[#E4E6EB] bg-white hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0B1B3F]">
                      <Lock className="w-4 h-4 text-[#1877F2]" />
                      Private Posts
                    </div>
                    <p className="text-[11px] text-[#64748B] mt-0.5">
                      Only your followers can see your posts
                    </p>
                  </button>
                </div>
                {!user.default_post_visibility && (
                  <p className="text-[11px] text-[#64748B]">
                    Not selected yet — you will also be asked once on your first post.
                  </p>
                )}
              </div>

              <p>
                <strong>What You Share:</strong> Your profile name, username, photo, and public posts
                are visible to other members on Hash3 Media so friends can find and connect with you.
              </p>
              <p>
                <strong>Public &amp; Private Posts:</strong> Choose <em>Public Posts</em> to share
                with everyone or <em>Private Posts</em> so only your followers can view them.
              </p>
              <p>
                <strong>Account Safety:</strong> Keep your login password private and never share it
                with anyone. You can update your password anytime from Security settings.
              </p>
              <p>
                <strong>Reporting &amp; Support:</strong> You can report inappropriate posts, accounts,
                groups, or channels using the Report option. For privacy questions, contact us at{' '}
                <span className="font-semibold text-[#1877F2]">{SUPPORT_EMAIL}</span>.
              </p>
            </div>
          )}

          {tab === 'terms' && (
            <div className="space-y-3 max-w-xl">
              {TERMS_AND_RULES_SECTIONS.map((s) => (
                <div key={s.title} className="border-b border-[#E4E6EB] pb-2.5 last:border-b-0">
                  <p className="text-xs font-bold text-[#0B1B3F]">{s.title}</p>
                  <p className="text-xs text-[#64748B] mt-0.5 leading-relaxed">{s.body}</p>
                </div>
              ))}
            </div>
          )}

          {tab === 'contact' && (
            <div className="space-y-3.5 max-w-md">
              <p className="text-xs text-[#64748B] leading-relaxed">
                Need help with your account, posting, or community settings? Reach out directly to our official support channels below.
              </p>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="w-full p-4 rounded-2xl border border-[#E4E6EB] hover:bg-[#F8FAFC] flex items-center gap-3 transition-colors"
              >
                <Mail className="w-5 h-5 text-[#1877F2] shrink-0" />
                <div>
                  <p className="text-xs text-[#64748B]">Official Support Email</p>
                  <p className="text-sm font-semibold text-[#0B1B3F]">{SUPPORT_EMAIL}</p>
                </div>
              </a>
              <a
                href={SUPPORT_TELEGRAM_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full p-4 rounded-2xl border border-[#E4E6EB] hover:bg-[#F8FAFC] flex items-center gap-3 transition-colors"
              >
                <Send className="w-5 h-5 text-[#1877F2] shrink-0" />
                <div>
                  <p className="text-xs text-[#64748B]">Official Telegram Channel</p>
                  <p className="text-sm font-semibold text-[#1877F2]">{SUPPORT_TELEGRAM_HANDLE}</p>
                </div>
              </a>

              <div className="p-4 rounded-2xl border border-[#E4E6EB] bg-[#F8FAFC] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src="/icon-512.svg"
                    alt="Hash3 Media Icon"
                    className="w-12 h-12 rounded-xl shrink-0 shadow-sm"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#0B1B3F] truncate">Hash3 Media App Icon</p>
                    <p className="text-xs text-[#64748B]">512×512 PNG for Telegram &amp; brand logo</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={downloadingIcon}
                  onClick={handleDownloadAppIconPng}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingIcon ? 'Saving...' : 'Download'}
                </button>
              </div>
            </div>
          )}

          {tab === 'balance' && (
            !monetizationEnabled ? (
              <p className="text-sm text-[#64748B] py-4">
                The Monetization page is currently unavailable.
              </p>
            ) : (
            <div className="space-y-4">
              <p className="text-3xl font-extrabold font-mono tabular-nums text-[#1877F2]">
                ${user.monetization_balance_usd.toFixed(2)}
              </p>
              <form onSubmit={submitWithdraw} className="flex flex-col sm:flex-row gap-2 max-w-md">
                <input
                  type="number"
                  min={150}
                  step="0.01"
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  className="flex-1 min-h-[42px] px-3.5 rounded-xl border border-[#CED0D4] text-sm font-mono tabular-nums"
                />
                <button type="submit" className="min-h-[42px] px-5 rounded-xl bg-[#1877F2] text-white text-xs font-semibold">
                  Request Withdrawal ($150+)
                </button>
              </form>
              <div className="divide-y divide-[#E4E6EB] pt-2">
                {ledger.length === 0 ? (
                  <p className="text-xs text-[#64748B] py-3">No earnings or withdrawal transactions yet.</p>
                ) : (
                  ledger.map((item) => (
                    <div key={item.id} className="py-2 flex items-center justify-between text-xs">
                      <span className="text-[#0B1B3F]">{item.description}</span>
                      <span className="font-mono font-semibold tabular-nums">
                        {item.amount_usd >= 0 ? '+' : ''}${item.amount_usd.toFixed(2)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
            )
          )}

          {tab === 'payout' && (
            !monetizationEnabled ? (
              <p className="text-sm text-[#64748B] py-4">
                The Monetization page is currently unavailable.
              </p>
            ) : (
            <div className="space-y-4 max-w-md">
              <form onSubmit={savePayout} className="space-y-3">
                <select
                  value={payoutType}
                  onChange={(e) => setPayoutType(e.target.value as PayoutMethodType)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] bg-white text-sm"
                >
                  <option value="bank_card">ATM Card / Bank</option>
                  <option value="paypal">PayPal</option>
                  <option value="solana">Solana Wallet Address</option>
                </select>
                <input
                  type="text"
                  required
                  value={payoutLabel}
                  onChange={(e) => setPayoutLabel(e.target.value)}
                  placeholder="Label (e.g., GTBank Savings)"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm"
                />
                <input
                  type="text"
                  required
                  value={payoutDetail}
                  onChange={(e) => setPayoutDetail(e.target.value)}
                  placeholder="Account number / PayPal email / Solana address"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#CED0D4] text-sm"
                />
                <button type="submit" className="min-h-[44px] px-6 rounded-xl bg-[#1877F2] text-white text-sm font-semibold">
                  Save Payout Method
                </button>
              </form>
              {payoutMethods.length > 0 && (
                <div className="divide-y divide-[#E4E6EB] pt-2">
                  {payoutMethods.map((pm) => (
                    <div key={pm.id} className="py-2 text-xs">
                      <p className="font-semibold text-[#0B1B3F]">{pm.label}</p>
                      <p className="text-[#64748B]">
                        {pm.method_type.replace('_', ' ')} · {pm.details.destination}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
