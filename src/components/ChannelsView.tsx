import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Radio,
  Plus,
  MoreHorizontal,
  ChevronRight,
  ChevronLeft,
  CheckCircle2,
  Send,
  ShieldCheck,
  Bell,
  Search,
  Camera,
  Image as ImageIcon,
  Video,
  X,
  Film,
  Loader2,
  Briefcase,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile } from '../lib/fastUpload';
import { CHANNEL_CATEGORIES, TERMS_AND_RULES_SECTIONS } from '../lib/content';
import { formatCount, formatRelativeTime } from '../lib/platform';
import type { ChannelItem, Profile } from '../types/hash3';
import { Avatar } from './Avatar';

interface ChannelsViewProps {
  currentUser: Profile;
  friends: Profile[];
  initialChannelId?: string | null;
  onInitialChannelHandled?: () => void;
  onOpenProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

type ChannelTab = 'posts' | 'about' | 'photos' | 'videos';

export function ChannelsView({
  currentUser,
  friends,
  initialChannelId,
  onInitialChannelHandled,
  onOpenProfile,
  onNotify,
}: ChannelsViewProps) {
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [createdChannel, setCreatedChannel] = useState<ChannelItem | null>(null);
  const [name, setName] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [extraAdminInputs, setExtraAdminInputs] = useState<string[]>(['', '']);

  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChannelTab>('posts');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingBio, setEditingBio] = useState(false);
  const [editBioValue, setEditBioValue] = useState('');

  const [postBody, setPostBody] = useState('');
  const [postMediaFile, setPostMediaFile] = useState<File | null>(null);
  const [postMediaKind, setPostMediaKind] = useState<'photo' | 'video' | null>(null);
  const [postMediaPreview, setPostMediaPreview] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'icon' | 'cover' | null>(null);

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [activeMenuOpen, setActiveMenuOpen] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const iconInputRef = useRef<HTMLInputElement | null>(null);
  const postPhotoRef = useRef<HTMLInputElement | null>(null);
  const postVideoRef = useRef<HTMLInputElement | null>(null);

  async function loadChannels() {
    const res = await apiFetch<{ channels: ChannelItem[] }>('/api/channels');
    setChannels(res.channels);
  }

  useEffect(() => {
    loadChannels().catch(() => {});
  }, []);

  useEffect(() => {
    if (!initialChannelId || channels.length === 0) return;
    const match = channels.find((c) => c.id === initialChannelId);
    if (match) {
      openChannelProfile(match);
      onInitialChannelHandled?.();
    }
  }, [initialChannelId, channels, onInitialChannelHandled]);

  useEffect(() => {
    return () => {
      if (postMediaPreview) URL.revokeObjectURL(postMediaPreview);
    };
  }, [postMediaPreview]);

  function openChannelProfile(ch: ChannelItem) {
    setActiveChannelId(ch.id);
    setActiveTab('posts');
    setActiveMenuOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
    setEditingBio(false);
    setEditBioValue(ch.bio || '');
  }

  function toggleCategory(cat: string) {
    setSelectedCategories((prev) => {
      if (prev.includes(cat)) return prev.filter((c) => c !== cat);
      if (prev.length >= 5) return prev;
      return [...prev, cat];
    });
  }

