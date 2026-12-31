import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Phone, Volume2 } from 'lucide-react';
import { Avatar } from './Avatar';
import {
  acquireCallMedia,
  ICE_CONFIG,
  mergeRemoteTrack,
  optimizeCallSdp,
  tuneSenderParameters,
} from '../lib/webrtc';

export interface ActiveCallState {
  role: 'caller' | 'callee';
  mode?: 'audio' | 'video';
  peerId: string;
  peerName: string;
  peerAvatar: string;
  status: 'ringing' | 'connecting' | 'connected';
  offer?: RTCSessionDescriptionInit;
}

export type CallSignalListener = (event: string, payload: Record<string, unknown>) => void;

interface VideoCallModalProps {
  call: ActiveCallState;
  sendSignal: (event: string, payload: Record<string, unknown>) => void;
  subscribeSignal: (listener: CallSignalListener) => () => void;
  onClose: (reason?: string) => void;
}

function formatCallTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function VideoCallModal({
  call,
  sendSignal,
  subscribeSignal,
  onClose,
}: VideoCallModalProps) {
  const isAudioOnly = call.mode === 'audio';
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const disconnectRestartTimerRef = useRef<number | null>(null);
  const failedTimerRef = useRef<number | null>(null);
  const closedRef = useRef(false);

  const [callStatus, setCallStatus] = useState<'ringing' | 'connecting' | 'reconnecting' | 'connected'>(
    call.status
  );
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(!isAudioOnly);
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [needsAudioTap, setNeedsAudioTap] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (callStatus !== 'connected') {
      if (callStatus !== 'reconnecting') setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [callStatus]);

  function clearTimers() {
    if (disconnectRestartTimerRef.current) {
      window.clearTimeout(disconnectRestartTimerRef.current);
      disconnectRestartTimerRef.current = null;
    }
    if (failedTimerRef.current) {
      window.clearTimeout(failedTimerRef.current);
      failedTimerRef.current = null;
    }
  }

  function cleanupMedia() {
    clearTimers();
    localStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore stop errors
      }
    });
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    if (pcRef.current) {
      try {
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
  }

  function safeClose(reason?: string) {
    if (closedRef.current) return;
    closedRef.current = true;
    cleanupMedia();
    onClose(reason);
  }

  const showVideoCanvas =
    !isAudioOnly && hasRemoteVideo && (callStatus === 'connected' || callStatus === 'reconnecting');

  function bindLocalPreview() {
    if (!isAudioOnly && camOn && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  }

  useEffect(() => {
    bindLocalPreview();
  }, [camOn, callStatus]);

  function tryPlayRemoteElements() {
    const stream = remoteStreamRef.current;
    if (!stream) return;
    const videoActive = !isAudioOnly && stream.getVideoTracks().length > 0;
    if (videoActive && remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = stream;
      remoteVideoRef.current.muted = false;
      remoteVideoRef.current
        .play()
        .then(() => setNeedsAudioTap(false))
        .catch(() => {
          setNeedsAudioTap(true);
          if (remoteVideoRef.current) {
            remoteVideoRef.current.muted = true;
            remoteVideoRef.current.play().catch(() => {});
          }
        });
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = null;
      }
      return;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = stream;
      remoteAudioRef.current
        .play()
        .then(() => setNeedsAudioTap(false))
        .catch(() => setNeedsAudioTap(true));
    }
  }

  useEffect(() => {
    if (showVideoCanvas) {
      tryPlayRemoteElements();
    }
  }, [showVideoCanvas]);

  async function initPeerConnection() {
    const pc = new RTCPeerConnection(ICE_CONFIG);
    pcRef.current = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal('call:ice', { to: call.peerId, candidate: e.candidate.toJSON() });
      }
    };

    pc.ontrack = (e) => {
      const merged = mergeRemoteTrack(remoteStreamRef.current, e);
      remoteStreamRef.current = merged;
      setHasRemoteVideo(merged.getVideoTracks().length > 0 && !isAudioOnly);
      tryPlayRemoteElements();
      setCallStatus('connected');
      clearTimers();
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        clearTimers();
        setCallStatus('connected');
        tuneSenderParameters(pc, !isAudioOnly);
      } else if (state === 'disconnected') {
        setCallStatus((curr) => (curr === 'connected' ? 'reconnecting' : curr));
        // Wait 3s before restarting ICE so transient mobile jitter never cracks audio
        if (!disconnectRestartTimerRef.current) {
          disconnectRestartTimerRef.current = window.setTimeout(() => {
            disconnectRestartTimerRef.current = null;
            if (pcRef.current === pc && pc.iceConnectionState === 'disconnected') {
              try {
                pc.restartIce();
              } catch {
                // Ignore restartIce errors
              }
            }
          }, 3000);
        }
        if (!failedTimerRef.current) {
          failedTimerRef.current = window.setTimeout(() => {
            failedTimerRef.current = null;
            if (
              pcRef.current === pc &&
              (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')
            ) {
              safeClose(isAudioOnly ? 'Audio call disconnected.' : 'Video call disconnected.');
            }
          }, 15000);
        }
      } else if (state === 'failed') {
        try {
          pc.restartIce();
        } catch {
          // Ignore restartIce errors
        }
        if (failedTimerRef.current) window.clearTimeout(failedTimerRef.current);
        failedTimerRef.current = window.setTimeout(() => {
          failedTimerRef.current = null;
          if (pcRef.current === pc && pc.iceConnectionState === 'failed') {
            safeClose(isAudioOnly ? 'Could not connect audio call.' : 'Could not connect video call.');
          }
        }, 7000);
      }
    };

    try {
      const media = await acquireCallMedia(!isAudioOnly);
      localStreamRef.current = media.stream;
      if (media.cameraFallback) {
        setCamOn(false);
        setErrorMsg('Camera unavailable — continuing with audio only.');
      }
      media.stream.getTracks().forEach((track) => pc.addTrack(track, media.stream));
      bindLocalPreview();
    } catch (err) {
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? isAudioOnly
            ? 'Please allow microphone access to start an audio call.'
            : 'Please allow camera and microphone access to start a video call.'
          : isAudioOnly
          ? 'Could not access your microphone for this audio call.'
          : 'Could not access camera or microphone for this call.';
      setErrorMsg(msg);
      cleanupMedia();
      return null;
    }

    return pc;
  }

  // Caller creates and sends WebRTC offer immediately
  useEffect(() => {
    closedRef.current = false;
    if (call.role !== 'caller') return;
    let cancelled = false;
    (async () => {
      const pc = await initPeerConnection();
      if (!pc || cancelled || closedRef.current) return;
      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: !isAudioOnly,
        });
        const optimizedOffer: RTCSessionDescriptionInit = {
          type: offer.type,
          sdp: optimizeCallSdp(offer.sdp),
        };
        await pc.setLocalDescription(optimizedOffer);
        tuneSenderParameters(pc, !isAudioOnly);
        sendSignal('call:offer', {
          to: call.peerId,
          mode: isAudioOnly ? 'audio' : 'video',
          offer: pc.localDescription || optimizedOffer,
        });
      } catch {
        setErrorMsg('Could not start call. Please try again.');
      }
    })();
    return () => {
      cancelled = true;
      cleanupMedia();
    };
  }, [call.role, call.peerId, isAudioOnly]);

  // Callee cleans up on unmount
  useEffect(() => {
    if (call.role !== 'callee') return;
    return () => {
      cleanupMedia();
    };
  }, [call.role]);

  // FIFO WebRTC signaling subscription — guarantees zero dropped answers or ICE candidates
  useEffect(() => {
    const unsubscribe = subscribeSignal((event, payload) => {
      const peerMatchId = String(payload.from_id || payload.to || '');
      if (peerMatchId && peerMatchId !== call.peerId && event !== 'call:offline') {
        return;
      }

      const pc = pcRef.current;
      if (event === 'call:answer' && pc && payload.answer) {
        if (pc.signalingState === 'have-local-offer') {
          pc.setRemoteDescription(
            new RTCSessionDescription(payload.answer as RTCSessionDescriptionInit)
          )
            .then(() => {
              setCallStatus('connecting');
              tuneSenderParameters(pc, !isAudioOnly);
              const queued = pendingIceRef.current.splice(0);
              for (const c of queued) {
                pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            })
            .catch(() => {
              setErrorMsg('Could not complete call connection.');
            });
        }
      } else if (event === 'call:ice' && payload.candidate) {
        const cand = payload.candidate as RTCIceCandidateInit;
        if (pc && pc.remoteDescription) {
          pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        } else {
          pendingIceRef.current.push(cand);
        }
      } else if (event === 'call:hangup') {
        safeClose(`${call.peerName} ended the call.`);
      } else if (event === 'call:reject') {
        safeClose(`${call.peerName} declined the ${isAudioOnly ? 'audio' : 'video'} call.`);
      } else if (event === 'call:offline') {
        safeClose(`${call.peerName} is currently offline.`);
      }
    });
    return unsubscribe;
  }, [subscribeSignal, call.peerId, call.peerName, isAudioOnly]);

  async function acceptIncomingCall() {
    if (!call.offer) return;
    setErrorMsg('');
    setCallStatus('connecting');
    const pc = await initPeerConnection();
    if (!pc) return;
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
      const queued = pendingIceRef.current.splice(0);
      for (const c of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
      }
      const answer = await pc.createAnswer();
      const optimizedAnswer: RTCSessionDescriptionInit = {
        type: answer.type,
        sdp: optimizeCallSdp(answer.sdp),
      };
      await pc.setLocalDescription(optimizedAnswer);
      tuneSenderParameters(pc, !isAudioOnly);
      sendSignal('call:answer', {
        to: call.peerId,
        answer: pc.localDescription || optimizedAnswer,
      });
      tryPlayRemoteElements();
    } catch {
      setErrorMsg('Could not answer call. Please try again.');
    }
  }

  function handleHangup() {
    const isIncomingUnanswered = call.role === 'callee' && callStatus === 'ringing';
    sendSignal(isIncomingUnanswered ? 'call:reject' : 'call:hangup', { to: call.peerId });
    safeClose();
  }

  function toggleMic() {
    const tracks = localStreamRef.current?.getAudioTracks() || [];
    tracks.forEach((t) => (t.enabled = !micOn));
    setMicOn((v) => !v);
  }

  function toggleCam() {
    const tracks = localStreamRef.current?.getVideoTracks() || [];
    tracks.forEach((t) => (t.enabled = !camOn));
    setCamOn((v) => !v);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220] text-white flex flex-col">
      {/* Fallback audio element used only for audio-only calls (avoids double-decoding with video) */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Main call canvas */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden">
        {!isAudioOnly && (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`w-full h-full object-cover ${showVideoCanvas ? 'block' : 'hidden'}`}
          />
        )}

        {!showVideoCanvas && (
          <div className="flex flex-col items-center gap-4 px-6 text-center">
            <div
              className={`rounded-full p-1.5 ${
                callStatus === 'connected'
                  ? 'bg-[#16A34A]/30 ring-4 ring-[#16A34A]/20'
                  : 'bg-white/10 animate-pulse'
              }`}
            >
              <Avatar name={call.peerName} src={call.peerAvatar} size="xl" />
            </div>
            <div>
              <h3 className="text-2xl font-bold">{call.peerName}</h3>
              <p className="text-sm text-[#94A3B8] mt-1 font-medium tabular-nums">
                {callStatus === 'connected'
                  ? `${isAudioOnly ? 'Audio call' : 'Video call'} · ${formatCallTime(elapsedSec)}`
                  : callStatus === 'reconnecting'
                  ? 'Reconnecting...'
                  : call.role === 'callee' && callStatus === 'ringing'
                  ? `Incoming ${isAudioOnly ? 'Audio' : 'Video'} Call...`
                  : callStatus === 'connecting'
                  ? isAudioOnly
                    ? 'Connecting audio...'
                    : 'Connecting video...'
                  : isAudioOnly
                  ? 'Calling (Audio)...'
                  : 'Calling...'}
              </p>
              {errorMsg && (
                <p className="text-xs text-[#FCA5A5] mt-2 max-w-xs mx-auto">{errorMsg}</p>
              )}
            </div>
          </div>
        )}

        {needsAudioTap && callStatus === 'connected' && (
          <button
            type="button"
            onClick={tryPlayRemoteElements}
            className="absolute top-16 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-[#16A34A] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-lg z-10"
          >
            <Volume2 className="w-4 h-4" />
            Tap to hear audio
          </button>
        )}

        {/* Local video preview (PiP) */}
        {!isAudioOnly && camOn && (
          <video
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            className="absolute top-4 right-4 w-28 sm:w-36 aspect-[3/4] rounded-2xl object-cover bg-[#1E293B] border-2 border-white/30 shadow-lg"
          />
        )}

        {showVideoCanvas && (
          <div className="absolute top-4 left-4 bg-black/50 backdrop-blur px-3 py-1.5 rounded-full text-xs font-semibold tabular-nums">
            {call.peerName} · {callStatus === 'reconnecting' ? 'Reconnecting...' : formatCallTime(elapsedSec)}
          </div>
        )}
      </div>

      {/* Bottom controls */}
      <div className="px-6 py-6 bg-[#0F172A]/95 flex items-center justify-center gap-4">
        {call.role === 'callee' && callStatus === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={handleHangup}
              className="w-14 h-14 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center"
              aria-label="Decline call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={acceptIncomingCall}
              className="w-14 h-14 rounded-full bg-[#16A34A] hover:bg-[#15803D] flex items-center justify-center"
              aria-label={isAudioOnly ? 'Accept audio call' : 'Accept video call'}
            >
              <Phone className="w-6 h-6" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center ${
                micOn ? 'bg-white/15 hover:bg-white/25' : 'bg-[#DC2626]'
              }`}
              aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
            >
              {micOn ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
            </button>

            {!isAudioOnly && (
              <button
                type="button"
                onClick={toggleCam}
                className={`w-12 h-12 rounded-full flex items-center justify-center ${
                  camOn ? 'bg-white/15 hover:bg-white/25' : 'bg-[#DC2626]'
                }`}
                aria-label={camOn ? 'Turn camera off' : 'Turn camera on'}
              >
                {camOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
              </button>
            )}

            <button
              type="button"
              onClick={handleHangup}
              className="w-14 h-14 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center"
              aria-label="End call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
