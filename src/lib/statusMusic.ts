export interface PresetMusicTrack {
  id: string;
  title: string;
  mood: string;
  bpm: number;
  chords: number[][];
  melody: number[];
  waveform: OscillatorType;
}

export const PRESET_MUSIC_TRACKS: PresetMusicTrack[] = [
  {
    id: 'chill_sunset',
    title: 'Golden Sunset',
    mood: 'Warm Chill',
    bpm: 84,
    chords: [
      [261.63, 329.63, 392.0, 493.88], // Cmaj7
      [220.0, 261.63, 329.63, 392.0],  // Am7
      [174.61, 220.0, 261.63, 329.63], // Fmaj7
      [196.0, 246.94, 293.66, 392.0],  // G
    ],
    melody: [523.25, 493.88, 392.0, 440.0, 392.0, 329.63, 349.23, 392.0],
    waveform: 'sine',
  },
  {
    id: 'afrobeat_bounce',
    title: 'Lagos Bounce',
    mood: 'Upbeat Groove',
    bpm: 108,
    chords: [
      [293.66, 349.23, 440.0], // Dm
      [261.63, 329.63, 392.0], // C
      [233.08, 293.66, 349.23], // Bb
      [220.0, 261.63, 329.63], // Am
    ],
    melody: [587.33, 523.25, 440.0, 523.25, 587.33, 659.25, 587.33, 440.0],
    waveform: 'triangle',
  },
  {
    id: 'lofi_study',
    title: 'Late Night Lo-Fi',
    mood: 'Calm Beats',
    bpm: 74,
    chords: [
      [246.94, 293.66, 369.99, 440.0], // Bm7
      [196.0, 246.94, 293.66, 369.99], // Gmaj7
      [220.0, 261.63, 329.63, 392.0],  // Am7
      [164.81, 196.0, 246.94, 293.66], // Em7
    ],
    melody: [440.0, 392.0, 329.63, 293.66, 329.63, 392.0, 369.99, 293.66],
    waveform: 'sine',
  },
  {
    id: 'happy_vibes',
    title: 'Bright Day',
    mood: 'Happy Pop',
    bpm: 116,
    chords: [
      [261.63, 329.63, 392.0], // C
      [196.0, 246.94, 293.66], // G
      [220.0, 261.63, 329.63], // Am
      [174.61, 220.0, 261.63], // F
    ],
    melody: [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 523.25, 440.0],
    waveform: 'triangle',
  },
  {
    id: 'cinema_horizon',
    title: 'Sky Horizon',
    mood: 'Cinematic',
    bpm: 68,
    chords: [
      [196.0, 246.94, 293.66, 392.0],  // G
      [164.81, 196.0, 246.94, 329.63], // Em
      [130.81, 164.81, 196.0, 261.63], // C
      [146.83, 185.0, 220.0, 293.66],  // D
    ],
    melody: [392.0, 493.88, 587.33, 493.88, 523.25, 493.88, 440.0, 392.0],
    waveform: 'sine',
  },
];

export function getPresetMusicById(id: string | null | undefined): PresetMusicTrack | undefined {
  if (!id) return undefined;
  return PRESET_MUSIC_TRACKS.find((t) => t.id === id);
}

/**
 * Starts looping a gentle synthesized Web Audio mood track with zero external URLs.
 * Returns a stop() function that cleanly releases the oscillator/timer resources.
 */
export function playPresetTrack(trackId: string, volume = 0.22): () => void {
  const track = getPresetMusicById(trackId);
  if (!track || typeof window === 'undefined') return () => {};

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => {};

  let ctx: AudioContext | null = null;
  let timer: number | null = null;
  let stopped = false;

  try {
    ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);

    const beatSec = 60 / track.bpm;
    const stepMs = Math.round(beatSec * 1000);
    let step = 0;

    const triggerStep = () => {
      if (stopped || !ctx) return;
      const now = ctx.currentTime;

      // Chord pad on every 4 beats
      if (step % 4 === 0) {
        const chordIdx = Math.floor(step / 4) % track.chords.length;
        const chord = track.chords[chordIdx];
        const chordDur = beatSec * 3.85;

        for (const freq of chord) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now);
          g.gain.setValueAtTime(0.0001, now);
          g.gain.exponentialRampToValueAtTime(0.08, now + 0.14);
          g.gain.exponentialRampToValueAtTime(0.0001, now + chordDur);
          osc.connect(g);
          g.connect(master);
          osc.start(now);
          osc.stop(now + chordDur + 0.05);
        }

        // Soft bass pulse
        const bass = ctx.createOscillator();
        const bassGain = ctx.createGain();
        bass.type = 'triangle';
        bass.frequency.setValueAtTime(chord[0] / 2, now);
        bassGain.gain.setValueAtTime(0.0001, now);
        bassGain.gain.exponentialRampToValueAtTime(0.18, now + 0.04);
        bassGain.gain.exponentialRampToValueAtTime(0.0001, now + beatSec * 1.4);
        bass.connect(bassGain);
        bassGain.connect(master);
        bass.start(now);
        bass.stop(now + beatSec * 1.5);
      }

      // Gentle melodic pluck
      const melFreq = track.melody[step % track.melody.length];
      const melOsc = ctx.createOscillator();
      const melGain = ctx.createGain();
      melOsc.type = track.waveform;
      melOsc.frequency.setValueAtTime(melFreq, now);
      melGain.gain.setValueAtTime(0.0001, now);
      melGain.gain.exponentialRampToValueAtTime(0.12, now + 0.03);
      melGain.gain.exponentialRampToValueAtTime(0.0001, now + beatSec * 0.85);
      melOsc.connect(melGain);
      melGain.connect(master);
      melOsc.start(now);
      melOsc.stop(now + beatSec * 0.9);

      step += 1;
    };

    triggerStep();
    timer = window.setInterval(triggerStep, stepMs);
  } catch {
    return () => {};
  }

  return () => {
    stopped = true;
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  };
}
