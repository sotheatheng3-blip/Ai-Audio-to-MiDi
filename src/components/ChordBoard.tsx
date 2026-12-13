import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2, Compass, Minus, Plus, Minimize2 } from 'lucide-react';
import type { InstrumentFamily, TranscriptionProject } from '../types/midi';
import {
  detectChordProgression,
  getActiveChordAtTime,
  getCapoShapeDescriptor,
  simplifyChordProgression,
  type ChordSegment,
} from '../utils/chordDetector';
import {
  findBestGuitarCapo,
  getFluteChordArpeggio,
  getGuitarChordVoicing,
  getPianoChordKeys,
  getUkuleleChordVoicing,
  type FluteToneFingering,
  type FrettedChordVoicing,
} from '../utils/instrumentChords';
import { formatTimecode } from '../utils/musicTheory';

export type ChordInstrumentFilter = 'all' | 'guitar' | 'piano' | 'ukulele' | 'flute';

interface ChordBoardProps {
  project: TranscriptionProject;
  currentTime: number;
  isPlaying: boolean;
  compact?: boolean;
  onSeek: (seconds: number) => void;
  onAuditionChord: (
    pitches: number[],
    mode: 'strum' | 'block' | 'arpeggio',
    family: InstrumentFamily
  ) => void;
  onAuditionNote: (pitch: number, family: InstrumentFamily) => void;
}

