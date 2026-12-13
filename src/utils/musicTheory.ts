import type { InstrumentFamily, MidiNote, MidiTrack, PlaybackSource, TranscriptionProject } from '../types/midi';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiPitchToName(pitch: number): string {
  const octave = Math.floor(pitch / 12) - 1;
  const name = NOTE_NAMES[((pitch % 12) + 12) % 12];
  return `${name}${octave}`;
}

export function midiPitchToFreq(pitch: number): number {
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatDurationShort(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function isTrackAudible(track: MidiTrack, allTracks: MidiTrack[]): boolean {
  const anySolo = allTracks.some((t) => t.solo);
  if (anySolo) {
    return track.solo && !track.muted;
  }
  return !track.muted;
}

// Key signature accidentals count (positive = sharps, negative = flats)
export function getKeySignatureInfo(keySignature: string): { count: number; isSharp: boolean } {
  const normalized = keySignature.trim();
  const sharpMap: Record<string, number> = {
    'C Major': 0, 'A Minor': 0,
    'G Major': 1, 'E Minor': 1,
    'D Major': 2, 'B Minor': 2,
    'A Major': 3, 'F# Minor': 3,
    'E Major': 4, 'C# Minor': 4,
    'B Major': 5, 'G# Minor': 5,
    'F# Major': 6, 'D# Minor': 6,
  };
  const flatMap: Record<string, number> = {
    'F Major': 1, 'D Minor': 1,
    'Bb Major': 2, 'G Minor': 2,
    'Eb Major': 3, 'C Minor': 3,
    'Ab Major': 4, 'F Minor': 4,
    'Db Major': 5, 'Bb Minor': 5,
    'Gb Major': 6, 'Eb Minor': 6,
  };
  if (normalized in sharpMap) return { count: sharpMap[normalized], isSharp: true };
  if (normalized in flatMap) return { count: flatMap[normalized], isSharp: false };
  return { count: 0, isSharp: true };
}

// Convert MIDI pitch to diatonic staff step (C4 = 28)
// C=0, D=1, E=2, F=3, G=4, A=5, B=6 per octave
const PITCH_TO_DIATONIC: Array<{ stepOffset: number; accidental: 'sharp' | null }> = [
  { stepOffset: 0, accidental: null },    // C
  { stepOffset: 0, accidental: 'sharp' }, // C#
  { stepOffset: 1, accidental: null },    // D
  { stepOffset: 1, accidental: 'sharp' }, // D#
  { stepOffset: 2, accidental: null },    // E
  { stepOffset: 3, accidental: null },    // F
  { stepOffset: 3, accidental: 'sharp' }, // F#
  { stepOffset: 4, accidental: null },    // G
  { stepOffset: 4, accidental: 'sharp' }, // G#
  { stepOffset: 5, accidental: null },    // A
  { stepOffset: 5, accidental: 'sharp' }, // A#
  { stepOffset: 6, accidental: null },    // B
];

export function midiPitchToDiatonic(pitch: number): { step: number; accidental: 'sharp' | null } {
  const octave = Math.floor(pitch / 12) - 1;
  const pc = ((pitch % 12) + 12) % 12;
  const info = PITCH_TO_DIATONIC[pc];
  return {
    step: octave * 7 + info.stepOffset,
    accidental: info.accidental,
  };
}

export type RhythmicDivision = 'whole' | 'half' | 'quarter' | 'eighth' | '16th';

export interface QuantizedNoteGroup {
  startBeat: number; // relative to measure start (0..beatsPerMeasure)
  durationBeats: number;
  division: RhythmicDivision;
  dotted: boolean;
  notes: MidiNote[];
}

export function quantizeDurationToNotation(beats: number): { division: RhythmicDivision; dotted: boolean } {
  if (beats >= 3.5) return { division: 'whole', dotted: false };
  if (beats >= 2.75) return { division: 'half', dotted: true };
  if (beats >= 1.75) return { division: 'half', dotted: false };
  if (beats >= 1.35) return { division: 'quarter', dotted: true };
  if (beats >= 0.85) return { division: 'quarter', dotted: false };
  if (beats >= 0.65) return { division: 'eighth', dotted: true };
  if (beats >= 0.4) return { division: 'eighth', dotted: false };
  return { division: '16th', dotted: false };
}

export function extractWaveformPeaks(buffer: AudioBuffer, bucketCount: number): Float32Array {
  const peaks = new Float32Array(bucketCount);
  const channelData = buffer.getChannelData(0);
  const totalSamples = channelData.length;
  const step = Math.max(1, Math.floor(totalSamples / bucketCount));

  for (let i = 0; i < bucketCount; i++) {
    const start = i * step;
    const end = Math.min(totalSamples, start + step);
    let maxVal = 0;
    const stride = Math.max(1, Math.floor((end - start) / 64));
    for (let j = start; j < end; j += stride) {
      const abs = Math.abs(channelData[j]);
      if (abs > maxVal) maxVal = abs;
    }
    peaks[i] = maxVal;
  }
  return peaks;
}

export function getInstrumentFamilyLabel(family: InstrumentFamily): string {
  const labels: Record<InstrumentFamily, string> = {
    piano: 'Keys & Piano',
    guitar: 'Guitar',
    bass: 'Bass',
    strings: 'Strings',
    brass: 'Brass',
    woodwind: 'Woodwind',
    synth: 'Synth',
    vocal: 'Vocal / Lead',
    drums: 'Drums & Percussion',
  };
  return labels[family] || 'Instrument';
}

export function getBeatPosition(
  currentTimeSec: number,
  bpm: number,
  beatsPerBar: number
): { bar: number; beat: number } {
  const safeBpm = Math.max(40, Math.min(240, bpm || 120));
  const safeBeatsPerBar = Math.max(1, beatsPerBar || 4);
  const beatDur = 60 / safeBpm;
  const totalBeats = Math.floor(Math.max(0, currentTimeSec) / beatDur);
  return {
    bar: Math.floor(totalBeats / safeBeatsPerBar) + 1,
    beat: (totalBeats % safeBeatsPerBar) + 1,
  };
}

/**
 * Measure real song BPM from a decoded AudioBuffer using 5ms RMS onset flux
 * and fractional-lag autocorrelation across 60..190 BPM.
 */
export function detectAudioBpm(buffer: AudioBuffer): number | null {
  try {
    const channel = buffer.getChannelData(0);
    const sampleRate = buffer.sampleRate;
    const frameSize = Math.max(128, Math.floor(sampleRate * 0.005)); // ~5ms frames (200 Hz)
    const totalFrames = Math.floor(channel.length / frameSize);
    if (totalFrames < 160) return null;

    // Scan up to 90s of audio starting after any silent lead-in
    const rawEnergies = new Float32Array(totalFrames);
    let peakEnergy = 0;
    for (let f = 0; f < totalFrames; f++) {
      let sum = 0;
      const offset = f * frameSize;
      for (let i = 0; i < frameSize; i++) {
        const s = channel[offset + i];
        sum += s * s;
      }
      const rms = Math.sqrt(sum / frameSize);
      rawEnergies[f] = rms;
      if (rms > peakEnergy) peakEnergy = rms;
    }

    if (peakEnergy <= 1e-6) return null;

    let startFrame = 0;
    const silenceThreshold = peakEnergy * 0.04;
    while (startFrame < totalFrames - 160 && rawEnergies[startFrame] < silenceThreshold) {
      startFrame++;
    }

    const maxAnalysisFrames = Math.floor(90 / 0.005);
    const numFrames = Math.min(totalFrames - startFrame, maxAnalysisFrames);
    if (numFrames < 160) return null;

    // Adaptive onset flux: energy rise above short local moving average
    const onsets = new Float32Array(numFrames);
    const avgWindow = 6; // 30ms local baseline
    for (let f = 1; f < numFrames; f++) {
      let localSum = 0;
      const wStart = Math.max(0, f - avgWindow);
      for (let w = wStart; w < f; w++) {
        localSum += rawEnergies[startFrame + w];
      }
      const localMean = localSum / Math.max(1, f - wStart);
      const diff = rawEnergies[startFrame + f] - Math.max(rawEnergies[startFrame + f - 1], localMean);
      onsets[f] = diff > 0 ? diff : 0;
    }

    const frameRate = sampleRate / frameSize;
    const sampleOnset = (pos: number): number => {
      const i0 = Math.floor(pos);
      if (i0 < 0 || i0 >= numFrames - 1) return 0;
      const frac = pos - i0;
      return onsets[i0] * (1 - frac) + onsets[i0 + 1] * frac;
    };

    const scoreLag = (exactLag: number): number => {
      if (exactLag <= 2 || exactLag >= numFrames - 2) return 0;
      const iLag = Math.floor(exactLag);
      const frac = exactLag - iLag;
      const count = numFrames - iLag - 1;
      if (count <= 0) return 0;
      let corr = 0;
      for (let i = 0; i < count; i++) {
        const delayed = onsets[i + iLag] * (1 - frac) + onsets[i + iLag + 1] * frac;
        corr += onsets[i] * delayed;
      }
      return corr / count;
    };

    let bestBpm = 120;
    let bestScore = -1;

    for (let bpm = 60; bpm <= 190; bpm++) {
      const exactLag = (60 / bpm) * frameRate;
      if (exactLag <= 2 || exactLag >= numFrames - 2) continue;

      const c1 = scoreLag(exactLag);
      const c2 = exactLag * 2 < numFrames - 2 ? scoreLag(exactLag * 2) : c1 * 0.5;
      const cHalf = exactLag * 0.5 > 4 ? scoreLag(exactLag * 0.5) : 0;

      // Combine fundamental pulse + double-bar reinforcement + subtle subdivision check
      let score = c1 * 0.62 + c2 * 0.28 + cHalf * 0.1;

      // Gentle tie-breaker only for octave ambiguity toward typical musical tempos (80..150 BPM)
      if (bpm < 78) score *= 0.96;
      else if (bpm > 158) score *= 0.96;

      // Micro-nudge at exact 0.0001 scale only to avoid arbitrary float noise
      const tinyCenter = 1 - Math.abs(bpm - 120) * 0.00005;
      score *= tinyCenter;

      if (score > bestScore && sampleOnset(exactLag) >= 0) {
        bestScore = score;
        bestBpm = bpm;
      }
    }

    return bestScore > 0 ? bestBpm : null;
  } catch {
    return null;
  }
}


