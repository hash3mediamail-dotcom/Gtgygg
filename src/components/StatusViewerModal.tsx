import { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  Music,
  Volume2,
  VolumeX,
  Pause,
  Play,
  Trash2,
  Globe,
  Lock,
  Loader2,
} from 'lucide-react';
import { resolveMediaUrl } from '../lib/api';
import { playPresetTrack } from '../lib/statusMusic';
import type { StatusItem } from '../types/hash3';
import { Avatar } from './Avatar';

interface StatusViewerModalProps {
  open: boolean;
  statuses: StatusItem[];
  initialIndex: number;
  currentUserId: string;
  isAdmin?: boolean;
  onClose: () => void;
  onDelete: (statusId: string) => Promise<void> | void;
}

function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr}h ago`;
}

export function StatusViewerModal({
  open,
  statuses,
  initialIndex,
  currentUserId,
  isAdmin = false,
  onClose,
  onDelete,
}: StatusViewerModalProps) {
  const [index, setIndex] = useState(initialIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [mediaError, setMediaError] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stopSynthRef = useRef<(() => void) | null>(null);
  const advancingRef = useRef(false);

  const current = open && statuses[index] ? statuses[index] : null;
  const isVideo = current?.media_type === 'video';
  const photoDurationMs = 6000;

  useEffect(() => {
    if (open) {
      setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, statuses.length - 1)));
      setProgress(0);
      setPaused(false);
      setIsLoading(true);
      setMediaError(false);
      advancingRef.current = false;
    }
  }, [open, initialIndex, statuses.length]);

  // Reset loading & progress whenever switching to a different status item
  useEffect(() => {
    if (!open || !current) return;
    setProgress(0);
    setIsLoading(true);
    setMediaError(false);
    advancingRef.current = false;
  }, [open, current?.id]);

  const advanceNext = useCallback(() => {
    if (advancingRef.current) return;
    advancingRef.current = true;
    if (index < statuses.length - 1) {
      setIndex((i) => i + 1);
      setProgress(0);
      setIsLoading(true);
      setMediaError(false);
    } else {
      onClose();
    }
  }, [index, statuses.length, onClose]);

  // Photo timer ONLY runs after media finishes loading (never cuts off before loading!)
  useEffect(() => {
    if (!open || !current || isVideo || paused || isLoading || mediaError) return;
    const tickMs = 50;
    const inc = (tickMs / photoDurationMs) * 100;
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        if (prev + inc >= 100) {
          window.clearInterval(timer);
          advanceNext();
          return 100;
        }
        return prev + inc;
      });
    }, tickMs);
    return () => window.clearInterval(timer);
  }, [open, current?.id, isVideo, paused, isLoading, mediaError, advanceNext]);

  // Audio/music playback waits until media finishes loading, then plays cleanly from start
  useEffect(() => {
    if (stopSynthRef.current) {
      stopSynthRef.current();
      stopSynthRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
    }

    if (!open || !current || paused || muted || isLoading || mediaError) return;

    if (current.music_type === 'preset' && current.music_id) {
      stopSynthRef.current = playPresetTrack(current.music_id);
    } else if (current.music_type === 'upload' && current.music_url && audioRef.current) {
      audioRef.current.play().catch(() => {});
    }

    return () => {
      if (stopSynthRef.current) {
        stopSynthRef.current();
        stopSynthRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [open, current?.id, current?.music_type, current?.music_id, current?.music_url, paused, muted, isLoading, mediaError]);

  // Sync video pause/mute state (only play when loaded and not paused)
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isVideo) return;
    v.muted = muted || current?.music_type !== 'none';
    if (paused) {
      v.pause();
    } else if (!isLoading) {
      v.play().catch(() => {
        // Fallback to muted playback if browser blocks autoplay with audio
        v.muted = true;
        setMuted(true);
        v.play().catch(() => {});
      });
    }
  }, [paused, muted, isVideo, isLoading, current?.id, current?.music_type]);

  if (!open || !current) return null;

  const canDelete = current.author_id === currentUserId || isAdmin;
  const hasMusic = current.music_type !== 'none' && Boolean(current.music_title);

  const goPrev = () => {
    if (index > 0) {
      advancingRef.current = false;
      setIndex(index - 1);
      setProgress(0);
      setIsLoading(true);
      setMediaError(false);
    }
  };

  const goNext = () => {
    advancingRef.current = false;
    advanceNext();
  };

  async function handleDelete() {
    if (!current || deleting) return;
    setDeleting(true);
    try {
      await onDelete(current.id);
      if (statuses.length <= 1) onClose();
      else {
        setIndex((i) => Math.max(0, Math.min(i, statuses.length - 2)));
        setProgress(0);
        setIsLoading(true);
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] bg-black flex items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-label="Status Viewer"
    >
      <div className="relative w-full h-full sm:max-w-[430px] sm:max-h-[88vh] sm:rounded-2xl overflow-hidden bg-black flex flex-col">
        {/* Top Gradient + Segmented Progress + Author Header */}
        <div className="absolute top-0 inset-x-0 z-20 p-3 pt-4 bg-gradient-to-b from-black/75 via-black/40 to-transparent space-y-3">
          <div className="flex items-center gap-1">
            {statuses.map((s, i) => (
              <div key={s.id} className="h-[3px] flex-1 rounded-full bg-white/30 overflow-hidden">
                <div
                  className="h-full bg-white transition-[width] duration-75 ease-linear"
                  style={{
                    width: i < index ? '100%' : i === index ? `${progress}%` : '0%',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar name={current.author_name} src={current.author_avatar} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-bold text-white truncate">{current.author_name}</p>
                  <span className="text-[11px] text-white/75 shrink-0">
                    {formatTimeAgo(current.created_at)}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-white/85 min-w-0">
                  {current.visibility === 'followers' ? (
                    <Lock className="w-3 h-3 shrink-0" />
                  ) : (
                    <Globe className="w-3 h-3 shrink-0" />
                  )}
                  {hasMusic && (
                    <span className="flex items-center gap-1 truncate font-medium">
                      <Music className="w-3 h-3 shrink-0" />
                      <span className="truncate">{current.music_title}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Resume' : 'Pause'}
                className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center"
              >
                {paused ? <Play className="w-4 h-4 fill-current" /> : <Pause className="w-4 h-4 fill-current" />}
              </button>
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute' : 'Mute'}
                className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center"
              >
                {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              {canDelete && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleDelete}
                  aria-label="Delete status"
                  className="w-8 h-8 rounded-full bg-black/40 hover:bg-[#DC2626] text-white flex items-center justify-center transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close viewer"
                className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/60 text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Media Display with real buffering/loading gate */}
        <div className="flex-1 relative flex items-center justify-center bg-black select-none">
          {isLoading && !mediaError && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/75 text-white">
              <Loader2 className="w-9 h-9 animate-spin text-[#1877F2]" />
              <p className="text-xs font-medium text-white/85">Loading status...</p>
            </div>
          )}

          {mediaError && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-6 text-center text-white">
              <p className="text-sm font-semibold">Could not load this status media.</p>
              <button
                type="button"
                onClick={goNext}
                className="px-4 py-2 rounded-lg bg-[#1877F2] text-xs font-bold text-white"
              >
                {index < statuses.length - 1 ? 'Skip to Next' : 'Close'}
              </button>
            </div>
          )}

          {current.media_type === 'video' ? (
            <video
              ref={videoRef}
              key={current.id}
              src={resolveMediaUrl(current.media_url)}
              playsInline
              preload="metadata"
              muted={muted || current.music_type !== 'none'}
              onLoadedData={(e) => {
                const v = e.currentTarget;
                v.currentTime = 0;
                setProgress(0);
                setIsLoading(false);
                if (!paused) {
                  v.play().catch(() => {
                    v.muted = true;
                    setMuted(true);
                    v.play().catch(() => {});
                  });
                }
              }}
              onCanPlay={() => setIsLoading(false)}
              onWaiting={() => setIsLoading(true)}
              onPlaying={() => setIsLoading(false)}
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                if (v.duration && Number.isFinite(v.duration) && v.duration > 0) {
                  setProgress(Math.min(100, (v.currentTime / v.duration) * 100));
                }
              }}
              onEnded={advanceNext}
              onError={() => {
                setIsLoading(false);
                setMediaError(true);
              }}
              className="w-full h-full object-contain"
            />
          ) : (
            <img
              key={current.id}
              src={resolveMediaUrl(current.media_url)}
              alt={current.caption || 'Status'}
              onLoad={() => {
                setProgress(0);
                setIsLoading(false);
              }}
              onError={() => {
                setIsLoading(false);
                setMediaError(true);
              }}
              className="w-full h-full object-contain"
            />
          )}

          {/* Uploaded Audio Element */}
          {current.music_type === 'upload' && current.music_url && (
            <audio
              ref={audioRef}
              key={`aud-${current.id}`}
              src={resolveMediaUrl(current.music_url)}
              loop
              preload="metadata"
              muted={muted}
            />
          )}

          {/* Tap Left / Right Zones */}
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous status"
            className="absolute inset-y-16 left-0 w-1/3 z-10 flex items-center justify-start pl-2 opacity-0 hover:opacity-100 transition-opacity"
          >
            {index > 0 && (
              <span className="w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center">
                <ChevronLeft className="w-5 h-5" />
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next status"
            className="absolute inset-y-16 right-0 w-1/3 z-10 flex items-center justify-end pr-2 opacity-0 hover:opacity-100 transition-opacity"
          >
            <span className="w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center">
              <ChevronRight className="w-5 h-5" />
            </span>
          </button>
        </div>

        {/* Bottom Description Overlay */}
        {(current.caption || hasMusic) && (
          <div className="absolute bottom-0 inset-x-0 z-20 p-5 pt-12 bg-gradient-to-t from-black/85 via-black/45 to-transparent text-white space-y-2">
            {current.caption && (
              <p className="text-sm font-medium leading-relaxed whitespace-pre-wrap break-words">
                {current.caption}
              </p>
            )}
            {hasMusic && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-[11px] font-semibold">
                <Music className="w-3 h-3" />
                <span>{current.music_title}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
