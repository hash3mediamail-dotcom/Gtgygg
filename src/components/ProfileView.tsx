import { useRef, useState, type ChangeEvent } from 'react';
import { Wifi, CheckCircle2, Copy, AlertTriangle, ArrowLeft, Camera } from 'lucide-react';
import type { PostItem, Profile } from '../types/hash3';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile } from '../lib/fastUpload';
import { Avatar } from './Avatar';
import { PostCard } from './PostCard';

interface ProfileViewProps {
  user: Profile;
  isOwnProfile?: boolean;
  totalUsers: number;
  proxyThreshold: number;
  apkUrlOverride?: string;
  posts: PostItem[];
  onBack?: () => void;
  onUserUpdated: (user: Profile) => void;
  onPostUpdated: (post: PostItem) => void;
  onOpenProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

export function ProfileView({
  user,
  isOwnProfile = true,
  totalUsers,
  proxyThreshold,
  posts,
  onBack,
  onUserUpdated,
  onPostUpdated,
  onOpenProfile,
  onNotify,
}: ProfileViewProps) {
  const [confirmWifiOff, setConfirmWifiOff] = useState(false);
  const [busyWifi, setBusyWifi] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const wifiUnlocked = isOwnProfile && totalUsers >= proxyThreshold;
  const userPosts = posts.filter((p) => p.author_id === user.id);

  async function uploadProfileImage(file: File, target: 'avatar' | 'cover') {
    if (target === 'avatar') setUploadingAvatar(true);
    else setUploadingCover(true);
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
      onNotify(err instanceof Error ? err.message : 'Could not upload image.');
    } finally {
      if (target === 'avatar') setUploadingAvatar(false);
      else setUploadingCover(false);
    }
  }

  const continuousDays =
    user.share_wifi_enabled && user.share_wifi_enabled_since
      ? Math.max(0, (Date.now() - new Date(user.share_wifi_enabled_since).getTime()) / 86400000)
      : 0;

