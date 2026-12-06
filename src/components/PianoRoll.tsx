import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MidiNote, MidiTrack, TranscriptionProject } from '../types/midi';
import {
  extractWaveformPeaks,
  formatTimecode,
  isTrackAudible,
  midiPitchToName,
} from '../utils/musicTheory';

interface PianoRollProps {
  project: TranscriptionProject;
  audioBuffer: AudioBuffer | null;
  currentTime: number;
  isPlaying: boolean;
  zoomX: number;
  displayBpm?: number;
  selectedTrackId: string | null;
  onSeek: (seconds: number) => void;
  onAuditionNote: (pitch: number, track?: MidiTrack) => void;
  onToggleSolo: (trackId: string) => void;
  onClearAllSolo: () => void;
}

const MIN_PITCH = 24; // C1
const MAX_PITCH = 108; // C8
const ROW_HEIGHT = 16;
const PIANO_WIDTH = 72;
const WAVEFORM_HEIGHT = 64;
const TOTAL_ROWS = MAX_PITCH - MIN_PITCH + 1;

const DRUM_LANES = [
  { id: 'crash', label: 'Crash', testPitch: 49 },
  { id: 'open-hh', label: 'Open HH', testPitch: 46 },
  { id: 'closed-hh', label: 'Closed HH', testPitch: 42 },
  { id: 'snare', label: 'Snare', testPitch: 38 },
  { id: 'kick', label: 'Kick', testPitch: 36 },
] as const;

const DRUM_ROW_HEIGHT = 18;
const DRUM_CANVAS_HEIGHT = DRUM_LANES.length * DRUM_ROW_HEIGHT;

function getDrumLaneIndex(pitch: number): number {
  if (pitch >= 49) return 0; // Crash / Ride
  if (pitch === 46) return 1; // Open Hi-Hat
  if (pitch === 42 || pitch === 44) return 2; // Closed / Pedal Hi-Hat
  if (pitch === 38 || pitch === 39 || pitch === 40) return 3; // Snare / Clap
  return 4; // Kick / Toms
}

function isBlackKey(pitch: number): boolean {
  const pc = pitch % 12;
  return pc === 1 || pc === 3 || pc === 6 || pc === 8 || pc === 10;
}

