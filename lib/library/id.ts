/**
 * Generates a collision-resistant, URL-safe identifier without native modules.
 */
export function createId(prefix: string): string {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 12);

  return `${prefix}_${time}${random}`;
}
