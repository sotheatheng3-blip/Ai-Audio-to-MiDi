import type { TranscriptionProject } from '../types/midi';

export type ChordQuality =
  | ''
  | 'm'
  | '7'
  | 'maj7'
  | 'm7'
  | 'sus2'
  | 'sus4'
  | 'dim'
  | 'aug'
  | '5';

export interface ChordSegment {
  id: string;
  symbol: string;
  rootPc: number; // 0..11 (C=0 .. B=11)
  rootName: string;
  quality: ChordQuality;
  qualityLabel: string;
  chordNotes: string[];
  midiPitches: number[]; // voiced around middle C (C4=60) for piano/audition
  start: number; // seconds
  end: number; // seconds
  bar: number;
  beat: number;
  confidence: number; // 0..1
}

const SHARP_ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const FLAT_KEY_NAMES = new Set([
  'F Major',
  'D Minor',
  'Bb Major',
  'G Minor',
  'Eb Major',
  'C Minor',
  'Ab Major',
  'F Minor',
  'Db Major',
  'Bb Minor',
  'Gb Major',
  'Eb Minor',
]);

interface ChordTemplate {
  quality: ChordQuality;
  label: string;
  intervals: number[];
  priorityBonus: number;
}

const CHORD_TEMPLATES: ChordTemplate[] = [
  { quality: '', label: 'Major', intervals: [0, 4, 7], priorityBonus: 0.14 },
  { quality: 'm', label: 'Minor', intervals: [0, 3, 7], priorityBonus: 0.14 },
  { quality: '7', label: 'Dominant 7th', intervals: [0, 4, 7, 10], priorityBonus: 0.08 },
  { quality: 'maj7', label: 'Major 7th', intervals: [0, 4, 7, 11], priorityBonus: 0.08 },
  { quality: 'm7', label: 'Minor 7th', intervals: [0, 3, 7, 10], priorityBonus: 0.09 },
  { quality: 'sus4', label: 'Suspended 4th', intervals: [0, 5, 7], priorityBonus: 0.03 },
  { quality: 'sus2', label: 'Suspended 2nd', intervals: [0, 2, 7], priorityBonus: 0.03 },
  { quality: 'dim', label: 'Diminished', intervals: [0, 3, 6], priorityBonus: 0.01 },
  { quality: 'aug', label: 'Augmented', intervals: [0, 4, 8], priorityBonus: 0.0 },
  { quality: '5', label: 'Power (5th)', intervals: [0, 7], priorityBonus: 0.02 },
];

export function rootPcToName(pc: number, useFlats = false): string {
  const idx = ((pc % 12) + 12) % 12;
  return useFlats ? FLAT_ROOTS[idx] : SHARP_ROOTS[idx];
}

function getKeyScalePitchClasses(keySignature: string): Set<number> {
  const clean = (keySignature || 'C Major').trim();
  const isMinor = clean.toLowerCase().includes('minor');
  const rootToken = clean.split(/\s+/)[0] || 'C';
  let rootPc = SHARP_ROOTS.indexOf(rootToken);
  if (rootPc < 0) rootPc = FLAT_ROOTS.indexOf(rootToken);
  if (rootPc < 0) rootPc = 0;

  const intervals = isMinor ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 11];
  return new Set(intervals.map((i) => (rootPc + i) % 12));
}

function buildChordVoicing(rootPc: number, intervals: number[]): number[] {
  const baseRoot = 48 + rootPc; // C3..B3 bass anchor
  const upperStart = 60 + rootPc; // C4..B4 triad/7th
  const pitches = [baseRoot, ...intervals.map((iv) => upperStart + iv)];
  return Array.from(new Set(pitches)).sort((a, b) => a - b);
}

/**
 * Detect timed chord progression following all pitched tracks in the song.
 */
