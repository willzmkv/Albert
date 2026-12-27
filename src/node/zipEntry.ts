import { getNodeModule } from './fsBridge';

const END_SIGNATURE = 0x06054b50;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const MAX_ENTRY_BYTES = 32 * 1024 * 1024;

/**
 * Reads one small file out of a zip without loading the rest, and without waiting: a drag must have its data before
 * `dragstart` returns. Returns null for anything unusual (missing entry, encryption, zip64, damage).
 */
export function readZipEntrySync(zipPath: string, entryName: string): string | null {
  const fs = getNodeModule('fs');
  let fd: number | null = null;
  try {
    fd = fs.openSync(zipPath, 'r');
    const file = fd;
    const read = (position: number, length: number) => {
      const bytes = new Uint8Array(length);
      let done = 0;
      while (done < length) {
        const got = fs.readSync(file, bytes, done, length - done, position + done);
        if (got <= 0) throw new Error('unexpected end of file');
        done += got;
      }
      return { bytes, view: new DataView(bytes.buffer) };
    };

    const size = fs.fstatSync(file).size;
    const tailSize = Math.min(size, END_SIZE + MAX_COMMENT);
    const tail = read(size - tailSize, tailSize).view;
    let end = tailSize - END_SIZE;
    while (end >= 0 && tail.getUint32(end, true) !== END_SIGNATURE) end -= 1;
    if (end < 0) return null;

    const directorySize = tail.getUint32(end + 12, true);
    const directoryStart = tail.getUint32(end + 16, true);
    if (directoryStart + directorySize > size) return null;
    const { bytes: directory, view } = read(directoryStart, directorySize);
    const decoder = new TextDecoder('utf-8');

    for (let at = 0; at + 46 <= directorySize && view.getUint32(at, true) === CENTRAL_SIGNATURE; ) {
      const nameLength = view.getUint16(at + 28, true);
      const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
      if (decoder.decode(directory.subarray(at + 46, at + 46 + nameLength)) !== entryName) {
        at = next;
        continue;
      }
      const encrypted = (view.getUint16(at + 8, true) & 1) !== 0;
      const method = view.getUint16(at + 10, true);
      const packedSize = view.getUint32(at + 20, true);
      const fullSize = view.getUint32(at + 24, true);
      const localStart = view.getUint32(at + 42, true);
      if (encrypted || fullSize > MAX_ENTRY_BYTES || packedSize > MAX_ENTRY_BYTES) return null;

      const local = read(localStart, 30).view;
      if (local.getUint32(0, true) !== LOCAL_SIGNATURE) return null;
      const dataStart = localStart + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const packed = read(dataStart, packedSize).bytes;
      if (method !== 0 && method !== 8) return null;
      const full =
        method === 0 ? packed : getNodeModule('zlib').inflateRawSync(packed, { maxOutputLength: MAX_ENTRY_BYTES });
      return full.length === fullSize ? decoder.decode(full) : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}
