import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MidiTrack,
  PlaybackSource,
  TranscriptionProject,
  ViewMode,
} from './types/midi';
import { StudioPlaybackEngine } from './utils/audioSynth';
import { Header } from './components/Header';
import { UploadDropzone } from './components/UploadDropzone';
import { TransportBar } from './components/TransportBar';
import { TrackMixer } from './components/TrackMixer';
import { PianoRoll } from './components/PianoRoll';
import { SheetMusic } from './components/SheetMusic';

export default function App() {
  const [project, setProject] = useState<TranscriptionProject | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [selectedFileMeta, setSelectedFileMeta] = useState<{
    name: string;
    sizeBytes: number;
    durationSeconds: number;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Playback & Workspace UI state
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [playbackSource, setPlaybackSource] = useState<PlaybackSource>('midi');
  const [viewMode, setViewMode] = useState<ViewMode>('piano-roll');
  const [zoomX, setZoomX] = useState(120);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [targetBpm, setTargetBpm] = useState(120);
  const [tempoSyncToAudio, setTempoSyncToAudio] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<StudioPlaybackEngine | null>(null);

  // Initialize playback engine once
  useEffect(() => {
    const engine = new StudioPlaybackEngine({
      onTimeUpdate: (t) => setCurrentTime(t),
      onEnded: () => setIsPlaying(false),
    });
    engineRef.current = engine;
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Keep Spacebar toggling play/pause when a project is open
  useEffect(() => {
    if (!project) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) {
          engineRef.current?.pause();
          setIsPlaying(false);
        } else {
          engineRef.current?.play();
          setIsPlaying(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [project, isPlaying]);

  const handleFileAccepted = useCallback(
    async (
      file: File,
      decodedBuffer: AudioBuffer | null,
      durationSeconds: number,
      detectedAudioBpm?: number | null
    ) => {
      setErrorMessage(null);
      setIsProcessing(true);
      setSelectedFileMeta({
        name: file.name,
        sizeBytes: file.size,
        durationSeconds,
      });
      setProgressStage('Uploading audio and separating detected instruments...');

      const stageTimer = window.setTimeout(() => {
        setProgressStage('Transcribing polyphonic notes, timing, and key signature...');
      }, 3500);

      try {
        const formData = new FormData();
        formData.append('audio', file);
        if (durationSeconds > 0) {
          formData.append('durationSeconds', String(durationSeconds));
        }

        const res = await fetch('/api/transcribe', {
          method: 'POST',
          body: formData,
        });

        const data = (await res.json().catch(() => ({}))) as {
          project?: TranscriptionProject;
          error?: string;
        };

        if (!res.ok || !data.project) {
          throw new Error(data.error || 'Failed to transcribe audio file.');
        }

        const songBpm = detectedAudioBpm || data.project.tempoBpm || 120;
        const enrichedProject: TranscriptionProject = {
          ...data.project,
          detectedAudioBpm: songBpm,
        };

        engineRef.current?.pause(0);
        setIsPlaying(false);
        setCurrentTime(0);
        setAudioBuffer(decodedBuffer);
        setProject(enrichedProject);
        setSelectedTrackId(null);
        setPlaybackSource('midi');
        setViewMode('piano-roll');
        setTargetBpm(enrichedProject.tempoBpm);
        setTempoSyncToAudio(true);

        engineRef.current?.setAudioBuffer(decodedBuffer);
        engineRef.current?.setProject(enrichedProject);
        engineRef.current?.setPlaybackSource('midi');
        engineRef.current?.setTempoConfig(enrichedProject.tempoBpm, true);
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error ? err.message : 'An unexpected error occurred during transcription.'
        );
      } finally {
        clearTimeout(stageTimer);
        setIsProcessing(false);
        setProgressStage('');
      }
    },
    []
  );

  const handleNewUpload = useCallback(() => {
    engineRef.current?.pause(0);
    setIsPlaying(false);
    setCurrentTime(0);
    if (project) {
      setProject(null);
      setAudioBuffer(null);
      setSelectedTrackId(null);
      setErrorMessage(null);
    } else {
      fileInputRef.current?.click();
    }
  }, [project]);

  const handleNavigateSection = useCallback(
    (sectionId: string) => {
      if (project) {
        engineRef.current?.pause(0);
        setIsPlaying(false);
        setProject(null);
        setAudioBuffer(null);
      }
      window.setTimeout(() => {
        if (sectionId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
        }
      }, 50);
    },
    [project]
  );

  const handleTogglePlay = useCallback(() => {
    if (!engineRef.current || !project) return;
    if (isPlaying) {
      engineRef.current.pause();
      setIsPlaying(false);
    } else {
      engineRef.current.play();
      setIsPlaying(true);
    }
  }, [isPlaying, project]);

  const handleRewind = useCallback(() => {
    engineRef.current?.seek(0);
    setCurrentTime(0);
  }, []);

  const handleSeek = useCallback((seconds: number) => {
    engineRef.current?.seek(seconds);
    setCurrentTime(seconds);
  }, []);

  const handleToggleLoop = useCallback(() => {
    setLoopEnabled((prev) => {
      const next = !prev;
      engineRef.current?.setLoop(next);
      return next;
    });
  }, []);

  const handleChangePlaybackSource = useCallback((source: PlaybackSource) => {
    setPlaybackSource(source);
    engineRef.current?.setPlaybackSource(source);
  }, []);

  const updateTracks = useCallback((updater: (tracks: MidiTrack[]) => MidiTrack[]) => {
    setProject((prev) => {
      if (!prev) return prev;
      const nextTracks = updater(prev.tracks);
      engineRef.current?.updateTracks(nextTracks);
      return { ...prev, tracks: nextTracks };
    });
  }, []);

  const handleToggleSolo = useCallback(
    (trackId: string) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t))
      );
    },
    [updateTracks]
  );

  const handleClearAllSolo = useCallback(() => {
    updateTracks((tracks) => tracks.map((t) => ({ ...t, solo: false })));
  }, [updateTracks]);

  const handleToggleMute = useCallback(
    (trackId: string) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t))
      );
    },
    [updateTracks]
  );

  const handleVolumeChange = useCallback(
    (trackId: string, volume: number) => {
      updateTracks((tracks) =>
        tracks.map((t) => (t.id === trackId ? { ...t, volume } : t))
      );
    },
    [updateTracks]
  );

  const handleAuditionNote = useCallback(
    (pitch: number, track?: MidiTrack) => {
      const targetTrack = track || project?.tracks.find((t) => t.id === selectedTrackId) || project?.tracks[0];
      engineRef.current?.auditionNote(pitch, targetTrack?.instrumentFamily || 'piano');
    },
    [project, selectedTrackId]
  );

  const handleOpenPreviewStudio = useCallback(
    (previewProj: TranscriptionProject, previewBuf: AudioBuffer | null) => {
      engineRef.current?.pause(0);
      setIsPlaying(false);
      setCurrentTime(0);
      setErrorMessage(null);
      setAudioBuffer(previewBuf);
      setProject(previewProj);
      setSelectedTrackId(null);
      setPlaybackSource('midi');
      setViewMode('piano-roll');
      setTargetBpm(previewProj.tempoBpm || 120);
      setTempoSyncToAudio(true);

      engineRef.current?.setAudioBuffer(previewBuf);
      engineRef.current?.setProject(previewProj);
      engineRef.current?.setPlaybackSource('midi');
      engineRef.current?.setTempoConfig(previewProj.tempoBpm || 120, true);
    },
    []
  );

  const handleChangeTargetBpm = useCallback(
    (nextBpm: number) => {
      setTargetBpm(nextBpm);
      engineRef.current?.setTempoConfig(nextBpm, tempoSyncToAudio);
    },
    [tempoSyncToAudio]
  );

  const handleToggleTempoSync = useCallback(() => {
    setTempoSyncToAudio((prev) => {
      const next = !prev;
      engineRef.current?.setTempoConfig(targetBpm, next);
      return next;
    });
  }, [targetBpm]);

  const handleResetToSongBpm = useCallback(() => {
    if (!project) return;
    const songBpm = project.detectedAudioBpm || project.tempoBpm || 120;
    setTargetBpm(songBpm);
    engineRef.current?.setTempoConfig(songBpm, tempoSyncToAudio);
  }, [project, tempoSyncToAudio]);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <Header
        hasProject={Boolean(project)}
        onNewUpload={handleNewUpload}
        onNavigateSection={handleNavigateSection}
      />

      {!project ? (
        <main className="flex-1">
          <UploadDropzone
            fileInputRef={fileInputRef}
            isProcessing={isProcessing}
            progressStage={progressStage}
            selectedFileMeta={selectedFileMeta}
            errorMessage={errorMessage}
            onFileAccepted={handleFileAccepted}
            onValidationError={(msg) => setErrorMessage(msg)}
            onOpenPreviewStudio={handleOpenPreviewStudio}
          />
        </main>
      ) : (
        <main className="flex-1 flex flex-col min-h-0 h-[calc(100vh-4rem)]">
          <TransportBar
            project={{ ...project, tempoBpm: targetBpm }}
            hasOriginalAudio={Boolean(audioBuffer)}
            isPlaying={isPlaying}
            currentTime={currentTime}
            loopEnabled={loopEnabled}
            playbackSource={playbackSource}
            viewMode={viewMode}
            zoomX={zoomX}
            targetBpm={targetBpm}
            tempoSyncToAudio={tempoSyncToAudio}
            onTogglePlay={handleTogglePlay}
            onRewind={handleRewind}
            onToggleLoop={handleToggleLoop}
            onChangePlaybackSource={handleChangePlaybackSource}
            onChangeViewMode={setViewMode}
            onZoomChange={setZoomX}
            onChangeTargetBpm={handleChangeTargetBpm}
            onToggleTempoSync={handleToggleTempoSync}
            onResetToSongBpm={handleResetToSongBpm}
          />

          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            <TrackMixer
              project={project}
              targetBpm={targetBpm}
              selectedTrackId={selectedTrackId}
              onSelectTrack={setSelectedTrackId}
              onToggleSolo={handleToggleSolo}
              onToggleMute={handleToggleMute}
              onVolumeChange={handleVolumeChange}
              onClearAllSolo={handleClearAllSolo}
            />

            <div className="flex-1 flex flex-col xl:flex-row min-w-0 min-h-0 overflow-hidden">
              {(viewMode === 'piano-roll' || viewMode === 'split') && (
                <div
                  className={`${
                    viewMode === 'split' ? 'xl:w-1/2 h-1/2 xl:h-full border-b xl:border-b-0 xl:border-r border-slate-300' : 'w-full h-full'
                  } min-w-0 min-h-0`}
                >
                  <PianoRoll
                    project={project}
                    audioBuffer={audioBuffer}
                    currentTime={currentTime}
                    isPlaying={isPlaying}
                    zoomX={zoomX}
                    displayBpm={targetBpm}
                    selectedTrackId={selectedTrackId}
                    onSeek={handleSeek}
                    onAuditionNote={handleAuditionNote}
                    onToggleSolo={handleToggleSolo}
                    onClearAllSolo={handleClearAllSolo}
                  />
                </div>
              )}

              {(viewMode === 'sheet-music' || viewMode === 'split') && (
                <div
                  className={`${
                    viewMode === 'split' ? 'xl:w-1/2 h-1/2 xl:h-full' : 'w-full h-full'
                  } min-w-0 min-h-0`}
                >
                  <SheetMusic
                    project={{ ...project, tempoBpm: targetBpm }}
                    currentTime={currentTime}
                    selectedTrackId={selectedTrackId}
                    onSelectTrack={setSelectedTrackId}
                    onSeek={handleSeek}
                  />
                </div>
              )}
            </div>
          </div>
        </main>
      )}
    </div>
  );
}