export function detectChordProgression(project: TranscriptionProject): ChordSegment[] {
  const duration = Math.max(0.5, project.durationSeconds || 4);
  const bpm = Math.max(40, Math.min(240, project.tempoBpm || 120));
  const beatsPerBar = Math.max(1, project.timeSignature?.numerator || 4);
  const beatSeconds = 60 / bpm;

  // Analyze in half-bar or 1-beat steps so chord changes snap cleanly to musical phrasing
  const stepSeconds = beatsPerBar >= 3 ? beatSeconds * 2 : beatSeconds;
  const totalSteps = Math.max(1, Math.ceil(duration / stepSeconds));
  const useFlats = FLAT_KEY_NAMES.has((project.keySignature || '').trim());
  const keyScale = getKeyScalePitchClasses(project.keySignature || 'C Major');

  const pitchedTracks = project.tracks.filter(
    (t) => t.instrumentFamily !== 'drums' && t.midiChannel !== 9 && t.notes.length > 0
  );

  if (pitchedTracks.length === 0) {
    return [];
  }

  interface RawSlice {
    start: number;
    end: number;
    rootPc: number;
    template: ChordTemplate;
    confidence: number;
    bar: number;
    beat: number;
  }

  const slices: RawSlice[] = [];

  for (let s = 0; s < totalSteps; s++) {
    const wStart = s * stepSeconds;
    const wEnd = Math.min(duration, (s + 1) * stepSeconds);
    if (wEnd - wStart < 0.08) continue;

    const pcWeights = new Float64Array(12);
    const bassWeights = new Float64Array(12);
    let totalWeight = 0;

    for (const track of pitchedTracks) {
      const fam = track.instrumentFamily;
      const trackWeight =
        fam === 'bass'
          ? 1.6
          : fam === 'piano' || fam === 'guitar' || fam === 'strings' || fam === 'synth'
            ? 1.25
            : 0.85;

      for (const note of track.notes) {
        const noteEnd = note.start + note.duration;
        if (noteEnd <= wStart || note.start >= wEnd) continue;
        const overlap = Math.min(wEnd, noteEnd) - Math.max(wStart, note.start);
        if (overlap <= 0.01) continue;

        const pc = ((note.pitch % 12) + 12) % 12;
        const velFactor = 0.5 + (note.velocity / 127) * 0.5;
        const w = overlap * trackWeight * velFactor;
        pcWeights[pc] += w;
        totalWeight += w;

        if (fam === 'bass' || note.pitch < 54) {
          bassWeights[pc] += w * 1.3;
        }
      }
    }

    if (totalWeight <= 0) {
      if (slices.length > 0) {
        const prev = slices[slices.length - 1];
        const totalBeat = Math.floor(wStart / beatSeconds);
        slices.push({
          ...prev,
          start: wStart,
          end: wEnd,
          bar: Math.floor(totalBeat / beatsPerBar) + 1,
          beat: (totalBeat % beatsPerBar) + 1,
          confidence: prev.confidence * 0.85,
        });
      }
      continue;
    }

    let bestRoot = 0;
    let bestTemplate = CHORD_TEMPLATES[0];
    let bestScore = -Infinity;

    for (let root = 0; root < 12; root++) {
      for (const tpl of CHORD_TEMPLATES) {
        const chordPcs = new Set(tpl.intervals.map((iv) => (root + iv) % 12));
        let inChord = 0;
        let outChord = 0;

        for (let pc = 0; pc < 12; pc++) {
          if (chordPcs.has(pc)) {
            inChord += pcWeights[pc];
          } else {
            outChord += pcWeights[pc];
          }
        }

        // Coverage of chord tones (do the major/minor 3rd & root actually appear?)
        let coveredCount = 0;
        for (const iv of tpl.intervals) {
          const pc = (root + iv) % 12;
          if (pcWeights[pc] > totalWeight * 0.04) {
            coveredCount++;
          }
        }
        const coverageRatio = coveredCount / tpl.intervals.length;

        const rootEnergy = pcWeights[root] / totalWeight;
        const bassEnergy = bassWeights[root] / Math.max(0.001, totalWeight);
        const keyFit = keyScale.has(root) ? 0.06 : 0;

        const score =
          (inChord - outChord * 0.85) / totalWeight +
          coverageRatio * 0.45 +
          rootEnergy * 0.25 +
          bassEnergy * 0.35 +
          keyFit +
          tpl.priorityBonus;

        if (score > bestScore) {
          bestScore = score;
          bestRoot = root;
          bestTemplate = tpl;
        }
      }
    }

    const totalBeat = Math.floor(wStart / beatSeconds);
    const bar = Math.floor(totalBeat / beatsPerBar) + 1;
    const beat = (totalBeat % beatsPerBar) + 1;

    slices.push({
      start: wStart,
      end: wEnd,
      rootPc: bestRoot,
      template: bestTemplate,
      confidence: Math.max(0.25, Math.min(0.99, bestScore / 1.5)),
      bar,
      beat,
    });
  }

  // Merge consecutive slices that detect the exact same chord
  const merged: ChordSegment[] = [];
  for (const sl of slices) {
    const rootName = rootPcToName(sl.rootPc, useFlats);
    const symbol = `${rootName}${sl.template.quality}`;
    const prev = merged[merged.length - 1];

    if (prev && prev.symbol === symbol) {
      prev.end = Number(sl.end.toFixed(3));
      prev.confidence = Number(((prev.confidence + sl.confidence) / 2).toFixed(2));
    } else {
      const chordNotes = sl.template.intervals.map((iv) =>
        rootPcToName((sl.rootPc + iv) % 12, useFlats)
      );
      merged.push({
        id: `chord-${merged.length + 1}`,
        symbol,
        rootPc: sl.rootPc,
        rootName,
        quality: sl.template.quality,
        qualityLabel: sl.template.label,
        chordNotes,
        midiPitches: buildChordVoicing(sl.rootPc, sl.template.intervals),
        start: Number(sl.start.toFixed(3)),
        end: Number(sl.end.toFixed(3)),
        bar: sl.bar,
        beat: sl.beat,
        confidence: Number(sl.confidence.toFixed(2)),
      });
    }
  }

  return merged;
}

