/**
 * Unwraps Google redirect-wrapped URLs (e.g. https://www.google.com/url?sa=E&q=...)
 * into their direct destination URL (e.g. https://script.google.com/macros/.../exec).
 */
export function normalizeEndpointUrl(raw?: string): string {
  let current = (raw ?? '').trim();
  if (!current) return '';

  for (let depth = 0; depth < 3; depth += 1) {
    try {
      const parsed = new URL(current);
      if (
        (parsed.hostname === 'www.google.com' || parsed.hostname === 'google.com') &&
        parsed.pathname === '/url'
      ) {
        const unwrapped =
          parsed.searchParams.get('q') || parsed.searchParams.get('url');
        if (unwrapped && unwrapped.trim() && unwrapped.trim() !== current) {
          current = unwrapped.trim();
          continue;
        }
      }
    } catch {
      // Keep current value if URL parsing fails
    }
    break;
  }

  return current;
}
