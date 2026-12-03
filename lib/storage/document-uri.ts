/**
 * Expo Go stores each project under a literal percent-encoded folder name, e.g.
 * `.../ExperienceData/%40user%2Fproject/...` (iOS uses `ExponentExperienceData`).
 * `expo-document-picker` builds the file URI with a single-encoded scope
 * (`%40user%2Fproject`), which the native file system decodes into
 * `@user/project` — a path that does not exist.
 *
 * This re-encodes the percent signs in that segment so it resolves back to the
 * literal folder name. It is a no-op for normal app paths and for content URIs.
 */
const EXPERIENCE_DATA_SEGMENT = /(\/(?:Exponent)?ExperienceData\/)([^/]+)\//;

export function normalizeDocumentUri(uri: string): string {
  if (!uri.startsWith('file://')) {
    return uri;
  }

  const match = uri.match(EXPERIENCE_DATA_SEGMENT);
  const prefix = match?.[1];
  const encodedScope = match?.[2];

  if (!prefix || !encodedScope || !encodedScope.includes('%')) {
    return uri;
  }

  // Leave already double-encoded segments (`%25...`) untouched.
  const normalizedScope = encodedScope.replace(/%(?!25)/g, '%25');

  if (normalizedScope === encodedScope) {
    return uri;
  }

  return uri.replace(`${prefix}${encodedScope}/`, `${prefix}${normalizedScope}/`);
}
