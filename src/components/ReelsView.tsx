import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ThumbsUp,
  MessageCircle,
  Share2,
  Bookmark,
  Download,
  Clapperboard,
  Plus,
  ExternalLink,
  Volume2,
  VolumeX,
  Play,
  X,
  Send,
  ChevronUp,
  ChevronDown,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import type { PostItem } from '../types/hash3';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { getDailyDataUsage, subscribeDataSaver } from '../lib/dataSaver';
import { downloadMediaFile, formatCount, formatFeedDayLabel } from '../lib/platform';
import { Avatar } from './Avatar';

interface ReelsViewProps {
  posts: PostItem[];
  hasMore?: boolean;
  loadingMore?: boolean;
  refreshing?: boolean;
  feedSessionKey?: number;
  onLoadMore?: () => void;
  onRefresh?: () => void;
  onMarkViewed?: (postId: string) => void;
  onUpdated: (post: PostItem) => void;
  onOpenCreate: () => void;
  onOpenProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

export function ReelsView({
  posts,
  hasMore = false,
  loadingMore = false,
  refreshing = false,
  feedSessionKey = 0,
  onLoadMore,
  onRefresh,
  onMarkViewed,
  onUpdated,
  onOpenCreate,
  onOpenProfile,
  onNotify,
}: ReelsViewProps) {
  const [hiddenBrokenIds, setHiddenBrokenIds] = useState<Set<string>>(() => new Set());

  const reels = posts.filter(
    (p) =>
      (p.media_type === 'video' ||
        p.media_type === 'reel' ||
        p.feed_type === 'video' ||
        p.feed_type === 'reel') &&
      p.media_available !== false &&
      !hiddenBrokenIds.has(p.id)
  );

  const [muted, setMuted] = useState(true);
  const [pausedId, setPausedId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [errorMap, setErrorMap] = useState<Record<string, boolean>>({});
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const [retrySeedMap, setRetrySeedMap] = useState<Record<string, number>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [viewportH, setViewportH] = useState<number>(() => {
    if (typeof window === 'undefined') return 560;
    return Math.max(400, Math.min(760, window.innerHeight - 138));
  });
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [likersPostId, setLikersPostId] = useState<string | null>(null);
  const [commentText, setCommentText] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [dataUsage, setDataUsage] = useState(() => getDailyDataUsage());
  const [endedMap, setEndedMap] = useState<Record<string, boolean>>({});

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const scrollRafRef = useRef<number | null>(null);
  const markedViewedRef = useRef<Set<string>>(new Set());

  const safeIndex = Math.min(Math.max(0, activeIndex), Math.max(0, reels.length - 1));
  const activeId = reels[safeIndex]?.id || null;

  // Reset scroll to the newest unwatched video whenever the feed refreshes/reopens
  useEffect(() => {
    setActiveIndex(0);
    setPausedId(null);
    markedViewedRef.current.clear();
    if (containerRef.current) {
      containerRef.current.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [feedSessionKey]);

  // Keep daily 100 MB data saver usage live and pause video when tab/app is hidden
  useEffect(() => {
    const unsub = subscribeDataSaver(() => setDataUsage(getDailyDataUsage()));
    const onVisibility = () => {
      if (document.hidden) {
        for (const video of videoRefs.current.values()) {
          video.pause();
        }
        setPlayingId(null);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Measure real pixel viewport height (avoids broken 100dvh on older Android WebViews)
  useEffect(() => {
    function updateHeight() {
      const topOffset = containerRef.current
        ? containerRef.current.getBoundingClientRect().top
        : 132;
      const computed = Math.floor(window.innerHeight - Math.max(84, topOffset) - 12);
      setViewportH(Math.max(380, Math.min(780, computed)));
    }
    updateHeight();
    window.addEventListener('resize', updateHeight);
    window.addEventListener('orientationchange', updateHeight);
    return () => {
      window.removeEventListener('resize', updateHeight);
      window.removeEventListener('orientationchange', updateHeight);
    };
  }, [reels.length]);

  const tryPlayVideo = useCallback(
    (id: string, forceUnmutedCheck = false) => {
      const video = videoRefs.current.get(id);
      if (!video) return;
      video.muted = muted;
      const p = video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          setPlayingId(id);
          setLoadingMap((prev) => (prev[id] ? { ...prev, [id]: false } : prev));
        }).catch(() => {
          // If unmuted autoplay was blocked, retry muted
          if (!video.muted || forceUnmutedCheck) {
            video.muted = true;
            setMuted(true);
            video
              .play()
              .then(() => {
                setPlayingId(id);
                setLoadingMap((prev) => (prev[id] ? { ...prev, [id]: false } : prev));
              })
              .catch(() => {
                setPlayingId((curr) => (curr === id ? null : curr));
              });
          } else {
            setPlayingId((curr) => (curr === id ? null : curr));
          }
        });
      }
    },
    [muted]
  );

  // Keep activeIndex strictly synced with scroll position on every Android browser/WebView
  const syncIndexFromScroll = useCallback(() => {
    const el = containerRef.current;
    if (!el || reels.length === 0) return;
    const itemH = viewportH || el.clientHeight || 1;
    const idx = Math.round(el.scrollTop / itemH);
    const clamped = Math.min(Math.max(0, idx), reels.length - 1);
    setActiveIndex((prev) => {
      if (prev !== clamped) {
        setPausedId(null);
      }
      return clamped;
    });
  }, [reels.length, viewportH]);

  const handleContainerScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      syncIndexFromScroll();
    });
  }, [syncIndexFromScroll]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
      }
    };
  }, []);

  // Also observe intersections for desktop wheel/trackpad reliability
  useEffect(() => {
    const root = containerRef.current;
    if (!root || reels.length === 0 || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          const rawIdx = Number((entry.target as HTMLElement).dataset.reelIndex);
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio && !Number.isNaN(rawIdx)) {
            bestRatio = entry.intersectionRatio;
            bestIdx = rawIdx;
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.5) {
          setActiveIndex((prev) => {
            if (prev !== bestIdx) setPausedId(null);
            return bestIdx;
          });
        }
      },
      { root, threshold: [0.5, 0.75] }
    );

    for (const el of itemRefs.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [reels.length, viewportH]);

  // Play only active reel; immediately pause & mute all previous/other reels
  useEffect(() => {
    for (const [id, video] of videoRefs.current.entries()) {
      if (id === activeId && pausedId !== id && !errorMap[id]) {
        video.muted = muted;
        tryPlayVideo(id);
      } else {
        video.pause();
        video.muted = true;
        if (id === activeId && pausedId === id) {
          setPlayingId((curr) => (curr === id ? null : curr));
        }
      }
    }
  }, [activeId, pausedId, muted, reels.length, errorMap, tryPlayVideo]);

  // Mark active video as viewed after staying on screen for 1s (without re-sorting mid-scroll)
  useEffect(() => {
    if (!activeId || !onMarkViewed || markedViewedRef.current.has(activeId)) return;
    const timer = window.setTimeout(() => {
      if (!markedViewedRef.current.has(activeId)) {
        markedViewedRef.current.add(activeId);
        onMarkViewed(activeId);
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [activeId, onMarkViewed]);

  // Infinite scroll trigger when approaching the end of loaded videos
  useEffect(() => {
    if (!hasMore || loadingMore || !onLoadMore || reels.length === 0) return;
    if (safeIndex >= reels.length - 3) {
      onLoadMore();
    }
  }, [safeIndex, reels.length, hasMore, loadingMore, onLoadMore]);

  function handleTogglePlayPause(id: string) {
    const video = videoRefs.current.get(id);
    if (!video || errorMap[id]) return;
    if (video.paused || pausedId === id) {
      setPausedId(null);
      tryPlayVideo(id);
    } else {
      video.pause();
      setPausedId(id);
      setPlayingId((curr) => (curr === id ? null : curr));
    }
  }

  function handleRetryVideo(id: string) {
    setErrorMap((prev) => ({ ...prev, [id]: false }));
    setLoadingMap((prev) => ({ ...prev, [id]: true }));
    setRetrySeedMap((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
    setPausedId(null);
    window.setTimeout(() => {
      const video = videoRefs.current.get(id);
      if (video) {
        video.load();
        tryPlayVideo(id);
      }
    }, 80);
  }

  function scrollToReelIndex(targetIdx: number) {
    const clamped = Math.min(Math.max(0, targetIdx), Math.max(0, reels.length - 1));
    const el = containerRef.current;
    if (!el) return;
    setActiveIndex(clamped);
    setPausedId(null);
    el.scrollTo({ top: clamped * viewportH, behavior: 'smooth' });
  }

  async function toggleLike(post: PostItem) {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/like`, { method: 'POST' });
      onUpdated(res.post);
    } catch {
      onNotify('Could not update like.');
    }
  }

  async function toggleSave(post: PostItem) {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/save`, { method: 'POST' });
      onUpdated(res.post);
      onNotify(res.post.saved_by_me ? 'Saved reel.' : 'Removed from saved.');
    } catch {
      onNotify('Could not update saved state.');
    }
  }

  async function shareReel(post: PostItem) {
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${post.id}/share`, { method: 'POST' });
      onUpdated(res.post);
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(post.media_url || window.location.origin).catch(() => {});
      }
      onNotify('Reel shared and link copied.');
    } catch {
      onNotify('Could not share reel.');
    }
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    if (!commentPostId || !commentText.trim()) return;
    setSendingComment(true);
    try {
      const res = await apiFetch<{ post: PostItem }>(`/api/posts/${commentPostId}/comment`, {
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

  const activeCommentPost = commentPostId ? reels.find((r) => r.id === commentPostId) || null : null;
  const activeLikersPost = likersPostId ? reels.find((r) => r.id === likersPostId) || null : null;

  if (reels.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-[#E4E6EB] p-10 text-center">
        <Clapperboard className="w-10 h-10 text-[#1877F2] mx-auto mb-3" />
        <h3 className="text-base font-bold text-[#0B1B3F]">No Videos uploaded yet</h3>
        <p className="mt-1 text-sm text-[#64748B] max-w-sm mx-auto">
          Upload a video or Reel to watch here in TikTok-style latest-first swipe-up auto-play mode.
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={onOpenCreate}
            className="min-h-[42px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Post a Video
          </button>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="min-h-[42px] px-4 rounded-xl border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-[#0B1B3F] text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative max-w-[460px] mx-auto">
      <div
        ref={containerRef}
        onScroll={handleContainerScroll}
        style={{ height: `${viewportH}px`, WebkitOverflowScrolling: 'touch' }}
        className="flex flex-col overflow-y-scroll overflow-x-hidden snap-y snap-mandatory overscroll-y-contain touch-pan-y no-scrollbar rounded-2xl bg-black shadow-lg"
      >
        {reels.map((reel, idx) => {
          const activeAd = reel.ads?.find((a) => a.is_active);
          const isPaused = pausedId === reel.id;
          const isPlaying = playingId === reel.id;
          const isLoading = Boolean(loadingMap[reel.id]);
          const hasError = Boolean(errorMap[reel.id]);
          const isActiveSlide = idx === safeIndex;
          const distanceFromActive = Math.abs(idx - safeIndex);
          // Pre-mount & preload nearby videos so next swipe starts playing in under 1 second
          const shouldMountVideo = isActiveSlide || idx === safeIndex + 1 || idx === safeIndex + 2 || idx === safeIndex - 1;
          const preloadMode: 'auto' | 'metadata' | 'none' =
            isActiveSlide || idx === safeIndex + 1 ? 'auto' : distanceFromActive <= 2 ? 'metadata' : 'none';
          const isDataBlocked = dataUsage.capReached;
          const isEnded = Boolean(endedMap[reel.id]);
          const progressPct = progressMap[reel.id] || 0;
          const dayLabel = formatFeedDayLabel(reel.created_at);
          const resolvedUrl = resolveMediaUrl(reel.media_url);
          const retrySeed = retrySeedMap[reel.id] || 0;
          const videoSrc = resolvedUrl
            ? retrySeed > 0
              ? `${resolvedUrl}${resolvedUrl.includes('?') ? '&' : '?'}r=${retrySeed}`
              : resolvedUrl
            : '';

          return (
            <div
              key={reel.id}
              data-reel-id={reel.id}
              data-reel-index={idx}
              style={{ height: `${viewportH}px`, minHeight: `${viewportH}px` }}
              ref={(el) => {
                if (el) itemRefs.current.set(reel.id, el);
                else itemRefs.current.delete(reel.id);
              }}
              className="relative w-full flex-none snap-start snap-always bg-black overflow-hidden flex items-center justify-center touch-pan-y"
            >
              {resolvedUrl ? (
                reel.media_type === 'photo' ? (
                  <img
                    src={resolvedUrl}
                    alt={reel.caption || 'Reel'}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    className="w-full h-full object-cover select-none"
                  />
                ) : isDataBlocked ? (
                  <div className="w-full h-full bg-[#0B1120] flex flex-col items-center justify-center px-10 text-center text-white gap-2">
                    <AlertCircle className="w-9 h-9 text-[#FBBF24]" />
                    <p className="text-sm font-bold">Daily 100 MB data saver limit reached</p>
                    <p className="text-xs text-white/70 max-w-[260px] leading-relaxed">
                      Video streaming is paused until tomorrow to protect your mobile data ({dataUsage.usedMb} / {dataUsage.limitMb} MB used today). Posts, photos, and chat still work.
                    </p>
                  </div>
                ) : !shouldMountVideo ? (
                  <div className="w-full h-full bg-[#0B1120] flex flex-col items-center justify-center text-white/60 gap-2">
                    <Play className="w-10 h-10 text-white/35" />
                    <span className="text-xs font-medium">{dayLabel || 'Hash3 Video'}</span>
                  </div>
                ) : (
                  <video
                    ref={(el) => {
                      if (el) videoRefs.current.set(reel.id, el);
                      else videoRefs.current.delete(reel.id);
                    }}
                    src={videoSrc}
                    playsInline
                    muted={isActiveSlide ? muted : true}
                    autoPlay={isActiveSlide && !isPaused && !isEnded && !isDataBlocked}
                    preload={preloadMode}
                    onLoadStart={() => {
                      if (reel.id === activeId) {
                        setLoadingMap((prev) => ({ ...prev, [reel.id]: true }));
                      }
                      setErrorMap((prev) => (prev[reel.id] ? { ...prev, [reel.id]: false } : prev));
                    }}
                    onLoadedData={() => {
                      setLoadingMap((prev) => ({ ...prev, [reel.id]: false }));
                      if (reel.id === activeId && pausedId !== reel.id && !isEnded && !isDataBlocked) {
                        tryPlayVideo(reel.id);
                      }
                    }}
                    onCanPlay={() => {
                      setLoadingMap((prev) => ({ ...prev, [reel.id]: false }));
                      if (reel.id === activeId && pausedId !== reel.id && !isEnded && !isDataBlocked) {
                        tryPlayVideo(reel.id);
                      }
                    }}
                    onWaiting={() => {
                      if (reel.id === activeId) {
                        setLoadingMap((prev) => ({ ...prev, [reel.id]: true }));
                      }
                    }}
                    onPlaying={() => {
                      setLoadingMap((prev) => ({ ...prev, [reel.id]: false }));
                      setErrorMap((prev) => (prev[reel.id] ? { ...prev, [reel.id]: false } : prev));
                      setEndedMap((prev) => (prev[reel.id] ? { ...prev, [reel.id]: false } : prev));
                      setPlayingId(reel.id);
                    }}
                    onPause={() => {
                      setPlayingId((curr) => (curr === reel.id ? null : curr));
                    }}
                    onEnded={() => {
                      setPlayingId((curr) => (curr === reel.id ? null : curr));
                      setEndedMap((prev) => ({ ...prev, [reel.id]: true }));
                    }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      if (v.duration && Number.isFinite(v.duration) && v.duration > 0) {
                        const pct = Math.min(100, (v.currentTime / v.duration) * 100);
                        setProgressMap((prev) => ({ ...prev, [reel.id]: pct }));
                      }
                    }}
                    onError={() => {
                      setLoadingMap((prev) => ({ ...prev, [reel.id]: false }));
                      setPlayingId((curr) => (curr === reel.id ? null : curr));
                      // Auto-hide broken/unavailable old videos so the feed never stalls on dead entries
                      setHiddenBrokenIds((prev) => {
                        const next = new Set(prev);
                        next.add(reel.id);
                        return next;
                      });
                    }}
                    className="w-full h-full object-cover pointer-events-none select-none"
                  />
                )
              ) : (
                <div className="p-8 text-center text-white">
                  <p className="text-lg font-semibold leading-relaxed">{reel.caption}</p>
                </div>
              )}

              {/* Loading indicator while video buffers */}
              {resolvedUrl && reel.media_type !== 'photo' && isLoading && !hasError && (
                <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/35 text-white gap-2">
                  <span className="w-10 h-10 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  <span className="text-xs font-medium text-white/90">Loading video...</span>
                </div>
              )}

              {/* Error fallback with Retry button — padded clear of top bar and right rail */}
              {resolvedUrl && reel.media_type !== 'photo' && hasError && (
                <div className="absolute inset-0 z-[15] bg-black/85 flex flex-col items-center justify-center px-14 pt-12 pb-16 text-center text-white gap-2.5">
                  <AlertCircle className="w-9 h-9 text-[#F87171]" />
                  <div>
                    <p className="text-sm font-bold">Video could not be played</p>
                    <p className="text-[11px] text-white/70 mt-1 max-w-[240px] mx-auto leading-snug">
                      This file is unavailable or uses an unsupported format on this device.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRetryVideo(reel.id)}
                    className="min-h-[36px] px-4 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry Video
                  </button>
                </div>
              )}

              {/* Touch-friendly tap-to-pause/play overlay that never blocks vertical swipes */}
              {resolvedUrl && reel.media_type !== 'photo' && !hasError && (
                <button
                  type="button"
                  onClick={() => handleTogglePlayPause(reel.id)}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="absolute inset-0 z-10 touch-pan-y bg-transparent flex items-center justify-center"
                >
                  {!isLoading && (!isPlaying || isPaused) && (
                    <span className="w-16 h-16 rounded-full bg-black/50 backdrop-blur-sm text-white flex items-center justify-center shadow-lg">
                      <Play className="w-8 h-8 fill-white ml-1" />
                    </span>
                  )}
                </button>
              )}

              {/* Interactive thin playback progress bar */}
              {resolvedUrl && reel.media_type !== 'photo' && !hasError && (
                <div
                  className="absolute inset-x-0 bottom-0 z-40 h-1.5 bg-white/20 cursor-pointer"
                  onClick={(e) => {
                    const video = videoRefs.current.get(reel.id);
                    if (!video || !video.duration || !Number.isFinite(video.duration)) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                    video.currentTime = ratio * video.duration;
                    setProgressMap((prev) => ({ ...prev, [reel.id]: ratio * 100 }));
                  }}
                >
                  <div
                    className="h-full bg-[#1877F2] transition-[width] duration-150 ease-linear"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              )}

              {/* Top Controls Bar: Prev/Next on left (no total posts count); Refresh + Mute + Post on right */}
              <div className="absolute top-2.5 inset-x-2.5 z-30 flex items-center justify-between gap-2 pointer-events-none">
                <div className="flex items-center gap-1 pointer-events-auto">
                  {reels.length > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => scrollToReelIndex(idx - 1)}
                        aria-label="Previous video"
                        className="w-8 h-8 rounded-full bg-black/55 text-white hover:bg-black/75 disabled:opacity-30 flex items-center justify-center backdrop-blur-sm"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === reels.length - 1}
                        onClick={() => scrollToReelIndex(idx + 1)}
                        aria-label="Next video"
                        className="w-8 h-8 rounded-full bg-black/55 text-white hover:bg-black/75 disabled:opacity-30 flex items-center justify-center backdrop-blur-sm"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pointer-events-auto">
                  {onRefresh && (
                    <button
                      type="button"
                      onClick={onRefresh}
                      disabled={refreshing}
                      aria-label="Refresh latest videos"
                      className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMuted((m) => !m)}
                    aria-label={muted ? 'Unmute video' : 'Mute video'}
                    className="w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center backdrop-blur-sm"
                  >
                    {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCreate}
                    aria-label="Post Video"
                    className="px-2.5 h-8 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-sm"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Post
                  </button>
                </div>
              </div>

              {activeAd && (
                <div className="absolute top-12 left-3 right-14 z-20 bg-black/75 backdrop-blur-sm text-white rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold text-[#93C5FD]">
                      Sponsored · {activeAd.sponsor_name}
                    </p>
                    <p className="text-xs font-medium truncate">{activeAd.title}</p>
                  </div>
                  {activeAd.click_url && (
                    <a
                      href={activeAd.click_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2.5 py-1 rounded bg-[#1877F2] hover:bg-[#166FE5] text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                    >
                      {activeAd.cta_label || 'Learn More'} <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}

              {/* Bottom gradient backdrop */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-36 z-[16] bg-gradient-to-t from-black/85 via-black/45 to-transparent" />

              {/* Bottom-left author & caption — clear of right action rail */}
              <div className="absolute left-3 right-16 bottom-3 z-20 text-white min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenProfile?.(reel.author_id)}
                  className="flex items-center gap-2 mb-1 text-left group max-w-full"
                >
                  <Avatar name={reel.author_name} src={reel.author_avatar} size="sm" className="ring-2 ring-white/80 shrink-0" />
                  <div className="min-w-0">
                    <span className="block text-sm font-bold truncate group-hover:underline leading-tight">
                      {reel.author_name}
                    </span>
                    <span className="block text-[11px] text-white/75 truncate leading-tight">
                      @{reel.author_username}
                    </span>
                  </div>
                </button>
                {reel.caption && (
                  <p className="text-xs text-white/95 line-clamp-2 leading-snug">
                    {reel.caption}
                  </p>
                )}
                <p className="text-[11px] text-white/75 mt-1 tabular-nums">
                  {dayLabel ? `${dayLabel} · ` : ''}
                  {formatCount(reel.views_count)} views
                  {idx < reels.length - 1 || hasMore ? ' · Swipe up for older' : ''}
                </p>
              </div>

              {/* Right Vertical Action Rail — anchored below top bar so it never collides */}
              <div className="absolute right-2.5 bottom-3 top-12 z-30 flex flex-col items-center justify-end gap-1.5 pointer-events-none">
                <div className="flex flex-col items-center gap-0.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => toggleLike(reel)}
                    aria-label="Like reel"
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors backdrop-blur-sm ${
                      reel.liked_by_me ? 'bg-[#1877F2] text-white' : 'bg-black/45 text-white hover:bg-black/65'
                    }`}
                  >
                    <ThumbsUp className="w-[18px] h-[18px]" fill={reel.liked_by_me ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setLikersPostId(reel.id)}
                    className="text-[10px] font-bold text-white tabular-nums hover:underline leading-none"
                  >
                    {formatCount(reel.likes_count)}
                  </button>
                </div>

                <div className="flex flex-col items-center gap-0.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => setCommentPostId(reel.id)}
                    aria-label="Comments"
                    className="w-10 h-10 rounded-full bg-black/45 text-white hover:bg-black/65 flex items-center justify-center backdrop-blur-sm"
                  >
                    <MessageCircle className="w-[18px] h-[18px]" />
                  </button>
                  <span className="text-[10px] font-bold text-white tabular-nums leading-none">
                    {formatCount(reel.comments_count)}
                  </span>
                </div>

                <div className="flex flex-col items-center gap-0.5 pointer-events-auto">
                  <button
                    type="button"
                    onClick={() => shareReel(reel)}
                    aria-label="Share reel"
                    className="w-10 h-10 rounded-full bg-black/45 text-white hover:bg-black/65 flex items-center justify-center backdrop-blur-sm"
                  >
                    <Share2 className="w-[18px] h-[18px]" />
                  </button>
                  <span className="text-[10px] font-bold text-white tabular-nums leading-none">
                    {formatCount(reel.shares_count)}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => toggleSave(reel)}
                  aria-label="Save reel"
                  className={`w-9 h-9 rounded-full flex items-center justify-center backdrop-blur-sm pointer-events-auto ${
                    reel.saved_by_me ? 'bg-[#1877F2] text-white' : 'bg-black/45 text-white hover:bg-black/65'
                  }`}
                >
                  <Bookmark className="w-4 h-4" fill={reel.saved_by_me ? 'currentColor' : 'none'} />
                </button>

                {resolvedUrl && (
                  <button
                    type="button"
                    onClick={() => downloadMediaFile(resolvedUrl, `hash3-reel-${reel.id.slice(0, 8)}.mp4`)}
                    aria-label="Download reel"
                    className="w-9 h-9 rounded-full bg-black/45 text-white hover:bg-black/65 flex items-center justify-center backdrop-blur-sm pointer-events-auto"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          );
        })}

        {/* Infinite-scroll loading indicator */}
        {loadingMore && (
          <div className="w-full flex-none py-8 bg-black flex items-center justify-center gap-2.5 text-white/85">
            <span className="w-5 h-5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
            <span className="text-xs font-medium">Loading older videos...</span>
          </div>
        )}

        {/* Caught-up end card */}
        {!hasMore && !loadingMore && reels.length > 0 && (
          <div className="w-full flex-none py-10 px-6 bg-[#0B1120] border-t border-white/10 text-center text-white">
            <p className="text-sm font-bold">You&apos;re all caught up</p>
            <p className="text-xs text-white/65 mt-1">
              You&apos;ve reached the oldest available video in your feed.
            </p>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={refreshing}
                className="mt-4 min-h-[38px] px-4 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                Refresh Latest Videos
              </button>
            )}
          </div>
        )}
      </div>

      {/* Comments Drawer Modal */}
      {activeCommentPost && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setCommentPostId(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl max-h-[72vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B1B3F]">
                Comments ({formatCount(activeCommentPost.comments_count)})
              </h3>
              <button
                type="button"
                onClick={() => setCommentPostId(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {!activeCommentPost.comments || activeCommentPost.comments.length === 0 ? (
                <p className="text-xs text-[#64748B] text-center py-6">No comments yet. Be the first!</p>
              ) : (
                activeCommentPost.comments.map((c) => (
                  <div key={c.id} className="flex items-start gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCommentPostId(null);
                        onOpenProfile?.(c.user_id);
                      }}
                      className="shrink-0"
                    >
                      <Avatar name={c.author_name} size="sm" />
                    </button>
                    <div className="bg-[#F0F2F5] rounded-2xl px-3 py-2 text-xs max-w-[85%]">
                      <button
                        type="button"
                        onClick={() => {
                          setCommentPostId(null);
                          onOpenProfile?.(c.user_id);
                        }}
                        className="font-bold text-[#0B1B3F] hover:underline"
                      >
                        {c.author_name}
                      </button>
                      <p className="text-[#050505] mt-0.5">{c.body}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="p-3 border-t border-[#E4E6EB] flex items-center gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 min-h-[40px] px-3.5 rounded-full border border-[#CED0D4] text-xs focus:border-[#1877F2] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sendingComment || !commentText.trim()}
                className="w-10 h-10 rounded-full bg-[#1877F2] disabled:opacity-50 text-white flex items-center justify-center shrink-0"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Likers Modal */}
      {activeLikersPost && (
        <div
          className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setLikersPostId(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-2xl border border-[#E4E6EB] shadow-xl max-h-[65vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0B1B3F]">
                Likes ({formatCount(activeLikersPost.likes_count)})
              </h3>
              <button
                type="button"
                onClick={() => setLikersPostId(null)}
                aria-label="Close"
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto divide-y divide-[#F0F2F5]">
              {!activeLikersPost.likers || activeLikersPost.likers.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#64748B]">No likes yet.</p>
              ) : (
                activeLikersPost.likers.map((liker) => (
                  <button
                    key={liker.id}
                    type="button"
                    onClick={() => {
                      setLikersPostId(null);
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
    </div>
  );
}
