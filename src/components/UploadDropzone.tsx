import React, { useCallback, useRef, useState } from 'react';
import { Upload, FileAudio, AlertCircle, Loader2, Music2, Sliders, FileText, Link2 } from 'lucide-react';
import type { TranscriptionProject } from '../types/midi';
import { DEMO_CLIP_PRESETS, synthesizeDemoWavFile } from '../utils/demoAudioGenerator';
import { detectAudioBpm, formatDurationShort } from '../utils/musicTheory';
import { ConverterPreview } from './ConverterPreview';

const ACCEPTED_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.aiff', '.aif', '.m4a', '.aac'];
const MAX_BYTES = 40 * 1024 * 1024; // 40 MB
const MAX_DURATION_SEC = 240; // 4 minutes

interface UploadDropzoneProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  isProcessing: boolean;
  progressStage: string;
  selectedFileMeta: { name: string; sizeBytes: number; durationSeconds: number } | null;
  errorMessage: string | null;
  onFileAccepted: (
    file: File,
    decodedBuffer: AudioBuffer | null,
    durationSeconds: number,
    detectedAudioBpm?: number | null
  ) => void;
  onValidationError: (msg: string) => void;
  canRetry?: boolean;
  onRetry?: () => void;
  onOpenPreviewStudio: (project: TranscriptionProject, audioBuffer: AudioBuffer | null) => void;
  localDrivePanel?: React.ReactNode;
  googleWorkspacePanel?: React.ReactNode;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export async function probeAudioFile(file: File): Promise<{ buffer: AudioBuffer | null; duration: number }> {
  const arrayBuf = await file.arrayBuffer();
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const duration = decoded.duration;
      await ctx.close();
      return { buffer: decoded, duration };
    } catch {
      await ctx.close();
    }
  } catch {
    // Fallback to <audio> element metadata probe
  }

  const fallbackDuration = await new Promise<number>((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      const d = Number.isFinite(audio.duration) ? audio.duration : 0;
      URL.revokeObjectURL(url);
      resolve(d);
    };
    audio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(0);
    };
    audio.src = url;
  });

  return { buffer: null, duration: fallbackDuration };
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  fileInputRef,
  isProcessing,
  progressStage,
  selectedFileMeta,
  errorMessage,
  onFileAccepted,
  onValidationError,
  canRetry = false,
  onRetry,
  onOpenPreviewStudio,
  localDrivePanel,
  googleWorkspacePanel,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [probingFile, setProbingFile] = useState(false);
  const [importingLink, setImportingLink] = useState(false);
  const [audioUrlInput, setAudioUrlInput] = useState('');
  const [generatingDemoId, setGeneratingDemoId] = useState<string | null>(null);
  const dragDepth = useRef(0);

  const handleFile = useCallback(
    async (file: File) => {
      if (isProcessing || probingFile) return;

      const lowerName = file.name.toLowerCase();
      const hasValidExt = ACCEPTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
      const isAudioMime = file.type.startsWith('audio/');
      if (!hasValidExt && !isAudioMime) {
        onValidationError('Unsupported file format. Please choose an MP3, WAV, OGG, AIFF, M4A, or AAC audio file.');
        return;
      }

      if (file.size > MAX_BYTES) {
        onValidationError(
          `File size (${formatBytes(file.size)}) exceeds the 40 MB limit. Please upload a file up to 40 MB.`
        );
        return;
      }

      setProbingFile(true);
      try {
        const { buffer, duration } = await probeAudioFile(file);
        if (duration > MAX_DURATION_SEC + 0.5) {
          onValidationError(
            `Audio length (${formatDurationShort(duration)}) exceeds the 4 minute (240 seconds) limit.`
          );
          return;
        }
        const detectedBpm = buffer ? detectAudioBpm(buffer) : null;
        onFileAccepted(file, buffer, duration, detectedBpm);
      } catch {
        onValidationError('Could not read this audio file. Please verify it is a valid recording.');
      } finally {
        setProbingFile(false);
      }
    },
    [isProcessing, probingFile, onFileAccepted, onValidationError]
  );

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepth.current = 0;
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const onDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepth.current += 1;
    setIsDragging(true);
  };

  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setIsDragging(false);
  };

  const handleLoadDemo = async (presetId: string) => {
    if (isProcessing || probingFile || importingLink || generatingDemoId) return;
    setGeneratingDemoId(presetId);
    try {
      const wavFile = await synthesizeDemoWavFile(presetId);
      await handleFile(wavFile);
    } catch {
      onValidationError('Failed to synthesize demo WAV audio.');
    } finally {
      setGeneratingDemoId(null);
    }
  };

  const handleImportFromLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing || probingFile || importingLink || generatingDemoId) return;

    const trimmed = audioUrlInput.trim();
    if (!trimmed) {
      onValidationError('Please paste an audio link (MP3, WAV, OGG, AIFF, M4A, or AAC).');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      onValidationError('Please enter a valid URL starting with https:// or http://.');
      return;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      onValidationError('Only https:// or http:// audio links are supported.');
      return;
    }

    onValidationError('');
    setImportingLink(true);
    try {
      const res = await fetch('/api/import-audio-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmed }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Could not import audio from this link.');
      }

      const blob = await res.blob();
      const rawHeaderName = res.headers.get('X-Imported-Filename');
      const fileName = rawHeaderName ? decodeURIComponent(rawHeaderName) : 'imported-audio.mp3';
      const importedFile = new File([blob], fileName, {
        type: blob.type || 'audio/mpeg',
      });

      setAudioUrlInput('');
      setImportingLink(false);
      await handleFile(importedFile);
    } catch (err: unknown) {
      setImportingLink(false);
      onValidationError(
        err instanceof Error ? err.message : 'Failed to import audio from link.'
      );
    }
  };

  return (
    <div id="top" className="max-w-[1200px] mx-auto px-6 py-10 md:py-12 space-y-8">
      {/* Studio Intro Row */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-2xl">
          <p className="text-sm font-medium text-indigo-600 mb-2">
            Audio to MIDI &amp; Music Sheet Studio
          </p>
          <h1
            className="text-3xl lg:text-[2.5rem] font-bold tracking-tight text-slate-900 leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            Turn any recording into separate MIDI tracks and sheet music
          </h1>
        </div>

        <div className="lg:text-right space-y-1 text-xs text-slate-600 shrink-0">
          <div className="font-mono font-medium text-slate-800">
            MP3 · WAV · OGG · AIFF · M4A · AAC
          </div>
          <div className="font-mono text-slate-500 tabular-nums">
            Up to 4 min (240s) · Max 40 MB
          </div>
        </div>
      </section>

      {/* Preview Piano Roll & Sound Playback directly over the MIDI Converter */}
      <ConverterPreview
        disabled={isProcessing || probingFile || importingLink}
        onOpenFullStudio={onOpenPreviewStudio}
      />

      {/* Primary MIDI Converter Dropzone */}
      <section id="uploader" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            Convert Your Audio File
          </h2>
          <span className="text-xs text-slate-500">
            AI creates a separate MIDI track for each detected instrument
          </span>
        </div>

        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.wav,.ogg,.aiff,.aif,.m4a,.aac,audio/*"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />

          <div
            role="button"
            tabIndex={0}
            aria-label="Upload audio file"
            onClick={() => {
              if (!isProcessing && !probingFile && !importingLink) fileInputRef.current?.click();
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !isProcessing && !probingFile && !importingLink) {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDragEnter={onDragEnter}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            className={`min-h-[250px] rounded-xl border-2 border-dashed transition-colors p-8 flex flex-col items-center justify-center text-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 ${
              isDragging
                ? 'border-indigo-600 bg-indigo-50/70'
                : isProcessing || probingFile || importingLink
                  ? 'border-slate-300 bg-white cursor-wait'
                  : 'border-slate-300 bg-white hover:border-indigo-400 hover:bg-slate-50/60'
            }`}
          >
            {isProcessing || probingFile || importingLink ? (
              <div className="max-w-md w-full space-y-4">
                <div className="w-12 h-12 mx-auto rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    {importingLink
                      ? 'Importing audio from link...'
                      : probingFile
                        ? 'Reading audio file...'
                        : 'Transcribing instruments to MIDI'}
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    {importingLink
                      ? 'Fetching audio stream and validating format...'
                      : progressStage || 'Analyzing harmonies and timing...'}
                  </p>
                </div>
                {selectedFileMeta && (
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-3 text-xs text-slate-500 font-mono tabular-nums">
                    <span className="truncate max-w-[200px] text-slate-700 font-sans font-medium">
                      {selectedFileMeta.name}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDurationShort(selectedFileMeta.durationSeconds)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(selectedFileMeta.sizeBytes)}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="max-w-md space-y-4">
                <div className="w-12 h-12 mx-auto rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
                  <Upload className="w-6 h-6" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-slate-900">
                    Click to select a file from your drive or drag it here
                  </h2>
                  <p className="text-sm text-slate-600">
                    File type: MP3, WAV, OGG, AIFF, M4A, or AAC
                  </p>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    Up to 4 minutes (240 seconds) · Max 40 MB
                  </p>
                </div>
                <div className="pt-2">
                  <span className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors">
                    <FileAudio className="w-4 h-4" />
                    Choose Audio File
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Import Audio Directly from URL / Link */}
          <form
            onSubmit={(e) => void handleImportFromLink(e)}
            className="mt-3 bg-white border border-slate-200 rounded-xl p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <div className="flex items-center gap-2.5 flex-1 min-w-0 px-2">
              <Link2 className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                type="url"
                value={audioUrlInput}
                onChange={(e) => setAudioUrlInput(e.target.value)}
                disabled={isProcessing || probingFile || importingLink}
                aria-label="Audio file URL"
                placeholder="Or paste an audio link (https://.../song.mp3, .wav, .m4a, Google Drive, or Dropbox)"
                className="w-full text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none disabled:opacity-60"
              />
            </div>
            <button
              type="submit"
              disabled={isProcessing || probingFile || importingLink || !audioUrlInput.trim()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {importingLink ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Importing Link...</span>
                </>
              ) : (
                <>
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Import from Link</span>
                </>
              )}
            </button>
          </form>

          {errorMessage && (
            <div
              role="alert"
              className="mt-3 p-3.5 rounded-lg bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-3 text-sm text-red-800"
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span className="break-words">{errorMessage}</span>
              </div>
              {canRetry && onRetry && !isProcessing && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Retry Transcription
                </button>
              )}
            </div>
          )}

          {/* Synthesized real WAV test clips */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-2">
            <span className="text-xs font-medium text-slate-500">
              No file ready? Generate &amp; transcribe a studio WAV sample:
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {DEMO_CLIP_PRESETS.map((preset) => {
                const busy = generatingDemoId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isProcessing || probingFile || importingLink || Boolean(generatingDemoId)}
                    onClick={() => void handleLoadDemo(preset.id)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    title={preset.subtitle}
                  >
                    {busy ? 'Synthesizing...' : preset.title}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {googleWorkspacePanel}

      {localDrivePanel}

      {/* Capabilities & Workflow */}
      <section id="workflow" className="mt-16 pt-12 border-t border-slate-200">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Music2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>Real transcriptions: Hear audio become MIDI</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Open the synchronized piano roll with your original audio waveform overlaid above the grid. Switch instantly between Original Audio, MIDI Synth, or a 50/50 Blend to verify every note against the recording.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <Sliders className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>From a full song to separate MIDI tracks</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              AI separates piano, guitar, bass, vocals, strings, and percussion into dedicated tracks. Click Solo on any instrument in the mixer or piano roll to hear it in isolation, then turn off Solo to hear it in the mix.
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-slate-900 font-semibold text-base">
              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3>Engraved music sheet &amp; multi-track export</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Inspect your transcription as engraved sheet music with treble, bass, grand, or percussion staves synced to playback. Print directly to PDF or download standard multi-track .mid and .musicxml files.
            </p>
          </div>
        </div>
      </section>

      {/* Formats & Specifications */}
      <section id="formats" className="mt-14 pt-10 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-10">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Accepted Audio Inputs</h3>
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Compressed Lossy</span>
              <span className="font-mono text-xs text-slate-600">MP3 · M4A · AAC · OGG</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Uncompressed PCM</span>
              <span className="font-mono text-xs text-slate-600">WAV · AIFF (.aif / .aiff)</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Output Deliverables</span>
              <span className="font-mono text-xs text-slate-600">SMF Type 1 (.mid) · MusicXML · PDF</span>
            </div>
          </div>
        </div>

        <div id="specifications">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Studio Specifications</h3>
          <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 text-sm">
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Maximum Audio Duration</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">4 minutes (240 seconds)</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">Maximum File Size</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">40 MB</span>
            </div>
            <div className="px-4 py-2.5 flex items-center justify-between">
              <span className="font-medium text-slate-800">MIDI Resolution</span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">480 PPQN · 16 Channels</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
