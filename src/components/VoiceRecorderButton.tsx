import { useEffect, useRef, useState } from 'react';
import { Mic, Lock, Trash2, Send, Loader2, ChevronUp, ChevronLeft } from 'lucide-react';

interface VoiceRecorderButtonProps {
  disabled?: boolean;
  onSendVoice: (file: File, durationSec: number) => Promise<void> | void;
  onError: (msg: string) => void;
  onRecordingStateChange?: (recording: boolean) => void;
}

function formatDuration(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function pickSupportedAudioMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: '', ext: 'webm' };
  }
  // Prefer Opus in WebM/Ogg first for crystal-clear voice notes on Android Chrome & WebView;
  // fall back to audio/mp4 for iOS Safari.
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg', ext: 'ogg' },
    { mimeType: 'audio/aac', ext: 'aac' },
  ];
  for (const c of candidates) {
    try {
      if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    } catch {
      // Continue trying next candidate
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function createSafeMediaRecorder(stream: MediaStream, preferredMime: string): MediaRecorder {
  if (preferredMime) {
    try {
      return new MediaRecorder(stream, {
        mimeType: preferredMime,
        audioBitsPerSecond: 48000,
      });
    } catch {
      try {
        return new MediaRecorder(stream, { mimeType: preferredMime });
      } catch {
        // Fallback to browser default mime type
      }
    }
  }
  try {
    return new MediaRecorder(stream, { audioBitsPerSecond: 48000 });
  } catch {
    return new MediaRecorder(stream);
  }
}

/**
 * WhatsApp-style voice recorder button & inline recording bar:
 * - Hold mic button to record: shows dark pill "< Slide to cancel" + floating Lock pill above mic
 * - Slide / scroll UP to lock hands-free (Trash + timer + Send)
 * - Slide LEFT to cancel explicitly
 * - Quick tap (< 420ms) locks hands-free immediately so tapping mic -> tapping Send always works
 */
export function VoiceRecorderButton({
  disabled,
  onSendVoice,
  onError,
  onRecordingStateChange,
}: VoiceRecorderButtonProps) {
  const [recording, setRecording] = useState(false);
  const [locked, setLocked] = useState(false);
  const [sending, setSending] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [dragOffsetX, setDragOffsetX] = useState(0);
  const [dragOffsetY, setDragOffsetY] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);
  const cancelFlagRef = useRef(false);
  const lockedRef = useRef(false);
  const startingRef = useRef(false);
  const pointerStartRef = useRef<{ x: number; y: number; ts: number } | null>(null);
  const mimeRef = useRef<{ mimeType: string; ext: string }>({ mimeType: '', ext: 'webm' });

  useEffect(() => {
    onRecordingStateChange?.(recording || sending);
  }, [recording, sending, onRecordingStateChange]);

  useEffect(() => {
    return () => {
      onRecordingStateChange?.(false);
    };
  }, [onRecordingStateChange]);

  function stopTracks() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore stop errors
      }
    });
    streamRef.current = null;
  }

  useEffect(() => {
    return () => {
      cancelFlagRef.current = true;
      try {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // Ignore cleanup stop errors
      }
      stopTracks();
    };
  }, []);

  async function startRecording() {
    if (recording || startingRef.current || sending || disabled) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError('Voice recording is not supported on this browser or device.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      onError('Voice recording is not available on this browser.');
      return;
    }

    startingRef.current = true;
    cancelFlagRef.current = false;

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            // autoGainControl causes mic clipping/cracking on Android
            autoGainControl: false,
            channelCount: 1,
            sampleRate: 48000,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: false,
          },
        });
      }

      if (cancelFlagRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        startingRef.current = false;
        return;
      }

      streamRef.current = stream;
      chunksRef.current = [];

      const chosen = pickSupportedAudioMime();
      mimeRef.current = chosen;
      const recorder = createSafeMediaRecorder(stream, chosen.mimeType);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const shouldCancel = cancelFlagRef.current;
        const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
        const rawMime = (recorder.mimeType || mimeRef.current.mimeType || 'audio/webm').toLowerCase();
        const baseMime = rawMime.split(';')[0].trim() || 'audio/webm';
        const safeMime = baseMime === 'video/webm' ? 'audio/webm' : baseMime;
        const ext = safeMime.includes('mp4')
          ? 'm4a'
          : safeMime.includes('ogg') || safeMime.includes('opus')
          ? 'ogg'
          : safeMime.includes('aac')
          ? 'aac'
          : safeMime.includes('mpeg')
          ? 'mp3'
          : mimeRef.current.ext || 'webm';

        const recordedChunks = chunksRef.current.slice();
        chunksRef.current = [];
        stopTracks();
        recorderRef.current = null;
        startingRef.current = false;
        setRecording(false);
        setLocked(false);
        lockedRef.current = false;
        setElapsedSec(0);
        setDragOffsetX(0);
        setDragOffsetY(0);

        if (shouldCancel) return;

        const blob = new Blob(recordedChunks, { type: safeMime });
        if (blob.size === 0) {
          onError('Voice message was empty. Hold a little longer or tap mic then tap Send.');
          return;
        }

        const file = new File([blob], `voice_message_${Date.now()}.${ext}`, { type: safeMime });
        setSending(true);
        try {
          await onSendVoice(file, durationSec);
        } catch (err) {
          onError(err instanceof Error ? err.message : 'Could not send voice message.');
        } finally {
          setSending(false);
        }
      };

      recorder.onerror = () => {
        cancelFlagRef.current = true;
        stopTracks();
        recorderRef.current = null;
        startingRef.current = false;
        setRecording(false);
        setLocked(false);
        lockedRef.current = false;
        onError('Could not record audio. Please check your microphone and try again.');
      };

      startedAtRef.current = Date.now();
      setElapsedSec(0);
      setRecording(true);
      // Record as a single clean container without fragmented 250ms seams
      recorder.start();
      timerRef.current = window.setInterval(() => {
        setElapsedSec(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }, 200);
    } catch (err) {
      stopTracks();
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        onError('Microphone permission denied. Please allow microphone access to send voice messages.');
      } else if (name === 'NotFoundError') {
        onError('No microphone found on this device.');
      } else {
        onError('Could not start voice recording. Please allow microphone access and try again.');
      }
    } finally {
      startingRef.current = false;
    }
  }

  function finishRecording(cancel: boolean) {
    cancelFlagRef.current = cancel;
    pointerStartRef.current = null;
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        stopTracks();
        recorderRef.current = null;
        setRecording(false);
        setLocked(false);
        lockedRef.current = false;
      }
    } else {
      stopTracks();
      setRecording(false);
      setLocked(false);
      lockedRef.current = false;
    }
  }

  function handlePointerDown(e: React.PointerEvent<HTMLButtonElement>) {
    if (disabled || sending || recording || startingRef.current) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore pointer capture errors on Android WebView
    }
    pointerStartRef.current = { x: e.clientX, y: e.clientY, ts: Date.now() };
    lockedRef.current = false;
    setLocked(false);
    setDragOffsetX(0);
    setDragOffsetY(0);
    startRecording();
  }

  function handlePointerMove(e: React.PointerEvent<HTMLButtonElement>) {
    if (!pointerStartRef.current || lockedRef.current) return;
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    setDragOffsetX(Math.min(0, Math.max(-110, dx)));
    setDragOffsetY(Math.min(0, Math.max(-68, dy)));

    // Slide / scroll UP to lock recording hands-free (WhatsApp-style)
    if (dy <= -35) {
      lockedRef.current = true;
      setLocked(true);
      setDragOffsetX(0);
      setDragOffsetY(0);
      return;
    }
    // Slide LEFT explicitly to cancel
    if (dx <= -85) {
      finishRecording(true);
    }
  }

  function handlePointerUp() {
    if (!pointerStartRef.current) return;
    const heldMs = Date.now() - pointerStartRef.current.ts;
    pointerStartRef.current = null;
    if (lockedRef.current) return;

    // Quick tap (< 420ms) locks hands-free mode so tapping mic -> tapping Send works reliably
    if (heldMs < 420) {
      lockedRef.current = true;
      setLocked(true);
      setDragOffsetX(0);
      setDragOffsetY(0);
      return;
    }

    // If mic permission dialog was still resolving, lock instead of losing the recording
    if (startingRef.current && !recorderRef.current) {
      lockedRef.current = true;
      setLocked(true);
      return;
    }

    // Long press release sends immediately
    finishRecording(false);
  }

  if (sending) {
    return (
      <div className="flex items-center gap-2 w-full">
        <div className="flex-1 h-12 rounded-full bg-[#1F2C34] text-white px-4 flex items-center gap-2.5 shadow-lg">
          <Loader2 className="w-4 h-4 animate-spin text-[#22C55E]" />
          <span className="text-sm font-medium text-[#E2E8F0]">Sending voice message...</span>
        </div>
      </div>
    );
  }

  if (recording && locked) {
    return (
      <div className="flex items-center gap-2 w-full">
        <div className="flex-1 h-12 rounded-full bg-[#1F2C34] text-white px-3 flex items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => finishRecording(true)}
              aria-label="Cancel voice message"
              title="Cancel"
              className="w-8 h-8 rounded-full hover:bg-white/10 text-[#F87171] flex items-center justify-center shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] animate-pulse shrink-0" />
            <span className="text-sm font-medium font-mono tabular-nums text-[#E2E8F0]">
              {formatDuration(elapsedSec)}
            </span>
          </div>
          <span className="text-xs text-[#94A3B8] pr-1">Tap Send</span>
        </div>

        <button
          type="button"
          onClick={() => finishRecording(false)}
          aria-label="Send voice message"
          title="Send voice message"
          className="w-12 h-12 rounded-full bg-[#22C55E] hover:bg-[#16A34A] text-[#052E16] flex items-center justify-center shrink-0 shadow-lg"
        >
          <Send className="w-5 h-5" />
        </button>
      </div>
    );
  }

  return (
    <div className={`relative flex items-center ${recording ? 'w-full gap-2' : 'shrink-0'}`}>
      {/* WhatsApp-style Dark Pill Recording Bar: Timer + "< Slide to cancel" */}
      {recording && !locked && (
        <div className="flex-1 h-12 rounded-full bg-[#1F2C34] text-white px-4 flex items-center justify-between shadow-lg overflow-hidden">
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444] animate-pulse" />
            <span className="text-[15px] font-medium tabular-nums text-[#E2E8F0]">
              {formatDuration(elapsedSec)}
            </span>
          </div>
          <div
            className="flex items-center gap-1 text-[#94A3B8] text-sm font-medium transition-transform"
            style={{ transform: `translateX(${Math.max(-24, dragOffsetX * 0.35)}px)` }}
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Slide to cancel</span>
          </div>
          <span className="w-2" aria-hidden="true" />
        </div>
      )}

      {/* Floating Lock Pill above the Mic Button while holding */}
      {recording && !locked && (
        <div
          className="absolute bottom-16 right-1 w-11 py-2.5 rounded-full bg-[#1F2C34] text-white shadow-xl flex flex-col items-center gap-2 pointer-events-none transition-transform"
          style={{ transform: `translateY(${dragOffsetY * 0.4}px)` }}
        >
          <Lock className="w-4 h-4 text-white" />
          <ChevronUp className="w-4 h-4 text-[#CBD5E1] animate-bounce" />
        </div>
      )}

      <button
        type="button"
        disabled={disabled || sending}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          // On Android Chrome/WebView, slight touch movement fires pointercancel.
          // Lock into hands-free mode instead of deleting the user's recording!
          pointerStartRef.current = null;
          if (recording && !lockedRef.current) {
            lockedRef.current = true;
            setLocked(true);
            setDragOffsetX(0);
            setDragOffsetY(0);
          }
        }}
        onWheel={(e) => {
          if (recording && !lockedRef.current && e.deltaY < -10) {
            lockedRef.current = true;
            setLocked(true);
          }
        }}
        style={
          recording && !locked
            ? { transform: `translate(${dragOffsetX}px, ${dragOffsetY}px) scale(1.18)` }
            : undefined
        }
        aria-label="Record voice message"
        title="Tap or hold & slide up to record voice message"
        className={`rounded-full flex items-center justify-center shrink-0 touch-none select-none transition-colors ${
          recording
            ? 'w-14 h-14 bg-[#22C55E] text-[#052E16] shadow-2xl z-10'
            : 'w-11 h-11 bg-[#22C55E] hover:bg-[#16A34A] text-white'
        } disabled:opacity-50`}
      >
        <Mic className={recording ? 'w-6 h-6' : 'w-5 h-5'} />
      </button>
    </div>
  );
}
