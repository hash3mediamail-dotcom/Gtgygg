import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Flag,
  Plus,
  MoreHorizontal,
  Lock,
  Globe,
  Check,
  CheckCircle2,
  Send,
  ChevronRight,
  ChevronLeft,
  Search,
  UserPlus,
  Image as ImageIcon,
  Smile,
  BarChart2,
  EyeOff,
  Camera,
  X,
  Film,
  Loader2,
  Video,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile, VIDEO_ACCEPT_ATTR } from '../lib/fastUpload';
import { formatCount, formatRelativeTime } from '../lib/platform';
import type { GroupItem, PageItem, Profile } from '../types/hash3';
import { Avatar } from './Avatar';

interface PagesGroupsViewProps {
  mode: 'pages' | 'groups';
  currentUser?: Profile;
  friends?: Profile[];
  initialGroupId?: string | null;
  onInitialGroupHandled?: () => void;
  onOpenProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

const FEELING_OPTIONS = [
  '😊 Happy',
  '🔥 Excited',
  '❤️ Loved',
  '🙏 Blessed',
  '😂 Laughing',
  '💪 Motivated',
];

export function PagesGroupsView({
  mode,
  currentUser,
  friends = [],
  initialGroupId,
  onInitialGroupHandled,
  onOpenProfile,
  onNotify,
}: PagesGroupsViewProps) {
  const [pages, setPages] = useState<PageItem[]>([]);
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [myCount, setMyCount] = useState(0);
  const [maxCount, setMaxCount] = useState(mode === 'pages' ? 5 : 100);

  // Page creation state
  const [pageName, setPageName] = useState('');
  const [category, setCategory] = useState('Community');
  const [pageDescription, setPageDescription] = useState('');

  // Group Creation Wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [createdGroup, setCreatedGroup] = useState<GroupItem | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupIconFile, setGroupIconFile] = useState<File | null>(null);
  const [groupIconPreview, setGroupIconPreview] = useState<string | null>(null);
  const [groupDesc, setGroupDesc] = useState('');
  const [groupBio, setGroupBio] = useState('');
  const [privacy, setPrivacy] = useState<'public' | 'private'>('public');
  const [selectedFriends, setSelectedFriends] = useState<string[]>([]);

  // Active group state matching Facebook Group screenshot
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'posts' | 'videos' | 'photos' | 'about'>('posts');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Rich group composer state
  const [groupPostBody, setGroupPostBody] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [showFeelings, setShowFeelings] = useState(false);
  const [feeling, setFeeling] = useState('');
  const [showPollBuilder, setShowPollBuilder] = useState(false);
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaKind, setMediaKind] = useState<'photo' | 'video' | null>(null);
  const [mediaPreview, setMediaPreview] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [uploadingAsset, setUploadingAsset] = useState<'cover' | 'icon' | null>(null);

  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [activeMenuOpen, setActiveMenuOpen] = useState(false);
  const [hiddenGroupIds, setHiddenGroupIds] = useState<string[]>([]);

  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const coverInputRef = useRef<HTMLInputElement | null>(null);
  const wizardIconRef = useRef<HTMLInputElement | null>(null);
  const postPhotoRef = useRef<HTMLInputElement | null>(null);
  const postVideoRef = useRef<HTMLInputElement | null>(null);

  async function loadData() {
    if (mode === 'pages') {
      const res = await apiFetch<{ pages: PageItem[]; my_page_count: number; max_pages: number }>('/api/pages');
      setPages(res.pages);
      setMyCount(res.my_page_count);
      setMaxCount(res.max_pages);
    } else {
      const res = await apiFetch<{ groups: GroupItem[]; my_group_count: number; max_groups: number }>('/api/groups');
      setGroups(res.groups);
      setMyCount(res.my_group_count);
      setMaxCount(res.max_groups);
    }
  }

  useEffect(() => {
    setError('');
    setWizardOpen(false);
    setCreatedGroup(null);
    setActiveGroupId(null);
    loadData().catch(() => {});
  }, [mode]);

  useEffect(() => {
    if (mode !== 'groups' || !initialGroupId || groups.length === 0) return;
    const match = groups.find((g) => g.id === initialGroupId);
    if (match) {
      setActiveGroupId(match.id);
      setActiveTab('posts');
      setSearchOpen(false);
      setSearchQuery('');
      onInitialGroupHandled?.();
    }
  }, [mode, initialGroupId, groups, onInitialGroupHandled]);

  useEffect(() => {
    return () => {
      if (mediaPreview) URL.revokeObjectURL(mediaPreview);
      if (groupIconPreview) URL.revokeObjectURL(groupIconPreview);
    };
  }, [mediaPreview, groupIconPreview]);