export const PianoRoll: React.FC<PianoRollProps> = ({
  project,
  audioBuffer,
  currentTime,
  isPlaying,
  zoomX,
  displayBpm,
  selectedTrackId,
  onSeek,
  onAuditionNote,
  onToggleSolo,
  onClearAllSolo,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveformCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoveredInfo, setHoveredInfo] = useState<{
    note: MidiNote;
    track: MidiTrack;
  } | null>(null);
  const [activeAuditionPitch, setActiveAuditionPitch] = useState<number | null>(null);
  const [showDrumPattern, setShowDrumPattern] = useState(true);
  const isScrubbingRef = useRef(false);

  const activeBpm = displayBpm || project.tempoBpm || 120;
  const drumTrack = useMemo(
    () => project.tracks.find((t) => t.instrumentFamily === 'drums') || null,
    [project.tracks]
  );

  const totalWidth = Math.max(820, Math.ceil((project.durationSeconds + 1) * zoomX));
  const totalHeight = TOTAL_ROWS * ROW_HEIGHT;

  const waveformPeaks = useMemo(() => {
    if (!audioBuffer) return null;
    const bucketCount = Math.min(2400, Math.max(300, Math.floor(totalWidth / 2)));
    return extractWaveformPeaks(audioBuffer, bucketCount);
  }, [audioBuffer, totalWidth]);

  // Center vertical scroll around the median melodic note pitch when project loads
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const melodicPitches = project.tracks
      .filter((t) => t.instrumentFamily !== 'drums')
      .flatMap((t) => t.notes.map((n) => n.pitch));
    const allPitches =
      melodicPitches.length > 0
        ? melodicPitches
        : project.tracks.flatMap((t) => t.notes.map((n) => n.pitch));
    if (allPitches.length === 0) return;
    allPitches.sort((a, b) => a - b);
    const median = allPitches[Math.floor(allPitches.length / 2)];
    const targetY = (MAX_PITCH - median) * ROW_HEIGHT - container.clientHeight * 0.38;
    container.scrollTop = Math.max(0, targetY);
  }, [project.id]);

  // Auto-follow playhead horizontally during playback
  useEffect(() => {
    if (!isPlaying) return;
    const container = scrollRef.current;
    if (!container) return;
    const playheadX = currentTime * zoomX;
    const visibleLeft = container.scrollLeft;
    const visibleWidth = container.clientWidth - PIANO_WIDTH;
    if (playheadX > visibleLeft + visibleWidth * 0.85 || playheadX < visibleLeft) {
      container.scrollLeft = Math.max(0, playheadX - visibleWidth * 0.2);
    }
  }, [currentTime, isPlaying, zoomX]);

  // Draw waveform + beat ruler
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = WAVEFORM_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, WAVEFORM_HEIGHT);

    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, totalWidth, WAVEFORM_HEIGHT);

    const gridBpm = project.detectedAudioBpm || project.tempoBpm || 120;
    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalBeats = Math.ceil(project.durationSeconds / beatSec) + 2;

    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomX) + 0.5;
      const isBar = b % beatsPerBar === 0;
      ctx.strokeStyle = isBar ? 'rgba(148, 163, 184, 0.32)' : 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, isBar ? 0 : 18);
      ctx.lineTo(x, WAVEFORM_HEIGHT);
      ctx.stroke();

      if (isBar) {
        const barNum = Math.floor(b / beatsPerBar) + 1;
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillText(String(barNum), x + 4, 12);
      }
    }

    if (waveformPeaks && audioBuffer) {
      const audioWidth = audioBuffer.duration * zoomX;
      const midY = WAVEFORM_HEIGHT * 0.62;
      const maxAmp = WAVEFORM_HEIGHT * 0.34;
      ctx.fillStyle = 'rgba(99, 102, 241, 0.45)';

      const stepX = audioWidth / waveformPeaks.length;
      ctx.beginPath();
      for (let i = 0; i < waveformPeaks.length; i++) {
        const x = i * stepX;
        const h = Math.max(1, waveformPeaks[i] * maxAmp);
        ctx.rect(x, midY - h, Math.max(1, stepX * 0.75), h * 2);
      }
      ctx.fill();
    } else {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.4)';
      ctx.font = '400 11px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('Timeline ruler (click anywhere to seek)', 12, 42);
    }

    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, WAVEFORM_HEIGHT);
    ctx.stroke();
  }, [totalWidth, zoomX, project, waveformPeaks, audioBuffer, currentTime]);

  // Draw Piano Roll Grid & MIDI Notes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = totalHeight * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, totalHeight);

    for (let p = MAX_PITCH; p >= MIN_PITCH; p--) {
      const row = MAX_PITCH - p;
      const y = row * ROW_HEIGHT;
      const black = isBlackKey(p);
      ctx.fillStyle = black ? '#0D1425' : '#111A2E';
      ctx.fillRect(0, y, totalWidth, ROW_HEIGHT);

      const isOctaveC = p % 12 === 0;
      ctx.strokeStyle = isOctaveC ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y + ROW_HEIGHT - 0.5);
      ctx.lineTo(totalWidth, y + ROW_HEIGHT - 0.5);
      ctx.stroke();
    }

    const gridBpm = project.detectedAudioBpm || project.tempoBpm || 120;
    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalBeats = Math.ceil(project.durationSeconds / beatSec) + 2;

    for (let b = 0; b <= totalBeats; b++) {
      const x = Math.round(b * beatSec * zoomX) + 0.5;
      const isBar = b % beatsPerBar === 0;
      ctx.strokeStyle = isBar ? 'rgba(148, 163, 184, 0.2)' : 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, totalHeight);
      ctx.stroke();
    }

    const orderedTracks = [...project.tracks].sort((a, b) => {
      const aAud = isTrackAudible(a, project.tracks) ? 1 : 0;
      const bAud = isTrackAudible(b, project.tracks) ? 1 : 0;
      return aAud - bAud;
    });

    for (const track of orderedTracks) {
      const audible = isTrackAudible(track, project.tracks);
      const isFocused = selectedTrackId === null || selectedTrackId === track.id;
      const alpha = audible ? (isFocused ? 0.94 : 0.65) : 0.14;

      for (const note of track.notes) {
        if (note.pitch < MIN_PITCH || note.pitch > MAX_PITCH) continue;
        const row = MAX_PITCH - note.pitch;
        const x = note.start * zoomX;
        const w = Math.max(4, note.duration * zoomX);
        const y = row * ROW_HEIGHT + 2;
        const h = ROW_HEIGHT - 4;
        const isActive =
          audible && currentTime >= note.start && currentTime <= note.start + note.duration;

        ctx.save();
        ctx.globalAlpha = isActive ? 1 : alpha;
        ctx.fillStyle = track.color;

        const r = Math.min(3, w / 2);
        ctx.beginPath();
        ctx.roundRect(x, y, w, h, r);
        ctx.fill();

        if (isActive) {
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else if (audible) {
          ctx.strokeStyle = 'rgba(255,255,255,0.22)';
          ctx.lineWidth = 0.75;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, totalHeight);
    ctx.stroke();
  }, [project, totalWidth, totalHeight, zoomX, currentTime, selectedTrackId]);

  // Draw MIDI Drums Pattern Strip
  useEffect(() => {
    const canvas = drumCanvasRef.current;
    if (!canvas || !drumTrack || !showDrumPattern) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = totalWidth * dpr;
    canvas.height = DRUM_CANVAS_HEIGHT * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, totalWidth, DRUM_CANVAS_HEIGHT);

    // Drum rows background
    for (let r = 0; r < DRUM_LANES.length; r++) {
      ctx.fillStyle = r % 2 === 0 ? '#0F172A' : '#131C31';
      ctx.fillRect(0, r * DRUM_ROW_HEIGHT, totalWidth, DRUM_ROW_HEIGHT);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, (r + 1) * DRUM_ROW_HEIGHT - 0.5);
      ctx.lineTo(totalWidth, (r + 1) * DRUM_ROW_HEIGHT - 0.5);
      ctx.stroke();
    }

    // Sub-beat 8th/beat grid lines
    const gridBpm = project.detectedAudioBpm || project.tempoBpm || 120;
    const beatSec = 60 / gridBpm;
    const beatsPerBar = project.timeSignature?.numerator || 4;
    const totalSubBeats = Math.ceil(project.durationSeconds / (beatSec / 2)) + 2;

    for (let sb = 0; sb <= totalSubBeats; sb++) {
      const x = Math.round(sb * (beatSec / 2) * zoomX) + 0.5;
      const isBeat = sb % 2 === 0;
      const isBar = sb % (beatsPerBar * 2) === 0;
      ctx.strokeStyle = isBar
        ? 'rgba(148, 163, 184, 0.28)'
        : isBeat
          ? 'rgba(148, 163, 184, 0.14)'
          : 'rgba(148, 163, 184, 0.05)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, DRUM_CANVAS_HEIGHT);
      ctx.stroke();
    }

    const audible = isTrackAudible(drumTrack, project.tracks);

    for (const note of drumTrack.notes) {
      const laneIdx = getDrumLaneIndex(note.pitch);
      const cx = note.start * zoomX;
      const cy = laneIdx * DRUM_ROW_HEIGHT + DRUM_ROW_HEIGHT / 2;
      const isActive =
        audible && currentTime >= note.start && currentTime <= note.start + Math.max(0.12, note.duration);

      ctx.save();
      ctx.globalAlpha = isActive ? 1 : audible ? 0.92 : 0.2;
      ctx.fillStyle = isActive ? '#FBBF24' : drumTrack.color;

      if (laneIdx <= 2) {
        // Cymbal / Hi-hat diamond marker
        ctx.beginPath();
        ctx.moveTo(cx + 5, cy - 5);
        ctx.lineTo(cx + 10, cy);
        ctx.lineTo(cx + 5, cy + 5);
        ctx.lineTo(cx, cy);
        ctx.closePath();
        ctx.fill();
      } else {
        // Kick / Snare punchy rounded pill hit
        ctx.beginPath();
        ctx.roundRect(cx, cy - 5, Math.max(8, Math.min(18, note.duration * zoomX)), 10, 3);
        ctx.fill();
      }

      if (isActive) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Playhead
    const px = currentTime * zoomX;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, DRUM_CANVAS_HEIGHT);
    ctx.stroke();
  }, [drumTrack, showDrumPattern, totalWidth, zoomX, project, currentTime]);

  const handleWaveformPointer = (clientX: number) => {
    const el = waveformCanvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, clientX - rect.left);
    const sec = Math.min(project.durationSeconds, relX / zoomX);
    onSeek(sec);
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const time = x / zoomX;
    const pitch = MAX_PITCH - Math.floor(y / ROW_HEIGHT);

    let found: { note: MidiNote; track: MidiTrack } | null = null;
    for (let ti = project.tracks.length - 1; ti >= 0; ti--) {
      const track = project.tracks[ti];
      if (!isTrackAudible(track, project.tracks)) continue;
      for (const note of track.notes) {
        if (
          note.pitch === pitch &&
          time >= note.start &&
          time <= note.start + Math.max(note.duration, 4 / zoomX)
        ) {
          found = { note, track };
          break;
        }
      }
      if (found) break;
    }
    setHoveredInfo(found);
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (hoveredInfo) {
      onAuditionNote(hoveredInfo.note.pitch, hoveredInfo.track);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    onSeek(Math.max(0, Math.min(project.durationSeconds, x / zoomX)));
  };

  const handleDrumCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = drumCanvasRef.current;
    if (!canvas || !drumTrack) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const laneIdx = Math.min(DRUM_LANES.length - 1, Math.max(0, Math.floor(y / DRUM_ROW_HEIGHT)));
    const lane = DRUM_LANES[laneIdx];
    onAuditionNote(lane.testPitch, drumTrack);
    onSeek(Math.max(0, Math.min(project.durationSeconds, x / zoomX)));
  };

  const anySolo = project.tracks.some((t) => t.solo);

  return (
    <div className="flex flex-col h-full bg-[#0B1120] text-slate-200 select-none">
      {/* Quick Instrument Solo Strip inside Piano Roll */}
      <div className="px-4 py-2 bg-[#0F172A] border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-slate-400 mr-1.5">Solo in piano roll:</span>
          {project.tracks.map((track) => (
            <button
              key={track.id}
              type="button"
              aria-pressed={track.solo}
              onClick={() => onToggleSolo(track.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                track.solo
                  ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                  : 'bg-slate-800/70 border-slate-700 text-slate-300 hover:border-slate-500 hover:text-white'
              }`}
            >
              <span
                className="w-2 h-2 rounded-xs shrink-0"
                style={{ backgroundColor: track.color }}
                aria-hidden="true"
              />
              <span>{track.name}</span>
              {track.solo && <span className="text-[10px] font-semibold text-amber-300">SOLO</span>}
            </button>
          ))}
          {anySolo && (
            <button
              type="button"
              onClick={onClearAllSolo}
              className="ml-1 px-2.5 py-1 text-xs font-medium text-amber-300 hover:text-white underline underline-offset-2 cursor-pointer whitespace-nowrap shrink-0"
            >
              Turn Off Solo (Full Mix)
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          {drumTrack && (
            <button
              type="button"
              onClick={() => setShowDrumPattern((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showDrumPattern
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-200'
                  : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
              }`}
            >
              {showDrumPattern ? 'Drums Pattern: On' : 'Drums Pattern: Off'}
            </button>
          )}

          {/* Live Note Hover Readout */}
          <div className="text-xs font-mono tabular-nums text-slate-400 min-h-[20px] flex items-center">
            {hoveredInfo ? (
              <span className="text-slate-200">
                {midiPitchToName(hoveredInfo.note.pitch)} · {formatTimecode(hoveredInfo.note.start)} ·{' '}
                {hoveredInfo.note.duration.toFixed(2)}s · Vel {hoveredInfo.note.velocity} ·{' '}
                <span className="font-sans text-slate-300">{hoveredInfo.track.name}</span>
              </span>
            ) : (
              <span className="hidden md:inline">
                Click waveform to scrub · Click any key or note to audition
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable Piano Roll Viewport */}
      <div ref={scrollRef} className="flex-1 overflow-auto studio-scroll relative">
        <div style={{ width: PIANO_WIDTH + totalWidth }} className="relative">
          {/* Sticky Top Row: Corner + Waveform/Ruler */}
          <div className="sticky top-0 z-20 flex bg-[#0B1120] border-b border-slate-800">
            <div
              style={{ width: PIANO_WIDTH, height: WAVEFORM_HEIGHT }}
              className="sticky left-0 z-30 shrink-0 bg-[#0F172A] border-r border-slate-800 flex flex-col justify-between p-2"
            >
              <span className="text-[11px] font-medium text-slate-400">Waveform</span>
              <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                {activeBpm} BPM
              </span>
            </div>

            <canvas
              ref={waveformCanvasRef}
              style={{ width: totalWidth, height: WAVEFORM_HEIGHT }}
              className="block cursor-ew-resize"
              onMouseDown={(e) => {
                isScrubbingRef.current = true;
                handleWaveformPointer(e.clientX);
              }}
              onMouseMove={(e) => {
                if (isScrubbingRef.current) handleWaveformPointer(e.clientX);
              }}
              onMouseUp={() => {
                isScrubbingRef.current = false;
              }}
              onMouseLeave={() => {
                isScrubbingRef.current = false;
              }}
            />
          </div>

          {/* Body: Sticky Left Piano Keys + Note Grid Canvas */}
          <div className="flex relative">
            <div
              style={{ width: PIANO_WIDTH, height: totalHeight }}
              className="sticky left-0 z-10 shrink-0 bg-[#0F172A] border-r border-slate-800"
            >
              {Array.from({ length: TOTAL_ROWS }).map((_, i) => {
                const pitch = MAX_PITCH - i;
                const black = isBlackKey(pitch);
                const isC = pitch % 12 === 0;
                const isAuditioning = activeAuditionPitch === pitch;
                const trackForKey = project.tracks.find((t) => t.id === selectedTrackId);

                return (
                  <button
                    key={pitch}
                    type="button"
                    onMouseDown={() => {
                      setActiveAuditionPitch(pitch);
                      onAuditionNote(pitch, trackForKey);
                    }}
                    onMouseUp={() => setActiveAuditionPitch(null)}
                    onMouseLeave={() => setActiveAuditionPitch(null)}
                    style={{ height: ROW_HEIGHT }}
                    className={`w-full flex items-center justify-between px-2 text-[10px] font-mono border-b border-slate-800/70 transition-colors cursor-pointer ${
                      isAuditioning
                        ? 'bg-indigo-500 text-white'
                        : black
                          ? 'bg-[#172036] text-slate-400 hover:bg-slate-700'
                          : 'bg-[#E2E8F0] text-slate-800 hover:bg-white'
                    }`}
                  >
                    <span className={black ? 'w-3 h-2 bg-slate-900/60 rounded-xs' : 'w-3'} />
                    <span className={isC ? 'font-semibold' : 'opacity-65'}>
                      {isC || isAuditioning ? midiPitchToName(pitch) : ''}
                    </span>
                  </button>
                );
              })}
            </div>

            <canvas
              ref={canvasRef}
              style={{ width: totalWidth, height: totalHeight }}
              className="block cursor-crosshair"
              onMouseMove={handleCanvasMouseMove}
              onMouseLeave={() => setHoveredInfo(null)}
              onClick={handleCanvasClick}
            />
          </div>

          {/* Sticky Bottom MIDI Drums Pattern Lanes */}
          {drumTrack && showDrumPattern && (
            <div className="sticky bottom-0 z-20 flex bg-[#0B1120] border-t-2 border-slate-700">
              <div
                style={{ width: PIANO_WIDTH, height: DRUM_CANVAS_HEIGHT }}
                className="sticky left-0 z-30 shrink-0 bg-[#0F172A] border-r border-slate-800 flex flex-col"
              >
                {DRUM_LANES.map((lane) => (
                  <button
                    key={lane.id}
                    type="button"
                    onClick={() => onAuditionNote(lane.testPitch, drumTrack)}
                    style={{ height: DRUM_ROW_HEIGHT }}
                    title={`Audition ${lane.label} (MIDI ${lane.testPitch})`}
                    className="w-full px-2 flex items-center justify-between text-[10px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white border-b border-slate-800/80 transition-colors cursor-pointer"
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-xs shrink-0"
                      style={{ backgroundColor: drumTrack.color }}
                    />
                    <span className="truncate">{lane.label}</span>
                  </button>
                ))}
              </div>

              <canvas
                ref={drumCanvasRef}
                style={{ width: totalWidth, height: DRUM_CANVAS_HEIGHT }}
                className="block cursor-pointer"
                onClick={handleDrumCanvasClick}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