  async function setShareWifi(enabled: boolean) {
    setBusyWifi(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/share-wifi', {
        method: 'POST',
        body: JSON.stringify({ enabled }),
      });
      onUserUpdated(res.user);
      setConfirmWifiOff(false);
      onNotify(
        enabled
          ? 'Share WiFi turned ON. Your 7-day continuity timer has started.'
          : 'Share WiFi turned OFF. Your monetization eligibility timer has been reset.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update Share WiFi.');
    } finally {
      setBusyWifi(false);
    }
  }

  async function share100MbChunk() {
    setBusyWifi(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile/share-wifi/chunk', {
        method: 'POST',
      });
      onUserUpdated(res.user);
      onNotify(`Shared +100 MB (${res.user.wifi_shared_mb} / 1024 MB).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not log bandwidth chunk.');
    } finally {
      setBusyWifi(false);
    }
  }

  function handleWifiSwitchClick() {
    if (user.share_wifi_enabled) {
      setConfirmWifiOff(true);
    } else {
      setShareWifi(true);
    }
  }

  async function copyReferral() {
    const link = `${window.location.origin}/?ref=${encodeURIComponent(user.referral_code)}`;
    await navigator.clipboard?.writeText(link).catch(() => {});
    onNotify('Referral link copied.');
  }

  return (
    <div className="space-y-5">
      {!isOwnProfile && onBack && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] hover:underline px-1"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to feed
        </button>
      )}

      {/* Profile Header Card */}
      <section className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
        {/* Cover Photo */}
        <div className="relative h-36 sm:h-48 bg-gradient-to-br from-[#1877F2] via-[#0D62E8] to-[#073DA6] overflow-hidden">
          {user.cover_url && (
            <img
              src={resolveMediaUrl(user.cover_url)}
              alt={`${user.full_name} cover`}
              className="w-full h-full object-cover"
            />
          )}
          {isOwnProfile && (
            <>
              <button
                type="button"
                disabled={uploadingCover}
                onClick={() => coverInputRef.current?.click()}
                className="absolute bottom-3 right-3 px-3 py-1.5 rounded-lg bg-black/60 hover:bg-black/75 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-sm transition-colors"
              >
                <Camera className="w-3.5 h-3.5" />
                {uploadingCover ? 'Uploading...' : user.cover_url ? 'Change Cover' : 'Add Cover Photo'}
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
            </>
          )}
        </div>
        <div className="px-5 pb-5">
          <div className="-mt-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex items-end gap-3.5 min-w-0">
              <div className="relative shrink-0">
                <Avatar
                  name={user.full_name}
                  src={user.avatar_url}
                  size="xl"
                  className="border-4 border-white shadow-sm"
                />
                {isOwnProfile && (
                  <>
                    <button
                      type="button"
                      disabled={uploadingAvatar}
                      onClick={() => avatarInputRef.current?.click()}
                      aria-label="Upload profile picture"
                      title="Upload profile picture"
                      className="absolute bottom-1 right-1 w-8 h-8 rounded-full bg-[#E4E6EB] hover:bg-[#D8DADF] border-2 border-white text-[#050505] flex items-center justify-center shadow-sm transition-colors"
                    >
                      <Camera className="w-4 h-4" />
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
                  </>
                )}
              </div>
              <div className="pb-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="text-xl font-bold text-[#050505] truncate">{user.full_name}</h2>
                  {user.is_verified && <CheckCircle2 className="w-5 h-5 text-[#1877F2] shrink-0" />}
                </div>
                <p className="text-xs text-[#65676B] tabular-nums">
                  @{user.username} · {user.followers_count} followers · {user.following_count} following
                </p>
                {uploadingAvatar && (
                  <p className="text-[11px] font-medium text-[#1877F2] mt-0.5">Uploading profile photo...</p>
                )}
              </div>
            </div>

          </div>

          {user.bio && <p className="mt-4 text-sm text-[#050505] leading-relaxed">{user.bio}</p>}

          {isOwnProfile && (
            <div className="mt-4 pt-4 border-t border-[#E4E6EB] flex flex-wrap items-center justify-between gap-3 text-xs text-[#65676B]">
              <span className="tabular-nums">
                {user.email || user.phone} · Referral code:{' '}
                <span className="font-mono font-semibold text-[#050505]">{user.referral_code}</span>
              </span>
              <button
                type="button"
                onClick={copyReferral}
                className="text-[#1877F2] font-semibold inline-flex items-center gap-1 hover:underline"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy invite link
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Honeygain-style Share WiFi (NOT device hotspot) — STRICTLY HIDDEN UNTIL total_users >= 1500 */}
      {wifiUnlocked && (
        <section className="bg-white rounded-xl border border-[#E4E6EB] p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Wifi
                className={`w-5 h-5 mt-0.5 shrink-0 ${
                  user.share_wifi_enabled ? 'text-[#1877F2]' : 'text-[#65676B]'
                }`}
              />
              <div>
                <h3 className="text-base font-bold text-[#050505]">
                  Share WiFi (Background Bandwidth Sharing)
                </h3>
                <p className="text-xs text-[#65676B] mt-0.5 leading-relaxed">
                  Works like Honeygain — this does <strong>not</strong> turn on your phone&apos;s WiFi hotspot. It safely shares unused background bandwidth over your connection, capped at 1 GB (1,024 MB) in 100 MB chunks. Keep it ON continuously for 7 full days for creator monetization.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={busyWifi}
              onClick={handleWifiSwitchClick}
              role="switch"
              aria-checked={user.share_wifi_enabled}
              aria-label="Share WiFi"
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                user.share_wifi_enabled ? 'bg-[#1877F2]' : 'bg-[#CED0D4]'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white transition-transform ${
                  user.share_wifi_enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="mt-4 pt-4 border-t border-[#E4E6EB]">
            <div className="flex items-center justify-between text-xs mb-1.5 tabular-nums">
              <span className="font-semibold text-[#050505]">
                Data Shared: {user.wifi_shared_mb} MB / 1,024 MB (1 GB)
              </span>
              <span className="text-[#65676B]">
                Streak: {continuousDays.toFixed(1)} / 7.0 days
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#E4E6EB] overflow-hidden">
              <div
                className="h-full bg-[#1877F2] transition-all"
                style={{ width: `${Math.min(100, (user.wifi_shared_mb / 1024) * 100)}%` }}
              />
            </div>

            {user.share_wifi_enabled && user.wifi_shared_mb < 1024 && (
              <button
                type="button"
                disabled={busyWifi}
                onClick={share100MbChunk}
                className="mt-3 min-h-[38px] px-4 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] text-xs font-semibold"
              >
                Log 100 MB Chunk
              </button>
            )}
          </div>
        </section>
      )}

      {/* User Posts */}
      <section className="space-y-4">
        <h3 className="text-sm font-bold text-[#050505] px-1">
          {isOwnProfile ? 'Your Posts' : `${user.first_name}'s Posts`}
        </h3>
        {userPosts.length === 0 ? (
          <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
            {isOwnProfile ? 'You have not published any posts yet.' : 'No posts published yet.'}
          </div>
        ) : (
          userPosts.map((post) => (
            <PostCard
              key={post.id}
              post={post}
              onUpdated={onPostUpdated}
              onOpenProfile={onOpenProfile}
              onNotify={onNotify}
            />
          ))
        )}
      </section>

      {/* Share WiFi Toggle OFF Warning Modal */}
      {confirmWifiOff && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Turn Share WiFi Off Warning"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-[#E4E6EB] p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-[#050505]">Turn Share WiFi OFF?</h3>
                <p className="mt-2 text-sm text-[#65676B] leading-relaxed">
                  Turning Share WiFi OFF stops your background WiFi data sharing and disqualifies you from monetization. Do you want to keep it ON or turn it OFF?
                </p>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setConfirmWifiOff(false)}
                className="min-h-[42px] rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold"
              >
                Keep It ON
              </button>
              <button
                type="button"
                disabled={busyWifi}
                onClick={() => setShareWifi(false)}
                className="min-h-[42px] rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] text-sm font-semibold"
              >
                Turn It OFF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