  async function handleCreatePage(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await apiFetch('/api/pages', {
        method: 'POST',
        body: JSON.stringify({ name: pageName, category, description: pageDescription }),
      });
      setPageName('');
      setPageDescription('');
      onNotify('Page created.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creation failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function resetWizard() {
    setWizardStep(1);
    setCreatedGroup(null);
    setGroupName('');
    setGroupIconFile(null);
    if (groupIconPreview) URL.revokeObjectURL(groupIconPreview);
    setGroupIconPreview(null);
    setGroupDesc('');
    setGroupBio('');
    setPrivacy('public');
    setSelectedFriends([]);
    setWizardOpen(false);
    setError('');
  }

  async function handleFinishGroup(skipFriends = false) {
    if (!groupName.trim()) {
      setError('Enter a group name first.');
      setWizardStep(1);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      let iconUrl = '';
      if (groupIconFile) {
        iconUrl = await fastUploadFile(groupIconFile, 'photo');
      }
      const res = await apiFetch<{ group: GroupItem }>('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: groupName.trim(),
          icon_url: iconUrl,
          description: groupDesc.trim(),
          bio: groupBio.trim(),
          privacy,
          member_ids: skipFriends ? [] : selectedFriends,
        }),
      });
      setCreatedGroup(res.group);
      setWizardStep(4);
      onNotify(`Group "${res.group.name}" created.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setSubmitting(false);
    }
  }

  async function uploadGroupCover(groupId: string, file?: File | null) {
    if (!file) return;
    setUploadingAsset('cover');
    try {
      const url = await fastUploadFile(file, 'photo');
      const res = await apiFetch<{ group: GroupItem }>(`/api/groups/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ cover_url: url }),
      });
      setGroups((prev) => prev.map((g) => (g.id === groupId ? res.group : g)));
      onNotify('Group cover photo updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not upload cover photo.');
    } finally {
      setUploadingAsset(null);
    }
  }

  async function toggleJoin(groupId: string) {
    setError('');
    try {
      const res = await apiFetch<{ group: GroupItem }>(`/api/groups/${groupId}/toggle-join`, {
        method: 'POST',
      });
      setGroups((prev) => prev.map((g) => (g.id === groupId ? res.group : g)));
      onNotify(res.group.joined_by_me ? 'Joined group.' : 'Left group.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action not allowed.');
    }
  }

  function pickPostMedia(kind: 'photo' | 'video', file?: File | null) {
    if (!file) return;
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaKind(kind);
    setMediaFile(file);
    setMediaPreview(URL.createObjectURL(file));
  }

  function clearPostMedia() {
    if (mediaPreview) URL.revokeObjectURL(mediaPreview);
    setMediaKind(null);
    setMediaFile(null);
    setMediaPreview(null);
  }

  async function handleGroupPost(e: FormEvent, groupId: string) {
    e.preventDefault();
    const cleanedPoll = showPollBuilder ? pollOptions.map((o) => o.trim()).filter(Boolean) : [];
    if (!groupPostBody.trim() && !mediaFile && cleanedPoll.length < 2) {
      onNotify('Write something, add a photo/video, or enter at least 2 poll options.');
      return;
    }
    setPosting(true);
    try {
      let mediaUrl: string | null = null;
      let mediaType: 'text' | 'photo' | 'video' = 'text';
      if (mediaFile && mediaKind) {
        mediaUrl = await fastUploadFile(mediaFile, mediaKind);
        mediaType = mediaKind;
      }
      const res = await apiFetch<{ group: GroupItem }>(`/api/groups/${groupId}/posts`, {
        method: 'POST',
        body: JSON.stringify({
          body: groupPostBody.trim(),
          media_type: mediaType,
          media_url: mediaUrl,
          is_anonymous: isAnonymous,
          feeling: feeling || null,
          poll_options: cleanedPoll,
        }),
      });
      setGroups((prev) => prev.map((g) => (g.id === groupId ? res.group : g)));
      setGroupPostBody('');
      setIsAnonymous(false);
      setFeeling('');
      setShowFeelings(false);
      setShowPollBuilder(false);
      setPollOptions(['', '']);
      clearPostMedia();
      onNotify('Posted to group.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not publish in group.');
    } finally {
      setPosting(false);
    }
  }

  async function voteOnPoll(groupId: string, postId: string, optionIndex: number) {
    try {
      const res = await apiFetch<{ group: GroupItem }>(`/api/groups/${groupId}/posts/${postId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ option_index: optionIndex }),
      });
      setGroups((prev) => prev.map((g) => (g.id === groupId ? res.group : g)));
    } catch {
      onNotify('Could not record vote.');
    }
  }

  async function handleReportGroup(g: GroupItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          target_type: 'group',
          target_id: g.id,
          subject: `Group report: ${g.name}`,
          details: `User reported group "${g.name}" (${g.privacy}) from the menu.`,
        }),
      });
      onNotify('Group reported to Admin.');
    } catch {
      onNotify('Could not send report.');
    }
  }

  function handleShareGroup(g: GroupItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    const link = `${window.location.origin}/?group=${encodeURIComponent(g.id)}`;
    navigator.clipboard?.writeText(link).catch(() => {});
    onNotify('Group invite link copied.');
  }

  function handleBlockGroup(g: GroupItem) {
    setOpenMenuId(null);
    setActiveMenuOpen(false);
    setHiddenGroupIds((prev) => [...prev, g.id]);
    if (activeGroupId === g.id) setActiveGroupId(null);
    onNotify('Group blocked and hidden.');
  }

  function toggleFriendSelection(id: string) {
    setSelectedFriends((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  const limitReached = myCount >= maxCount;
  const visibleGroups = groups.filter((g) => !hiddenGroupIds.includes(g.id));
  const activeGroup = visibleGroups.find((g) => g.id === activeGroupId) || null;

  // ---- FULL FACEBOOK-GROUP STYLE VIEW (matching screenshot 3!) ----
  if (mode === 'groups' && activeGroup) {
    const isOwner = currentUser?.id === activeGroup.owner_id;
    const canPost = activeGroup.privacy === 'public' || Boolean(activeGroup.joined_by_me) || isOwner;
    const allPosts = activeGroup.posts || [];
    const q = searchQuery.trim().toLowerCase();
    const filteredPosts = q
      ? allPosts.filter(
          (p) =>
            p.body.toLowerCase().includes(q) ||
            p.author_name.toLowerCase().includes(q)
        )
      : allPosts;
    const videoPosts = filteredPosts.filter((p) => p.media_type === 'video' && p.media_url);
    const photoPosts = filteredPosts.filter((p) => p.media_type === 'photo' && p.media_url);
    const previews = activeGroup.member_previews || [];

    return (
      <div className="bg-white rounded-2xl border border-[#E4E6EB] overflow-hidden shadow-sm">
        {/* Top Navigation Bar: Back | Group Name | ... | Search */}
        <header className="px-3 py-2.5 border-b border-[#E4E6EB] flex items-center justify-between gap-2 bg-white relative">
          <button
            type="button"
            onClick={() => {
              setActiveGroupId(null);
              setActiveMenuOpen(false);
            }}
            aria-label="Back to groups"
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
              placeholder={`Search in ${activeGroup.name}...`}
              className="flex-1 min-h-[36px] px-3 rounded-full bg-[#F0F2F5] text-xs text-[#050505] focus:outline-none"
            />
          ) : (
            <h2 className="text-base font-bold text-[#050505] truncate flex-1">{activeGroup.name}</h2>
          )}

          <div className="flex items-center gap-1 shrink-0 relative">
            <button
              type="button"
              onClick={() => setActiveMenuOpen((v) => !v)}
              aria-label="Group menu"
              className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#050505]"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => !v);
                setSearchQuery('');
              }}
              aria-label="Search group posts"
              className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#050505]"
            >
              {searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
            </button>

            {activeMenuOpen && (
              <div className="absolute right-0 top-11 w-44 bg-white rounded-xl border border-[#E4E6EB] shadow-xl py-1 z-30">
                <button
                  type="button"
                  onClick={() => handleShareGroup(activeGroup)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#050505] hover:bg-[#F0F2F5]"
                >
                  Share Group
                </button>
                <button
                  type="button"
                  onClick={() => handleReportGroup(activeGroup)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2]"
                >
                  Report Group
                </button>
                <button
                  type="button"
                  onClick={() => handleBlockGroup(activeGroup)}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-[#050505] hover:bg-[#F0F2F5]"
                >
                  Block Group
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Hidden file inputs */}
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            uploadGroupCover(activeGroup.id, e.target.files?.[0]);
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
          accept={VIDEO_ACCEPT_ATTR}
          className="hidden"
          onChange={(e) => {
            pickPostMedia('video', e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {/* Full-bleed Cover Banner matching screenshot 3 */}
        <div className="relative h-48 sm:h-56 bg-gradient-to-br from-[#0B1B3F] via-[#1877F2] to-[#3B82F6] overflow-hidden">
          {activeGroup.cover_url ? (
            <img
              src={resolveMediaUrl(activeGroup.cover_url)}
              alt={`${activeGroup.name} cover`}
              className="w-full h-full object-cover"
            />
          ) : activeGroup.icon_url ? (
            <img
              src={resolveMediaUrl(activeGroup.icon_url)}
              alt={activeGroup.name}
              className="w-full h-full object-cover opacity-85"
            />
          ) : null}
          {isOwner && (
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

        {/* Group Title + Privacy/Members + Member Avatar Stack + Blue Invite Button */}
        <div className="px-4 pt-3.5 pb-3 space-y-3">
          <div>
            <h1 className="text-2xl font-extrabold text-[#050505] leading-tight">
              {activeGroup.name}
            </h1>
            <p className="text-sm text-[#65676B] mt-1 flex items-center gap-1.5 flex-wrap tabular-nums">
              {activeGroup.privacy === 'private' ? (
                <Lock className="w-4 h-4" />
              ) : (
                <Globe className="w-4 h-4" />
              )}
              <span>{activeGroup.privacy === 'private' ? 'Private group' : 'Public group'}</span>
              <span aria-hidden="true">·</span>
              <strong className="text-[#050505]">{formatCount(activeGroup.members_count)}</strong>{' '}
              {activeGroup.members_count === 1 ? 'member' : 'members'}
            </p>
          </div>

          {/* Overlapping Member Avatars + Solid Blue Invite Button (matching screenshot 3!) */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center -space-x-2 overflow-hidden min-w-0">
              {previews.length > 0 ? (
                previews.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onOpenProfile?.(m.id)}
                    title={m.full_name}
                    className="rounded-full ring-2 ring-white shrink-0"
                  >
                    <Avatar name={m.full_name} src={m.avatar_url} size="sm" />
                  </button>
                ))
              ) : (
                <Avatar name={activeGroup.owner_name} size="sm" className="ring-2 ring-white" />
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {!isOwner && (
                <button
                  type="button"
                  onClick={() => toggleJoin(activeGroup.id)}
                  className={`min-h-[38px] px-3.5 rounded-lg text-xs font-bold ${
                    activeGroup.joined_by_me
                      ? 'bg-[#E4E6EB] text-[#050505]'
                      : 'bg-[#E7F3FF] text-[#1877F2]'
                  }`}
                >
                  {activeGroup.joined_by_me ? 'Joined' : 'Join'}
                </button>
              )}
              <button
                type="button"
                onClick={() => handleShareGroup(activeGroup)}
                className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-bold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" />
                Invite
              </button>
            </div>
          </div>

          {/* Pill Navigation Tabs matching screenshot 3: Posts | Videos | Photos | About */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pt-1">
            {(
              [
                { id: 'posts', label: 'Posts', dot: allPosts.length > 0 },
                { id: 'videos', label: 'Videos', dot: videoPosts.length > 0 },
                { id: 'photos', label: 'Photos', dot: photoPosts.length > 0 },
                { id: 'about', label: 'About', dot: false },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative min-h-[36px] px-4 rounded-full text-sm font-semibold whitespace-nowrap transition-colors ${
                  activeTab === t.id
                    ? 'bg-[#E7F3FF] text-[#1877F2]'
                    : 'bg-[#E4E6EB] text-[#050505] hover:bg-[#D8DADF]'
                }`}
              >
                {t.label}
                {t.dot && activeTab !== t.id && (
                  <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-[#1877F2]" />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="h-2 bg-[#F0F2F5]" />

        {/* Composer Card matching screenshot 3 */}
        {activeTab === 'posts' && canPost && (
          <form onSubmit={(e) => handleGroupPost(e, activeGroup.id)} className="bg-white p-4 space-y-3">
            <div className="flex items-center gap-2.5">
              {currentUser && (
                <Avatar name={currentUser.full_name} src={currentUser.avatar_url} size="sm" />
              )}
              <input
                type="text"
                value={groupPostBody}
                onChange={(e) => setGroupPostBody(e.target.value)}
                placeholder={
                  isAnonymous
                    ? 'Write anonymously...'
                    : feeling
                    ? `Write something (${feeling})...`
                    : 'Write something...'
                }
                className="flex-1 min-h-[42px] px-4 rounded-full bg-[#F0F2F5] text-sm text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
              />
              <button
                type="button"
                onClick={() => postPhotoRef.current?.click()}
                aria-label="Add photo"
                className="flex flex-col items-center text-[10px] font-semibold text-[#050505] shrink-0 px-1"
              >
                <ImageIcon className="w-6 h-6 text-[#16A34A]" />
                Photo
              </button>
            </div>

            {/* Action Pills: Anonymous post | Feeling | Poll | Video */}
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setIsAnonymous((v) => !v)}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border ${
                  isAnonymous
                    ? 'bg-[#E7F3FF] border-[#1877F2] text-[#1877F2]'
                    : 'bg-white border-[#E4E6EB] text-[#050505]'
                }`}
              >
                <EyeOff className="w-3.5 h-3.5 text-[#0284C7]" />
                Anonymous post
              </button>
              <button
                type="button"
                onClick={() => setShowFeelings((v) => !v)}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border ${
                  feeling
                    ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#B45309]'
                    : 'bg-white border-[#E4E6EB] text-[#050505]'
                }`}
              >
                <Smile className="w-3.5 h-3.5 text-[#EAB308]" />
                {feeling || 'Feeling'}
              </button>
              <button
                type="button"
                onClick={() => setShowPollBuilder((v) => !v)}
                className={`min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border ${
                  showPollBuilder
                    ? 'bg-[#FFF7ED] border-[#F97316] text-[#C2410C]'
                    : 'bg-white border-[#E4E6EB] text-[#050505]'
                }`}
              >
                <BarChart2 className="w-3.5 h-3.5 text-[#F97316]" />
                Poll
              </button>
              <button
                type="button"
                onClick={() => postVideoRef.current?.click()}
                className="min-h-[34px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border bg-white border-[#E4E6EB] text-[#050505]"
              >
                <Video className="w-3.5 h-3.5 text-[#DC2626]" />
                Video
              </button>
            </div>

            {showFeelings && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {FEELING_OPTIONS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setFeeling(feeling === f ? '' : f);
                      setShowFeelings(false);
                    }}
                    className={`px-3 py-1 rounded-full text-xs font-medium border ${
                      feeling === f
                        ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#92400E]'
                        : 'bg-[#F8FAFC] border-[#E4E6EB] text-[#050505]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}

            {showPollBuilder && (
              <div className="p-3 rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] space-y-2">
                <p className="text-xs font-bold text-[#050505]">Create Poll Options</p>
                {pollOptions.map((opt, idx) => (
                  <input
                    key={idx}
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...pollOptions];
                      next[idx] = e.target.value;
                      setPollOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="w-full min-h-[36px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                  />
                ))}
                {pollOptions.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((p) => [...p, ''])}
                    className="text-xs font-semibold text-[#1877F2]"
                  >
                    + Add another option
                  </button>
                )}
              </div>
            )}

            {mediaPreview && (
              <div className="relative rounded-xl overflow-hidden border border-[#E4E6EB] bg-black/5">
                {mediaKind === 'video' ? (
                  <video src={mediaPreview} controls className="w-full max-h-56 bg-black" />
                ) : (
                  <img src={mediaPreview} alt="preview" className="w-full max-h-56 object-cover" />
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

            {(groupPostBody.trim() || mediaFile || showPollBuilder) && (
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={posting}
                  className="min-h-[38px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  {posting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Post to Group
                </button>
              </div>
            )}
          </form>
        )}

        {/* Group Content Area */}
        <div className="bg-[#F0F2F5] p-3 space-y-3">
          {activeTab === 'posts' && (
            <>
              {filteredPosts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
                  No posts in {activeGroup.name} yet. Be the first to post!
                </div>
              ) : (
                filteredPosts.map((gp) => {
                  const totalVotes = (gp.poll_options || []).reduce(
                    (sum, opt) => sum + (opt.votes?.length || 0),
                    0
                  );
                  return (
                    <article key={gp.id} className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden">
                      <div className="p-3.5 flex items-center gap-2.5">
                        {gp.is_anonymous ? (
                          <div className="w-9 h-9 rounded-full bg-[#E7F3FF] text-[#1877F2] flex items-center justify-center shrink-0">
                            <EyeOff className="w-4 h-4" />
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenProfile?.(gp.author_id)}
                            className="shrink-0"
                          >
                            <Avatar name={gp.author_name} src={gp.author_avatar} size="sm" />
                          </button>
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[#050505] leading-snug">
                            {gp.is_anonymous ? (
                              'Anonymous member'
                            ) : (
                              <button
                                type="button"
                                onClick={() => onOpenProfile?.(gp.author_id)}
                                className="hover:underline"
                              >
                                {gp.author_name}
                              </button>
                            )}
                            {gp.feeling && (
                              <span className="font-normal text-[#65676B]"> is feeling {gp.feeling}</span>
                            )}
                          </p>
                          <p className="text-xs text-[#65676B]">{formatRelativeTime(gp.created_at)}</p>
                        </div>
                      </div>

                      {gp.body && (
                        <p className="px-3.5 pb-3 text-sm text-[#050505] leading-relaxed whitespace-pre-wrap">
                          {gp.body}
                        </p>
                      )}

                      {gp.media_url && gp.media_type === 'video' ? (
                        <video src={resolveMediaUrl(gp.media_url)} controls playsInline className="w-full max-h-[420px] bg-black" />
                      ) : gp.media_url ? (
                        <img src={resolveMediaUrl(gp.media_url)} alt={gp.body || 'Group post'} className="w-full max-h-[480px] object-cover" />
                      ) : null}

                      {gp.poll_options && gp.poll_options.length > 0 && (
                        <div className="px-3.5 pb-3.5 space-y-2">
                          {gp.poll_options.map((opt, oIdx) => {
                            const count = opt.votes?.length || 0;
                            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                            const votedByMe = Boolean(currentUser && opt.votes?.includes(currentUser.id));
                            return (
                              <button
                                key={oIdx}
                                type="button"
                                onClick={() => voteOnPoll(activeGroup.id, gp.id, oIdx)}
                                className={`relative w-full text-left rounded-lg border px-3 py-2 text-xs font-semibold overflow-hidden ${
                                  votedByMe ? 'border-[#1877F2]' : 'border-[#E4E6EB]'
                                }`}
                              >
                                <span
                                  className="absolute inset-y-0 left-0 bg-[#E7F3FF] transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                                <span className="relative flex items-center justify-between gap-2 text-[#050505]">
                                  <span>{opt.text}</span>
                                  <span className="tabular-nums text-[#65676B]">
                                    {count} ({pct}%)
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </>
          )}

          {activeTab === 'videos' && (
            <div className="space-y-3">
              {videoPosts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
                  <Film className="w-7 h-7 text-[#1877F2] mx-auto mb-2" />
                  No videos posted in this group yet.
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

          {activeTab === 'photos' && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              {photoPosts.length === 0 ? (
                <p className="text-sm text-[#65676B] py-6 text-center">No photos posted in this group yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {photoPosts.map((p) => (
                    <img
                      key={p.id}
                      src={resolveMediaUrl(p.media_url)}
                      alt={p.body || 'Group photo'}
                      className="w-full aspect-square object-cover rounded-lg border border-[#E4E6EB]"
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'about' && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2.5 text-sm">
              <h3 className="text-base font-bold text-[#050505]">About {activeGroup.name}</h3>
              <p className="text-[#334155] leading-relaxed">
                {activeGroup.description || activeGroup.bio || 'No description added yet.'}
              </p>
              {activeGroup.bio && activeGroup.description && (
                <p className="text-xs text-[#65676B] leading-relaxed">{activeGroup.bio}</p>
              )}
              <div className="pt-2 border-t border-[#E4E6EB] text-xs text-[#65676B] space-y-1">
                <p>
                  {activeGroup.privacy === 'private'
                    ? 'Private · Only members added by the creator can view posts.'
                    : 'Public · Anyone on Hash3 Media can see and join this group.'}
                </p>
                <p>
                  Created by{' '}
                  <button
                    type="button"
                    onClick={() => onOpenProfile?.(activeGroup.owner_id)}
                    className="font-semibold text-[#1877F2] hover:underline"
                  >
                    {activeGroup.owner_name}
                  </button>{' '}
                  · {activeGroup.members_count} members
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---- GROUP LIST / WIZARD (and legacy Pages fallback if ever routed) ----
  return (
    <div className="space-y-5">
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-lg font-bold text-[#050505]">
              {mode === 'pages' ? 'Pages' : 'Groups'}
            </h2>
            <p className="text-xs text-[#65676B] tabular-nums">
              Your account usage: {myCount} / {maxCount} {mode === 'pages' ? 'Pages' : 'Groups'}
            </p>
          </div>
          {mode === 'pages' ? (
            <Flag className="w-5 h-5 text-[#1877F2]" />
          ) : (
            <button
              type="button"
              disabled={limitReached}
              onClick={() => {
                if (wizardOpen) resetWizard();
                else {
                  setWizardOpen(true);
                  setWizardStep(1);
                  setCreatedGroup(null);
                  setError('');
                }
              }}
              className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              {wizardOpen ? 'Close Wizard' : 'Create Group'}
            </button>
          )}
        </div>

        {error && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
            {error}
          </div>
        )}

        {mode === 'pages' && (
          <form onSubmit={handleCreatePage} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                required
                disabled={limitReached}
                value={pageName}
                onChange={(e) => setPageName(e.target.value)}
                placeholder="Page name"
                className="min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
              />
              <input
                type="text"
                disabled={limitReached}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="Category"
                className="min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
              />
            </div>
            <input
              type="text"
              disabled={limitReached}
              value={pageDescription}
              onChange={(e) => setPageDescription(e.target.value)}
              placeholder="Short description"
              className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
            />
            <button
              type="submit"
              disabled={submitting || limitReached}
              className="min-h-[42px] px-5 rounded-lg bg-[#1877F2] text-white text-sm font-semibold"
            >
              Create Page
            </button>
          </form>
        )}

        {mode === 'groups' && wizardOpen && (
          <div className="mt-4 pt-4 border-t border-[#E4E6EB] space-y-4">
            <div className="flex items-center justify-between text-[11px] font-semibold">
              <span className={wizardStep >= 1 ? 'text-[#1877F2]' : 'text-[#65676B]'}>1. Details</span>
              <span className={wizardStep >= 2 ? 'text-[#1877F2]' : 'text-[#65676B]'}>2. Privacy</span>
              <span className={wizardStep >= 3 ? 'text-[#1877F2]' : 'text-[#65676B]'}>3. Add Friends</span>
              <span className={wizardStep >= 4 ? 'text-[#31A24C]' : 'text-[#65676B]'}>4. Done</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-[#E4E6EB] overflow-hidden">
              <div
                className="h-full transition-all"
                style={{
                  width: `${(wizardStep / 4) * 100}%`,
                  backgroundColor: wizardStep === 4 ? '#31A24C' : '#1877F2',
                }}
              />
            </div>

            <input
              ref={wizardIconRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setGroupIconFile(file);
                  if (groupIconPreview) URL.revokeObjectURL(groupIconPreview);
                  setGroupIconPreview(URL.createObjectURL(file));
                }
                e.target.value = '';
              }}
            />

            {wizardStep === 1 && (
              <div className="space-y-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => wizardIconRef.current?.click()}
                    className="w-16 h-16 rounded-full bg-[#F0F2F5] border border-[#CED0D4] overflow-hidden flex items-center justify-center shrink-0"
                  >
                    {groupIconPreview ? (
                      <img src={groupIconPreview} alt="icon preview" className="w-full h-full object-cover" />
                    ) : (
                      <Camera className="w-5 h-5 text-[#65676B]" />
                    )}
                  </button>
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs font-semibold text-[#050505] mb-1">Group Name *</label>
                    <input
                      type="text"
                      value={groupName}
                      onChange={(e) => setGroupName(e.target.value)}
                      placeholder="e.g., Hash3 Fans Community"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  value={groupDesc}
                  onChange={(e) => setGroupDesc(e.target.value)}
                  placeholder="What is this group about?"
                  className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
                />
                <textarea
                  rows={2}
                  value={groupBio}
                  onChange={(e) => setGroupBio(e.target.value)}
                  placeholder="Welcome message or community guidelines..."
                  className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] text-sm resize-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (!groupName.trim()) {
                        setError('Enter a group name to continue.');
                        return;
                      }
                      setError('');
                      setWizardStep(2);
                    }}
                    className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Next <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {wizardStep === 2 && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPrivacy('public')}
                    className={`p-4 rounded-xl border text-left ${
                      privacy === 'public' ? 'border-[#1877F2] bg-[#E7F3FF]' : 'border-[#E4E6EB]'
                    }`}
                  >
                    <Globe className="w-5 h-5 text-[#1877F2] mb-1.5" />
                    <p className="text-sm font-bold text-[#050505]">Public Group</p>
                    <p className="text-xs text-[#65676B] mt-1">Anyone can join, view, and post.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrivacy('private')}
                    className={`p-4 rounded-xl border text-left ${
                      privacy === 'private' ? 'border-[#1877F2] bg-[#E7F3FF]' : 'border-[#E4E6EB]'
                    }`}
                  >
                    <Lock className="w-5 h-5 text-[#1877F2] mb-1.5" />
                    <p className="text-sm font-bold text-[#050505]">Private Group</p>
                    <p className="text-xs text-[#65676B] mt-1">Only added friends can view and post.</p>
                  </button>
                </div>
                <div className="flex justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setWizardStep(1)}
                    className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setWizardStep(3)}
                    className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1"
                  >
                    Next <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {wizardStep === 3 && (
              <div className="space-y-3">
                <p className="text-xs text-[#65676B]">Add friends now, or skip to finish.</p>
                {friends.length === 0 ? (
                  <p className="text-xs text-[#65676B] py-4 text-center bg-[#F8F9FA] rounded-lg">
                    No friends yet. Tap Skip to finish creating your group.
                  </p>
                ) : (
                  <div className="max-h-48 overflow-y-auto divide-y divide-[#F0F2F5] border border-[#E4E6EB] rounded-lg">
                    {friends.map((f) => {
                      const picked = selectedFriends.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => toggleFriendSelection(f.id)}
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[#F8F9FA] text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar name={f.full_name} src={f.avatar_url} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[#050505] truncate">{f.full_name}</p>
                              <p className="text-[11px] text-[#65676B] truncate">@{f.username}</p>
                            </div>
                          </div>
                          <span
                            className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                              picked ? 'bg-[#1877F2] border-[#1877F2] text-white' : 'border-[#CED0D4]'
                            }`}
                          >
                            {picked && <Check className="w-3 h-3" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setWizardStep(2)}
                    className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <ChevronLeft className="w-4 h-4" /> Back
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleFinishGroup(true)}
                      className="min-h-[40px] px-4 rounded-lg bg-[#E7F3FF] text-[#1877F2] text-xs font-semibold"
                    >
                      Skip
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleFinishGroup(false)}
                      className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
                    >
                      {submitting ? 'Creating...' : `Finish (${selectedFriends.length})`}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {wizardStep === 4 && createdGroup && (
              <div className="p-5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-center space-y-3">
                <CheckCircle2 className="w-10 h-10 text-[#16A34A] mx-auto" />
                <div>
                  <h3 className="text-base font-bold text-[#050505]">Group Successfully Created</h3>
                  <p className="text-xs text-[#65676B] mt-1">
                    <strong>{createdGroup.name}</strong> is ready with {createdGroup.members_count} member(s).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const id = createdGroup.id;
                    resetWizard();
                    setActiveGroupId(id);
                    setActiveTab('posts');
                  }}
                  className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
                >
                  Open Group
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        <h3 className="text-sm font-bold text-[#050505] mb-3">
          {mode === 'pages' ? 'Latest Pages' : 'All Groups'}
        </h3>

        {mode === 'pages' ? (
          pages.length === 0 ? (
            <p className="text-sm text-[#65676B] py-6 text-center">No pages created yet.</p>
          ) : (
            <div className="divide-y divide-[#E4E6EB]">
              {pages.map((p) => (
                <div key={p.id} className="py-3">
                  <p className="text-sm font-semibold text-[#050505]">{p.name}</p>
                  <p className="text-xs text-[#65676B]">{p.category} · {p.followers_count} followers</p>
                </div>
              ))}
            </div>
          )
        ) : visibleGroups.length === 0 ? (
          <p className="text-sm text-[#65676B] py-6 text-center">No groups created yet.</p>
        ) : (
          <div className="divide-y divide-[#E4E6EB]">
            {visibleGroups.map((g) => (
              <div key={g.id} className="py-3.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveGroupId(g.id);
                    setActiveTab('posts');
                    setActiveMenuOpen(false);
                  }}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  <Avatar name={g.name} src={g.icon_url} size="md" />
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-[#050505] truncate flex items-center gap-1.5 hover:underline">
                      {g.name}
                      {g.privacy === 'private' ? (
                        <Lock className="w-3.5 h-3.5 text-[#65676B]" />
                      ) : (
                        <Globe className="w-3.5 h-3.5 text-[#1877F2]" />
                      )}
                    </p>
                    <p className="text-xs text-[#65676B] tabular-nums">
                      {g.privacy === 'private' ? 'Private' : 'Public'} · {g.members_count} members · By {g.owner_name}
                    </p>
                  </div>
                </button>

                <div className="flex items-center gap-1.5 shrink-0 relative">
                  {currentUser?.id !== g.owner_id && (
                    <button
                      type="button"
                      onClick={() => toggleJoin(g.id)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-bold ${
                        g.joined_by_me ? 'bg-[#E4E6EB] text-[#050505]' : 'bg-[#E7F3FF] text-[#1877F2]'
                      }`}
                    >
                      {g.joined_by_me ? 'Joined' : 'Join'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenMenuId((curr) => (curr === g.id ? null : g.id))}
                    aria-label="Group options"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                  {openMenuId === g.id && (
                    <div className="absolute right-0 top-10 w-40 bg-white rounded-xl border border-[#E4E6EB] shadow-lg py-1 z-20">
                      <button
                        type="button"
                        onClick={() => handleShareGroup(g)}
                        className="w-full px-3.5 py-2 text-left text-xs text-[#050505] hover:bg-[#F0F2F5]"
                      >
                        Share
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReportGroup(g)}
                        className="w-full px-3.5 py-2 text-left text-xs text-[#B91C1C] hover:bg-[#FEE2E2]"
                      >
                        Report
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBlockGroup(g)}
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
