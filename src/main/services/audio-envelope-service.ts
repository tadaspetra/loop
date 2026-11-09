import { runFfmpegStdout } from './ffmpeg-runner';

/**
 * Loudness envelope of a take's voice file: one RMS dBFS value per 10 ms.
 * AI Edit uses it to place every cut at the quietest moment between words,
 * where a hard cut is least audible. Decoding runs through ffmpeg into a
 * streaming accumulator, so a long recording never sits in memory as PCM.
 */

export const AUDIO_ENVELOPE_SAMPLE_RATE = 16000;
export const AUDIO_ENVELOPE_HOP_SEC = 0.01;
export const AUDIO_ENVELOPE_FLOOR_DB = -100;

const HOP_SAMPLES = Math.round(AUDIO_ENVELOPE_SAMPLE_RATE * AUDIO_ENVELOPE_HOP_SEC);

export interface AudioEnvelope {
  hopSec: number;
  db: number[];
}

export function buildAudioEnvelopeArgs(inputPath: string): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-map',
    '0:a:0',
    '-vn',
    '-ac',
    '1',
    '-ar',
    String(AUDIO_ENVELOPE_SAMPLE_RATE),
    '-f',
    's16le',
    '-'
  ];
}

function toDb(sumSquares: number, count: number): number {
  if (count <= 0 || sumSquares <= 0) return AUDIO_ENVELOPE_FLOOR_DB;
  const rms = Math.sqrt(sumSquares / count) / 32768;
  return Math.max(AUDIO_ENVELOPE_FLOOR_DB, 20 * Math.log10(rms));
}

export class RmsEnvelopeAccumulator {
  private readonly db: number[] = [];
  private carry: Buffer | null = null;
  private sumSquares = 0;
  private count = 0;

  push(chunk: Buffer): void {
    let bytes = this.carry ? Buffer.concat([this.carry, chunk]) : chunk;
    this.carry = null;
    if (bytes.length % 2 === 1) {
      this.carry = bytes.subarray(bytes.length - 1);
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    for (let offset = 0; offset < bytes.length; offset += 2) {
      const sample = bytes.readInt16LE(offset);
      this.sumSquares += sample * sample;
      this.count += 1;
      if (this.count === HOP_SAMPLES) {
        this.db.push(toDb(this.sumSquares, this.count));
        this.sumSquares = 0;
        this.count = 0;
      }
    }
  }

  finish(): AudioEnvelope {
    if (this.count > 0) {
      this.db.push(toDb(this.sumSquares, this.count));
      this.sumSquares = 0;
      this.count = 0;
    }
    return { hopSec: AUDIO_ENVELOPE_HOP_SEC, db: this.db };
  }
}

/** Envelope level at take-local `timeSec`; the file starts at `offsetSec`. */
export function envelopeDbAt(envelope: AudioEnvelope, timeSec: number, offsetSec: number): number {
  const index = Math.floor((timeSec - offsetSec) / envelope.hopSec);
  if (!Number.isFinite(index) || index < 0 || index >= envelope.db.length) {
    return AUDIO_ENVELOPE_FLOOR_DB;
  }
  return envelope.db[index];
}

// Levels this close to the minimum count as equally quiet, so the cut stays
// near its intended point instead of drifting to a window edge.
const QUIET_TIE_DB = 1;

/**
 * Take-local time of the quietest hop inside [fromSec, toSec]. Among hops
 * within a decibel of the quietest, the one nearest `preferSec` wins (the
 * window's midpoint when not given). Without envelope data the preferred
 * time is returned unchanged.
 */
export function findQuietestTime(
  envelope: AudioEnvelope | null,
  fromSec: number,
  toSec: number,
  offsetSec: number,
  preferSec?: number
): number {
  const target = Math.min(toSec, Math.max(fromSec, preferSec ?? (fromSec + toSec) / 2));
  if (!envelope || envelope.db.length === 0 || !(toSec > fromSec)) return target;
  const first = Math.max(0, Math.ceil((fromSec - offsetSec) / envelope.hopSec - 0.5));
  const last = Math.min(
    envelope.db.length - 1,
    Math.floor((toSec - offsetSec) / envelope.hopSec - 0.5)
  );
  if (last < first) return target;
  let quietest = Infinity;
  for (let index = first; index <= last; index += 1) {
    if (envelope.db[index] < quietest) quietest = envelope.db[index];
  }
  let best = target;
  let bestDistance = Infinity;
  for (let index = first; index <= last; index += 1) {
    if (envelope.db[index] > quietest + QUIET_TIE_DB) continue;
    const centre = offsetSec + (index + 0.5) * envelope.hopSec;
    const distance = Math.abs(centre - target);
    if (distance < bestDistance) {
      best = centre;
      bestDistance = distance;
    }
  }
  return Math.min(toSec, Math.max(fromSec, best));
}

export async function extractAudioEnvelope({
  ffmpegPath,
  inputPath,
  runStdout = runFfmpegStdout,
  signal
}: {
  ffmpegPath: string;
  inputPath: string;
  runStdout?: typeof runFfmpegStdout;
  signal?: AbortSignal;
}): Promise<AudioEnvelope> {
  const accumulator = new RmsEnvelopeAccumulator();
  await runStdout({
    ffmpegPath,
    args: buildAudioEnvelopeArgs(inputPath),
    onData: (chunk) => accumulator.push(chunk),
    signal
  });
  return accumulator.finish();
}
