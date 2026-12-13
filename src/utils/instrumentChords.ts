import type { ChordQuality, ChordSegment } from './chordDetector';

export interface FrettedChordVoicing {
  frets: number[]; // -1 = muted (X), 0 = open (O), >=1 = fret number (relative to capo)
  baseFret: number; // Starting fret shown at top of diagram (1 for open chords)
  barreFret?: number;
  capoFret: number;
  isOpenShape: boolean;
  stringNames: string[];
  midiPitches: number[]; // Audible sounding MIDI notes (already shifted by capo)
}

export interface FluteToneFingering {
  noteName: string;
  midiPitch: number;
  // Standard Boehm Concert Flute keys (true = pressed/closed)
  thumbB: boolean; // Left thumb B key
  lh1: boolean; // Left index
  lh2: boolean; // Left middle
  lh3: boolean; // Left ring
  gSharp: boolean; // Left pinky G# lever
  rh1: boolean; // Right index
  rh2: boolean; // Right middle
  rh3: boolean; // Right ring
  dSharp: boolean; // Right pinky Eb/D# key (almost always pressed)
  footC: boolean; // Low C roller
  footCSharp: boolean; // Low C# roller
}

// Standard tunings in MIDI note numbers
const GUITAR_OPEN_MIDI = [40, 45, 50, 55, 59, 64]; // E2 A2 D3 G3 B3 E4
const GUITAR_STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'];

const UKULELE_OPEN_MIDI = [67, 60, 64, 69]; // G4 C4 E4 A4
const UKULELE_STRING_NAMES = ['G', 'C', 'E', 'A'];

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Curated open guitar shapes for common chords
const OPEN_GUITAR_VOICINGS: Record<string, { frets: number[]; barreFret?: number }> = {
  '0:': { frets: [-1, 3, 2, 0, 1, 0] }, // C
  '0:m': { frets: [-1, 3, 5, 5, 4, 3], barreFret: 3 }, // Cm
  '0:7': { frets: [-1, 3, 2, 3, 1, 0] }, // C7
  '0:maj7': { frets: [-1, 3, 2, 0, 0, 0] }, // Cmaj7
  '0:m7': { frets: [-1, 3, 5, 3, 4, 3], barreFret: 3 }, // Cm7
  '0:sus2': { frets: [-1, 3, 0, 0, 1, 3] }, // Csus2
  '0:sus4': { frets: [-1, 3, 3, 0, 1, 1] }, // Csus4
  '2:': { frets: [-1, -1, 0, 2, 3, 2] }, // D
  '2:m': { frets: [-1, -1, 0, 2, 3, 1] }, // Dm
  '2:7': { frets: [-1, -1, 0, 2, 1, 2] }, // D7
  '2:maj7': { frets: [-1, -1, 0, 2, 2, 2] }, // Dmaj7
  '2:m7': { frets: [-1, -1, 0, 2, 1, 1] }, // Dm7
  '2:sus2': { frets: [-1, -1, 0, 2, 3, 0] }, // Dsus2
  '2:sus4': { frets: [-1, -1, 0, 2, 3, 3] }, // Dsus4
  '4:': { frets: [0, 2, 2, 1, 0, 0] }, // E
  '4:m': { frets: [0, 2, 2, 0, 0, 0] }, // Em
  '4:7': { frets: [0, 2, 0, 1, 0, 0] }, // E7
  '4:maj7': { frets: [0, 2, 1, 1, 0, 0] }, // Emaj7
  '4:m7': { frets: [0, 2, 0, 0, 0, 0] }, // Em7
  '4:sus4': { frets: [0, 2, 2, 2, 0, 0] }, // Esus4
  '5:': { frets: [1, 3, 3, 2, 1, 1], barreFret: 1 }, // F
  '5:maj7': { frets: [-1, -1, 3, 2, 1, 0] }, // Fmaj7
  '7:': { frets: [3, 2, 0, 0, 0, 3] }, // G
  '7:7': { frets: [3, 2, 0, 0, 0, 1] }, // G7
  '7:maj7': { frets: [3, 2, 0, 0, 0, 2] }, // Gmaj7
  '7:sus4': { frets: [3, 3, 0, 0, 1, 3] }, // Gsus4
  '9:': { frets: [-1, 0, 2, 2, 2, 0] }, // A
  '9:m': { frets: [-1, 0, 2, 2, 1, 0] }, // Am
  '9:7': { frets: [-1, 0, 2, 0, 2, 0] }, // A7
  '9:maj7': { frets: [-1, 0, 2, 1, 2, 0] }, // Amaj7
  '9:m7': { frets: [-1, 0, 2, 0, 1, 0] }, // Am7
  '9:sus2': { frets: [-1, 0, 2, 2, 0, 0] }, // Asus2
  '9:sus4': { frets: [-1, 0, 2, 2, 3, 0] }, // Asus4
};

