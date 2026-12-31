import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, Mic, CheckCheck } from 'lucide-react';
import { Avatar } from './Avatar';

interface VoiceMessageBubbleProps {
  id: string;
  src: string;
  mine: boolean;
  senderName: string;
  senderAvatar?: string;
  mediaName?: string | null;
  timestamp: string;
}

const BAR_COUNT = 28;
const PAUSE_EVENT = 'hash3:voice-play';

function parseDurationFromLabel(label?: string | null): number {
  if (!label) return 0;
  const match = label.match(/\((\d+):(\d{2})\)/);
  if (!match) return 0;
  return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildWaveform(seed: string): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < BAR_COUNT; i += 1) {
    hash ^= i + 17;
    hash = Math.imul(hash, 16777619);
    const raw = (hash >>> 0) % 100;
    // Shape heights like real voice audio (peaks in middle, varied cadence)
    const wave = 24 + Math.round((raw / 100) * 76);
    bars.push(wave);
  }
  return bars;
}

export function VoiceMessageBubble({
  id,
  src,
  mine,
  senderName,
  senderAvatar,
  mediaName,
  timestamp,
}: VoiceMessageBubbleProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(() => parseDurationFromLabel(mediaName));
  const [playbackError, setPlaybackError] = useState(false);

  const bars = useMemo(() => buildWaveform(id || src), [id, src]);
  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  useEffect(() => {
    function handleOtherPlay(ev: Event) {
      const detail = (ev as CustomEvent<string>).detail;
      if (detail !== id && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    }
    window.addEventListener(PAUSE_EVENT, handleOtherPlay);
    return () => {
      window.removeEventListener(PAUSE_EVENT, handleOtherPlay);
      audioRef.current?.pause();
    };
  }, [id]);

  async function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    const hadError = playbackError;
    setPlaybackError(false);

    if (playing) {
      audio.pause();
      return;
    }

    window.dispatchEvent(new CustomEvent(PAUSE_EVENT, { detail: id }));
    try {
      if (hadError || audio.readyState === 0) {
        audio.load();
      }
      await audio.play();
    } catch {
      setPlaybackError(true);
      setPlaying(false);
    }
  }

  function handleSeek(ratio: number) {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const clamped = Math.min(1, Math.max(0, ratio));
    audio.currentTime = clamped * duration;
    setCurrentTime(audio.currentTime);
  }

  const avatarWithBadge = (
    <div className="relative shrink-0">
      <Avatar name={senderName} src={senderAvatar} size="md" />
      <span
        className={`absolute -bottom-0.5 ${
          mine ? '-right-0.5 bg-[#005C4B]' : '-left-0.5 bg-[#1F2C34]'
        } w-[18px] h-[18px] rounded-full flex items-center justify-center`}
      >
        <Mic
          className={`w-3 h-3 ${mine ? 'text-[#38BDF8]' : 'text-[#22C55E]'}`}
          strokeWidth={2.5}
        />
      </span>
    </div>
  );

  const displayTime = playing || currentTime > 0 ? formatClock(currentTime) : formatClock(duration);
  const dotColor = mine ? '#38BDF8' : '#22C55E';

  return (
    <div
      className={`flex items-center gap-2.5 px-3 py-2.5 rounded-2xl min-w-[248px] max-w-[300px] shadow-sm select-none ${
        mine ? 'bg-[#005C4B] text-white rounded-tr-sm' : 'bg-[#1F2C34] text-white rounded-tl-sm'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaybackError(true);
          setPlaying(false);
        }}
      />

      {mine && avatarWithBadge}

      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? 'Pause voice message' : 'Play voice message'}
            className="w-8 h-8 rounded-full flex items-center justify-center text-[#CBD5E1] hover:text-white hover:bg-white/10 shrink-0 transition-colors"
          >
            {playing ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>

          {/* Interactive Waveform + Scrubber Dot */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek voice message"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration) || 1}
            aria-valuenow={Math.round(currentTime)}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width > 0) handleSeek((e.clientX - rect.left) / rect.width);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') handleSeek(progress + 0.1);
              if (e.key === 'ArrowLeft') handleSeek(progress - 0.1);
            }}
            className="relative flex-1 h-8 flex items-center gap-[2px] cursor-pointer"
          >
            {bars.map((heightPct, idx) => {
              const barRatio = idx / Math.max(1, bars.length - 1);
              const played = barRatio <= progress;
              return (
                <span
                  key={idx}
                  className="flex-1 rounded-full transition-colors"
                  style={{
                    height: `${Math.max(18, Math.round((heightPct / 100) * 26))}px`,
                    backgroundColor: played
                      ? dotColor
                      : mine
                      ? 'rgba(255,255,255,0.34)'
                      : 'rgba(148,163,184,0.45)',
                  }}
                />
              );
            })}
            <span
              className="w-3 h-3 rounded-full absolute top-1/2 -translate-y-1/2 -translate-x-1/2 shadow pointer-events-none"
              style={{
                left: `${progress * 100}%`,
                backgroundColor: dotColor,
              }}
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]/90 pl-10 tabular-nums leading-none">
          <span>{playbackError ? 'Tap to retry' : displayTime}</span>
          <span className="inline-flex items-center gap-1">
            <span>{timestamp}</span>
            {mine && <CheckCheck className="w-3.5 h-3.5 text-[#38BDF8]" />}
          </span>
        </div>
      </div>

      {!mine && avatarWithBadge}
    </div>
  );
}
