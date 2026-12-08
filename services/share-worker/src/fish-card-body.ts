// Only insignificant JSON whitespace is compacted. Authenticate every original byte.
import { createHash } from 'node:crypto';
import { FISH_CARD_LIMIT } from './fish-canonical';

export async function readFishCardBody(request: Request): Promise<{ bytes: Uint8Array; hash: string } | null> {
  // For unique object keys and decimal integer tokens, JSON escapes expand each
  // canonical byte at most sixfold. At most one whitespace run fits between
  // consecutive tokens, plus one at either end.
  const compact = new Uint8Array(7 * FISH_CARD_LIMIT + 1);
  const hash = createHash('sha256');
  const reader = request.body?.getReader();
  let length = 0;
  let quoted = false, escaped = false, space = false;
  try {
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      hash.update(value);
      for (let byte of value) {
        if (!quoted && (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d)) {
          if (space) continue;
          space = true;
          byte = 0x20;
        } else {
          space = false;
          if (escaped) escaped = false;
          else if (quoted && byte === 0x5c) escaped = true;
          else if (byte === 0x22) quoted = !quoted;
        }
        if (length === compact.length) {
          // A cloned request's other branch may still own the stream.
          void reader.cancel().catch(() => {});
          return null;
        }
        compact[length++] = byte;
      }
    }
  } finally { reader?.releaseLock(); }
  return { bytes: compact.subarray(0, length), hash: hash.digest('hex') };
}