// Movable E-shape (root on 6th string, E=4) and A-shape (root on 5th string, A=9)
const E_SHAPE_OFFSETS: Record<ChordQuality, number[]> = {
  '': [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  maj7: [0, 2, 1, 1, 0, -1],
  m7: [0, 2, 0, 0, 0, 0],
  sus2: [0, 2, 4, 4, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
  dim: [0, -1, 2, 0, -1, -1],
  aug: [0, 3, 2, 1, 1, -1],
  '5': [0, 2, 2, -1, -1, -1],
};

const A_SHAPE_OFFSETS: Record<ChordQuality, number[]> = {
  '': [-1, 0, 2, 2, 2, 0],
  m: [-1, 0, 2, 2, 1, 0],
  '7': [-1, 0, 2, 0, 2, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  dim: [-1, 0, 1, 2, 1, -1],
  aug: [-1, 0, 3, 2, 2, 1],
  '5': [-1, 0, 2, 2, -1, -1],
};

function computeBaseFret(frets: number[]): number {
  const pressed = frets.filter((f) => f > 0);
  if (pressed.length === 0) return 1;
  const minFret = Math.min(...pressed);
  const maxFret = Math.max(...pressed);
  if (maxFret <= 4) return 1;
  return minFret;
}

function fretsToMidi(frets: number[], openMidi: number[]): number[] {
  const out: number[] = [];
  frets.forEach((fret, idx) => {
    if (fret >= 0) {
      out.push(openMidi[idx] + fret);
    }
  });
  return out;
}

export function getGuitarChordVoicing(
  rootPc: number,
  quality: ChordQuality,
  capo = 0
): FrettedChordVoicing {
  const safeCapo = Math.max(0, Math.min(11, Math.round(capo)));
  const normRoot = (((rootPc - safeCapo) % 12) + 12) % 12;
  const openHit = OPEN_GUITAR_VOICINGS[`${normRoot}:${quality}`];
  if (openHit) {
    return {
      frets: openHit.frets,
      baseFret: computeBaseFret(openHit.frets),
      barreFret: openHit.barreFret,
      capoFret: safeCapo,
      isOpenShape: !openHit.barreFret,
      stringNames: GUITAR_STRING_NAMES,
      midiPitches: fretsToMidi(openHit.frets, GUITAR_OPEN_MIDI).map((p) => p + safeCapo),
    };
  }

  // Choose whichever movable shape (E-shape vs A-shape) sits lower on the neck
  const eFret = (normRoot - 4 + 12) % 12 || 12; // F=1..E=12
  const aFret = (normRoot - 9 + 12) % 12 || 12; // Bb=1..A=12

  const useAShape = aFret <= eFret && aFret <= 8;
  const anchorFret = useAShape ? aFret : eFret;
  const template = useAShape ? A_SHAPE_OFFSETS[quality] : E_SHAPE_OFFSETS[quality];

  const frets = template.map((offset) => (offset < 0 ? -1 : anchorFret + offset));
  const barreFret =
    quality !== 'dim' && quality !== '5' && anchorFret > 0 ? anchorFret : undefined;

  return {
    frets,
    baseFret: computeBaseFret(frets),
    barreFret,
    capoFret: safeCapo,
    isOpenShape: false,
    stringNames: GUITAR_STRING_NAMES,
    midiPitches: fretsToMidi(frets, GUITAR_OPEN_MIDI).map((p) => p + safeCapo),
  };
}

/**
 * Finds the lowest practical capo fret (0..9) that yields the easiest open-chord guitar shapes.
 */
export function findBestGuitarCapo(progression: ChordSegment[]): number {
  if (progression.length === 0) return 0;

  let bestCapo = 0;
  let bestScore = -Infinity;

  for (let capo = 0; capo <= 9; capo++) {
    let totalDur = 0;
    let openDur = 0;
    let fretCost = 0;

    for (const seg of progression) {
      const dur = Math.max(0.25, seg.end - seg.start);
      totalDur += dur;
      const voicing = getGuitarChordVoicing(seg.rootPc, seg.quality, capo);
      if (voicing.isOpenShape) {
        openDur += dur;
      } else if (!voicing.barreFret && voicing.baseFret <= 3) {
        openDur += dur * 0.65;
      }
      fretCost += dur * voicing.baseFret;
    }

    const openRatio = totalDur > 0 ? openDur / totalDur : 0;
    const avgBaseFret = totalDur > 0 ? fretCost / totalDur : 1;
    // Favor open shapes strongly, with a gentle preference for lower capo frets on ties
    const score = openRatio * 10 - capo * 0.14 - avgBaseFret * 0.25;

    if (score > bestScore) {
      bestScore = score;
      bestCapo = capo;
    }
  }

  return bestCapo;
}

// Curated open Ukulele (G-C-E-A) voicings
const OPEN_UKULELE_VOICINGS: Record<string, { frets: number[]; barreFret?: number }> = {
  '0:': { frets: [0, 0, 0, 3] }, // C
  '0:m': { frets: [0, 3, 3, 3], barreFret: 3 }, // Cm
  '0:7': { frets: [0, 0, 0, 1] }, // C7
  '0:maj7': { frets: [0, 0, 0, 2] }, // Cmaj7
  '0:m7': { frets: [3, 3, 3, 3], barreFret: 3 }, // Cm7
  '0:sus2': { frets: [0, 2, 3, 3] }, // Csus2
  '0:sus4': { frets: [0, 0, 1, 3] }, // Csus4
  '2:': { frets: [2, 2, 2, 0] }, // D
  '2:m': { frets: [2, 2, 1, 0] }, // Dm
  '2:7': { frets: [2, 2, 2, 3] }, // D7
  '2:maj7': { frets: [2, 2, 2, 4] }, // Dmaj7
  '2:m7': { frets: [2, 2, 1, 3] }, // Dm7
  '2:sus2': { frets: [2, 2, 0, 0] }, // Dsus2
  '2:sus4': { frets: [0, 2, 3, 0] }, // Dsus4
  '4:': { frets: [4, 4, 4, 2] }, // E
  '4:m': { frets: [0, 4, 3, 2] }, // Em
  '4:7': { frets: [1, 2, 0, 2] }, // E7
  '4:maj7': { frets: [1, 3, 0, 2] }, // Emaj7
  '4:m7': { frets: [0, 2, 0, 2] }, // Em7
  '5:': { frets: [2, 0, 1, 0] }, // F
  '5:m': { frets: [1, 0, 1, 3] }, // Fm
  '5:7': { frets: [2, 3, 1, 0] }, // F7
  '5:maj7': { frets: [2, 4, 1, 3] }, // Fmaj7
  '5:m7': { frets: [1, 3, 1, 3] }, // Fm7
  '7:': { frets: [0, 2, 3, 2] }, // G
  '7:m': { frets: [0, 2, 3, 1] }, // Gm
  '7:7': { frets: [0, 2, 1, 2] }, // G7
  '7:maj7': { frets: [0, 2, 2, 2] }, // Gmaj7
  '7:m7': { frets: [0, 2, 1, 1] }, // Gm7
  '7:sus2': { frets: [0, 2, 3, 0] }, // Gsus2
  '7:sus4': { frets: [0, 2, 3, 3] }, // Gsus4
  '9:': { frets: [2, 1, 0, 0] }, // A
  '9:m': { frets: [2, 0, 0, 0] }, // Am
  '9:7': { frets: [0, 1, 0, 0] }, // A7
  '9:maj7': { frets: [1, 1, 0, 0] }, // Amaj7
  '9:m7': { frets: [0, 0, 0, 0] }, // Am7
  '9:sus2': { frets: [2, 4, 5, 2] }, // Asus2
  '9:sus4': { frets: [2, 2, 0, 0] }, // Asus4
  '10:': { frets: [3, 2, 1, 1], barreFret: 1 }, // Bb
  '10:m': { frets: [3, 1, 1, 1], barreFret: 1 }, // Bbm
  '10:7': { frets: [1, 2, 1, 1], barreFret: 1 }, // Bb7
  '11:': { frets: [4, 3, 2, 2], barreFret: 2 }, // B
  '11:m': { frets: [4, 2, 2, 2], barreFret: 2 }, // Bm
  '11:7': { frets: [2, 3, 2, 2], barreFret: 2 }, // B7
  '11:m7': { frets: [2, 2, 2, 2], barreFret: 2 }, // Bm7
};

// Movable C-shape / A-shape ukulele patterns (C=0, A=9)
const UKULELE_A_OFFSETS: Record<ChordQuality, number[]> = {
  '': [2, 1, 0, 0],
  m: [2, 0, 0, 0],
  '7': [0, 1, 0, 0],
  maj7: [1, 1, 0, 0],
  m7: [0, 0, 0, 0],
  sus2: [2, 4, 5, 2],
  sus4: [2, 2, 0, 0],
  dim: [2, 3, 2, 3],
  aug: [2, 1, 1, 0],
  '5': [2, 4, 0, 0],
};

export function getUkuleleChordVoicing(
  rootPc: number,
  quality: ChordQuality,
  capo = 0
): FrettedChordVoicing {
  const safeCapo = Math.max(0, Math.min(11, Math.round(capo)));
  const normRoot = (((rootPc - safeCapo) % 12) + 12) % 12;
  const openHit = OPEN_UKULELE_VOICINGS[`${normRoot}:${quality}`];
  if (openHit) {
    return {
      frets: openHit.frets,
      baseFret: computeBaseFret(openHit.frets),
      barreFret: openHit.barreFret,
      capoFret: safeCapo,
      isOpenShape: !openHit.barreFret,
      stringNames: UKULELE_STRING_NAMES,
      midiPitches: fretsToMidi(openHit.frets, UKULELE_OPEN_MIDI).map((p) => p + safeCapo),
    };
  }

  // Transpose from A=9 shape upward
  const shift = (normRoot - 9 + 12) % 12 || 12;
  const pattern = UKULELE_A_OFFSETS[quality];
  const frets = pattern.map((f) => f + shift);
  const barreFret = shift > 0 ? shift : undefined;

  return {
    frets,
    baseFret: computeBaseFret(frets),
    barreFret,
    capoFret: safeCapo,
    isOpenShape: false,
    stringNames: UKULELE_STRING_NAMES,
    midiPitches: fretsToMidi(frets, UKULELE_OPEN_MIDI).map((p) => p + safeCapo),
  };
}

// Concert Flute fingering chart for pitch classes 0..11 in the primary middle register (C5=72 .. B5=83)
// Plus D4..B4 adjustment: standard middle octave D5..C#6 is clean & idiomatic for chord arpeggios
const FLUTE_FINGERING_BY_PC: Array<Omit<FluteToneFingering, 'noteName' | 'midiPitch'>> = [
  // 0: C5
  { thumbB: false, lh1: true, lh2: false, lh3: false, gSharp: false, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 1: C#5
  { thumbB: false, lh1: false, lh2: false, lh3: false, gSharp: false, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 2: D5
  { thumbB: true, lh1: false, lh2: true, lh3: true, gSharp: false, rh1: true, rh2: true, rh3: true, dSharp: false, footC: false, footCSharp: false },
  // 3: D#5 / Eb5
  { thumbB: true, lh1: false, lh2: true, lh3: true, gSharp: false, rh1: true, rh2: true, rh3: true, dSharp: true, footC: false, footCSharp: false },
  // 4: E5
  { thumbB: true, lh1: true, lh2: true, lh3: true, gSharp: false, rh1: true, rh2: true, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 5: F5
  { thumbB: true, lh1: true, lh2: true, lh3: true, gSharp: false, rh1: true, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 6: F#5
  { thumbB: true, lh1: true, lh2: true, lh3: true, gSharp: false, rh1: false, rh2: false, rh3: true, dSharp: true, footC: false, footCSharp: false },
  // 7: G5
  { thumbB: true, lh1: true, lh2: true, lh3: true, gSharp: false, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 8: G#5
  { thumbB: true, lh1: true, lh2: true, lh3: true, gSharp: true, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 9: A5
  { thumbB: true, lh1: true, lh2: true, lh3: false, gSharp: false, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 10: A#5 / Bb5
  { thumbB: true, lh1: true, lh2: false, lh3: false, gSharp: false, rh1: true, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
  // 11: B5
  { thumbB: true, lh1: true, lh2: false, lh3: false, gSharp: false, rh1: false, rh2: false, rh3: false, dSharp: true, footC: false, footCSharp: false },
];

const QUALITY_INTERVALS: Record<ChordQuality, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  '5': [0, 7],
};

export function getFluteChordArpeggio(
  rootPc: number,
  quality: ChordQuality
): FluteToneFingering[] {
  const normRoot = ((rootPc % 12) + 12) % 12;
  const intervals = QUALITY_INTERVALS[quality] || [0, 4, 7];

  return intervals.map((iv) => {
    const pc = (normRoot + iv) % 12;
    const midiPitch = 72 + normRoot + iv; // Middle-to-upper flute register (C5..E6)
    return {
      noteName: `${SHARP_NAMES[pc]}5`,
      midiPitch,
      ...FLUTE_FINGERING_BY_PC[pc],
    };
  });
}

export function getPianoChordKeys(
  rootPc: number,
  quality: ChordQuality
): { rootPitch: number; midiPitches: number[] } {
  const normRoot = ((rootPc % 12) + 12) % 12;
  const intervals = QUALITY_INTERVALS[quality] || [0, 4, 7];
  // Voice neatly inside a 2-octave keyboard window (C4=60 .. B5=83)
  const rootPitch = 60 + normRoot;
  const midiPitches = intervals.map((iv) => rootPitch + iv);
  return { rootPitch, midiPitches };
}
