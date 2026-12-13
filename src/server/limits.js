import { config } from './config.js';
import { HttpError } from './errors.js';
import { inc } from './metrics.js';

export function createRateLimiter({ windowMs, maxEntries = 20000, now = Date.now } = {}) {
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error('windowMs must be a positive number.');
  }

  const buckets = new Map();

  function prune(bucket, cutoff) {
    let index = 0;
    while (index < bucket.length && bucket[index] <= cutoff) index += 1;
    if (index > 0) bucket.splice(0, index);
    return bucket;
  }

  function sweep(cutoff) {
    for (const [key, bucket] of buckets) {
      if (!bucket.length || bucket[bucket.length - 1] <= cutoff) {
        buckets.delete(key);
      } else {
        prune(bucket, cutoff);
      }
    }
  }

  function consume(key, limit) {
    const timestamp = now();
    const cutoff = timestamp - windowMs;
    let bucket = buckets.get(key);
    if (bucket) {
      prune(bucket, cutoff);
    } else {
      bucket = [];
      buckets.set(key, bucket);
    }

    if (bucket.length >= limit) {
      return {
        allowed: false,
        retryAfterMs: Math.max(1, bucket[0] + windowMs - timestamp),
      };
    }

    bucket.push(timestamp);
    if (buckets.size > maxEntries) sweep(cutoff);
    return { allowed: true, retryAfterMs: 0 };
  }

  return {
    consume,
    size: () => buckets.size,
    clear: () => buckets.clear(),
  };
}

const limiter = createRateLimiter({ windowMs: config.rateLimit.windowMs });

function reject(retryAfterMs) {
  inc('rate_limited');
  throw new HttpError(429, 'RATE_LIMITED', 'Too many requests. Try again later.', {
    retry_after: Math.max(1, Math.ceil(retryAfterMs / 1000)),
  });
}

export function enforceRateLimit(action, { visitorKey = null, ipHash = null } = {}) {
  if (visitorKey) {
    const result = limiter.consume(`v:${action}:${visitorKey}`, config.rateLimit.visitorMax);
    if (!result.allowed) reject(result.retryAfterMs);
  }
  if (ipHash) {
    const result = limiter.consume(`ip:${action}:${ipHash}`, config.rateLimit.ipMax);
    if (!result.allowed) reject(result.retryAfterMs);
  }
}
