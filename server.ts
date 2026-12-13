import 'dotenv/config';
import express from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { GoogleGenAI, ThinkingLevel, Type, createPartFromUri } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const MAX_UPLOAD_MB = Math.max(10, Number(process.env.MAX_UPLOAD_MB) || 40);
const MAX_FILE_SIZE_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const MAX_DURATION_SECONDS = 240; // 4 minutes
const UPLOAD_TIMEOUT_SECONDS = Math.max(60, Number(process.env.UPLOAD_TIMEOUT_SECONDS) || 350);
const UPLOAD_TIMEOUT_MS = UPLOAD_TIMEOUT_SECONDS * 1000; // 350s default
const INLINE_THRESHOLD_BYTES = 12 * 1024 * 1024; // Use Gemini File API above 12 MB
const UPLOAD_STAGE_DIR = process.env.LOCAL_STORAGE_DIR?.trim()
  ? path.resolve(process.env.LOCAL_STORAGE_DIR.trim())
  : os.tmpdir();

if (!fs.existsSync(UPLOAD_STAGE_DIR)) {
  fs.mkdirSync(UPLOAD_STAGE_DIR, { recursive: true });
}

const TRACK_COLORS = [
  '#4F46E5', // Indigo
  '#0D9488', // Teal
  '#D97706', // Amber
  '#E11D48', // Rose
  '#059669', // Emerald
  '#7C3AED', // Violet
  '#0284C7', // Sky
  '#EA580C', // Orange
];

const EXTENSION_MIME_MAP: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
};

const VALID_FAMILIES = new Set([
  'piano',
  'guitar',
  'bass',
  'strings',
  'brass',
  'woodwind',
  'synth',
  'vocal',
  'drums',
]);

const DEFAULT_PROGRAM_BY_FAMILY: Record<string, number> = {
  piano: 0,
  guitar: 24,
  bass: 33,
  strings: 48,
  brass: 61,
  woodwind: 73,
  synth: 81,
  vocal: 53,
  drums: 0,
};

const DEFAULT_CLEF_BY_FAMILY: Record<string, 'treble' | 'bass' | 'grand' | 'percussion'> = {
  piano: 'grand',
  guitar: 'treble',
  bass: 'bass',
  strings: 'treble',
  brass: 'treble',
  woodwind: 'treble',
  synth: 'treble',
  vocal: 'treble',
  drums: 'percussion',
};

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function resolveMimeType(originalName: string, reportedMime: string): string | null {
  const ext = path.extname(originalName).toLowerCase();
  if (EXTENSION_MIME_MAP[ext]) {
    return EXTENSION_MIME_MAP[ext];
  }
  const cleanMime = (reportedMime || '').toLowerCase().split(';')[0].trim();
  if (cleanMime === 'audio/mp3' || cleanMime === 'audio/mpeg') return 'audio/mpeg';
  if (cleanMime === 'audio/wav' || cleanMime === 'audio/wave' || cleanMime === 'audio/x-wav') return 'audio/wav';
  if (cleanMime === 'audio/ogg' || cleanMime === 'application/ogg') return 'audio/ogg';
  if (cleanMime === 'audio/aiff' || cleanMime === 'audio/x-aiff') return 'audio/aiff';
  if (cleanMime === 'audio/mp4' || cleanMime === 'audio/m4a' || cleanMime === 'audio/x-m4a') return 'audio/mp4';
  if (cleanMime === 'audio/aac' || cleanMime === 'audio/aacp') return 'audio/aac';
  if (cleanMime.startsWith('audio/')) return cleanMime;
  return null;
}

function isDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & reserved
  return false;
}

function isDisallowedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ver = net.isIP(clean);
  if (ver === 4) {
    return isDisallowedIpv4(clean);
  }
  if (ver === 6) {
    if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:0' || clean === '0:0:0:0:0:0:0:1') {
      return true;
    }
    if (clean.startsWith('::ffff:') || clean.startsWith('0:0:0:0:0:ffff:')) {
      const suffix = clean.split('ffff:')[1] || '';
      if (net.isIP(suffix) === 4) {
        return isDisallowedIpv4(suffix);
      }
      const hexParts = suffix.split(':');
      if (hexParts.length === 2 && hexParts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        const mappedIpv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isDisallowedIpv4(mappedIpv4);
      }
      return true;
    }
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // ULA fc00::/7
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (clean.startsWith('ff')) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function normalizeShareAudioUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'drive.google.com') {
      const fileMatch = u.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (fileMatch) {
        return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileMatch[1])}`;
      }
      if (u.pathname === '/open' && u.searchParams.get('id')) {
        return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(u.searchParams.get('id')!)}`;
      }
    }
    if (u.hostname === 'www.dropbox.com' || u.hostname === 'dropbox.com') {
      u.searchParams.set('dl', '1');
      return u.toString();
    }
  } catch {
    // Let strict validation handle malformed URLs
  }
  return rawUrl;
}

async function assertSafeRemoteAudioUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || rawUrl.length > 2048) {
    throw new Error('Please enter a valid audio URL (max 2048 characters).');
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format. Please include https:// or http://.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// audio links are supported.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Audio links containing embedded credentials are not allowed.');
  }

  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new Error('Only standard web ports (80/443) are supported for audio links.');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or internal network addresses cannot be imported.');
  }

  if (net.isIP(host)) {
    if (isDisallowedIp(host)) {
      throw new Error('Private or reserved IP addresses cannot be imported.');
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`Could not resolve host "${host}". Check the link and try again.`);
  }

  if (!records || records.length === 0) {
    throw new Error(`Could not resolve host "${host}".`);
  }

  for (const rec of records) {
    if (isDisallowedIp(rec.address)) {
      throw new Error('Audio link resolves to a restricted network address.');
    }
  }

  return parsed;
}

function extractFilenameFromUrlAndHeaders(finalUrl: URL, contentDisposition: string | null, mimeType: string): string {
  if (contentDisposition) {
    const match = contentDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    if (match?.[1]) {
      let decodedName = match[1];
      try {
        decodedName = decodeURIComponent(match[1]);
      } catch {
        // Keep raw header value if percent-encoding is malformed
      }
      const safe = decodedName.replace(/[^a-zA-Z0-9._-]/g, '_').trim();
      if (safe) return safe;
    }
  }
  const base = path.basename(finalUrl.pathname || '').replace(/[^a-zA-Z0-9._-]/g, '_').trim();
  if (base && path.extname(base)) return base;
  const extEntry = Object.entries(EXTENSION_MIME_MAP).find(([, m]) => m === mimeType);
  const ext = extEntry ? extEntry[0] : '.mp3';
  return `${base || 'imported-audio'}${ext}`;
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOAD_STAGE_DIR);
    },
    filename: (_req, file, cb) => {
      const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '') || '.audio';
      cb(null, `stemscore-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`);
    },
  }),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
  },
});

