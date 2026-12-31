import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Video, VideoOff, PhoneOff, Users, Volume2 } from 'lucide-react';
import { Avatar } from './Avatar';
import {
  acquireCallMedia,
  ICE_CONFIG,
  mergeRemoteTrack,
  optimizeCallSdp,
  tuneSenderParameters,
} from '../lib/webrtc';
import type { Profile } from '../types/hash3';
import type { CallSignalListener } from './VideoCallModal';

export interface ActiveGroupCallState {
  groupId: string;
  groupName: string;
  mode: 'audio' | 'video';
}

interface RemotePeerTile {
  userId: string;
  fullName: string;
  avatarUrl: string;
  stream: MediaStream | null;
  hasVideo: boolean;
  connectionState: string;
}

interface GroupCallModalProps {
  call: ActiveGroupCallState;
  currentUser: Profile;
  sendSignal: (event: string, payload: Record<string, unknown>) => void;
  subscribeSignal: (listener: CallSignalListener) => () => void;
  onClose: (reason?: string) => void;
}

function formatCallTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Plays remote audio+video from a single <video> element when video is active
 * (eliminating A/V drift & double-playback cracking), or <audio> when audio-only.
 */
function RemoteStreamPlayer({
  stream,
  isVideo,
  hasVideo,
  onAudioBlocked,
}: {
  stream: MediaStream | null;
  isVideo: boolean;
  hasVideo: boolean;
  onAudioBlocked: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const renderVideo = isVideo && hasVideo;

  useEffect(() => {
    if (!stream) return;
    if (renderVideo && videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.muted = false;
      videoRef.current.play().catch(() => {
        onAudioBlocked();
        if (videoRef.current) {
          videoRef.current.muted = true;
          videoRef.current.play().catch(() => {});
        }
      });
    } else if (audioRef.current) {
      audioRef.current.srcObject = stream;
      audioRef.current.play().catch(() => onAudioBlocked());
    }
  }, [stream, renderVideo, onAudioBlocked]);

  if (renderVideo) {
    return (
      <video
        ref={videoRef}
        data-group-remote-media="true"
        autoPlay
        playsInline
        className="w-full h-full object-cover"
      />
    );
  }

  return <audio ref={audioRef} data-group-remote-media="true" autoPlay playsInline className="hidden" />;
}

export function GroupCallModal({
  call,
  currentUser,
  sendSignal,
  subscribeSignal,
  onClose,
}: GroupCallModalProps) {
  const isVideo = call.mode === 'video';
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const remoteStreamsRef = useRef<Map<string, MediaStream>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const disconnectTimersRef = useRef<Map<string, number>>(new Map());
  const failedTimersRef = useRef<Map<string, number>>(new Map());
  const joinedRef = useRef(false);
  const readyPromiseRef = useRef<Promise<MediaStream | null> | null>(null);

  const [remotePeers, setRemotePeers] = useState<RemotePeerTile[]>([]);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(isVideo);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [audioNotice, setAudioNotice] = useState(false);

  useEffect(() => {
    const t = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (isVideo && camOn && localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  }, [isVideo, camOn, remotePeers.length]);

  function ensurePeerTile(
    userId: string,
    fullName: string,
    avatarUrl: string,
    stream?: MediaStream | null,
    connectionState?: string
  ) {
    setRemotePeers((prev) => {
      const idx = prev.findIndex((p) => p.userId === userId);
      const nextStream = stream !== undefined ? stream : idx >= 0 ? prev[idx].stream : null;
      const hasVideo = Boolean(nextStream && nextStream.getVideoTracks().length > 0);
      if (idx === -1) {
        return [
          ...prev,
          {
            userId,
            fullName: fullName || 'Member',
            avatarUrl: avatarUrl || '',
            stream: nextStream,
            hasVideo,
            connectionState: connectionState || 'connecting',
          },
        ];
      }
      const next = [...prev];
      next[idx] = {
        ...next[idx],
        fullName: fullName || next[idx].fullName,
        avatarUrl: avatarUrl || next[idx].avatarUrl,
        stream: nextStream,
        hasVideo,
        connectionState: connectionState || next[idx].connectionState,
      };
      return next;
    });
  }

  function clearPeerTimers(userId: string) {
    const dt = disconnectTimersRef.current.get(userId);
    if (dt) {
      window.clearTimeout(dt);
      disconnectTimersRef.current.delete(userId);
    }
    const ft = failedTimersRef.current.get(userId);
    if (ft) {
      window.clearTimeout(ft);
      failedTimersRef.current.delete(userId);
    }
  }

  function closePeer(userId: string) {
    clearPeerTimers(userId);
    const pc = peersRef.current.get(userId);
    if (pc) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
      peersRef.current.delete(userId);
    }
    remoteStreamsRef.current.delete(userId);
    pendingIceRef.current.delete(userId);
    setRemotePeers((prev) => prev.filter((p) => p.userId !== userId));
  }

  function cleanupAll() {
    for (const timer of disconnectTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    disconnectTimersRef.current.clear();
    for (const timer of failedTimersRef.current.values()) {
      window.clearTimeout(timer);
    }
    failedTimersRef.current.clear();
    localStreamRef.current?.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore stop errors
      }
    });
    localStreamRef.current = null;
    for (const pc of peersRef.current.values()) {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    }
    peersRef.current.clear();
    remoteStreamsRef.current.clear();
    pendingIceRef.current.clear();
  }

  function createPeerConnection(
    peerId: string,
    peerName: string,
    peerAvatar: string
  ): RTCPeerConnection {
    const existing = peersRef.current.get(peerId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_CONFIG);
    peersRef.current.set(peerId, pc);

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        sendSignal('group_call:ice', {
          group_id: call.groupId,
          to: peerId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const merged = mergeRemoteTrack(remoteStreamsRef.current.get(peerId), e);
      remoteStreamsRef.current.set(peerId, merged);
      ensurePeerTile(peerId, peerName, peerAvatar, merged, 'connected');
      clearPeerTimers(peerId);
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        clearPeerTimers(peerId);
        ensurePeerTile(peerId, peerName, peerAvatar, undefined, 'connected');
        tuneSenderParameters(pc, isVideo);
      } else if (state === 'disconnected') {
        ensurePeerTile(peerId, peerName, peerAvatar, undefined, 'reconnecting');
        // Delay ICE restart by 3s so transient mobile jitter does not crack audio
        if (!disconnectTimersRef.current.has(peerId)) {
          const dt = window.setTimeout(() => {
            disconnectTimersRef.current.delete(peerId);
            if (peersRef.current.get(peerId) === pc && pc.iceConnectionState === 'disconnected') {
              try {
                pc.restartIce();
              } catch {
                // Ignore restartIce errors
              }
            }
          }, 3000);
          disconnectTimersRef.current.set(peerId, dt);
        }
        if (!failedTimersRef.current.has(peerId)) {
          const ft = window.setTimeout(() => {
            failedTimersRef.current.delete(peerId);
            if (
              peersRef.current.get(peerId) === pc &&
              (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')
            ) {
              closePeer(peerId);
            }
          }, 15000);
          failedTimersRef.current.set(peerId, ft);
        }
      } else if (state === 'failed') {
        try {
          pc.restartIce();
        } catch {
          // Ignore restartIce errors
        }
        const existingFt = failedTimersRef.current.get(peerId);
        if (existingFt) window.clearTimeout(existingFt);
        const ft = window.setTimeout(() => {
          failedTimersRef.current.delete(peerId);
          if (peersRef.current.get(peerId) === pc && pc.iceConnectionState === 'failed') {
            closePeer(peerId);
          }
        }, 7000);
        failedTimersRef.current.set(peerId, ft);
      }
    };

    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    }

    ensurePeerTile(peerId, peerName, peerAvatar, null, 'connecting');
    return pc;
  }

  // Acquire mic (and camera if video call) and join the group call room immediately
  useEffect(() => {
    let cancelled = false;
    joinedRef.current = false;

    const p = (async () => {
      try {
        const media = await acquireCallMedia(isVideo);
        if (cancelled) {
          media.stream.getTracks().forEach((t) => t.stop());
          return null;
        }
        localStreamRef.current = media.stream;
        if (isVideo && media.hasVideo && localVideoRef.current) {
          localVideoRef.current.srcObject = media.stream;
          localVideoRef.current.play().catch(() => {});
        }
        if (media.cameraFallback) {
          setCamOn(false);
          setErrorMsg('Camera unavailable — joined group call with audio only.');
        }
        joinedRef.current = true;
        sendSignal('group_call:join', {
          group_id: call.groupId,
          mode: call.mode,
        });
        return media.stream;
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error && err.name === 'NotAllowedError'
              ? isVideo
                ? 'Please allow camera and microphone access to join this group video call.'
                : 'Please allow microphone access to join this group audio call.'
              : isVideo
              ? 'Could not access your camera or microphone.'
              : 'Could not access your microphone.'
          );
        }
        return null;
      }
    })();

    readyPromiseRef.current = p;

    return () => {
      cancelled = true;
      if (joinedRef.current) {
        joinedRef.current = false;
        sendSignal('group_call:leave', { group_id: call.groupId });
      }
      cleanupAll();
    };
  }, [call.groupId, call.mode, isVideo]);

  // FIFO WebRTC mesh signaling subscription — zero dropped offers/answers/ICE candidates
  useEffect(() => {
    const unsubscribe = subscribeSignal((event, payload) => {
      if (String(payload.group_id || '') !== call.groupId) return;

      (async () => {
        if (
          (event === 'group_call:participants' || event === 'group_call:offer') &&
          !localStreamRef.current &&
          readyPromiseRef.current
        ) {
          await readyPromiseRef.current;
        }

        if (event === 'group_call:participants') {
          const list = Array.isArray(payload.participants)
            ? (payload.participants as Array<{ user_id: string; full_name: string; avatar_url: string }>)
            : [];
          for (const peer of list) {
            if (!peer.user_id || peer.user_id === currentUser.id) continue;
            try {
              const pc = createPeerConnection(peer.user_id, peer.full_name, peer.avatar_url || '');
              if (pc.signalingState !== 'stable') continue;
              const offer = await pc.createOffer({
                offerToReceiveAudio: true,
                offerToReceiveVideo: isVideo,
              });
              const optimizedOffer: RTCSessionDescriptionInit = {
                type: offer.type,
                sdp: optimizeCallSdp(offer.sdp),
              };
              await pc.setLocalDescription(optimizedOffer);
              tuneSenderParameters(pc, isVideo);
              sendSignal('group_call:offer', {
                group_id: call.groupId,
                to: peer.user_id,
                offer: pc.localDescription || optimizedOffer,
              });
            } catch {
              // Skip failed offer and let peer retry
            }
          }
        } else if (event === 'group_call:offer' && payload.offer) {
          const fromId = String(payload.from_id || '');
          if (!fromId || fromId === currentUser.id) return;
          const pc = createPeerConnection(
            fromId,
            String(payload.from_name || 'Member'),
            String(payload.from_avatar || '')
          );
          const isPolite = currentUser.id < fromId;
          if (pc.signalingState !== 'stable' && !isPolite) {
            return;
          }
          try {
            if (pc.signalingState === 'have-local-offer' && isPolite) {
              await pc.setLocalDescription({ type: 'rollback' });
            }
            await pc.setRemoteDescription(
              new RTCSessionDescription(payload.offer as RTCSessionDescriptionInit)
            );
            const queued = pendingIceRef.current.get(fromId) || [];
            pendingIceRef.current.delete(fromId);
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            }
            const answer = await pc.createAnswer();
            const optimizedAnswer: RTCSessionDescriptionInit = {
              type: answer.type,
              sdp: optimizeCallSdp(answer.sdp),
            };
            await pc.setLocalDescription(optimizedAnswer);
            tuneSenderParameters(pc, isVideo);
            sendSignal('group_call:answer', {
              group_id: call.groupId,
              to: fromId,
              answer: pc.localDescription || optimizedAnswer,
            });
          } catch {
            // Ignore transient offer collision error
          }
        } else if (event === 'group_call:answer' && payload.answer) {
          const fromId = String(payload.from_id || '');
          const pc = peersRef.current.get(fromId);
          if (!pc || pc.signalingState !== 'have-local-offer') return;
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription(payload.answer as RTCSessionDescriptionInit)
            );
            tuneSenderParameters(pc, isVideo);
            const queued = pendingIceRef.current.get(fromId) || [];
            pendingIceRef.current.delete(fromId);
            for (const c of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            }
          } catch {
            // Ignore invalid answer state
          }
        } else if (event === 'group_call:ice' && payload.candidate) {
          const fromId = String(payload.from_id || '');
          const cand = payload.candidate as RTCIceCandidateInit;
          const pc = peersRef.current.get(fromId);
          if (pc && pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            const list = pendingIceRef.current.get(fromId) || [];
            list.push(cand);
            pendingIceRef.current.set(fromId, list);
          }
        } else if (event === 'group_call:peer_left') {
          const leftId = String(payload.user_id || '');
          if (leftId) closePeer(leftId);
        }
      })();
    });
    return unsubscribe;
  }, [subscribeSignal, call.groupId, currentUser.id, isVideo]);

  function toggleMic() {
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !micOn));
    setMicOn((v) => !v);
  }

  function toggleCam() {
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !camOn));
    setCamOn((v) => !v);
  }

  function unlockAudioPlayback() {
    setAudioNotice(false);
    document.querySelectorAll<HTMLMediaElement>('[data-group-remote-media="true"]').forEach((el) => {
      if (el.srcObject) {
        el.muted = false;
        el.play().catch(() => {});
      }
    });
  }

  const totalCount = remotePeers.length + 1;
  const fatalMediaError = errorMsg && !localStreamRef.current;

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1220] text-white flex flex-col">
      {/* Header */}
      <div className="px-4 py-3.5 bg-[#0F172A] border-b border-white/10 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold truncate">{call.groupName}</h3>
          <p className="text-xs text-[#94A3B8] flex items-center gap-1.5 tabular-nums">
            <Users className="w-3.5 h-3.5" />
            {totalCount} in {isVideo ? 'video' : 'audio'} call · {formatCallTime(elapsedSec)}
          </p>
        </div>
        {audioNotice && (
          <button
            type="button"
            onClick={unlockAudioPlayback}
            className="px-3 py-1.5 rounded-full bg-[#16A34A] text-white text-xs font-bold inline-flex items-center gap-1 shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5" />
            Enable Audio
          </button>
        )}
      </div>

      {errorMsg && !fatalMediaError && (
        <div className="px-4 py-2 bg-[#7C2D12]/60 text-[#FED7AA] text-xs font-medium text-center">
          {errorMsg}
        </div>
      )}

      {/* Participant Grid */}
      <div className="flex-1 overflow-y-auto p-4">
        {fatalMediaError ? (
          <div className="h-full flex items-center justify-center text-center px-6">
            <p className="text-sm text-[#FCA5A5] font-medium max-w-sm">{errorMsg}</p>
          </div>
        ) : (
          <div className="h-full flex flex-col justify-center gap-4">
            <div
              className={`grid gap-3 content-center ${
                totalCount === 1
                  ? 'grid-cols-1 max-w-sm mx-auto w-full'
                  : totalCount === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {/* Local Tile */}
              <div className="relative rounded-2xl overflow-hidden bg-[#1E293B] border border-white/15 aspect-video flex flex-col items-center justify-center">
                {isVideo ? (
                  <video
                    ref={localVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${camOn ? 'block' : 'hidden'}`}
                  />
                ) : null}
                {(!isVideo || !camOn) && (
                  <div className="flex flex-col items-center gap-2">
                    <Avatar name={currentUser.full_name} src={currentUser.avatar_url} size="lg" />
                    <span className="text-xs font-semibold text-white/90">You</span>
                  </div>
                )}
                <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-full bg-black/55 text-[11px] font-semibold">
                  You {!micOn ? '(Muted)' : ''}
                </div>
              </div>

              {/* Remote Member Tiles */}
              {remotePeers.map((peer) => (
                <div
                  key={peer.userId}
                  className="relative rounded-2xl overflow-hidden bg-[#1E293B] border border-white/15 aspect-video flex flex-col items-center justify-center"
                >
                  <RemoteStreamPlayer
                    stream={peer.stream}
                    isVideo={isVideo}
                    hasVideo={peer.hasVideo}
                    onAudioBlocked={() => setAudioNotice(true)}
                  />
                  {(!isVideo || !peer.hasVideo) && (
                    <div className="flex flex-col items-center gap-2">
                      <div className="rounded-full p-1 bg-[#16A34A]/25 ring-2 ring-[#16A34A]/40">
                        <Avatar name={peer.fullName} src={peer.avatarUrl} size="lg" />
                      </div>
                      <span className="text-xs font-semibold text-white/90">{peer.fullName}</span>
                    </div>
                  )}
                  <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-full bg-black/55 text-[11px] font-semibold">
                    {peer.fullName}
                    {peer.connectionState === 'reconnecting'
                      ? ' · Reconnecting...'
                      : peer.connectionState === 'connecting'
                      ? ' · Connecting...'
                      : ''}
                  </div>
                </div>
              ))}
            </div>

            {remotePeers.length === 0 && (
              <p className="text-center text-xs text-[#94A3B8]">
                Ringing group members — waiting for friends to join...
              </p>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div className="px-6 py-5 bg-[#0F172A]/95 border-t border-white/10 flex items-center justify-center gap-4">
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

        {isVideo && (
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
          onClick={() => onClose('Left group call.')}
          className="w-14 h-14 rounded-full bg-[#DC2626] hover:bg-[#B91C1C] flex items-center justify-center"
          aria-label="Leave group call"
        >
          <PhoneOff className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
}