  async function handleCreateChannel() {
    setError('');
    setBusy(true);
    try {
      const extraAdmins = extraAdminInputs.map((v) => v.trim()).filter(Boolean).slice(0, 2);
      const res = await apiFetch<{ channel: ChannelItem }>('/api/channels', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          bio: bioDraft.trim(),
          categories: selectedCategories,
          extra_admins: extraAdmins,
        }),
      });
      setChannels((prev) => [res.channel, ...prev]);
      setCreatedChannel(res.channel);
      setStep(4);
      onNotify(`Channel "${res.channel.name}" successfully created.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create channel.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleFollow(channelId: string) {
    try {
      const res = await apiFetch<{ channel: ChannelItem }>(`/api/channels/${channelId}/toggle-follow`, {
        method: 'POST',
      });
      setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
      onNotify(res.channel.is_following ? 'Following channel.' : 'Unfollowed channel.');
    } catch {
      onNotify('Could not update follow status.');
    }
  }

  async function uploadChannelAsset(channelId: string, kind: 'icon' | 'cover', file?: File | null) {
    if (!file) return;
    setUploadingAsset(kind);
    try {
      const url = await fastUploadFile(file, 'photo');
      const payload = kind === 'icon' ? { icon_url: url } : { cover_url: url };
      const res = await apiFetch<{ channel: ChannelItem }>(`/api/channels/${channelId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
      onNotify(kind === 'icon' ? 'Channel icon updated.' : 'Channel cover photo updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload image.');
    } finally {
      setUploadingAsset(null);
    }
  }

  async function saveBio(channelId: string) {
    try {
      const res = await apiFetch<{ channel: ChannelItem }>(`/api/channels/${channelId}`, {
        method: 'PATCH',
        body: JSON.stringify({ bio: editBioValue.trim() }),
      });
      setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
      setEditingBio(false);
      onNotify('Channel bio updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save bio.');
    }
  }

  function pickPostMedia(kind: 'photo' | 'video', file?: File | null) {
    if (!file) return;
    if (postMediaPreview) URL.revokeObjectURL(postMediaPreview);
    setPostMediaKind(kind);
    setPostMediaFile(file);
    setPostMediaPreview(URL.createObjectURL(file));
  }

  function clearPostMedia() {
    if (postMediaPreview) URL.revokeObjectURL(postMediaPreview);
    setPostMediaKind(null);
    setPostMediaFile(null);
    setPostMediaPreview(null);
  }

  async function publishPost(e: FormEvent, channelId: string) {
    e.preventDefault();
    if ((!postBody.trim() && !postMediaFile) || posting) return;
    setPosting(true);
    try {
      let mediaUrl: string | null = null;
      let mediaType: 'text' | 'photo' | 'video' = 'text';
      if (postMediaFile && postMediaKind) {
        mediaUrl = await fastUploadFile(postMediaFile, postMediaKind);
        mediaType = postMediaKind;
      }
      const res = await apiFetch<{ channel: ChannelItem }>(`/api/channels/${channelId}/posts`, {
        method: 'POST',
        body: JSON.stringify({
          body: postBody.trim(),
          media_type: mediaType,
          media_url: mediaUrl,
        }),
      });
      setChannels((prev) => prev.map((c) => (c.id === channelId ? res.channel : c)));
      setPostBody('');
      clearPostMedia();
      onNotify('Published to channel.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Only channel admins can post.');
    } finally {
      setPosting(false);
    }
  }

  async function reportChannel(c: ChannelItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          target_type: 'channel',
          target_id: c.id,
          subject: `Channel report: ${c.name}`,
          details: `Reported channel "${c.name}" from the menu.`,
        }),
      });
      onNotify('Channel reported to Admin.');
    } catch {
      onNotify('Could not send report.');
    }
  }

  function shareChannel(c: ChannelItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    const link = `${window.location.origin}/?channel=${encodeURIComponent(c.id)}`;
    navigator.clipboard?.writeText(link).catch(() => {});
    onNotify('Channel link copied.');
  }

  function blockChannel(c: ChannelItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    setHiddenIds((prev) => [...prev, c.id]);
    if (activeChannelId === c.id) setActiveChannelId(null);
    onNotify('Channel blocked and posts hidden.');
  }

  const visibleChannels = channels.filter((c) => !hiddenIds.includes(c.id));
  const activeChannel = visibleChannels.find((c) => c.id === activeChannelId) || null;
  const isAdminOfActive = Boolean(activeChannel?.admin_ids.includes(currentUser.id));

  // ---- FULL FACEBOOK-PAGE STYLE CHANNEL PROFILE VIEW (no Download APK button!) ----
  if (activeChannel) {
    const allPosts = activeChannel.posts || [];
    const q = searchQuery.trim().toLowerCase();
    const filteredPosts = q
      ? allPosts.filter(
          (p) =>
            p.body.toLowerCase().includes(q) ||
            p.author_name.toLowerCase().includes(q)
        )
      : allPosts;
    const photoPosts = filteredPosts.filter((p) => p.media_type === 'photo' && p.media_url);
    const videoPosts = filteredPosts.filter(
      (p) => (p.media_type === 'video' || p.media_type === 'reel') && p.media_url
    );

    return (
      <div className="bg-white rounded-2xl border border-[#E4E6EB] overflow-hidden shadow-sm">
        {/* Top Navigation Bar matching screenshot 2: Back | Channel Name | Search */}
        <header className="px-3 py-2.5 border-b border-[#E4E6EB] flex items-center justify-between gap-2 bg-white">
          <button
            type="button"
            onClick={() => {
              setActiveChannelId(null);
              setActiveMenuOpen(false);
            }}
            aria-label="Back to channels"
            className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#050505] shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          {searchOpen ? (
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search in ${activeChannel.name}...`}
              className="flex-1 min-h-[36px] px-3 rounded-full bg-[#F0F2F5] text-xs text-[#050505] focus:outline-none"
            />
          ) : (
            <h2 className="text-base font-extrabold text-[#050505] truncate text-center flex-1">
              {activeChannel.name}
            </h2>
          )}

          <button
            type="button"
            onClick={() => {
              setSearchOpen((v) => !v);
              setSearchQuery('');
            }}
            aria-label="Search channel posts"
            className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#050505] shrink-0"
          >
            {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
          </button>
        </header>

        {/* Hidden upload inputs for admin cover/icon and post media */}
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            uploadChannelAsset(activeChannel.id, 'cover', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={iconInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            uploadChannelAsset(activeChannel.id, 'icon', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={postPhotoRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            pickPostMedia('photo', e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <input
          ref={postVideoRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => {
            pickPostMedia('video', e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {/* Cover Banner */}
        <div className="relative h-44 sm:h-52 bg-gradient-to-br from-[#072973] via-[#1877F2] to-[#38BDF8] overflow-hidden">
          {activeChannel.cover_url && (
            <img
              src={resolveMediaUrl(activeChannel.cover_url)}
              alt={`${activeChannel.name} cover`}
              className="w-full h-full object-cover"
            />
          )}
          {isAdminOfActive && (
            <button
              type="button"
              disabled={uploadingAsset === 'cover'}
              onClick={() => coverInputRef.current?.click()}
              className="absolute bottom-3 right-3 px-3 py-1.5 rounded-lg bg-white/95 hover:bg-white text-[#050505] text-xs font-bold inline-flex items-center gap-1.5 shadow"
            >
              <Camera className="w-3.5 h-3.5" />
              {uploadingAsset === 'cover' ? 'Uploading...' : 'Edit Cover'}
            </button>
          )}
        </div>

        {/* Profile Icon Overlapping Cover + Name + Followers + Bio + Follow / ... row */}
        <div className="px-4 pb-4">
          <div className="relative -mt-14 mb-2.5 w-28 h-28">
            <div className="w-28 h-28 rounded-full bg-white p-1 shadow-md overflow-hidden">
              {activeChannel.icon_url ? (
                <img
                  src={resolveMediaUrl(activeChannel.icon_url)}
                  alt={activeChannel.name}
                  className="w-full h-full rounded-full object-cover"
                />
              ) : (
                <div className="w-full h-full rounded-full bg-[#1877F2] text-white flex items-center justify-center text-3xl font-extrabold">
                  {activeChannel.name.slice(0, 2).toUpperCase()}
                </div>
              )}
            </div>
            {isAdminOfActive && (
              <button
                type="button"
                disabled={uploadingAsset === 'icon'}
                onClick={() => iconInputRef.current?.click()}
                aria-label="Upload channel icon"
                className="absolute bottom-0 right-0 w-9 h-9 rounded-full bg-[#E4E6EB] hover:bg-[#D8DADF] border-2 border-white flex items-center justify-center text-[#050505] shadow"
              >
                <Camera className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <h1 className="text-2xl font-extrabold text-[#050505] leading-tight">
              {activeChannel.name}
            </h1>
            {activeChannel.owner_verified && (
              <CheckCircle2 className="w-5 h-5 text-white fill-[#1877F2] shrink-0" />
            )}
          </div>

          <p className="text-sm text-[#65676B] mt-0.5 tabular-nums">
            <strong className="text-[#050505]">{formatCount(activeChannel.followers_count)}</strong>{' '}
            {activeChannel.followers_count === 1 ? 'follower' : 'followers'}
          </p>

          {/* Bio section */}
          {editingBio ? (
            <div className="mt-2.5 space-y-2">
              <textarea
                rows={3}
                value={editBioValue}
                onChange={(e) => setEditBioValue(e.target.value)}
                placeholder="Write a short description about this channel..."
                className="w-full px-3 py-2 rounded-xl border border-[#CED0D4] text-sm resize-none focus:border-[#1877F2] focus:outline-none"
              />
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setEditingBio(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#E4E6EB] text-xs font-semibold text-[#050505]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => saveBio(activeChannel.id)}
                  className="px-4 py-1.5 rounded-lg bg-[#1877F2] text-xs font-bold text-white"
                >
                  Save Bio
                </button>
              </div>
            </div>
          ) : (
            (activeChannel.bio || isAdminOfActive) && (
              <p className="text-sm text-[#050505] mt-2 leading-relaxed">
                {activeChannel.bio || 'Official channel on Hash3 Media. Follow to receive updates.'}
              </p>
            )
          )}

          {/* Action Row: Full-width Follow / Following button + 3-dot menu (NO Download APK button!) */}
          <div className="mt-3.5 flex items-center gap-2 relative">
            <button
              type="button"
              onClick={() => toggleFollow(activeChannel.id)}
              className={`flex-1 min-h-[42px] px-4 rounded-lg text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors ${
                activeChannel.is_following
                  ? 'bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505]'
                  : 'bg-[#1877F2] hover:bg-[#166FE5] text-white'
              }`}
            >
              {activeChannel.is_following ? (
                <>
                  <Bell className="w-4 h-4 fill-current" />
                  Following
                </>
              ) : (
                'Follow'
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveMenuOpen((v) => !v)}
              aria-label="Channel options"
              className="w-11 h-[42px] rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] flex items-center justify-center shrink-0"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>

            {activeMenuOpen && (
              <div className="absolute right-0 top-12 w-44 bg-white rounded-xl border border-[#E4E6EB] shadow-xl py-1 z-30">
                {isAdminOfActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMenuOpen(false);
                      setEditBioValue(activeChannel.bio || '');
                      setEditingBio(true);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#050505] hover:bg-[#F0F2F5]"
                  >
                    Edit Bio
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => shareChannel(activeChannel)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#050505] hover:bg-[#F0F2F5]"
                >
                  Share Channel
                </button>
                <button
                  type="button"
                  onClick={() => reportChannel(activeChannel)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2]"
                >
                  Report Channel
                </button>
                <button
                  type="button"
                  onClick={() => blockChannel(activeChannel)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#050505] hover:bg-[#F0F2F5]"
                >
                  Block Channel
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Underline Tabs: Posts | About | Photos | Videos */}
        <nav className="px-2 border-y border-[#E4E6EB] flex items-center overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'posts', label: 'Posts' },
              { id: 'about', label: 'About' },
              { id: 'photos', label: 'Photos' },
              { id: 'videos', label: 'Videos' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-3 text-sm font-bold border-b-[3px] whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'text-[#1877F2] border-[#1877F2]'
                  : 'text-[#65676B] border-transparent hover:bg-[#F0F2F5]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        {/* Tab Content */}
        <div className="p-4 space-y-4 bg-[#F0F2F5]">
          {activeTab === 'posts' && (
            <>
              {/* Details Card matching Facebook Page screenshot */}
              <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2">
                <h3 className="text-base font-bold text-[#050505]">Details</h3>
                <p className="text-sm text-[#050505] flex items-center gap-2">
                  <Briefcase className="w-4 h-4 text-[#65676B] shrink-0" />
                  <span>
                    <strong>Channel</strong>
                    {activeChannel.categories.length > 0
                      ? ` · ${activeChannel.categories.join(', ')}`
                      : ' · Official Broadcast Channel'}
                  </span>
                </p>
              </div>

              {/* Admin-only composer (normal users CANNOT post!) */}
              {isAdminOfActive ? (
                <form
                  onSubmit={(e) => publishPost(e, activeChannel.id)}
                  className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-3"
                >
                  <p className="text-xs font-bold text-[#1877F2]">
                    Channel Admin Composer ({activeChannel.admin_ids.length}/3 admins can post)
                  </p>
                  <textarea
                    rows={2}
                    value={postBody}
                    onChange={(e) => setPostBody(e.target.value)}
                    placeholder={`Share an update from ${activeChannel.name}...`}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#CED0D4] text-sm resize-none focus:border-[#1877F2] focus:outline-none"
                  />

                  {postMediaPreview && (
                    <div className="relative rounded-xl overflow-hidden bg-black/5 border border-[#E4E6EB]">
                      {postMediaKind === 'video' ? (
                        <video src={postMediaPreview} controls className="w-full max-h-60 bg-black" />
                      ) : (
                        <img src={postMediaPreview} alt="preview" className="w-full max-h-60 object-cover" />
                      )}
                      <button
                        type="button"
                        onClick={clearPostMedia}
                        aria-label="Remove media"
                        className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => postPhotoRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5"
                      >
                        <ImageIcon className="w-4 h-4 text-[#16A34A]" /> Photo
                      </button>
                      <button
                        type="button"
                        onClick={() => postVideoRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5"
                      >
                        <Video className="w-4 h-4 text-[#DC2626]" /> Video
                      </button>
                    </div>
                    <button
                      type="submit"
                      disabled={posting || (!postBody.trim() && !postMediaFile)}
                      className="min-h-[38px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {posting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Post
                    </button>
                  </div>
                </form>
              ) : (
                <div className="bg-white rounded-xl border border-[#E4E6EB] px-4 py-3 text-xs text-[#65676B]">
                  Only this channel&apos;s admins can publish posts here. Follow to stay updated.
                </div>
              )}

              {/* Channel Posts Feed */}
              {filteredPosts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
                  No posts published on {activeChannel.name} yet.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredPosts.map((cp) => (
                    <article key={cp.id} className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
                      <div className="p-4 flex items-center gap-2.5">
                        {activeChannel.icon_url ? (
                          <img
                            src={resolveMediaUrl(activeChannel.icon_url)}
                            alt={activeChannel.name}
                            className="w-9 h-9 rounded-full object-cover shrink-0"
                          />
                        ) : (
                          <Avatar name={activeChannel.name} size="sm" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#050505] truncate flex items-center gap-1">
                            {activeChannel.name}
                            {activeChannel.owner_verified && (
                              <CheckCircle2 className="w-3.5 h-3.5 text-white fill-[#1877F2] shrink-0" />
                            )}
                          </p>
                          <p className="text-xs text-[#65676B]">
                            {formatRelativeTime(cp.created_at)} · Posted by{' '}
                            <button
                              type="button"
                              onClick={() => onOpenProfile?.(cp.author_id)}
                              className="font-semibold hover:underline"
                            >
                              {cp.author_name}
                            </button>
                          </p>
                        </div>
                      </div>
                      {cp.body && (
                        <p className="px-4 pb-3 text-sm text-[#050505] leading-relaxed whitespace-pre-wrap">
                          {cp.body}
                        </p>
                      )}
                      {cp.media_url && cp.media_type === 'video' ? (
                        <video src={resolveMediaUrl(cp.media_url)} controls playsInline className="w-full max-h-[420px] bg-black" />
                      ) : cp.media_url ? (
                        <img src={resolveMediaUrl(cp.media_url)} alt={cp.body || 'Channel post'} className="w-full max-h-[480px] object-cover" />
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </>
          )}

          {activeTab === 'about' && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-3 text-sm">
              <h3 className="text-base font-bold text-[#050505]">About {activeChannel.name}</h3>
              <p className="text-[#334155] leading-relaxed">
                {activeChannel.bio || 'No description added yet.'}
              </p>
              <div className="pt-3 border-t border-[#E4E6EB] space-y-1.5 text-xs text-[#65676B]">
                <p>
                  <strong className="text-[#050505]">Categories:</strong>{' '}
                  {activeChannel.categories.length > 0 ? activeChannel.categories.join(', ') : 'General'}
                </p>
                <p className="tabular-nums">
                  <strong className="text-[#050505]">Followers:</strong>{' '}
                  {activeChannel.followers_count.toLocaleString()}
                </p>
                <p>
                  <strong className="text-[#050505]">Admins ({activeChannel.admin_ids.length}/3):</strong>{' '}
                  {activeChannel.admin_names.join(', ')}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'photos' && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              {photoPosts.length === 0 ? (
                <p className="text-sm text-[#65676B] py-6 text-center">No photos shared on this channel yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {photoPosts.map((p) => (
                    <img
                      key={p.id}
                      src={resolveMediaUrl(p.media_url)}
                      alt={p.body || 'Channel photo'}
                      className="w-full aspect-square object-cover rounded-lg border border-[#E4E6EB]"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'videos' && (
            <div className="space-y-3">
              {videoPosts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
                  <Film className="w-7 h-7 text-[#1877F2] mx-auto mb-2" />
                  No videos posted on this channel yet.
                </div>
              ) : (
                videoPosts.map((p) => (
                  <div key={p.id} className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
                    <video src={resolveMediaUrl(p.media_url)} controls playsInline className="w-full max-h-[380px] bg-black" />
                    {p.body && <p className="p-3 text-sm text-[#050505]">{p.body}</p>}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- CHANNEL LIST & CREATION WIZARD ----
  return (
    <div className="space-y-5">
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#050505] flex items-center gap-2">
              <Radio className="w-5 h-5 text-[#1877F2]" />
              Channels
            </h2>
            <p className="text-xs text-[#65676B] mt-0.5">
              Tap any channel name or icon to open its profile page. Only the 3 admins can post.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setWizardOpen((v) => !v);
              setStep(1);
              setCreatedChannel(null);
              setError('');
            }}
            className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {wizardOpen ? 'Close' : 'Create Channel'}
          </button>
        </div>

        {error && (
          <div className="mt-3 px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
            {error}
          </div>
        )}

        {wizardOpen && (
          <div className="mt-4 pt-4 border-t border-[#E4E6EB] space-y-4">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className={step >= 1 ? 'text-[#1877F2]' : 'text-[#65676B]'}>1. Details</span>
              <span className={step >= 2 ? 'text-[#1877F2]' : 'text-[#65676B]'}>2. Category</span>
              <span className={step >= 3 ? 'text-[#1877F2]' : 'text-[#65676B]'}>3. Admins</span>
              <span className={step >= 4 ? 'text-[#31A24C]' : 'text-[#65676B]'}>4. Created</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#E4E6EB] overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${(step / 4) * 100}%`,
                  backgroundColor: step === 4 ? '#31A24C' : '#1877F2',
                }}
              />
            </div>

            {step === 1 && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Channel Name *</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., Hash3 Daily Sports"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Bio / Description</label>
                  <textarea
                    rows={2}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                    placeholder="Tell followers what this channel shares..."
                    className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] text-sm resize-none focus:border-[#1877F2] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (!name.trim()) {
                        setError('Enter a channel name to continue.');
                        return;
                      }
                      setError('');
                      setStep(2);
                    }}
                    className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Next <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                <p className="text-xs text-[#65676B]">Choose category (up to 5):</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {CHANNEL_CATEGORIES.map((cat) => {
                    const active = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`min-h-[38px] px-3 rounded-lg border text-xs font-semibold text-left transition-colors ${
                          active
                            ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                            : 'border-[#E4E6EB] text-[#050505] hover:bg-[#F8F9FA]'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
                <div className="flex justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Next <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-3">
                <p className="text-xs text-[#65676B]">
                  Add 2 Admins by choosing from Friends List or entering Email, Phone, or Username — or skip.
                </p>
                {[0, 1].map((idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={extraAdminInputs[idx]}
                      onChange={(e) => {
                        const copy = [...extraAdminInputs];
                        copy[idx] = e.target.value;
                        setExtraAdminInputs(copy);
                      }}
                      placeholder={`Admin ${idx + 1} (email, phone, or username)`}
                      className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs focus:border-[#1877F2] focus:outline-none"
                    />
                    {friends.length > 0 && (
                      <select
                        value=""
                        onChange={(e) => {
                          if (!e.target.value) return;
                          const copy = [...extraAdminInputs];
                          copy[idx] = e.target.value;
                          setExtraAdminInputs(copy);
                        }}
                        className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                      >
                        <option value="">Friends List...</option>
                        {friends.map((f) => (
                          <option key={f.id} value={f.username}>
                            {f.full_name} (@{f.username})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
                <div className="flex justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setExtraAdminInputs(['', '']);
                        handleCreateChannel();
                      }}
                      className="min-h-[40px] px-4 rounded-lg bg-[#E7F3FF] text-[#1877F2] text-xs font-semibold"
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCreateChannel}
                      className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
                    >
                      {busy ? 'Creating...' : 'Create Channel'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {step === 4 && createdChannel && (
              <div className="space-y-3">
                <div className="p-4 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] space-y-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#050505]">
                    <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                    Channel Successfully Created
                  </div>
                  <p className="text-xs text-[#050505]">
                    <strong>{createdChannel.name}</strong>
                    {createdChannel.categories.length > 0 ? ` · ${createdChannel.categories.join(', ')}` : ''}
                  </p>
                  <div className="pt-1 text-xs text-[#65676B]">
                    <span className="font-semibold text-[#050505]">
                      Channel Admins ({createdChannel.admin_ids.length}/3):
                    </span>{' '}
                    {createdChannel.admin_names.join(', ')}
                  </div>
                </div>

                <div className="border border-[#E4E6EB] rounded-lg p-3 max-h-40 overflow-y-auto space-y-2 text-xs text-[#65676B]">
                  <p className="font-bold text-[#050505] flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-[#1877F2]" />
                    Channel Rules &amp; Terms
                  </p>
                  {TERMS_AND_RULES_SECTIONS.slice(4, 7).map((s) => (
                    <p key={s.title}>
                      <span className="font-semibold text-[#050505]">{s.title}:</span> {s.body}
                    </p>
                  ))}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const target = createdChannel;
                      setWizardOpen(false);
                      setCreatedChannel(null);
                      setStep(1);
                      setName('');
                      setBioDraft('');
                      setSelectedCategories([]);
                      setExtraAdminInputs(['', '']);
                      openChannelProfile(target);
                    }}
                    className="min-h-[42px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
                  >
                    Open Channel Profile
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Channel List */}
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        <h3 className="text-sm font-bold text-[#050505] mb-3">Discover Channels</h3>
        {visibleChannels.length === 0 ? (
          <p className="text-sm text-[#65676B] py-6 text-center">No channels created yet.</p>
        ) : (
          <div className="divide-y divide-[#E4E6EB]">
            {visibleChannels.map((c) => (
              <div key={c.id} className="py-3.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openChannelProfile(c)}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  {c.icon_url ? (
                    <img
                      src={resolveMediaUrl(c.icon_url)}
                      alt={c.name}
                      className="w-11 h-11 rounded-full object-cover shrink-0 border border-[#E4E6EB]"
                    />
                  ) : (
                    <Avatar name={c.name} size="md" />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#050505] truncate flex items-center gap-1 hover:underline">
                      {c.name}
                      {c.owner_verified && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-white fill-[#1877F2] shrink-0" />
                      )}
                    </p>
                    <p className="text-xs text-[#65676B] tabular-nums">
                      {formatCount(c.followers_count)} followers · By {c.owner_name}
                    </p>
                    {c.categories.length > 0 && (
                      <p className="text-[11px] text-[#1877F2] mt-0.5 truncate">{c.categories.join(' · ')}</p>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0 relative">
                  {c.owner_id !== currentUser.id && (
                    <button
                      type="button"
                      onClick={() => toggleFollow(c.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-bold ${
                        c.is_following ? 'bg-[#E4E6EB] text-[#050505]' : 'bg-[#E7F3FF] text-[#1877F2]'
                      }`}
                    >
                      {c.is_following ? 'Following' : 'Follow'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenMenuId((curr) => (curr === c.id ? null : c.id))}
                    aria-label="Channel options"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                  {openMenuId === c.id && (
                    <div className="absolute right-0 top-10 w-40 bg-white rounded-xl border border-[#E4E6EB] shadow-lg py-1 z-20">
                      <button
                        type="button"
                        onClick={() => shareChannel(c)}
                        className="w-full px-3.5 py-2 text-left text-xs text-[#050505] hover:bg-[#F0F2F5]"
                      >
                        Share
                      </button>
                      <button
                        type="button"
                        onClick={() => reportChannel(c)}
                        className="w-full px-3.5 py-2 text-left text-xs text-[#B91C1C] hover:bg-[#FEE2E2]"
                      >
                        Report
                      </button>
                      <button
                        type="button"
                        onClick={() => blockChannel(c)}
                        className="w-full px-3.5 py-2 text-left text-xs text-[#050505] hover:bg-[#F0F2F5]"
                      >
                        Block
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