const FrettedDiagram: React.FC<{
  title: string;
  subtitle: string;
  voicing: FrettedChordVoicing;
  family: InstrumentFamily;
  shapeSymbol?: string;
  onStrum: () => void;
}> = ({ title, subtitle, voicing, shapeSymbol, onStrum }) => {
  const numStrings = voicing.frets.length;
  const numFrets = 4;
  const width = numStrings === 6 ? 182 : 154;
  const height = 166;
  const padLeft = 32;
  const padTop = 28;
  const gridWidth = width - padLeft - 18;
  const gridHeight = 104;
  const stringSpacing = gridWidth / Math.max(1, numStrings - 1);
  const fretSpacing = gridHeight / numFrets;
  const isNut = voicing.baseFret <= 1;
  const hasCapo = voicing.capoFret > 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
            {shapeSymbol && (
              <span className="text-xs font-mono font-bold text-indigo-600">{shapeSymbol}</span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 font-mono truncate">{subtitle}</p>
        </div>
        <button
          type="button"
          onClick={onStrum}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Volume2 className="w-3 h-3" />
          <span>Strum</span>
        </button>
      </div>

      <div className="flex justify-center">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} chord diagram`}
          className="select-none"
        >
          {/* Nut, Capo Clamp, or Base Fret Label */}
          {isNut ? (
            <g>
              <rect
                x={padLeft - (hasCapo ? 3 : 0)}
                y={padTop - (hasCapo ? 4.5 : 3)}
                width={gridWidth + (hasCapo ? 6 : 0)}
                height={hasCapo ? 6 : 4}
                rx={hasCapo ? 3 : 1}
                fill={hasCapo ? '#0d9488' : '#0f172a'}
              />
              {hasCapo && (
                <text
                  x={padLeft - 7}
                  y={padTop + 1}
                  textAnchor="end"
                  className="fill-teal-700 font-mono text-[10px] font-bold"
                >
                  C{voicing.capoFret}
                </text>
              )}
            </g>
          ) : (
            <text
              x={padLeft - 8}
              y={padTop + fretSpacing * 0.65}
              textAnchor="end"
              className="fill-slate-600 font-mono text-[11px] font-semibold"
            >
              {voicing.baseFret}fr
            </text>
          )}

          {/* Horizontal Frets */}
          {Array.from({ length: numFrets + 1 }).map((_, fIdx) => {
            const y = padTop + fIdx * fretSpacing;
            return (
              <line
                key={`fret-${fIdx}`}
                x1={padLeft}
                y1={y}
                x2={padLeft + gridWidth}
                y2={y}
                stroke="#cbd5e1"
                strokeWidth={fIdx === 0 ? 1.5 : 1}
              />
            );
          })}

          {/* Vertical Strings + Labels */}
          {voicing.frets.map((fret, sIdx) => {
            const x = padLeft + sIdx * stringSpacing;
            return (
              <g key={`str-${sIdx}`}>
                <line
                  x1={x}
                  y1={padTop}
                  x2={x}
                  y2={padTop + gridHeight}
                  stroke="#94a3b8"
                  strokeWidth={numStrings === 6 ? 1.8 - sIdx * 0.14 : 1.3}
                />
                <text
                  x={x}
                  y={padTop + gridHeight + 17}
                  textAnchor="middle"
                  className="fill-slate-500 font-mono text-[10px]"
                >
                  {voicing.stringNames[sIdx]}
                </text>

                {/* Open or Muted Marker above nut */}
                {fret === 0 && (
                  <circle
                    cx={x}
                    cy={padTop - 13}
                    r={4.2}
                    fill="none"
                    stroke="#0d9488"
                    strokeWidth={1.6}
                  />
                )}
                {fret < 0 && (
                  <g stroke="#94a3b8" strokeWidth={1.6} strokeLinecap="round">
                    <line x1={x - 3.5} y1={padTop - 16.5} x2={x + 3.5} y2={padTop - 9.5} />
                    <line x1={x + 3.5} y1={padTop - 16.5} x2={x - 3.5} y2={padTop - 9.5} />
                  </g>
                )}
              </g>
            );
          })}

          {/* Barre Indicator */}
          {voicing.barreFret &&
            voicing.barreFret >= voicing.baseFret &&
            voicing.barreFret < voicing.baseFret + numFrets && (() => {
              const relFret = voicing.barreFret! - voicing.baseFret + 1;
              const y = padTop + (relFret - 0.5) * fretSpacing;
              const barredStrings = voicing.frets
                .map((f, idx) => (f === voicing.barreFret ? idx : -1))
                .filter((idx) => idx >= 0);
              if (barredStrings.length < 2) return null;
              const firstIdx = barredStrings[0];
              const lastIdx = barredStrings[barredStrings.length - 1];
              const x1 = padLeft + firstIdx * stringSpacing;
              const x2 = padLeft + lastIdx * stringSpacing;
              return (
                <rect
                  x={x1 - 6}
                  y={y - 6}
                  width={x2 - x1 + 12}
                  height={12}
                  rx={6}
                  fill="#4f46e5"
                  opacity={0.92}
                />
              );
            })()}

          {/* Finger Dots */}
          {voicing.frets.map((fret, sIdx) => {
            if (fret <= 0) return null;
            const relFret = fret - voicing.baseFret + 1;
            if (relFret < 1 || relFret > numFrets) return null;
            const cx = padLeft + sIdx * stringSpacing;
            const cy = padTop + (relFret - 0.5) * fretSpacing;
            const isBarreNote = voicing.barreFret === fret;
            return (
              <g key={`dot-${sIdx}`}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={7}
                  fill={isBarreNote ? '#4338ca' : '#4f46e5'}
                />
                <text
                  x={cx}
                  y={cy + 3.2}
                  textAnchor="middle"
                  className="fill-white font-mono text-[9px] font-semibold"
                >
                  {fret}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

const PianoChordDiagram: React.FC<{
  rootPitch: number;
  midiPitches: number[];
  chordSymbol: string;
  chordNotes: string[];
  onPlayChord: () => void;
  onPlaySingleKey: (pitch: number) => void;
}> = ({ rootPitch, midiPitches, chordSymbol, chordNotes, onPlayChord, onPlaySingleKey }) => {
  const startMidi = 60; // C4
  const totalSemitones = 24; // C4..B5
  const activeSet = new Set(midiPitches);

  const whiteKeys: number[] = [];
  const blackKeys: Array<{ midi: number; whiteIndexLeft: number }> = [];
  const BLACK_SET = new Set([1, 3, 6, 8, 10]);

  for (let i = 0; i < totalSemitones; i++) {
    const midi = startMidi + i;
    const pc = midi % 12;
    if (BLACK_SET.has(pc)) {
      blackKeys.push({ midi, whiteIndexLeft: whiteKeys.length - 1 });
    } else {
      whiteKeys.push(midi);
    }
  }

  const whiteW = 19;
  const whiteH = 92;
  const blackW = 12;
  const blackH = 56;
  const svgW = whiteKeys.length * whiteW;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Piano</h4>
            <span className="text-xs font-mono font-bold text-indigo-600">{chordSymbol}</span>
          </div>
          <p className="text-[11px] text-slate-500 font-mono truncate">
            {chordNotes.join(' · ')}
          </p>
        </div>
        <button
          type="button"
          onClick={onPlayChord}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Volume2 className="w-3 h-3" />
          <span>Play</span>
        </button>
      </div>

      <div className="flex flex-col items-center gap-2 overflow-x-auto">
        <svg
          width={svgW}
          height={whiteH + 18}
          viewBox={`0 0 ${svgW} ${whiteH + 18}`}
          role="img"
          aria-label="Piano chord keyboard diagram"
          className="select-none shrink-0"
        >
          {whiteKeys.map((midi, idx) => {
            const x = idx * whiteW;
            const isActive = activeSet.has(midi);
            const isRoot = midi === rootPitch;
            return (
              <g
                key={`wk-${midi}`}
                onClick={() => onPlaySingleKey(midi)}
                className="cursor-pointer"
              >
                <rect
                  x={x + 0.5}
                  y={1}
                  width={whiteW - 1}
                  height={whiteH}
                  rx={2}
                  fill={isRoot ? '#4f46e5' : isActive ? '#0d9488' : '#ffffff'}
                  stroke="#cbd5e1"
                  strokeWidth={1}
                />
                {midi % 12 === 0 && (
                  <text
                    x={x + whiteW / 2}
                    y={whiteH + 13}
                    textAnchor="middle"
                    className="fill-slate-400 font-mono text-[9px]"
                  >
                    C{Math.floor(midi / 12) - 1}
                  </text>
                )}
                {isActive && (
                  <circle
                    cx={x + whiteW / 2}
                    cy={whiteH - 12}
                    r={3.2}
                    fill="#ffffff"
                  />
                )}
              </g>
            );
          })}

          {blackKeys.map(({ midi, whiteIndexLeft }) => {
            const x = (whiteIndexLeft + 1) * whiteW - blackW / 2;
            const isActive = activeSet.has(midi);
            const isRoot = midi === rootPitch;
            return (
              <g
                key={`bk-${midi}`}
                onClick={() => onPlaySingleKey(midi)}
                className="cursor-pointer"
              >
                <rect
                  x={x}
                  y={1}
                  width={blackW}
                  height={blackH}
                  rx={2}
                  fill={isRoot ? '#4338ca' : isActive ? '#0f766e' : '#0f172a'}
                  stroke="#0f172a"
                  strokeWidth={1}
                />
                {isActive && (
                  <circle
                    cx={x + blackW / 2}
                    cy={blackH - 9}
                    r={2.6}
                    fill="#ffffff"
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

const FluteChordDiagram: React.FC<{
  chordSymbol: string;
  tones: FluteToneFingering[];
  onArpeggiate: () => void;
  onPlayTone: (pitch: number) => void;
}> = ({ chordSymbol, tones, onArpeggiate, onPlayTone }) => {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const safeIdx = Math.min(selectedIdx, Math.max(0, tones.length - 1));
  const activeTone = tones[safeIdx] || tones[0];

  if (!activeTone) return null;

  const keys: Array<{ label: string; closed: boolean; x: number; y: number; r: number }> = [
    { label: 'Th', closed: activeTone.thumbB, x: 24, y: 66, r: 7 },
    { label: 'L1', closed: activeTone.lh1, x: 52, y: 40, r: 7.5 },
    { label: 'L2', closed: activeTone.lh2, x: 76, y: 40, r: 7.5 },
    { label: 'L3', closed: activeTone.lh3, x: 100, y: 40, r: 7.5 },
    { label: 'G#', closed: activeTone.gSharp, x: 118, y: 62, r: 5.5 },
    { label: 'R1', closed: activeTone.rh1, x: 146, y: 40, r: 7.5 },
    { label: 'R2', closed: activeTone.rh2, x: 170, y: 40, r: 7.5 },
    { label: 'R3', closed: activeTone.rh3, x: 194, y: 40, r: 7.5 },
    { label: 'Eb', closed: activeTone.dSharp, x: 218, y: 56, r: 5.5 },
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Flute</h4>
            <span className="text-xs font-mono font-bold text-indigo-600">{chordSymbol}</span>
          </div>
          <p className="text-[11px] text-slate-500 font-mono truncate">
            Concert C · Arpeggio tones
          </p>
        </div>
        <button
          type="button"
          onClick={onArpeggiate}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Volume2 className="w-3 h-3" />
          <span>Arpeggiate</span>
        </button>
      </div>

      {/* Clickable Chord Tone Arpeggio Buttons */}
      <div className="flex flex-wrap items-center gap-1.5">
        {tones.map((tone, idx) => {
          const active = idx === safeIdx;
          return (
            <button
              key={`${tone.noteName}-${idx}`}
              type="button"
              onClick={() => {
                setSelectedIdx(idx);
                onPlayTone(tone.midiPitch);
              }}
              className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
              }`}
            >
              {tone.noteName}
            </button>
          );
        })}
      </div>

      {/* Boehm Flute Key Fingering SVG */}
      <div className="flex flex-col items-center">
        <svg
          width={244}
          height={88}
          viewBox="0 0 244 88"
          role="img"
          aria-label={`Flute fingering for ${activeTone.noteName}`}
          className="select-none"
        >
          {/* Flute Body Tube */}
          <rect x={8} y={34} width={228} height={12} rx={6} fill="#e2e8f0" stroke="#94a3b8" strokeWidth={1} />
          {/* Hand Divider */}
          <line x1={131} y1={22} x2={131} y2={62} stroke="#cbd5e1" strokeDasharray="3 2" strokeWidth={1} />

          {keys.map((k) => (
            <g key={k.label}>
              <circle
                cx={k.x}
                cy={k.y}
                r={k.r}
                fill={k.closed ? '#4f46e5' : '#ffffff'}
                stroke={k.closed ? '#3730a3' : '#64748b'}
                strokeWidth={1.6}
              />
              <text
                x={k.x}
                y={k.y > 50 ? k.y + 16 : 21}
                textAnchor="middle"
                className="fill-slate-500 font-mono text-[9px]"
              >
                {k.label}
              </text>
            </g>
          ))}
        </svg>
        <div className="text-[11px] text-slate-500 mt-1">
          Showing fingering for <span className="font-mono font-semibold text-slate-800">{activeTone.noteName}</span> (filled = closed key)
        </div>
      </div>
    </div>
  );
};

