/**
 * Shared WebRTC configuration and media helpers for Hash3 Media 1-on-1 and Group Calls.
 * Tuned for fast connection, zero audio cracking, and crisp voice quality on mobile/WebView.
 */
function buildIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  const turnUrl = ((import.meta.env.VITE_TURN_URL as string | undefined) || '').trim();
  const turnUsername = ((import.meta.env.VITE_TURN_USERNAME as string | undefined) || '').trim();
  const turnCredential = ((import.meta.env.VITE_TURN_CREDENTIAL as string | undefined) || '').trim();

  if (turnUrl) {
    servers.push({
      urls: turnUrl.split(',').map((u) => u.trim()).filter(Boolean),
      ...(turnUsername ? { username: turnUsername } : {}),
      ...(turnCredential ? { credential: turnCredential } : {}),
    });
  }

  return servers;
}

export const ICE_CONFIG: RTCConfiguration = {
  iceServers: buildIceServers(),
  iceCandidatePoolSize: 6,
};

export interface AcquiredMedia {
  stream: MediaStream;
  hasVideo: boolean;
  cameraFallback: boolean;
}

const CLEAN_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  // autoGainControl causes mic clipping/cracking on many Android devices
  autoGainControl: false,
  channelCount: 1,
  sampleRate: 48000,
};

const BASIC_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: false,
};

const FAST_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: 'user',
  width: { ideal: 480, max: 640 },
  height: { ideal: 360, max: 480 },
  frameRate: { ideal: 24, max: 30 },
};

async function getAudioOnlyStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: CLEAN_AUDIO_CONSTRAINTS,
      video: false,
    });
  } catch {
    return await navigator.mediaDevices.getUserMedia({
      audio: BASIC_AUDIO_CONSTRAINTS,
      video: false,
    });
  }
}

/**
 * Requests microphone (and camera for video calls).
 * Fast mobile-tuned constraints prevent audio clipping/cracking and slow camera startup.
 */
export async function acquireCallMedia(wantVideo: boolean): Promise<AcquiredMedia> {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Calls are not supported on this browser or device.');
  }

  if (wantVideo) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: CLEAN_AUDIO_CONSTRAINTS,
        video: FAST_VIDEO_CONSTRAINTS,
      });
      return { stream, hasVideo: stream.getVideoTracks().length > 0, cameraFallback: false };
    } catch {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: BASIC_AUDIO_CONSTRAINTS,
          video: { facingMode: 'user' },
        });
        return { stream, hasVideo: stream.getVideoTracks().length > 0, cameraFallback: false };
      } catch {
        // Fall back to audio-only if camera permission is blocked or busy
        const audioOnlyStream = await getAudioOnlyStream();
        return { stream: audioOnlyStream, hasVideo: false, cameraFallback: true };
      }
    }
  }

  const stream = await getAudioOnlyStream();
  return { stream, hasVideo: false, cameraFallback: false };
}

/**
 * Optimizes SDP to enable Opus FEC (forward error correction), DTX, mono voice,
 * and clean bitrate so calls connect rapidly and sound clear without crackling.
 */
export function optimizeCallSdp(sdp: string | undefined): string | undefined {
  if (!sdp) return sdp;
  try {
    const lines = sdp.split(/\r\n/);
    let opusPayload: string | null = null;
    for (const line of lines) {
      const match = /^a=rtpmap:(\d+)\s+opus\/48000\/2/i.exec(line);
      if (match) {
        opusPayload = match[1];
        break;
      }
    }
    if (!opusPayload) return sdp;

    const fmtpPrefix = `a=fmtp:${opusPayload} `;
    let foundFmtp = false;
    const tuned = lines.map((line) => {
      if (!line.startsWith(fmtpPrefix)) return line;
      foundFmtp = true;
      const params = new Map<string, string>();
      line
        .slice(fmtpPrefix.length)
        .split(';')
        .map((p) => p.trim())
        .filter(Boolean)
        .forEach((pair) => {
          const [k, v] = pair.split('=');
          if (k) params.set(k.trim(), (v || '').trim());
        });
      params.set('useinbandfec', '1');
      params.set('usedtx', '1');
      params.set('stereo', '0');
      params.set('sprop-stereo', '0');
      params.set('maxaveragebitrate', '48000');
      params.set('ptime', '20');
      const serialized = Array.from(params.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join(';');
      return `${fmtpPrefix}${serialized}`;
    });

    if (!foundFmtp) {
      const idx = tuned.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
      if (idx >= 0) {
        tuned.splice(
          idx + 1,
          0,
          `${fmtpPrefix}minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;maxaveragebitrate=48000;ptime=20`
        );
      }
    }
    return tuned.join('\r\n');
  } catch {
    return sdp;
  }
}

/**
 * Caps sender bitrates to keep mobile video calls smooth and prevent audio packet starvation.
 */
export function tuneSenderParameters(pc: RTCPeerConnection, isVideo: boolean) {
  try {
    for (const sender of pc.getSenders()) {
      if (!sender.track) continue;
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (sender.track.kind === 'audio') {
        params.encodings[0].maxBitrate = 48_000;
      } else if (sender.track.kind === 'video' && isVideo) {
        params.encodings[0].maxBitrate = 650_000;
        params.encodings[0].maxFramerate = 24;
      }
      sender.setParameters(params).catch(() => {});
    }
  } catch {
    // Ignore on browsers that do not support setParameters tuning
  }
}

/**
 * Merges incoming WebRTC audio/video tracks into a single MediaStream per peer,
 * safely handling browsers where RTCTrackEvent.streams is empty.
 */
export function mergeRemoteTrack(
  existing: MediaStream | null | undefined,
  event: RTCTrackEvent
): MediaStream {
  if (event.streams && event.streams[0]) {
    const incoming = event.streams[0];
    if (!existing) return incoming;
    if (existing.id === incoming.id) return existing;
    incoming.getTracks().forEach((track) => {
      if (!existing.getTracks().some((t) => t.id === track.id)) {
        existing.addTrack(track);
      }
    });
    return existing;
  }

  const next = existing ? existing : new MediaStream();
  if (!next.getTracks().some((t) => t.id === event.track.id)) {
    next.addTrack(event.track);
  }
  return next;
}
