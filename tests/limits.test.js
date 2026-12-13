import { describe, expect, test } from 'bun:test';
import { createRateLimiter } from '../src/server/limits.js';

describe('createRateLimiter', () => {
  test('allows up to the limit inside the window, then reports retry-after', () => {
    let now = 1000;
    const limiter = createRateLimiter({ windowMs: 10000, now: () => now });

    expect(limiter.consume('k', 2).allowed).toBe(true);
    expect(limiter.consume('k', 2).allowed).toBe(true);

    const denied = limiter.consume('k', 2);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(10000);

    now = 11000;
    expect(limiter.consume('k', 2).allowed).toBe(true);
  });

  test('keys are independent', () => {
    const limiter = createRateLimiter({ windowMs: 1000, now: () => 0 });
    expect(limiter.consume('a', 1).allowed).toBe(true);
    expect(limiter.consume('b', 1).allowed).toBe(true);
    expect(limiter.consume('a', 1).allowed).toBe(false);
  });

  test('the sliding window releases the oldest hit', () => {
    let now = 0;
    const limiter = createRateLimiter({ windowMs: 1000, now: () => now });

    expect(limiter.consume('k', 2).allowed).toBe(true);
    now = 600;
    expect(limiter.consume('k', 2).allowed).toBe(true);

    const denied = limiter.consume('k', 2);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterMs).toBe(400);

    now = 1000;
    expect(limiter.consume('k', 2).allowed).toBe(true);
  });

  test('rejects an invalid window', () => {
    expect(() => createRateLimiter({ windowMs: 0 })).toThrow();
  });
});
