export type WavSampleEncoding = 'pcm16' | 'pcm24' | 'pcm32' | 'float32';

export interface WavChunkInfo {
  id: string;
  offset: number;
  size: number;
}

export interface WavInfo {
  container: 'RIFF' | 'RF64';
  audioFormat: number;
  encoding: WavSampleEncoding;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  blockAlign: number;
  dataOffset: number;
  dataSize: number;
  totalFrames: number;
  durationSec: number;
  chunks: WavChunkInfo[];
}

export const WAV_MAX_RIFF_BYTES = 0xffffffff - 8;

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let s = '';
  for (let i = 0; i < length; i += 1) {
    s += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return s;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8)) >>> 0;
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readU64LEAsSafeNumber(bytes: Uint8Array, offset: number): number {
  const lo = readU32LE(bytes, offset);
  const hi = readU32LE(bytes, offset + 4);
  return hi * 0x100000000 + lo;
}

function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    target[offset + i] = text.charCodeAt(i) & 0xff;
  }
}

function writeU16LE(target: Uint8Array, offset: number, val: number): void {
  target[offset] = val & 0xff;
  target[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(target: Uint8Array, offset: number, val: number): void {
  target[offset] = val & 0xff;
  target[offset + 1] = (val >>> 8) & 0xff;
  target[offset + 2] = (val >>> 16) & 0xff;
  target[offset + 3] = (val >>> 24) & 0xff;
}

export function forEachWavChunk(
  bytes: Uint8Array,
  visitor: (chunk: WavChunkInfo) => void,
): void {
  if (bytes.length < 12) {
    throw new Error('WAV header too small.');
  }
  const container = readAscii(bytes, 0, 4);
  const waveId = readAscii(bytes, 8, 4);
  if ((container !== 'RIFF' && container !== 'RF64') || waveId !== 'WAVE') {
    throw new Error('Unsupported WAV container (expected RIFF or RF64 WAVE).');
  }

  let ds64DataSize: number | null = null;
  let pos = 12;

  while (pos + 8 <= bytes.length) {
    const id = readAscii(bytes, pos, 4);
    let size = readU32LE(bytes, pos + 4);
    const dataStart = pos + 8;

    if (id === 'ds64' && size >= 16 && dataStart + 16 <= bytes.length) {
      ds64DataSize = readU64LEAsSafeNumber(bytes, dataStart + 8);
    } else if (id === 'data' && size === 0xffffffff && ds64DataSize !== null) {
      size = ds64DataSize;
    }

    const boundedSize = Math.max(0, Math.min(size, bytes.length - dataStart));
    visitor({ id, offset: dataStart, size: boundedSize });

    const step = 8 + boundedSize + (boundedSize & 1);
    if (step <= 8) break;
    pos += step;
  }
}

function resolveEncoding(audioFormat: number, bitsPerSample: number): WavSampleEncoding {
  if (audioFormat === 3) {
    if (bitsPerSample === 32) return 'float32';
    throw new Error(`Unsupported IEEE Float bit depth: ${bitsPerSample}`);
  }
  if (audioFormat === 1) {
    if (bitsPerSample === 16) return 'pcm16';
    if (bitsPerSample === 24) return 'pcm24';
    if (bitsPerSample === 32) return 'pcm32';
    throw new Error(`Unsupported PCM bit depth: ${bitsPerSample}`);
  }
  throw new Error(`Unsupported WAV format code: 0x${audioFormat.toString(16)}`);
}

export function readWavInfo(bytes: Uint8Array): WavInfo {
  if (bytes.length < 12) {
    throw new Error('Invalid WAV data: file shorter than 12 bytes.');
  }
  const containerRaw = readAscii(bytes, 0, 4);
  const container: 'RIFF' | 'RF64' = containerRaw === 'RF64' ? 'RF64' : 'RIFF';

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let hasFmt = false;
  const chunks: WavChunkInfo[] = [];

  forEachWavChunk(bytes, (chunk) => {
    chunks.push(chunk);
    if (chunk.id === 'fmt ' && chunk.size >= 16) {
      hasFmt = true;
      const rawFmt = readU16LE(bytes, chunk.offset);
      channels = readU16LE(bytes, chunk.offset + 2);
      sampleRate = readU32LE(bytes, chunk.offset + 4);
      blockAlign = readU16LE(bytes, chunk.offset + 12);
      bitsPerSample = readU16LE(bytes, chunk.offset + 14);
      if (rawFmt === 0xfffe && chunk.size >= 40) {
        audioFormat = readU16LE(bytes, chunk.offset + 24);
      } else {
        audioFormat = rawFmt;
      }
    } else if (chunk.id === 'data' && dataOffset < 0) {
      dataOffset = chunk.offset;
      dataSize = chunk.size;
    }
  });

  if (!hasFmt || channels <= 0 || sampleRate <= 0 || blockAlign <= 0) {
    throw new Error('Missing or corrupt WAV fmt chunk.');
  }
  if (dataOffset < 0) {
    throw new Error('Missing WAV data chunk.');
  }

  const encoding = resolveEncoding(audioFormat, bitsPerSample);
  const totalFrames = Math.floor(dataSize / blockAlign);
  const durationSec = sampleRate > 0 ? totalFrames / sampleRate : 0;

  return {
    container,
    audioFormat,
    encoding,
    channels,
    sampleRate,
    bitsPerSample,
    blockAlign,
    dataOffset,
    dataSize,
    totalFrames,
    durationSec,
    chunks,
  };
}

export function decodeWavFrames(
  bytes: Uint8Array,
  info: WavInfo,
  startFrame = 0,
  frameCount = info.totalFrames - startFrame,
): Float32Array[] {
  const safeStart = Math.max(0, Math.min(info.totalFrames, startFrame));
  const count = Math.max(0, Math.min(info.totalFrames - safeStart, frameCount));
  const out: Float32Array[] = [];
  for (let ch = 0; ch < info.channels; ch += 1) {
    out.push(new Float32Array(count));
  }
  if (count === 0) return out;

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bytesPerSample = Math.max(1, info.bitsPerSample >> 3);

  for (let f = 0; f < count; f += 1) {
    const frameOffset = info.dataOffset + (safeStart + f) * info.blockAlign;
    for (let ch = 0; ch < info.channels; ch += 1) {
      const sOff = frameOffset + ch * bytesPerSample;
      let val = 0;
      if (info.encoding === 'pcm16') {
        val = dv.getInt16(sOff, true) / 32768;
      } else if (info.encoding === 'pcm24') {
        const b0 = bytes[sOff];
        const b1 = bytes[sOff + 1];
        const b2 = bytes[sOff + 2];
        const raw = ((b0 | (b1 << 8) | (b2 << 16)) << 8) >> 8;
        val = raw / 8388608;
      } else if (info.encoding === 'pcm32') {
        val = dv.getInt32(sOff, true) / 2147483648;
      } else if (info.encoding === 'float32') {
        const f32 = dv.getFloat32(sOff, true);
        val = Number.isFinite(f32) ? f32 : 0;
      }
      out[ch][f] = Number.isFinite(val) ? val : 0;
    }
  }

  return out;
}

export function buildWavHeader24(
  channels: number,
  sampleRate: number,
  dataBytes: number,
): Uint8Array {
  const padByte = dataBytes & 1;
  const totalBytesWithoutRiff = 36 + dataBytes + padByte;
  if (totalBytesWithoutRiff > WAV_MAX_RIFF_BYTES) {
    throw new Error('WAV output exceeds 4 GB RIFF limit.');
  }

  const blockAlign = channels * 3;
  const byteRate = sampleRate * blockAlign;
  const hdr = new Uint8Array(44);
  writeAscii(hdr, 0, 'RIFF');
  writeU32LE(hdr, 4, totalBytesWithoutRiff);
  writeAscii(hdr, 8, 'WAVE');
  writeAscii(hdr, 12, 'fmt ');
  writeU32LE(hdr, 16, 16);
  writeU16LE(hdr, 20, 1); // PCM
  writeU16LE(hdr, 22, channels);
  writeU32LE(hdr, 24, sampleRate);
  writeU32LE(hdr, 28, byteRate);
  writeU16LE(hdr, 32, blockAlign);
  writeU16LE(hdr, 34, 24);
  writeAscii(hdr, 36, 'data');
  writeU32LE(hdr, 40, dataBytes);
  return hdr;
}

export function encodePcm24Block(channels: Float32Array[], frameCount?: number): Uint8Array {
  const chCount = channels.length;
  const frames = frameCount ?? (chCount > 0 ? channels[0].length : 0);
  const out = new Uint8Array(frames * chCount * 3);
  let pos = 0;

  for (let f = 0; f < frames; f += 1) {
    for (let ch = 0; ch < chCount; ch += 1) {
      let s = channels[ch][f];
      if (!Number.isFinite(s)) s = 0;
      else if (s > 1) s = 1;
      else if (s < -1) s = -1;
      const pcm = Math.round(s * 8388607);
      out[pos] = pcm & 0xff;
      out[pos + 1] = (pcm >>> 8) & 0xff;
      out[pos + 2] = (pcm >>> 16) & 0xff;
      pos += 3;
    }
  }
  return out;
}

export function encodeWav24(channels: Float32Array[], sampleRate: number): Uint8Array {
  const chCount = channels.length;
  const frames = chCount > 0 ? channels[0].length : 0;
  const dataBytes = frames * chCount * 3;
  const padByte = dataBytes & 1;
  const header = buildWavHeader24(chCount, sampleRate, dataBytes);
  const pcm = encodePcm24Block(channels, frames);
  const wav = new Uint8Array(header.length + pcm.length + padByte);
  wav.set(header, 0);
  wav.set(pcm, header.length);
  return wav;
}
