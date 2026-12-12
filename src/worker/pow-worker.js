import { createSha256 } from '../client/sha256.js';

const hasher = createSha256();
const digest = new Uint8Array(32);
const encoder = new TextEncoder();
const buffer = new Uint8Array(256);

self.onmessage = (event) => {
  const message = event.data;
  if (!message || message.type !== 'solve') return;

  const challenge = typeof message.challenge === 'string' ? message.challenge : '';
  const difficulty = Math.max(1, Math.min(8, Number(message.difficulty) || 4));
  const prefix = encoder.encode(`${challenge}:`);
  if (prefix.length > 200) {
    self.postMessage({ type: 'error', message: 'Challenge is too long.' });
    return;
  }

  buffer.set(prefix, 0);
  const prefixLength = prefix.length;
  let nonce = (Math.random() * 0xffffffff) >>> 0;
  const startedAt = performance.now();
  let hashes = 0;
  let lastReport = startedAt;

  while (true) {
    const nonceText = String(nonce);
    for (let i = 0; i < nonceText.length; i += 1) {
      buffer[prefixLength + i] = nonceText.charCodeAt(i);
    }
    hasher(buffer, prefixLength + nonceText.length, digest);
    hashes += 1;

    if (hasLeadingZeroNibbles(digest, difficulty)) {
      self.postMessage({
        type: 'found',
        nonce,
        hashes,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
      return;
    }

    nonce = (nonce + 1) >>> 0;

    if ((hashes & 0x3fff) === 0) {
      const time = performance.now();
      if (time - lastReport >= 250) {
        self.postMessage({
          type: 'progress',
          hashes,
          elapsedMs: Math.round(time - startedAt),
        });
        lastReport = time;
      }
    }
  }
};

function hasLeadingZeroNibbles(bytes, difficulty) {
  let zeros = 0;
  for (let i = 0; i < bytes.length && zeros < difficulty; i += 1) {
    const value = bytes[i];
    if (value === 0) {
      zeros += 2;
      continue;
    }
    if (value < 16) zeros += 1;
    break;
  }
  return zeros >= difficulty;
}
