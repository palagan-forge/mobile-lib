/**
 * `Retry-After` is either a number of seconds or an HTTP date. Returns the
 * wait in milliseconds, already clamped to something a person will accept.
 */
export function parseRetryAfter(value: string | null): number | null {
  if (!value) {
    return null;
  }

  const trimmed = value.trim();
  const seconds = Number(trimmed);

  if (Number.isFinite(seconds)) {
    return Math.min(Math.max(Math.round(seconds * 1000), 0), 120000);
  }

  const date = Date.parse(trimmed);

  if (Number.isNaN(date)) {
    return null;
  }

  return Math.min(Math.max(date - Date.now(), 0), 120000);
}
