import { describe, expect, it } from 'vitest';
import {
  buildWavHeader24,
  decodeWavFrames,
  encodeWav24,
  forEachWavChunk,
  readWavInfo,
  WAV_MAX_RIFF_BYTES,
} from '../src/shared/etiquetteWav';

function makeHeaderedWav(options: {
  container?: 'RIFF' | 'RF64';
  audioFormat: number;
  subFormat?: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  pcmData: Uint8Array;
  ds64DataSize?: number;
}): Uint8Array {
  const container = options.container ?? 'RIFF';
  const ext = options.audioFormat === 0xfffe;
  const fmtSize = ext ? 40 : 16;
  const ds64Size = container === 'RF64' ? 28 : 0;
  const ds64ChunkTotal = container === 'RF64' ? 8 + ds64Size : 0;
  const totalLen = 12 + ds64ChunkTotal + 8 + fmtSize + 8 + options.pcmData.length;
  const buf = new Uint8Array(totalLen);
  const dv = new DataView(buf.buffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) buf[off + i] = s.charCodeAt(i);
  };

  writeStr(0, container);
  dv.setUint32(4, container === 'RF64' ? 0xffffffff : totalLen - 8, true);
  writeStr(8, 'WAVE');

  let cursor = 12;
  if (container === 'RF64') {
    writeStr(cursor, 'ds64');
    dv.setUint32(cursor + 4, ds64Size, true);
    dv.setUint32(cursor + 8, totalLen - 8, true); // riffSize lo
    dv.setUint32(cursor + 12, 0, true); // riffSize hi
    dv.setUint32(cursor + 16, options.ds64DataSize ?? options.pcmData.length, true); // dataSize lo
    dv.setUint32(cursor + 20, 0, true); // dataSize hi
    cursor += 8 + ds64Size;
  }

  writeStr(cursor, 'fmt ');
  dv.setUint32(cursor + 4, fmtSize, true);
  const blockAlign = options.channels * (options.bitsPerSample >> 3);
  dv.setUint16(cursor + 8, options.audioFormat, true);
  dv.setUint16(cursor + 10, options.channels, true);
  dv.setUint32(cursor + 12, options.sampleRate, true);
  dv.setUint32(cursor + 16, options.sampleRate * blockAlign, true);
  dv.setUint16(cursor + 20, blockAlign, true);
  dv.setUint16(cursor + 22, options.bitsPerSample, true);
  if (ext) {
    dv.setUint16(cursor + 24, 22, true);
    dv.setUint16(cursor + 26, options.bitsPerSample, true);
    dv.setUint32(cursor + 28, 3, true);
    dv.setUint16(cursor + 32, options.subFormat ?? 1, true);
  }
  cursor += 8 + fmtSize;

  writeStr(cursor, 'data');
  dv.setUint32(cursor + 4, container === 'RF64' ? 0xffffffff : options.pcmData.length, true);
  buf.set(options.pcmData, cursor + 8);
  return buf;
}

describe('etiquetteWav', () => {
  it('encodes and decodes 24-bit PCM stereo WAV round-trip', () => {
    const ch0 = new Float32Array([0, 0.5, -0.5, 0.25]);
    const ch1 = new Float32Array([0, -0.25, 0.75, -0.125]);
    const wav = encodeWav24([ch0, ch1], 48000);

    const info = readWavInfo(wav);
    expect(info.container).toBe('RIFF');
    expect(info.encoding).toBe('pcm24');
    expect(info.channels).toBe(2);
    expect(info.sampleRate).toBe(48000);
    expect(info.totalFrames).toBe(4);

    const decoded = decodeWavFrames(wav, info);
    expect(decoded[0][1]).toBeCloseTo(0.5, 5);
    expect(decoded[1][2]).toBeCloseTo(0.75, 5);
    expect(decoded[0][2]).toBeCloseTo(-0.5, 5);
  });

  it('decodes 16-bit PCM, 32-bit IEEE Float, and Extensible 0xFFFE formats', () => {
    // 16-bit PCM
    const pcm16 = new Uint8Array(4);
    const dv16 = new DataView(pcm16.buffer);
    dv16.setInt16(0, 16384, true);
    dv16.setInt16(2, -16384, true);
    const wav16 = makeHeaderedWav({
      audioFormat: 1,
      channels: 1,
      sampleRate: 44100,
      bitsPerSample: 16,
      pcmData: pcm16,
    });
    const info16 = readWavInfo(wav16);
    expect(info16.encoding).toBe('pcm16');
    const dec16 = decodeWavFrames(wav16, info16);
    expect(dec16[0][0]).toBeCloseTo(0.5, 4);
    expect(dec16[0][1]).toBeCloseTo(-0.5, 4);

    // 32-bit IEEE float with 0xFFFE extensible subformat = 3
    const f32 = new Uint8Array(8);
    const dvF32 = new DataView(f32.buffer);
    dvF32.setFloat32(0, 0.625, true);
    dvF32.setFloat32(4, -0.375, true);
    const wavExt = makeHeaderedWav({
      audioFormat: 0xfffe,
      subFormat: 3,
      channels: 1,
      sampleRate: 48000,
      bitsPerSample: 32,
      pcmData: f32,
    });
    const infoExt = readWavInfo(wavExt);
    expect(infoExt.encoding).toBe('float32');
    const decExt = decodeWavFrames(wavExt, infoExt);
    expect(decExt[0][0]).toBeCloseTo(0.625, 6);
    expect(decExt[0][1]).toBeCloseTo(-0.375, 6);
  });

  it('parses RF64 container with ds64 chunk and word-aligned chunk iteration', () => {
    const pcm = new Uint8Array(6); // 1 stereo 24-bit frame
    const wavRf64 = makeHeaderedWav({
      container: 'RF64',
      audioFormat: 1,
      channels: 2,
      sampleRate: 48000,
      bitsPerSample: 24,
      pcmData: pcm,
      ds64DataSize: 6,
    });

    const chunkIds: string[] = [];
    forEachWavChunk(wavRf64, (c) => chunkIds.push(c.id));
    expect(chunkIds).toEqual(['ds64', 'fmt ', 'data']);

    const info = readWavInfo(wavRf64);
    expect(info.container).toBe('RF64');
    expect(info.dataSize).toBe(6);
    expect(info.totalFrames).toBe(1);
  });

  it('guards against >4 GB RIFF header size overflow', () => {
    expect(() => buildWavHeader24(2, 48000, WAV_MAX_RIFF_BYTES)).toThrow(/4 GB/);
  });

  it('word-aligns odd 24-bit mono data chunks with trailing zero pad byte in RIFF size', () => {
    const monoOdd = new Float32Array([0.1, -0.2, 0.3]); // 3 frames * 3 bytes = 9 bytes (odd)
    const wav = encodeWav24([monoOdd], 48000);
    expect(wav.length).toBe(44 + 9 + 1);
    const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    expect(dv.getUint32(4, true)).toBe(36 + 9 + 1);
    expect(dv.getUint32(40, true)).toBe(9);
    expect(wav[wav.length - 1]).toBe(0);
    const info = readWavInfo(wav);
    expect(info.dataSize).toBe(9);
    expect(info.totalFrames).toBe(3);
  });
});
