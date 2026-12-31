import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  X,
  Music,
  Upload,
  Play,
  Square,
  Globe,
  Lock,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { fastUploadFile, isVideoFile, VIDEO_ACCEPT_ATTR } from '../lib/fastUpload';
import { PRESET_MUSIC_TRACKS, playPresetTrack } from '../lib/statusMusic';
import type { PostVisibility, StatusItem, StatusMusicType } from '../types/hash3';

interface CreateStatusModalProps {
  open: boolean;
  initialFile: File | null;
  onClose: () => void;
  onCreated: (status: StatusItem) => void;
}

export function CreateStatusModal({
  open,
  initialFile,
  onClose,
  onCreated,
}: CreateStatusModalProps) {
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [mediaType, setMediaType] = useState<'photo' | 'video'>('photo');
  const [caption, setCaption] = useState('');
  const [visibility, setVisibility] = useState<PostVisibility>('public');

  const [musicType, setMusicType] = useState<StatusMusicType>('none');
  const [presetId, setPresetId] = useState<string>(PRESET_MUSIC_TRACKS[0].id);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState('');
  const [previewingId, setPreviewingId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const stopSynthRef = useRef<(() => void) | null>(null);

  const stopAllAudio = () => {
    if (stopSynthRef.current) {
      stopSynthRef.current();
      stopSynthRef.current = null;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.currentTime = 0;
    }
    setPreviewingId(null);
  };

  useEffect(() => {
    if (!open) {
      stopAllAudio();
      return;
    }
    if (initialFile) {
      const nextUrl = URL.createObjectURL(initialFile);
      setMediaFile(initialFile);
      setPreviewUrl(nextUrl);
      setMediaType(isVideoFile(initialFile) ? 'video' : 'photo');
      setError('');
      return () => {
        URL.revokeObjectURL(nextUrl);
      };
    }
  }, [open, initialFile]);

  useEffect(() => {
    return () => {
      stopAllAudio();
    };
  }, []);

  if (!open) return null;

  function handleChangeMedia(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setMediaFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setMediaType(isVideoFile(file) ? 'video' : 'photo');
    setError('');
    e.target.value = '';
  }

  function handleAudioSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    stopAllAudio();
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioFile(file);
    setAudioPreviewUrl(URL.createObjectURL(file));
    setMusicType('upload');
    setError('');
    e.target.value = '';
  }

  function handleTogglePresetPreview(trackId: string) {
    if (previewingId === trackId) {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    setPresetId(trackId);
    setMusicType('preset');
    stopSynthRef.current = playPresetTrack(trackId);
    setPreviewingId(trackId);
  }

  function handleToggleUploadPreview() {
    if (!audioElRef.current) return;
    if (previewingId === 'upload') {
      stopAllAudio();
      return;
    }
    stopAllAudio();
    audioElRef.current.play().catch(() => {});
    setPreviewingId('upload');
  }

  function handleClose() {
    stopAllAudio();
    setCaption('');
    setVisibility('public');
    setMusicType('none');
    setAudioFile(null);
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioPreviewUrl('');
    setError('');
    onClose();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!mediaFile) {
      setError('Please choose a photo or video from your device.');
      return;
    }
    setError('');
    setSubmitting(true);
    stopAllAudio();

    try {
      // 1 & 2. Fast parallel binary upload of status photo/video (+ optional audio)
      const [uploadedMediaUrl, uploadedAudioUrl] = await Promise.all([
        fastUploadFile(mediaFile, mediaType),
        musicType === 'upload' && audioFile
          ? fastUploadFile(audioFile, 'audio')
          : Promise.resolve<string | null>(null),
      ]);

      let finalMusicUrl: string | null = null;
      let finalMusicId: string | null = null;
      let finalMusicTitle: string | null = null;

      if (musicType === 'upload' && uploadedAudioUrl && audioFile) {
        finalMusicUrl = uploadedAudioUrl;
        finalMusicTitle = audioFile.name.replace(/\.[^/.]+$/, '').slice(0, 60) || 'Custom Audio';
      } else if (musicType === 'preset') {
        const track = PRESET_MUSIC_TRACKS.find((t) => t.id === presetId);
        if (track) {
          finalMusicId = track.id;
          finalMusicTitle = track.title;
        }
      }

      // 3. Publish 24-hour status (separate from feed posts)
      const res = await apiFetch<{ status: StatusItem }>('/api/statuses', {
        method: 'POST',
        body: JSON.stringify({
          media_type: mediaType,
          media_url: uploadedMediaUrl,
          caption: caption.trim(),
          visibility,
          music_type:
            musicType === 'upload' && !finalMusicUrl ? 'none' : musicType,
          music_id: finalMusicId,
          music_title: finalMusicTitle,
          music_url: finalMusicUrl,
        }),
      });

      setCaption('');
      setVisibility('public');
      setMusicType('none');
      setAudioFile(null);
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
      setAudioPreviewUrl('');
      onCreated(res.status);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add status.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add Status"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl border border-[#E4E6EB] shadow-2xl max-h-[94vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#E4E6EB] flex items-center justify-between gap-2 shrink-0">
          <div>
            <h2 className="text-base font-bold text-[#0B1B3F]">Add to Your Status</h2>
            <p className="text-[11px] text-[#65676B]">Visible for 24 hours · Separate from feed posts</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#65676B]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
              {error}
            </div>
          )}

          {/* Media Preview */}
          <div className="relative rounded-2xl overflow-hidden bg-[#0B1B3F] aspect-[9/12] max-h-[280px] w-full flex items-center justify-center">
            {previewUrl ? (
              mediaType === 'video' ? (
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <img
                  src={previewUrl}
                  alt="Status preview"
                  className="w-full h-full object-contain bg-black"
                />
              )
            ) : (
              <div className="text-center p-6 text-white/80 space-y-2">
                <ImageIcon className="w-8 h-8 mx-auto opacity-80" />
                <p className="text-xs font-medium">Choose a photo or video from your device</p>
              </div>
            )}

            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              className="absolute top-3 right-3 px-3 py-1.5 rounded-full bg-black/65 hover:bg-black/80 text-white text-xs font-semibold flex items-center gap-1.5 backdrop-blur-sm"
            >
              <Upload className="w-3.5 h-3.5" />
              {previewUrl ? 'Change file' : 'Choose file'}
            </button>

            <input
              ref={mediaInputRef}
              type="file"
              accept={`image/*,${VIDEO_ACCEPT_ATTR}`}
              onChange={handleChangeMedia}
              className="hidden"
            />
          </div>

          {/* Optional Description */}
          <div>
            <label className="block text-xs font-semibold text-[#050505] mb-1">
              Description (Optional)
            </label>
            <textarea
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={500}
              rows={2}
              placeholder="Write a caption for your status..."
              className="w-full px-3 py-2.5 rounded-xl border border-[#CED0D4] focus:border-[#1877F2] focus:outline-none text-sm resize-none"
            />
          </div>

          {/* Add Music Section (Facebook-style) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#050505] flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-[#1877F2]" />
                Add Music (Optional)
              </span>
              {musicType !== 'none' && (
                <button
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setMusicType('none');
                  }}
                  className="text-[11px] font-semibold text-[#DC2626] hover:underline"
                >
                  Remove music
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F0F2F5]">
              {(
                [
                  { id: 'none', label: 'No Music' },
                  { id: 'preset', label: 'Hash3 Music' },
                  { id: 'upload', label: 'Your Audio' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    stopAllAudio();
                    setMusicType(tab.id);
                    if (tab.id === 'upload' && !audioFile) {
                      audioInputRef.current?.click();
                    }
                  }}
                  className={`py-2 px-2 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    musicType === tab.id
                      ? 'bg-white text-[#1877F2] shadow-sm'
                      : 'text-[#65676B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {musicType === 'preset' && (
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {PRESET_MUSIC_TRACKS.map((track) => {
                  const selected = presetId === track.id;
                  const playing = previewingId === track.id;
                  return (
                    <div
                      key={track.id}
                      onClick={() => setPresetId(track.id)}
                      className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'border-[#1877F2] bg-[#E7F3FF]/60'
                          : 'border-[#E4E6EB] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#0B1B3F] truncate">{track.title}</p>
                        <p className="text-[11px] text-[#65676B]">{track.mood} · {track.bpm} BPM</p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTogglePresetPreview(track.id);
                        }}
                        aria-label={playing ? `Stop ${track.title}` : `Preview ${track.title}`}
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                          playing
                            ? 'bg-[#1877F2] text-white'
                            : 'bg-[#F0F2F5] text-[#0B1B3F] hover:bg-[#E2E8F0]'
                        }`}
                      >
                        {playing ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {musicType === 'upload' && (
              <div className="p-3 rounded-xl border border-dashed border-[#CED0D4] bg-[#F8FAFC] space-y-2">
                {audioFile && audioPreviewUrl ? (
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleToggleUploadPreview}
                      className="w-9 h-9 rounded-full bg-[#1877F2] text-white flex items-center justify-center shrink-0"
                    >
                      {previewingId === 'upload' ? (
                        <Square className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5 fill-current" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#0B1B3F] truncate">{audioFile.name}</p>
                      <p className="text-[11px] text-[#65676B]">
                        {(audioFile.size / (1024 * 1024)).toFixed(2)} MB · Ready to attach
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        stopAllAudio();
                        setAudioFile(null);
                        if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
                        setAudioPreviewUrl('');
                      }}
                      className="p-1.5 text-[#65676B] hover:text-[#DC2626]"
                      aria-label="Remove audio"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    <audio
                      ref={audioElRef}
                      src={audioPreviewUrl}
                      loop
                      onEnded={() => setPreviewingId(null)}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    className="w-full py-2 text-xs font-semibold text-[#1877F2] flex items-center justify-center gap-1.5"
                  >
                    <Upload className="w-4 h-4" />
                    Choose audio file from device (MP3, M4A, WAV)
                  </button>
                )}
              </div>
            )}

            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              onChange={handleAudioSelect}
              className="hidden"
            />
          </div>

          {/* Visibility */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setVisibility('public')}
              className={`min-h-[40px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                visibility === 'public'
                  ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                  : 'border-[#E4E6EB] text-[#65676B]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Public Status
            </button>
            <button
              type="button"
              onClick={() => setVisibility('followers')}
              className={`min-h-[40px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                visibility === 'followers'
                  ? 'border-[#1877F2] bg-[#E7F3FF] text-[#1877F2]'
                  : 'border-[#E4E6EB] text-[#65676B]'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Followers Only
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#E4E6EB] flex items-center gap-2 shrink-0 bg-white">
          <button
            type="button"
            onClick={handleClose}
            className="flex-1 min-h-[42px] rounded-xl border border-[#CED0D4] text-sm font-semibold text-[#050505] hover:bg-[#F0F2F5]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !mediaFile}
            className="flex-[1.6] min-h-[42px] rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-sm font-semibold transition-colors"
          >
            {submitting ? 'Adding Status...' : 'Add Status'}
          </button>
        </div>
      </form>
    </div>
  );
}
