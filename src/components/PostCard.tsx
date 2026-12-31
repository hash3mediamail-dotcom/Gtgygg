import { useEffect, useState, type FormEvent } from 'react';
import {
  ThumbsUp,
  MessageCircle,
  Share2,
  Download,
  Bookmark,
  CheckCircle2,
  Send,
  ExternalLink,
  Globe,
  Lock,
  X,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Images,
} from 'lucide-react';
import type { PostItem } from '../types/hash3';
import { formatRelativeTime, formatCount, downloadMediaFile } from '../lib/platform';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { Avatar } from './Avatar';

interface PostCardProps {
  post: PostItem;
  isAdmin?: boolean;
  onUpdated: (post: PostItem) => void;
  onOpenProfile?: (userId: string) => void;
  onOpenChannel?: (channelId: string) => void;
  onOpenGroup?: (groupId: string) => void;
  onNotify: (msg: string) => void;
}

function renderCaptionWithHashtags(caption: string) {
  const parts = caption.split(/(#[\w]+)/g);
  return parts.map((part, idx) =>
    part.startsWith('#') && part.length > 1 ? (
      <span key={idx} className="text-[#1877F2] font-medium">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export function PostCard({
  post,
  isAdmin = false,
  onUpdated,
  onOpenProfile,
  onOpenChannel,
  onOpenGroup,
  onNotify,
}: PostCardProps) {
  const [showComments, setShowComments] = useState(false);
  const [showLikers, setShowLikers] = useState(false);
  const [galleryIndex, setGalleryIndex] = useState<number | null>(null);
  const [removingAd, setRemovingAd] = useState(false);
  const [videoError, setVideoError] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);

  const isVideo = post.media_type === 'video' || post.media_type === 'reel';
  const activeAd = post.ads?.find((a) => a.is_active);
  const photoList = !isVideo
    ? post.media_urls && post.media_urls.length > 0
      ? post.media_urls
      : post.media_url
      ? [post.media_url]
      : []
    : [];

  useEffect(() => {
    if (galleryIndex === null || photoList.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setGalleryIndex(null);
      else if (e.key === 'ArrowRight') {
        setGalleryIndex((prev) => (prev === null ? null : (prev + 1) % photoList.length));
      } else if (e.key === 'ArrowLeft') {
        setGalleryIndex((prev) =>
          prev === null ? null : (prev - 1 + photoList.length) % photoList.length
        );
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [galleryIndex, photoList.length]);

  async function handleLike() {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/like`, { method: 'POST' });
      onUpdated(res.post);
    } catch {
      onNotify('Could not update like.');
    }
  }

  async function handleSave() {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/save`, { method: 'POST' });
      onUpdated(res.post);
      onNotify(res.post.saved_by_me ? 'Saved to your collection.' : 'Removed from saved posts.');
    } catch {
      onNotify('Could not update saved state.');
    }
  }

  async function handleShare() {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/share`, { method: 'POST' });
      onUpdated(res.post);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(post.media_url || window.location.origin).catch(() => {});
      }
      onNotify('Post shared and link copied.');
    } catch {
      onNotify('Could not share post.');
    }
  }

  async function handleDownload(overrideUrl?: string, indexLabel?: number) {
    const targetUrl = overrideUrl || post.media_url || photoList[0];
    if (!targetUrl) return;
    const ext = post.media_type === 'photo' ? 'jpg' : 'mp4';
    const suffix = typeof indexLabel === 'number' ? `-${indexLabel + 1}` : '';
    await downloadMediaFile(targetUrl, `hash3-${post.id.slice(0, 8)}${suffix}.${ext}`);
    onNotify('Download started.');
  }

  async function handleRemoveAd() {
    if (!activeAd || removingAd) return;
    setRemovingAd(true);
    try {
      await apiFetch(`/api/admin/ads/${encodeURIComponent(activeAd.id)}`, {
        method: 'DELETE',
      });
      onUpdated({
        ...post,
        ads: (post.ads || []).filter((a) => a.id !== activeAd.id),
      });
      onNotify('Ad removed from this post.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove ad.');
    } finally {
      setRemovingAd(false);
    }
  }

  async function handleComment(e: FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    setSendingComment(true);
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/comment`, {
        method: 'POST',
        body: JSON.stringify({ body: commentText }),
      });
      setCommentText('');
      onUpdated(res.post);
    } catch {
      onNotify('Could not post comment.');
    } finally {
      setSendingComment(false);
    }
  }

  return (
    <article className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Header — clickable Channel/Group profile or User profile */}
      <div className="px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-3">
        {(() => {
          const isChannelPost = post.source_type === 'channel' && Boolean(post.source_id);
          const isGroupPost = post.source_type === 'group' && Boolean(post.source_id);
          const displayName =
            isChannelPost || isGroupPost
              ? post.source_name || (isChannelPost ? 'Channel' : 'Group')
              : post.author_name;
          const displayAvatar =
            isChannelPost || isGroupPost ? post.source_avatar || '' : post.author_avatar;
          const handleHeaderClick = () => {
            if (isChannelPost && post.source_id) onOpenChannel?.(post.source_id);
            else if (isGroupPost && post.source_id) onOpenGroup?.(post.source_id);
            else onOpenProfile?.(post.author_id);
          };

          return (
            <button
              type="button"
              onClick={handleHeaderClick}
              className="flex items-center gap-3 min-w-0 text-left group"
            >
              <Avatar name={displayName} src={displayAvatar} size="md" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="text-[14.5px] font-bold text-[#0B1B3F] truncate group-hover:underline">
                    {displayName}
                  </p>
                  {post.author_verified && (
                    <CheckCircle2
                      className="w-4 h-4 text-[#1877F2] fill-[#1877F2] stroke-white shrink-0"
                      aria-label="Verified"
                    />
                  )}
                  {(isChannelPost || isGroupPost) && (
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#E7F3FF] text-[#1877F2] shrink-0">
                      {isChannelPost ? 'Channel' : 'Group'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#65676B] flex items-center gap-1 truncate">
                  {(isChannelPost || isGroupPost) && (
                    <>
                      <span className="truncate max-w-[140px]">by {post.author_name}</span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>{formatRelativeTime(post.created_at)}</span>
                  <span aria-hidden="true">·</span>
                  {post.source_privacy === 'private' ? (
                    <span className="inline-flex items-center gap-0.5" title="Private group members only">
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>Members</span>
                    </span>
                  ) : post.visibility === 'followers' ? (
                    <span className="inline-flex items-center gap-0.5" title="Private (Followers only)">
                      <Lock className="w-3 h-3 shrink-0" />
                      <span>Followers</span>
                    </span>
                  ) : (
                    <Globe className="w-3 h-3 shrink-0" aria-label="Public post" />
                  )}
                </p>
              </div>
            </button>
          );
        })()}

        <button
          type="button"
          onClick={handleSave}
          aria-label={post.saved_by_me ? 'Unsave post' : 'Save post'}
          className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
            post.saved_by_me ? 'bg-[#E7F3FF] text-[#1877F2]' : 'text-[#65676B] hover:bg-[#F0F2F5]'
          }`}
        >
          <Bookmark className="w-4 h-4" fill={post.saved_by_me ? 'currentColor' : 'none'} />
        </button>
      </div>

      {/* Caption with crisp blue hashtags */}
      {post.caption && (
        <div className="px-4 pb-3 text-[14.5px] text-[#050505] leading-relaxed whitespace-pre-wrap">
          {renderCaptionWithHashtags(post.caption)}
        </div>
      )}

      {/* Direct Hash3 Media */}
      {(isVideo ? Boolean(post.media_url) : photoList.length > 0) && (
        <div className="px-3 pb-1">
          <div className="rounded-xl overflow-hidden bg-[#050505] relative">
            {isVideo ? (
              videoError || post.media_available === false ? (
                <div className="w-full py-10 px-4 text-center text-white/85 bg-[#0F172A]">
                  <p className="text-sm font-semibold">
                    {post.media_available === false
                      ? 'Video file is awaiting sync on this server'
                      : 'Video could not be played'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setVideoError(false)}
                    className="mt-2.5 px-3.5 py-1.5 rounded-full bg-[#1877F2] text-white text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <video
                  src={resolveMediaUrl(post.media_url!)}
                  controls
                  playsInline
                  preload="none"
                  onError={() => setVideoError(true)}
                  className="w-full max-h-[520px] object-contain bg-black"
                />
              )
            ) : activeAd?.click_url ? (
              <div className="relative">
                <a
                  href={activeAd.click_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block group"
                  aria-label={`Open sponsored link: ${activeAd.title || activeAd.sponsor_name}`}
                >
                  <img
                    src={resolveMediaUrl(photoList[0])}
                    alt={post.caption || 'Sponsored photo'}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-[520px] object-cover bg-[#E4E6EB] group-hover:opacity-95 transition-opacity"
                  />
                  <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-full bg-black/70 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 backdrop-blur-sm">
                    Sponsored · {activeAd.cta_label || 'Visit Site'}
                    <ExternalLink className="w-3 h-3" />
                  </span>
                </a>
                {photoList.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setGalleryIndex(0)}
                    className="absolute bottom-3 right-3 px-2.5 py-1 rounded-full bg-black/75 hover:bg-black/90 text-white text-[11px] font-semibold inline-flex items-center gap-1 backdrop-blur-sm"
                  >
                    <Images className="w-3.5 h-3.5" />
                    +{photoList.length - 1} photos
                  </button>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setGalleryIndex(0)}
                className="block w-full relative group text-left"
                aria-label={
                  photoList.length > 1
                    ? `View all ${photoList.length} photos`
                    : 'View photo fullscreen'
                }
              >
                <img
                  src={resolveMediaUrl(photoList[0])}
                  alt={post.caption || 'Post media'}
                  referrerPolicy="no-referrer"
                  className="w-full max-h-[520px] object-cover bg-[#E4E6EB] group-hover:opacity-95 transition-opacity"
                />
                {photoList.length > 1 && (
                  <>
                    <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/70 text-white text-[11px] font-bold tabular-nums backdrop-blur-sm">
                      1 / {photoList.length}
                    </span>
                    <span className="absolute bottom-3 right-3 px-3 py-1.5 rounded-full bg-black/75 text-white text-xs font-bold inline-flex items-center gap-1.5 backdrop-blur-sm">
                      <Images className="w-3.5 h-3.5" />
                      +{photoList.length - 1} more
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Admin-assigned Sponsored Ad */}
      {activeAd && (
        <div className="mx-3 mt-2 px-3.5 py-2.5 rounded-xl bg-[#F4F8FF] border border-[#DBEAFE] flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-[#1877F2]">
              Sponsored · {activeAd.sponsor_name}
            </p>
            <p className="text-xs font-medium text-[#0B1B3F] truncate">{activeAd.title}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {activeAd.click_url && (
              <a
                href={activeAd.click_url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[34px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                {activeAd.cta_label || 'Learn More'}
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {isAdmin && (
              <button
                type="button"
                disabled={removingAd}
                onClick={handleRemoveAd}
                className="min-h-[34px] px-2.5 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-60"
                title="Remove Ad from this post"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {removingAd ? '...' : 'Remove Ad'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Counts line matching mockup — tap likes or comments to inspect */}
      <div className="px-4 py-2.5 flex items-center justify-between text-xs text-[#65676B] border-b border-[#F0F2F5] tabular-nums">
        <button
          type="button"
          onClick={() => setShowLikers(true)}
          className="inline-flex items-center gap-1.5 hover:underline"
        >
          <span className="w-[18px] h-[18px] rounded-full bg-[#1877F2] text-white inline-flex items-center justify-center">
            <ThumbsUp className="w-2.5 h-2.5 fill-white" />
          </span>
          <span className="font-medium text-[#475569]">{formatCount(post.likes_count)}</span>
        </button>
        <span className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowComments((v) => !v)}
            className="hover:underline"
          >
            {formatCount(post.comments_count)} Comments
          </button>
          <span>{formatCount(post.shares_count)} Shares</span>
        </span>
      </div>

      {/* Actions */}
      <div className={`px-2 py-1 grid ${post.media_url ? 'grid-cols-4' : 'grid-cols-3'} gap-1`}>
        <button
          type="button"
          onClick={handleLike}
          className={`min-h-[40px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
            post.liked_by_me ? 'text-[#1877F2] bg-[#E7F3FF]' : 'text-[#475569] hover:bg-[#F0F2F5]'
          }`}
        >
          <ThumbsUp className="w-4 h-4" fill={post.liked_by_me ? 'currentColor' : 'none'} />
          Like
        </button>
        <button
          type="button"
          onClick={() => setShowComments((v) => !v)}
          className="min-h-[40px] rounded-xl text-xs font-semibold text-[#475569] hover:bg-[#F0F2F5] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <MessageCircle className="w-4 h-4" />
          Comment
        </button>
        <button
          type="button"
          onClick={handleShare}
          className="min-h-[40px] rounded-xl text-xs font-semibold text-[#475569] hover:bg-[#F0F2F5] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
        >
          <Share2 className="w-4 h-4" />
          Share
        </button>
        {(post.media_url || photoList.length > 0) && (
          <button
            type="button"
            onClick={() => handleDownload()}
            className="min-h-[40px] rounded-xl text-xs font-semibold text-[#475569] hover:bg-[#F0F2F5] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Save
          </button>
        )}
      </div>

      {/* Comments Drawer */}
      {showComments && (
        <div className="px-4 py-3 border-t border-[#E4E6EB] bg-[#F8FAFC] space-y-3">
          {post.comments && post.comments.length > 0 ? (
            <div className="space-y-2.5 max-h-60 overflow-y-auto">
              {post.comments.map((c) => (
                <div key={c.id} className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenProfile?.(c.user_id)}
                    className="shrink-0"
                    aria-label={`View ${c.author_name}'s profile`}
                  >
                    <Avatar name={c.author_name} size="sm" />
                  </button>
                  <div className="bg-white border border-[#E4E6EB] rounded-2xl px-3 py-2 text-xs max-w-[85%]">
                    <button
                      type="button"
                      onClick={() => onOpenProfile?.(c.user_id)}
                      className="font-semibold text-[#0B1B3F] hover:underline"
                    >
                      {c.author_name}
                    </button>
                    <p className="text-[#050505] mt-0.5 leading-relaxed">{c.body}</p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[#65676B]">No comments yet. Be the first to reply.</p>
          )}

          <form onSubmit={handleComment} className="flex items-center gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Write a comment..."
              className="flex-1 min-h-[40px] px-3.5 rounded-full border border-[#CED0D4] bg-white text-xs focus:border-[#1877F2] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sendingComment || !commentText.trim()}
              aria-label="Send comment"
              className="w-10 h-10 rounded-full bg-[#1877F2] disabled:opacity-50 text-white flex items-center justify-center shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}
      {/* Likers Modal */}
      {showLikers && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="People who liked this post"
          onClick={() => setShowLikers(false)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-[#E4E6EB] shadow-xl overflow-hidden max-h-[70vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B1B3F] inline-flex items-center gap-1.5">
                <ThumbsUp className="w-4 h-4 text-[#1877F2]" />
                Likes ({formatCount(post.likes_count)})
              </h3>
              <button
                type="button"
                onClick={() => setShowLikers(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-[#F0F2F5]">
              {!post.likers || post.likers.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#65676B]">
                  {post.likes_count > 0
                    ? `${formatCount(post.likes_count)} people liked this post.`
                    : 'No likes yet.'}
                </p>
              ) : (
                post.likers.map((liker) => (
                  <button
                    key={liker.id}
                    type="button"
                    onClick={() => {
                      setShowLikers(false);
                      onOpenProfile?.(liker.id);
                    }}
                    className="w-full px-4 py-3 hover:bg-[#F8FAFC] flex items-center gap-3 text-left"
                  >
                    <Avatar name={liker.full_name} src={liker.avatar_url} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0B1B3F] truncate">{liker.full_name}</p>
                      <p className="text-xs text-[#64748B] truncate">@{liker.username}</p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Photo Gallery Lightbox (supports up to 50 photos) */}
      {galleryIndex !== null && photoList.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Photo gallery viewer"
          onClick={() => setGalleryIndex(null)}
        >
          <div
            className="px-4 h-14 flex items-center justify-between text-white shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-sm font-bold tabular-nums">
              {galleryIndex + 1} / {photoList.length}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleDownload(photoList[galleryIndex], galleryIndex)}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
                aria-label="Download photo"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setGalleryIndex(null)}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
                aria-label="Close gallery"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div
            className="flex-1 min-h-0 relative flex items-center justify-center px-3 sm:px-14"
            onClick={(e) => e.stopPropagation()}
          >
            {photoList.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setGalleryIndex((galleryIndex - 1 + photoList.length) % photoList.length)
                }
                aria-label="Previous photo"
                className="absolute left-2 sm:left-4 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center z-10"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            <img
              src={resolveMediaUrl(photoList[galleryIndex])}
              alt={`Photo ${galleryIndex + 1} of ${photoList.length}`}
              className="max-h-full max-w-full object-contain rounded-lg select-none"
            />

            {photoList.length > 1 && (
              <button
                type="button"
                onClick={() => setGalleryIndex((galleryIndex + 1) % photoList.length)}
                aria-label="Next photo"
                className="absolute right-2 sm:right-4 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center z-10"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>

          {photoList.length > 1 && (
            <div
              className="px-4 py-3 flex items-center gap-2 overflow-x-auto bg-black/80 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {photoList.map((url, idx) => (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => setGalleryIndex(idx)}
                  className={`w-14 h-14 rounded-lg overflow-hidden shrink-0 border-2 transition-all ${
                    idx === galleryIndex
                      ? 'border-[#1877F2] scale-105 opacity-100'
                      : 'border-transparent opacity-60 hover:opacity-100'
                  }`}
                  aria-label={`Open photo ${idx + 1}`}
                >
                  <img
                    src={resolveMediaUrl(url)}
                    alt={`Thumbnail ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