export const ChordBoard: React.FC<ChordBoardProps> = ({
  project,
  currentTime,
  isPlaying,
  compact = false,
  onSeek,
  onAuditionChord,
  onAuditionNote,
}) => {
  const [instrumentFilter, setInstrumentFilter] = useState<ChordInstrumentFilter>('all');
  const [followSong, setFollowSong] = useState(true);
  const [simplify, setSimplify] = useState(false);
  const [capo, setCapo] = useState(0);
  const [manualChordId, setManualChordId] = useState<string | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const rawProgression = useMemo(() => detectChordProgression(project), [project]);
  const progression = useMemo(
    () =>
      simplify
        ? simplifyChordProgression(rawProgression, project.keySignature)
        : rawProgression,
    [simplify, rawProgression, project.keySignature]
  );
  const bestCapo = useMemo(() => findBestGuitarCapo(progression), [progression]);

  const activeAtPlayhead = useMemo(
    () => getActiveChordAtTime(progression, currentTime),
    [progression, currentTime]
  );

  // When followSong is on or playback is active, follow the song's real-time chord
  const displayChord: ChordSegment | null = useMemo(() => {
    if (!followSong && manualChordId) {
      return progression.find((c) => c.id === manualChordId) || activeAtPlayhead.current;
    }
    return activeAtPlayhead.current;
  }, [followSong, manualChordId, progression, activeAtPlayhead.current]);

  const nextChord: ChordSegment | null = useMemo(() => {
    if (!displayChord) return null;
    const idx = progression.findIndex((c) => c.id === displayChord.id);
    return idx >= 0 && idx + 1 < progression.length ? progression[idx + 1] : null;
  }, [displayChord, progression]);

  // Smoothly auto-scroll the chord timeline strip as the song plays
  useEffect(() => {
    if (!followSong || !activeAtPlayhead.current) return;
    const btn = chipRefs.current.get(activeAtPlayhead.current.id);
    if (btn && stripRef.current) {
      btn.scrollIntoView({ behavior: isPlaying ? 'smooth' : 'auto', block: 'nearest', inline: 'center' });
    }
  }, [followSong, activeAtPlayhead.current?.id, isPlaying]);

  const guitarVoicing = useMemo(
    () =>
      displayChord
        ? getGuitarChordVoicing(displayChord.rootPc, displayChord.quality, capo)
        : null,
    [displayChord, capo]
  );

  const ukuleleVoicing = useMemo(
    () =>
      displayChord
        ? getUkuleleChordVoicing(displayChord.rootPc, displayChord.quality, capo)
        : null,
    [displayChord, capo]
  );

  const pianoKeys = useMemo(
    () => (displayChord ? getPianoChordKeys(displayChord.rootPc, displayChord.quality) : null),
    [displayChord]
  );

  const fluteArpeggio = useMemo(
    () => (displayChord ? getFluteChordArpeggio(displayChord.rootPc, displayChord.quality) : null),
    [displayChord]
  );

  if (progression.length === 0 || !displayChord) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-slate-50">
        <p className="text-sm font-semibold text-slate-800">No harmonic chords detected</p>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          This recording only contains unpitched percussion. Upload a song with piano, guitar, bass, vocals, or melodic instruments to detect live chords.
        </p>
      </div>
    );
  }

  const usesFrettedCapo =
    capo > 0 && instrumentFilter !== 'piano' && instrumentFilter !== 'flute';

  const displayCapoShape = getCapoShapeDescriptor(
    displayChord.rootPc,
    displayChord.quality,
    capo,
    project.keySignature
  );
  const nextCapoShape = nextChord
    ? getCapoShapeDescriptor(nextChord.rootPc, nextChord.quality, capo, project.keySignature)
    : null;

  const primarySymbol = usesFrettedCapo ? displayCapoShape.symbol : displayChord.symbol;
  const nextPrimarySymbol = nextChord
    ? usesFrettedCapo && nextCapoShape
      ? nextCapoShape.symbol
      : nextChord.symbol
    : '';

  const chordDuration = Math.max(0.1, displayChord.end - displayChord.start);
  const chordProgress = Math.max(
    0,
    Math.min(100, ((currentTime - displayChord.start) / chordDuration) * 100)
  );

  return (
    <div className="h-full flex flex-col bg-slate-50 overflow-y-auto studio-scroll">
      {/* Live Song-Following Chord Banner */}
      <div className="bg-white border-b border-slate-200 px-4 lg:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <div className="text-[11px] font-medium text-slate-500">
              {usesFrettedCapo ? `Play Shape (Capo ${capo})` : 'Now Playing Chord'}
            </div>
            <div className="flex items-baseline gap-2.5 flex-wrap">
              <span className="text-2xl sm:text-3xl font-bold tracking-tight text-indigo-600 font-mono">
                {primarySymbol}
              </span>
              <span className="text-xs font-medium text-slate-600">
                {displayChord.qualityLabel}
              </span>
              {capo > 0 && (
                <span className="text-xs font-mono text-teal-700 font-medium">
                  {usesFrettedCapo
                    ? `· Sounds ${displayChord.symbol}`
                    : `· Guitar/Uke ${displayCapoShape.symbol} (Capo ${capo})`}
                </span>
              )}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-1.5 mt-0.5">
              <span>{displayChord.chordNotes.join(' - ')}</span>
              <span aria-hidden="true">·</span>
              <span>
                Bar {displayChord.bar} · Beat {displayChord.beat}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatTimecode(displayChord.start)}</span>
              {simplify && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-sans text-indigo-600 font-medium">Simplified triads</span>
                </>
              )}
            </div>
          </div>

          {nextChord && (
            <button
              type="button"
              onClick={() => {
                setFollowSong(true);
                onSeek(nextChord.start);
              }}
              className="pl-4 border-l border-slate-200 text-left cursor-pointer group"
              title="Jump to next chord"
            >
              <div className="text-[11px] font-medium text-slate-400 group-hover:text-indigo-600">
                Up Next
              </div>
              <div className="text-lg font-bold text-slate-700 font-mono group-hover:text-indigo-700">
                {nextPrimarySymbol}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                {usesFrettedCapo ? `Sounds ${nextChord.symbol} · ` : ''}Bar {nextChord.bar}
              </div>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Simplify Chords Toggle */}
          <button
            type="button"
            aria-pressed={simplify}
            onClick={() => {
              setSimplify((prev) => !prev);
              setManualChordId(null);
            }}
            title="Simplify 7ths, sus, and extended chords to easy major/minor triads"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              simplify
                ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Minimize2 className="w-3.5 h-3.5" />
            <span>{simplify ? 'Simplified' : 'Simplify'}</span>
          </button>

          {/* Capo Selector + Auto-Capo */}
          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0"
            role="group"
            aria-label="Capo fret selector"
          >
            <button
              type="button"
              onClick={() => setCapo((c) => Math.max(0, c - 1))}
              disabled={capo <= 0}
              aria-label="Decrease capo fret"
              className="p-1 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <select
              value={capo}
              onChange={(e) => setCapo(Number(e.target.value))}
              aria-label="Capo fret"
              className={`bg-transparent text-xs font-mono font-semibold px-1 py-0.5 rounded focus:outline-none cursor-pointer ${
                capo > 0 ? 'text-teal-700' : 'text-slate-700'
              }`}
            >
              <option value={0}>Capo Off</option>
              {Array.from({ length: 11 }, (_, i) => i + 1).map((fret) => (
                <option key={fret} value={fret}>
                  Capo {fret}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setCapo((c) => Math.min(11, c + 1))}
              disabled={capo >= 11}
              aria-label="Increase capo fret"
              className="p-1 rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCapo(bestCapo)}
              title={
                bestCapo > 0
                  ? `Set easiest open-chord capo (Fret ${bestCapo})`
                  : 'Standard tuning (Capo Off) already gives the easiest shapes'
              }
              className={`px-2 py-0.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                capo === bestCapo && bestCapo > 0
                  ? 'bg-teal-600 text-white shadow-sm'
                  : 'bg-white text-slate-700 hover:text-teal-700 shadow-sm'
              }`}
            >
              Auto
            </button>
          </div>

          <button
            type="button"
            aria-pressed={followSong}
            onClick={() => setFollowSong((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              followSong
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>{followSong ? 'Following Song' : 'Follow Song Off'}</span>
          </button>

          <div
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            role="group"
            aria-label="Filter chord instrument"
          >
            {(
              [
                { id: 'all', label: 'All 4' },
                { id: 'guitar', label: 'Guitar' },
                { id: 'piano', label: 'Piano' },
                { id: 'ukulele', label: 'Ukulele' },
                { id: 'flute', label: 'Flute' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInstrumentFilter(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  instrumentFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Real-time Chord Beat Progress Hairline */}
      <div className="h-1 w-full bg-slate-200 shrink-0">
        <div
          className="h-full bg-indigo-600 transition-[width] duration-75"
          style={{ width: `${chordProgress}%` }}
        />
      </div>

      {/* Four Instrument Chord Diagrams Grid */}
      <div
        className={`p-4 lg:p-6 grid gap-4 ${
          instrumentFilter === 'all'
            ? compact
              ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
              : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-4'
            : 'grid-cols-1 max-w-lg mx-auto w-full'
        }`}
      >
        {(instrumentFilter === 'all' || instrumentFilter === 'guitar') && guitarVoicing && (
          <FrettedDiagram
            title="Guitar"
            subtitle={
              capo > 0
                ? `Capo ${capo} · Sounds ${displayChord.symbol}`
                : 'Standard E A D G B e'
            }
            shapeSymbol={capo > 0 ? displayCapoShape.symbol : displayChord.symbol}
            voicing={guitarVoicing}
            family="guitar"
            onStrum={() => onAuditionChord(guitarVoicing.midiPitches, 'strum', 'guitar')}
          />
        )}

        {(instrumentFilter === 'all' || instrumentFilter === 'piano') && pianoKeys && (
          <PianoChordDiagram
            rootPitch={pianoKeys.rootPitch}
            midiPitches={pianoKeys.midiPitches}
            chordSymbol={displayChord.symbol}
            chordNotes={displayChord.chordNotes}
            onPlayChord={() => onAuditionChord(pianoKeys.midiPitches, 'block', 'piano')}
            onPlaySingleKey={(pitch) => onAuditionNote(pitch, 'piano')}
          />
        )}

        {(instrumentFilter === 'all' || instrumentFilter === 'ukulele') && ukuleleVoicing && (
          <FrettedDiagram
            title="Ukulele"
            subtitle={
              capo > 0
                ? `Capo ${capo} · Sounds ${displayChord.symbol}`
                : 'Standard G C E A'
            }
            shapeSymbol={capo > 0 ? displayCapoShape.symbol : displayChord.symbol}
            voicing={ukuleleVoicing}
            family="guitar"
            onStrum={() => onAuditionChord(ukuleleVoicing.midiPitches, 'strum', 'guitar')}
          />
        )}

        {(instrumentFilter === 'all' || instrumentFilter === 'flute') && fluteArpeggio && (
          <FluteChordDiagram
            chordSymbol={displayChord.symbol}
            tones={fluteArpeggio}
            onArpeggiate={() =>
              onAuditionChord(
                fluteArpeggio.map((t) => t.midiPitch),
                'arpeggio',
                'woodwind'
              )
            }
            onPlayTone={(pitch) => onAuditionNote(pitch, 'woodwind')}
          />
        )}
      </div>

      {/* Song-Following Interactive Chord Timeline Strip */}
      <div className="mt-auto bg-white border-t border-slate-200 px-4 lg:px-6 py-3 shrink-0">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold text-slate-800">
            Detected Song Chord Progression ({progression.length} changes{simplify ? ' · Simplified' : ''}{capo > 0 ? ` · Capo ${capo}` : ''})
          </span>
          <span className="text-[11px] text-slate-500">
            Click any chord to jump &amp; inspect fingerings
          </span>
        </div>

        <div
          ref={stripRef}
          className="flex items-stretch gap-2 overflow-x-auto pb-1.5 studio-scroll"
        >
          {progression.map((seg) => {
            const isAtPlayhead = activeAtPlayhead.current?.id === seg.id;
            const isDisplayed = displayChord.id === seg.id;
            const segCapo = capo > 0 ? getCapoShapeDescriptor(seg.rootPc, seg.quality, capo, project.keySignature) : null;
            const segLabel = usesFrettedCapo && segCapo ? segCapo.symbol : seg.symbol;

            return (
              <button
                key={seg.id}
                ref={(el) => {
                  if (el) chipRefs.current.set(seg.id, el);
                  else chipRefs.current.delete(seg.id);
                }}
                type="button"
                onClick={() => {
                  setManualChordId(seg.id);
                  onSeek(seg.start);
                }}
                className={`min-w-[88px] px-3 py-2 rounded-lg border text-left transition-colors shrink-0 cursor-pointer ${
                  isAtPlayhead
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : isDisplayed
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:border-indigo-300 hover:bg-white'
                }`}
              >
                <div className="flex items-baseline justify-between gap-1.5">
                  <span className="text-sm font-bold font-mono">{segLabel}</span>
                  {usesFrettedCapo && (
                    <span
                      className={`text-[10px] font-mono ${
                        isAtPlayhead ? 'text-indigo-200' : 'text-slate-400'
                      }`}
                    >
                      ({seg.symbol})
                    </span>
                  )}
                </div>
                <div
                  className={`text-[10px] font-mono tabular-nums mt-0.5 ${
                    isAtPlayhead ? 'text-indigo-100' : 'text-slate-500'
                  }`}
                >
                  Bar {seg.bar} · {(seg.end - seg.start).toFixed(1)}s
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