const transcriptionResponseSchema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: 'Clean musical title derived from the filename or composition character.',
    },
    tempoBpm: {
      type: Type.INTEGER,
      description: 'Estimated tempo in beats per minute (40 to 220).',
    },
    timeSignatureNumerator: {
      type: Type.INTEGER,
      description: 'Beats per measure (e.g. 4, 3, 6).',
    },
    timeSignatureDenominator: {
      type: Type.INTEGER,
      description: 'Beat unit (e.g. 4, 8).',
    },
    keySignature: {
      type: Type.STRING,
      description: 'Detected musical key signature (e.g. "C Major", "A Minor", "G Major", "F Major").',
    },
    summary: {
      type: Type.STRING,
      description: 'One concise sentence describing the detected instrumentation and musical arrangement.',
    },
    tracks: {
      type: Type.ARRAY,
      description: 'Separate MIDI tracks, one per detected instrument in the audio.',
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Human-readable instrument track name (e.g. "Acoustic Grand Piano", "Electric Bass", "Drum Kit").',
          },
          instrumentFamily: {
            type: Type.STRING,
            description: 'One of: piano, guitar, bass, strings, brass, woodwind, synth, vocal, drums.',
          },
          midiProgram: {
            type: Type.INTEGER,
            description: 'General MIDI program number 0-127 (0 for drums).',
          },
          notes: {
            type: Type.ARRAY,
            description: 'Chronological MIDI note events for this instrument across the full audio duration.',
            items: {
              type: Type.OBJECT,
              properties: {
                pitch: {
                  type: Type.INTEGER,
                  description: 'MIDI note number (21=A0 to 108=C8; for drums use GM drum pitches like 36=kick, 38=snare, 42=closed hat, 46=open hat, 49=crash).',
                },
                start: {
                  type: Type.NUMBER,
                  description: 'Note onset time in seconds from start of audio.',
                },
                duration: {
                  type: Type.NUMBER,
                  description: 'Note duration in seconds (minimum 0.05).',
                },
                velocity: {
                  type: Type.INTEGER,
                  description: 'MIDI velocity 1-127 reflecting note dynamics.',
                },
              },
              required: ['pitch', 'start', 'duration', 'velocity'],
            },
          },
        },
        required: ['name', 'instrumentFamily', 'midiProgram', 'notes'],
      },
    },
  },
  required: [
    'title',
    'tempoBpm',
    'timeSignatureNumerator',
    'timeSignatureDenominator',
    'keySignature',
    'summary',
    'tracks',
  ],
};