export function getActiveChordAtTime(
  progression: ChordSegment[],
  currentTime: number
): { current: ChordSegment | null; next: ChordSegment | null; index: number } {
  if (progression.length === 0) {
    return { current: null, next: null, index: -1 };
  }
  const t = Math.max(0, currentTime);
  for (let i = 0; i < progression.length; i++) {
    const seg = progression[i];
    if (t >= seg.start && (t < seg.end || i === progression.length - 1)) {
      return {
        current: seg,
        next: i + 1 < progression.length ? progression[i + 1] : null,
        index: i,
      };
    }
  }
  return {
    current: progression[0],
    next: progression.length > 1 ? progression[1] : null,
    index: 0,
  };
}

export function simplifyChordQuality(quality: ChordQuality): ChordQuality {
  if (quality === 'm' || quality === 'm7' || quality === 'dim') {
    return 'm';
  }
  return '';
}

export function simplifyChordProgression(
  progression: ChordSegment[],
  keySignature = 'C Major'
): ChordSegment[] {
  if (progression.length === 0) return [];
  const useFlats = FLAT_KEY_NAMES.has(keySignature.trim());
  const simplified: ChordSegment[] = [];

  for (const seg of progression) {
    const nextQuality = simplifyChordQuality(seg.quality);
    const intervals = nextQuality === 'm' ? [0, 3, 7] : [0, 4, 7];
    const qualityLabel = nextQuality === 'm' ? 'Minor' : 'Major';
    const rootName = rootPcToName(seg.rootPc, useFlats);
    const symbol = `${rootName}${nextQuality}`;
    const prev = simplified[simplified.length - 1];

    if (prev && prev.symbol === symbol) {
      prev.end = seg.end;
      prev.confidence = Number(((prev.confidence + seg.confidence) / 2).toFixed(2));
    } else {
      simplified.push({
        ...seg,
        id: `chord-simple-${simplified.length + 1}`,
        symbol,
        rootName,
        quality: nextQuality,
        qualityLabel,
        chordNotes: intervals.map((iv) => rootPcToName((seg.rootPc + iv) % 12, useFlats)),
        midiPitches: buildChordVoicing(seg.rootPc, intervals),
      });
    }
  }

  return simplified;
}

export function getCapoShapeDescriptor(
  rootPc: number,
  quality: ChordQuality,
  capo: number,
  keySignature = 'C Major'
): { rootPc: number; rootName: string; symbol: string } {
  const safeCapo = Math.max(0, Math.min(11, Math.round(capo)));
  const shapeRootPc = (((rootPc - safeCapo) % 12) + 12) % 12;
  const useFlats = FLAT_KEY_NAMES.has(keySignature.trim());
  const rootName = rootPcToName(shapeRootPc, useFlats);
  return {
    rootPc: shapeRootPc,
    rootName,
    symbol: `${rootName}${quality}`,
  };
}

