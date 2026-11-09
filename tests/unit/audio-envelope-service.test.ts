import { describe, expect, test, vi } from 'vitest';

import {
  AUDIO_ENVELOPE_FLOOR_DB,
  AUDIO_ENVELOPE_HOP_SEC,
  AUDIO_ENVELOPE_SAMPLE_RATE,
  RmsEnvelopeAccumulator,
  buildAudioEnvelopeArgs,
  envelopeDbAt,
  extractAudioEnvelope,
  findQuietestTime
} from '../../src/main/services/audio-envelope-service';

const HOP_SAMPLES = Math.round(AUDIO_ENVELOPE_SAMPLE_RATE * AUDIO_ENVELOPE_HOP_SEC);

function pcm(values: number[]): Buffer {
  const buffer = Buffer.alloc(values.length * 2);
  values.forEach((value, i) => buffer.writeInt16LE(value, i * 2));
  return buffer;
}

function constantHops(amplitudes: number[]): Buffer {
  return pcm(amplitudes.flatMap((a) => new Array(HOP_SAMPLES).fill(a)));
}

describe('main/services/audio-envelope-service', () => {
  test('decodes the first audio stream to mono 16 kHz PCM on stdout', () => {
    const args = buildAudioEnvelopeArgs('/p/take.mp4');
    expect(args).toEqual([
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-i',
      '/p/take.mp4',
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
    ]);
  });

  describe('RmsEnvelopeAccumulator', () => {
    test('computes one RMS dBFS value per 10 ms hop', () => {
      const acc = new RmsEnvelopeAccumulator();
      acc.push(constantHops([16384, 0, 32767]));
      const env = acc.finish();
      expect(env.hopSec).toBe(AUDIO_ENVELOPE_HOP_SEC);
      expect(env.db).toHaveLength(3);
      expect(env.db[0]).toBeCloseTo(-6.02, 1);
      expect(env.db[1]).toBe(AUDIO_ENVELOPE_FLOOR_DB);
      expect(env.db[2]).toBeCloseTo(0, 1);
    });

    test('handles chunks split mid-sample and a partial final hop', () => {
      const bytes = constantHops([16384, 16384]);
      const tail = pcm(new Array(HOP_SAMPLES / 2).fill(16384));
      const all = Buffer.concat([bytes, tail]);
      const acc = new RmsEnvelopeAccumulator();
      acc.push(all.subarray(0, 3));
      acc.push(all.subarray(3, 1001));
      acc.push(all.subarray(1001));
      const env = acc.finish();
      expect(env.db).toHaveLength(3);
      for (const value of env.db) expect(value).toBeCloseTo(-6.02, 1);
    });
  });

  describe('envelope lookups', () => {
    const env = { hopSec: 0.01, db: [-20, -30, -60, -55, -20, -10] };

    test('envelopeDbAt maps time to the hop, offset by the file start', () => {
      expect(envelopeDbAt(env, 0.025, 0)).toBe(-60);
      expect(envelopeDbAt(env, 1.025, 1)).toBe(-60);
      expect(envelopeDbAt(env, -1, 0)).toBe(AUDIO_ENVELOPE_FLOOR_DB);
      expect(envelopeDbAt(env, 5, 0)).toBe(AUDIO_ENVELOPE_FLOOR_DB);
    });

    test('findQuietestTime returns the centre of the quietest hop in the window', () => {
      expect(findQuietestTime(env, 0, 0.06, 0)).toBeCloseTo(0.025, 5);
      expect(findQuietestTime(env, 2, 2.06, 2)).toBeCloseTo(2.025, 5);
    });

    test('equally quiet hops resolve toward the preferred time', () => {
      const flat = { hopSec: 0.01, db: new Array(100).fill(-50) };
      expect(findQuietestTime(flat, 0.2, 0.8, 0, 0.61)).toBeCloseTo(0.605, 5);
      const nearTie = { hopSec: 0.01, db: [-50, -50.5, -50, -50, -80, -79.5, -50] };
      expect(findQuietestTime(nearTie, 0, 0.07, 0, 0.06)).toBeCloseTo(0.055, 5);
    });

    test('findQuietestTime keeps the preferred time without envelope data', () => {
      expect(findQuietestTime(null, 1, 2, 0)).toBe(1.5);
      expect(findQuietestTime(null, 1, 2, 0, 1.2)).toBe(1.2);
      expect(findQuietestTime({ hopSec: 0.01, db: [] }, 1, 2, 0)).toBe(1.5);
    });
  });

  test('extractAudioEnvelope streams ffmpeg stdout into the accumulator', async () => {
    const runStdout = vi.fn(async ({ onData }: { onData: (c: Buffer) => void }) => {
      onData(constantHops([16384]));
      onData(constantHops([0]));
      return { stderr: '' };
    });
    const env = await extractAudioEnvelope({
      ffmpegPath: '/ffmpeg',
      inputPath: '/p/take.mp4',
      runStdout: runStdout as never
    });
    expect(runStdout).toHaveBeenCalledWith(
      expect.objectContaining({
        ffmpegPath: '/ffmpeg',
        args: buildAudioEnvelopeArgs('/p/take.mp4')
      })
    );
    expect(env.db).toHaveLength(2);
    expect(env.db[1]).toBe(AUDIO_ENVELOPE_FLOOR_DB);
  });
});