function sanitizeTranscription(
  raw: Record<string, unknown>,
  fileName: string,
  fileSizeBytes: number,
  measuredDuration: number,
  clientDetectedBpm = 0
) {
  const baseTitle = fileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled Audio';
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : baseTitle;
  const aiTempoBpm = Math.max(40, Math.min(240, Math.round(Number(raw.tempoBpm) || 120)));
  const hasValidClientBpm = Number.isFinite(clientDetectedBpm) && clientDetectedBpm >= 40 && clientDetectedBpm <= 240;
  const tempoBpm = hasValidClientBpm ? Math.round(clientDetectedBpm) : aiTempoBpm;
  const num = Number(raw.timeSignatureNumerator);
  const den = Number(raw.timeSignatureDenominator);
  const timeSignature = {
    numerator: [2, 3, 4, 5, 6, 7, 9, 12].includes(num) ? num : 4,
    denominator: [2, 4, 8, 16].includes(den) ? den : 4,
  };
  const keySignature =
    typeof raw.keySignature === 'string' && raw.keySignature.trim() ? raw.keySignature.trim() : 'C Major';
  const summary =
    typeof raw.summary === 'string' && raw.summary.trim()
      ? raw.summary.trim()
      : 'Multi-instrument MIDI transcription extracted from audio.';

  const rawTracks = Array.isArray(raw.tracks) ? raw.tracks : [];
  let maxNoteEnd = 0;
  let nextMelodicChannel = 0;

  const tracks = rawTracks
    .map((t: unknown, idx: number) => {
      if (!t || typeof t !== 'object') return null;
      const trackObj = t as Record<string, unknown>;
      const rawFamily = String(trackObj.instrumentFamily || 'piano').toLowerCase().trim();
      const instrumentFamily = VALID_FAMILIES.has(rawFamily) ? rawFamily : 'piano';
      const isDrums = instrumentFamily === 'drums';

      let midiChannel = 9;
      if (!isDrums) {
        if (nextMelodicChannel === 9) nextMelodicChannel++;
        midiChannel = nextMelodicChannel % 16;
        nextMelodicChannel++;
        if (nextMelodicChannel === 9) nextMelodicChannel++;
      }

      const rawProgram = Number(trackObj.midiProgram);
      const midiProgram = isDrums
        ? 0
        : Number.isFinite(rawProgram)
          ? Math.max(0, Math.min(127, Math.round(rawProgram)))
          : (DEFAULT_PROGRAM_BY_FAMILY[instrumentFamily] ?? 0);

      const rawNotes = Array.isArray(trackObj.notes) ? trackObj.notes : [];
      const maxAllowedDuration = measuredDuration > 0 ? measuredDuration : MAX_DURATION_SECONDS;

      const notes = rawNotes
        .map((n: unknown, noteIdx: number) => {
          if (!n || typeof n !== 'object') return null;
          const noteObj = n as Record<string, unknown>;
          const pitch = Math.max(21, Math.min(108, Math.round(Number(noteObj.pitch) || 60)));
          const start = Math.max(0, Number(noteObj.start) || 0);
          if (start >= maxAllowedDuration) return null;
          const rawDur = Math.max(0.05, Number(noteObj.duration) || 0.25);
          const duration = Math.min(rawDur, Math.max(0.05, maxAllowedDuration - start));
          const velocity = Math.max(20, Math.min(127, Math.round(Number(noteObj.velocity) || 85)));
          if (start + duration > maxNoteEnd) maxNoteEnd = start + duration;
          return {
            id: `t${idx}-n${noteIdx}`,
            pitch,
            start: Number(start.toFixed(3)),
            duration: Number(duration.toFixed(3)),
            velocity,
          };
        })
        .filter((n): n is NonNullable<typeof n> => n !== null)
        .sort((a, b) => a.start - b.start || a.pitch - b.pitch);

      if (notes.length === 0) return null;

      // Determine intelligent clef for piano/melodic tracks based on median pitch
      let clef = DEFAULT_CLEF_BY_FAMILY[instrumentFamily] ?? 'treble';
      if (instrumentFamily === 'piano' || instrumentFamily === 'synth') {
        const sortedPitches = [...notes].map((n) => n.pitch).sort((a, b) => a - b);
        const minP = sortedPitches[0];
        const maxP = sortedPitches[sortedPitches.length - 1];
        if (minP < 55 && maxP > 64) {
          clef = 'grand';
        } else if (maxP <= 60) {
          clef = 'bass';
        } else {
          clef = 'treble';
        }
      }

      const name =
        typeof trackObj.name === 'string' && trackObj.name.trim()
          ? trackObj.name.trim()
          : `Instrument ${idx + 1}`;

      return {
        id: `track-${idx + 1}`,
        name,
        instrumentFamily,
        midiProgram,
        midiChannel,
        clef,
        color: TRACK_COLORS[idx % TRACK_COLORS.length],
        notes,
        solo: false,
        muted: false,
        volume: 0.85,
      };
    })
    .filter((t): t is NonNullable<typeof t> => t !== null);

  const durationSeconds = measuredDuration > 0 ? measuredDuration : Math.max(4, Number(maxNoteEnd.toFixed(2)));

  return {
    id: `proj-${Date.now()}`,
    title,
    fileName,
    fileSizeBytes,
    durationSeconds,
    tempoBpm,
    detectedAudioBpm: tempoBpm,
    timeSignature,
    keySignature,
    summary,
    tracks,
    createdAt: new Date().toISOString(),
  };
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/import-audio-url', express.json({ limit: '16kb' }), async (req, res) => {
    const rawInput = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawInput) {
      return res.status(400).json({ error: 'Please paste an audio link to import.' });
    }

    try {
      let currentUrl = await assertSafeRemoteAudioUrl(normalizeShareAudioUrl(rawInput));
      let response: globalThis.Response | null = null;
      const maxRedirects = 4;

      for (let hop = 0; hop <= maxRedirects; hop++) {
        const resp = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(45_000),
          headers: {
            Accept: 'audio/*, application/ogg, application/octet-stream;q=0.8',
            'User-Agent': 'AudioToMidiConverter/1.0',
          },
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          if (!location) {
            throw new Error('Audio link returned an invalid redirect.');
          }
          const nextRaw = new URL(location, currentUrl).toString();
          currentUrl = await assertSafeRemoteAudioUrl(nextRaw);
          continue;
        }

        response = resp;
        break;
      }

      if (!response) {
        return res.status(400).json({ error: 'Too many redirects while fetching the audio link.' });
      }

      if (!response.ok) {
        return res.status(400).json({
          error: `Could not download audio from link (HTTP ${response.status}). Make sure the link is public and points directly to an audio file.`,
        });
      }

      const contentLength = Number(response.headers.get('content-length') || '0');
      if (contentLength > MAX_FILE_SIZE_BYTES) {
        return res.status(413).json({
          error: `Remote audio exceeds the ${MAX_UPLOAD_MB} MB limit.`,
        });
      }

      const rawMime = (response.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
      const urlExt = path.extname(currentUrl.pathname || '').toLowerCase();
      const disp = response.headers.get('content-disposition');
      const dispFilename = disp?.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i)?.[1] || '';
      const dispExt = path.extname(dispFilename).toLowerCase();

      let resolvedMime = resolveMimeType(dispFilename || currentUrl.pathname, rawMime);
      if (!resolvedMime && rawMime === 'application/octet-stream') {
        resolvedMime = EXTENSION_MIME_MAP[dispExt] || EXTENSION_MIME_MAP[urlExt] || null;
      }

      if (!resolvedMime) {
        if (rawMime.startsWith('text/html')) {
          return res.status(400).json({
            error:
              'This link points to a webpage rather than a direct audio file. Please paste a direct MP3, WAV, OGG, AIFF, M4A, or AAC link (or a publicly shared Google Drive/Dropbox file link).',
          });
        }
        return res.status(400).json({
          error: `Unsupported remote content type (${rawMime || 'unknown'}). Please link directly to an MP3, WAV, OGG, AIFF, M4A, or AAC file.`,
        });
      }

      const reader = response.body?.getReader();
      if (!reader) {
        return res.status(400).json({ error: 'Empty response received from the audio link.' });
      }

      const chunks: Uint8Array[] = [];
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_FILE_SIZE_BYTES) {
            await reader.cancel().catch(() => {});
            return res.status(413).json({
              error: `Remote audio exceeds the ${MAX_UPLOAD_MB} MB size limit.`,
            });
          }
          chunks.push(value);
        }
      }

      if (totalBytes === 0) {
        return res.status(400).json({ error: 'The audio link returned an empty file.' });
      }

      const fileBuffer = Buffer.concat(chunks, totalBytes);
      const safeFileName = extractFilenameFromUrlAndHeaders(currentUrl, disp, resolvedMime);

      res.setHeader('Content-Type', resolvedMime);
      res.setHeader('Content-Length', String(fileBuffer.byteLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Imported-Filename', encodeURIComponent(safeFileName));
      return res.send(fileBuffer);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to import audio from link.';
      return res.status(400).json({ error: message });
    }
  });

  app.post('/api/transcribe', (req, res) => {
    req.setTimeout(UPLOAD_TIMEOUT_MS);
    res.setTimeout(UPLOAD_TIMEOUT_MS, () => {
      if (!res.headersSent) {
        res.status(504).json({
          error: `Upload and transcription timed out after ${UPLOAD_TIMEOUT_SECONDS} seconds. Please tap Retry.`,
        });
      }
    });

    upload.single('audio')(req, res, async (uploadErr) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({
            error: `File exceeds the ${MAX_UPLOAD_MB} MB upload limit. Please select a smaller audio file.`,
          });
        }
        return res.status(400).json({ error: uploadErr.message || 'Audio upload failed.' });
      }

      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No audio file was provided.' });
      }

      const tempPath = file.path;
      let uploadedRemoteFileName: string | null = null;
      let ai: GoogleGenAI | null = null;

      try {
        const mimeType = resolveMimeType(file.originalname, file.mimetype);
        if (!mimeType) {
          return res.status(400).json({
            error: 'Unsupported file format. Please upload MP3, WAV, OGG, AIFF, M4A, or AAC.',
          });
        }

        const measuredDuration = Number(req.body?.durationSeconds) || 0;
        const clientDetectedBpm = Number(req.body?.detectedAudioBpm) || 0;
        if (measuredDuration > MAX_DURATION_SECONDS + 0.5) {
          return res.status(400).json({
            error: `Audio duration (${Math.round(measuredDuration)}s) exceeds the 4 minute (240 seconds) maximum.`,
          });
        }

        ai = getAiClient();

        const durationHint =
          measuredDuration > 0
            ? `The exact audio duration is ${measuredDuration.toFixed(2)} seconds. Ensure all note start times and durations stay strictly within 0.00 to ${measuredDuration.toFixed(2)} seconds and cover the full musical performance from beginning to end.`
            : 'Cover the full musical performance from 0.00 seconds to the end of the recording.';

        const tempoHint =
          clientDetectedBpm >= 40 && clientDetectedBpm <= 240
            ? `The measured tempo of the imported recording is ${Math.round(clientDetectedBpm)} BPM. Align tempoBpm and rhythmic note onset timing tightly to this imported audio pulse.`
            : 'Detect the most accurate tempoBpm directly from the audio pulse.';

        const promptText = `You are a master music transcriber, audio stem separator, and MIDI arranger.
Listen carefully to the uploaded audio recording and transcribe it into separate polyphonic MIDI tracks—one dedicated track for each distinct instrument you hear (for example: Acoustic Grand Piano, Electric Guitar, Electric Bass, Lead Vocal Melody, Strings Ensemble, Brass, Synth Lead, Drum Kit).

Rules for accurate transcription:
1. Separate instruments cleanly: chords/melody on piano or guitar belong in their instrument track, basslines in the bass track, vocal or lead melody in its own track, and rhythmic percussion in a drums track (with instrumentFamily: "drums" and GM drum MIDI pitches: 36 kick, 38 snare, 42 closed hi-hat, 46 open hi-hat, 49 crash, 45/47/50 toms).
2. Be musically faithful to the real rhythm, chords, bass movement, melody pitches, harmonies, and phrasing heard in the audio. Use realistic note onset times ("start" in seconds) and durations ("duration" in seconds).
3. Include every section of the piece rather than stopping after the first few seconds, capturing chord voicings and rhythmic patterns accurately so that playing the MIDI tracks alongside the original audio sounds cohesive and in tune.
4. ${tempoHint} Also detect the most accurate timeSignatureNumerator, timeSignatureDenominator, and keySignature.
5. ${durationHint}`;

        let mediaPart: ReturnType<typeof createPartFromUri> | { inlineData: { mimeType: string; data: string } };

        if (file.size <= INLINE_THRESHOLD_BYTES) {
          const buffer = await fs.promises.readFile(tempPath);
          mediaPart = {
            inlineData: {
              mimeType,
              data: buffer.toString('base64'),
            },
          };
        } else {
          const uploaded = await ai.files.upload({
            file: tempPath,
            config: { mimeType, displayName: file.originalname },
          });
          uploadedRemoteFileName = uploaded.name || null;

          let fileState = uploaded.state;
          let attempts = 0;
          while (fileState === 'PROCESSING' && attempts < 60 && uploaded.name) {
            await new Promise((r) => setTimeout(r, 1500));
            const checked = await ai.files.get({ name: uploaded.name });
            fileState = checked.state;
            attempts++;
          }
          if (fileState === 'FAILED') {
            throw new Error('Audio file processing failed on the transcription service.');
          }
          if (!uploaded.uri) {
            throw new Error('Uploaded audio URI missing from file service.');
          }
          mediaPart = createPartFromUri(uploaded.uri, uploaded.mimeType || mimeType);
        }

        const isTransientError = (err: unknown): boolean => {
          const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
          return (
            msg.includes('503') ||
            msg.includes('unavailable') ||
            msg.includes('high demand') ||
            msg.includes('overloaded') ||
            msg.includes('500') ||
            msg.includes('internal') ||
            msg.includes('econnreset') ||
            msg.includes('etimedout') ||
            msg.includes('fetch failed') ||
            msg.includes('socket hang up')
          );
        };

        const callModel = async (modelName: string, thinkingLevel: ThinkingLevel | null) => {
          return ai!.models.generateContent({
            model: modelName,
            contents: {
              parts: [mediaPart, { text: promptText }],
            },
            config: {
              systemInstruction:
                'You are a precision polyphonic audio-to-MIDI transcription engine. Always output valid JSON matching the requested schema with rich, accurate multi-track musical note events.',
              responseMimeType: 'application/json',
              responseSchema: transcriptionResponseSchema,
              ...(thinkingLevel
                ? { thinkingConfig: { thinkingLevel } }
                : {}),
            },
          });
        };

        const attemptsConfig: Array<{
          model: string;
          thinkingLevel: ThinkingLevel | null;
          delayMs: number;
        }> = [
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.MEDIUM, delayMs: 0 },
          { model: 'gemini-3.1-flash-lite', thinkingLevel: null, delayMs: 400 },
          { model: 'gemini-3.1-flash-lite', thinkingLevel: null, delayMs: 1200 },
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 1500 },
        ];

        let response: Awaited<ReturnType<typeof callModel>> | null = null;
        let lastErr: unknown = null;

        for (const attempt of attemptsConfig) {
          if (attempt.delayMs > 0) {
            await new Promise((r) => setTimeout(r, attempt.delayMs));
          }
          try {
            response = await callModel(attempt.model, attempt.thinkingLevel);
            break;
          } catch (err: unknown) {
            lastErr = err;
            if (!isTransientError(err)) {
              throw err;
            }
          }
        }

        if (!response) {
          throw lastErr || new Error('Transcription service temporarily unavailable.');
        }

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          return res.status(502).json({
            error: 'Transcription returned empty output. Please try again with a clearer audio recording.',
          });
        }

        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        const project = sanitizeTranscription(
          parsed,
          file.originalname,
          file.size,
          measuredDuration,
          clientDetectedBpm
        );

        if (project.tracks.length === 0) {
          return res.status(422).json({
            error: 'No pitched instruments or rhythmic notes could be detected in this audio file.',
          });
        }

        return res.json({ project });
      } catch (err: unknown) {
        console.error('Transcription error:', err);
        const rawMessage = err instanceof Error ? err.message : 'Unexpected transcription failure.';

        if (rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
          return res.status(403).json({
            error: 'Invalid or missing Gemini API key. Check Settings > Secrets.',
          });
        }
        if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
          return res.status(429).json({
            error: 'Transcription rate limit reached. Please wait a few seconds and tap Retry.',
          });
        }
        if (
          rawMessage.includes('503') ||
          rawMessage.includes('UNAVAILABLE') ||
          rawMessage.includes('high demand')
        ) {
          return res.status(503).json({
            error: 'The AI transcription service is experiencing a temporary traffic spike. Please tap Retry in a few seconds.',
          });
        }
        return res.status(500).json({ error: rawMessage });
      } finally {
        fs.promises.unlink(tempPath).catch(() => {});
        if (ai && uploadedRemoteFileName) {
          ai.files.delete({ name: uploadedRemoteFileName }).catch(() => {});
        }
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.requestTimeout = UPLOAD_TIMEOUT_MS;
  httpServer.timeout = UPLOAD_TIMEOUT_MS;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 70_000;

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Audio to MIDI Converter server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
