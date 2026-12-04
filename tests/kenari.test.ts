import { describe, expect, test } from 'bun:test';
import { parseRetryAfter } from '@/lib/ai/retry';

describe('parseRetryAfter', () => {
  test('reads a number of seconds', () => {
    expect(parseRetryAfter('2')).toBe(2000);
    expect(parseRetryAfter(' 0.5 ')).toBe(500);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('soon')).toBeNull();
  });

  test('reads an HTTP date and never returns a past wait', () => {
    const future = new Date(Date.now() + 5000).toUTCString();

    expect(parseRetryAfter(future)).toBeGreaterThan(0);
    expect(parseRetryAfter(new Date(Date.now() - 60000).toUTCString())).toBe(0);
  });

  test('clamps an absurd wait', () => {
    expect(parseRetryAfter('3600')).toBe(120000);
  });
});
