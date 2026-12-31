import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  X,
  Upload,
  Image as ImageIcon,
  Video,
  FileText,
  Clapperboard,
  Globe,
  Lock,
  Plus,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile, isVideoFile, VIDEO_ACCEPT_ATTR } from '../lib/fastUpload';
import type { MediaType, PostFeedType, PostItem, PostVisibility, Profile } from '../types/hash3';
import { Avatar } from './Avatar';

const MAX_PHOTOS_PER_POST = 50;

interface CreatePostModalProps {
  open: boolean;
  currentUser: Profile;
  defaultFeed?: PostFeedType;
  isAdmin?: boolean;
  onClose: () => void;
  onUserUpdated: (user: Profile) => void;
  onCreated: (post: PostItem) => void;
}

export function CreatePostModal({
  open,
  currentUser,
  defaultFeed = 'home',
  isAdmin = false,
  onClose,
  onUserUpdated,
  onCreated,
}: CreatePostModalProps) {
  const [feedType, setFeedType] = useState<PostFeedType>(defaultFeed);
  const [mediaType, setMediaType] = useState<MediaType>(
    defaultFeed === 'video' ? 'video' : defaultFeed === 'reel' ? 'reel' : 'text'
  );
  const [caption, setCaption] = useState('');
  const [uploadedMediaUrl, setUploadedMediaUrl] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedPhotos, setUploadedPhotos] = useState<Array<{ url: string; name: string }>>([]);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) {
      setFeedType(defaultFeed);
      setMediaType(defaultFeed === 'video' ? 'video' : defaultFeed === 'reel' ? 'reel' : 'text');
      setError('');
    }
  }, [open, defaultFeed]);

  if (!open) return null;

  const savedDefaultVisibility = currentUser.default_post_visibility ?? null;
  const effectiveVisibility: PostVisibility = isAdmin
    ? (savedDefaultVisibility ?? 'public')
    : (savedDefaultVisibility ?? 'public');
  const needsFirstTimePrivacyChoice = !isAdmin && savedDefaultVisibility === null;

  async function handleChooseDefaultPrivacy(choice: PostVisibility) {
    setError('');
    setSavingPrivacy(true);
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ default_post_visibility: choice }),
      });
      onUserUpdated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save default post privacy.');
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;
    setError('');

    const firstIsVideo = isVideoFile(fileList[0]);
    const isPhotoMode = mediaType === 'photo' || (mediaType === 'text' && !firstIsVideo);

    if (isPhotoMode) {
      const remaining = MAX_PHOTOS_PER_POST - uploadedPhotos.length;
      if (remaining <= 0) {
        setError(`You can upload up to ${MAX_PHOTOS_PER_POST} photos in one post.`);
        return;
      }
      const chosen = fileList.slice(0, remaining);
      if (fileList.length > remaining) {
        setError(`Only the first ${remaining} photos were added (maximum ${MAX_PHOTOS_PER_POST} per post).`);
      }
      if (mediaType === 'text') setMediaType('photo');
      setUploading(true);
      setUploadProgress({ done: 0, total: chosen.length });

      const added: Array<{ url: string; name: string }> = [];
      let done = 0;
      let failedCount = 0;

      // Upload in parallel batches of 4 for fast multi-photo posting
      for (let i = 0; i < chosen.length; i += 4) {
        const batch = chosen.slice(i, i + 4);
        const results = await Promise.allSettled(
          batch.map(async (f) => {
            const url = await fastUploadFile(f, 'photo');
            return { url, name: f.name };
          })
        );
        for (const r of results) {
          done += 1;
          if (r.status === 'fulfilled') added.push(r.value);
          else failedCount += 1;
        }
        setUploadProgress({ done, total: chosen.length });
      }

      if (added.length > 0) {
        setUploadedPhotos((prev) => [...prev, ...added].slice(0, MAX_PHOTOS_PER_POST));
      }
      if (failedCount > 0) {
        setError(`${failedCount} photo${failedCount > 1 ? 's' : ''} failed to upload. Please retry.`);
      }
      setUploadProgress(null);
      setUploading(false);
      return;
    }

    const file = fileList[0];
    setUploadedFileName(file.name);
    if (mediaType === 'text') setMediaType('video');
    setUploading(true);
    try {
      const url = await fastUploadFile(file, 'video');
      setUploadedMediaUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (needsFirstTimePrivacyChoice) {
      setError('Please choose Post as Public or Post as Private first to save your default.');
      return;
    }
    if (mediaType === 'photo' && uploadedPhotos.length === 0) {
      setError('Please upload at least one photo from your device.');
      return;
    }
    if ((mediaType === 'video' || mediaType === 'reel') && !uploadedMediaUrl) {
      setError(`Please upload a ${mediaType === 'reel' ? 'reel' : 'video'} file from your device.`);
      return;
    }
    const hasMedia = mediaType === 'photo' ? uploadedPhotos.length > 0 : Boolean(uploadedMediaUrl);
    if (!caption.trim() && !hasMedia) {
      setError('Write something or upload a photo/video.');
      return;
    }
    setSubmitting(true);
    try {
      const photoUrls = mediaType === 'photo' ? uploadedPhotos.map((p) => p.url) : undefined;
      const res = await apiFetch<{ post: PostItem }>('/api/posts', {
        method: 'POST',
        body: JSON.stringify({
          feed_type: feedType,
          media_type: mediaType,
          visibility: effectiveVisibility,
          caption,
          media_url:
            mediaType === 'photo'
              ? uploadedPhotos[0]?.url || undefined
              : uploadedMediaUrl || undefined,
          media_urls: photoUrls,
        }),
      });
      setCaption('');
      setUploadedMediaUrl('');
      setUploadedFileName('');
      setUploadedPhotos([]);
      onCreated(res.post);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setSubmitting(false);
    }
  }

  const types: Array<{ id: MediaType; label: string; icon: typeof FileText }> = [
    { id: 'text', label: 'Text', icon: FileText },
    { id: 'photo', label: 'Photo', icon: ImageIcon },
    { id: 'video', label: 'Video', icon: Video },
    { id: 'reel', label: 'Reel', icon: Clapperboard },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-white flex flex-col w-full h-[100dvh]"
      role="dialog"
      aria-modal="true"
      aria-label="Create Post"
    >
      <form onSubmit={handleSubmit} className="flex flex-col w-full h-full">
        {/* Full-Page Top Bar */}
        <header className="px-3 sm:px-6 h-14 border-b border-[#E4E6EB] bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="w-10 h-10 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#0B1B3F] shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h2 className="text-base sm:text-lg font-bold text-[#0B1B3F] truncate">Create Post</h2>
          </div>

          <button
            type="submit"
            disabled={submitting || uploading || savingPrivacy || needsFirstTimePrivacyChoice}
            className="min-h-[38px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-sm font-bold transition-colors shrink-0"
          >
            {submitting ? 'Posting...' : 'Post'}
          </button>
        </header>

        {/* Full-Page Scrollable Body */}
        <div className="flex-1 overflow-y-auto">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 py-5 space-y-5">
            {error && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {error}
              </div>
            )}

            {/* Author Row (Facebook-style profile icon + profile name) */}
            <div className="flex items-center gap-3">
              <Avatar name={currentUser.full_name} src={currentUser.avatar_url} size="md" />
              <div className="min-w-0">
                <p className="text-[15px] font-bold text-[#0B1B3F] truncate">
                  {currentUser.full_name}
                </p>
                <p className="text-xs text-[#64748B] truncate">@{currentUser.username}</p>
              </div>
            </div>

            {/* First-Time Default Privacy Choice ONLY — disappears immediately after choosing */}
            {needsFirstTimePrivacyChoice && (
              <div className="p-4 rounded-2xl bg-[#F8FAFC] border border-[#CFE0FF] space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#0B1B3F]">
                    Choose your default post privacy
                  </h3>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Pick once to save as your default. You can change it anytime later in Settings.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={savingPrivacy}
                    onClick={() => handleChooseDefaultPrivacy('public')}
                    className="p-3.5 rounded-xl border-2 border-[#E4E6EB] bg-white hover:border-[#1877F2] hover:bg-[#E7F3FF]/60 text-left transition-colors disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1B3F]">
                      <Globe className="w-4 h-4 text-[#1877F2]" />
                      Post as Public
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Your post goes to every user on Hash3 Media.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={savingPrivacy}
                    onClick={() => handleChooseDefaultPrivacy('followers')}
                    className="p-3.5 rounded-xl border-2 border-[#E4E6EB] bg-white hover:border-[#1877F2] hover:bg-[#E7F3FF]/60 text-left transition-colors disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2 text-sm font-bold text-[#0B1B3F]">
                      <Lock className="w-4 h-4 text-[#1877F2]" />
                      Post as Private
                    </div>
                    <p className="text-xs text-[#64748B] mt-1">
                      Your post goes only to your followers.
                    </p>
                  </button>
                </div>
              </div>
            )}

            {/* Caption */}
            <textarea
              rows={7}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="What's on your mind?"
              className="w-full px-1 py-2 text-base sm:text-lg text-[#0B1B3F] placeholder:text-[#94A3B8] focus:outline-none resize-none bg-transparent"
            />

            {/* Direct File Upload Preview */}
            {mediaType !== 'text' && (
              <div className="space-y-3">
                {mediaType === 'photo' ? (
                  <>
                    <label className="w-full min-h-[110px] rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#1877F2] flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors px-4 py-5 text-center">
                      <Upload className="w-7 h-7 text-[#1877F2]" />
                      <span className="text-sm font-semibold text-[#0B1B3F]">
                        {uploading && uploadProgress
                          ? `Uploading ${uploadProgress.done} / ${uploadProgress.total}...`
                          : uploadedPhotos.length > 0
                          ? `Add more photos (${uploadedPhotos.length}/${MAX_PHOTOS_PER_POST})`
                          : `Tap to upload photos (up to ${MAX_PHOTOS_PER_POST})`}
                      </span>
                      <span className="text-xs text-[#64748B]">
                        PNG, JPG, WEBP, GIF · Select multiple at once
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        disabled={uploading || uploadedPhotos.length >= MAX_PHOTOS_PER_POST}
                        onChange={handleFileSelect}
                        className="hidden"
                      />
                    </label>

                    {uploadedPhotos.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-xs text-[#64748B]">
                          <span className="font-semibold text-[#0B1B3F]">
                            {uploadedPhotos.length} photo{uploadedPhotos.length > 1 ? 's' : ''} ready
                          </span>
                          <button
                            type="button"
                            onClick={() => setUploadedPhotos([])}
                            className="text-[#DC2626] font-semibold hover:underline"
                          >
                            Clear all
                          </button>
                        </div>
                        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                          {uploadedPhotos.map((photo, idx) => (
                            <div
                              key={`${photo.url}-${idx}`}
                              className="relative aspect-square rounded-xl overflow-hidden bg-[#E4E6EB] border border-[#E4E6EB]"
                            >
                              <img
                                src={resolveMediaUrl(photo.url)}
                                alt={photo.name || `Photo ${idx + 1}`}
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-bold tabular-nums">
                                {idx === 0 ? 'Cover' : idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setUploadedPhotos((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center"
                                aria-label={`Remove photo ${idx + 1}`}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                          {uploadedPhotos.length < MAX_PHOTOS_PER_POST && (
                            <label className="aspect-square rounded-xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#1877F2] flex flex-col items-center justify-center gap-1 cursor-pointer text-[#1877F2]">
                              <Plus className="w-5 h-5" />
                              <span className="text-[11px] font-semibold">Add</span>
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                disabled={uploading}
                                onChange={handleFileSelect}
                                className="hidden"
                              />
                            </label>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <label className="w-full min-h-[120px] rounded-2xl border-2 border-dashed border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#EFF6FF] hover:border-[#1877F2] flex flex-col items-center justify-center gap-2 cursor-pointer transition-colors px-4 py-6 text-center">
                      <Upload className="w-7 h-7 text-[#1877F2]" />
                      <span className="text-sm font-semibold text-[#0B1B3F]">
                        {uploading
                          ? 'Uploading file...'
                          : uploadedFileName
                          ? uploadedFileName
                          : `Tap to upload a ${mediaType === 'reel' ? 'reel' : 'video'}`}
                      </span>
                      <span className="text-xs text-[#64748B]">All video formats supported</span>
                      <input
                        type="file"
                        accept={VIDEO_ACCEPT_ATTR}
                        onChange={handleFileSelect}
                        className="hidden"
                      />
                    </label>

                    {uploadedMediaUrl && (
                      <div className="rounded-2xl overflow-hidden bg-black relative">
                        <video
                          src={resolveMediaUrl(uploadedMediaUrl)}
                          controls
                          playsInline
                          className="w-full max-h-[380px] object-contain"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setUploadedMediaUrl('');
                            setUploadedFileName('');
                          }}
                          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/70 text-white flex items-center justify-center"
                          aria-label="Remove uploaded media"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Full-Page Bottom Composer Controls */}
        <footer className="border-t border-[#E4E6EB] bg-white px-4 sm:px-6 py-3 shrink-0">
          <div className="max-w-2xl mx-auto space-y-2.5">
            <div className="grid grid-cols-4 gap-2">
              {types.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setMediaType(id);
                    setUploadedMediaUrl('');
                    setUploadedFileName('');
                    setUploadedPhotos([]);
                    if (id === 'reel' && feedType === 'home') setFeedType('reel');
                    if (id === 'video' && feedType === 'home') setFeedType('video');
                  }}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                    mediaType === id
                      ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                      : 'border-[#E4E6EB] text-[#65676B] hover:bg-[#F0F2F5]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <label className="text-xs font-semibold text-[#64748B] shrink-0">Post to:</label>
              <select
                value={feedType}
                onChange={(e) => setFeedType(e.target.value as PostFeedType)}
                className="flex-1 min-h-[38px] px-3 rounded-xl border border-[#CED0D4] bg-white text-xs font-semibold text-[#0B1B3F] focus:border-[#1877F2] focus:outline-none"
              >
                <option value="home">Home Feed</option>
                <option value="video">Hash3 Video Feed</option>
                <option value="reel">Hash3 Reels</option>
                {isAdmin && <option value="announcement">Announcement to All Users</option>}
              </select>
            </div>
          </div>
        </footer>
      </form>
    </div>
  );
}
