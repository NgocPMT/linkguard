const EXACT_TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'yclid',
  'ref',
  '_hsenc',
  '_hsmi',
]);

function isTrackingParam(paramName: string): boolean {
  const lower = paramName.toLowerCase();
  return lower.startsWith('utm_') || EXACT_TRACKING_PARAMS.has(lower);
}

/**
 * Normalizes a raw href against an optional base URL:
 * - Rejects non-HTTP(S) schemes and empty/fragment-only hrefs
 * - Strips hash fragments and default ports
 * - Strips known tracking query params while preserving and sorting remaining params
 */
export function normalizeUrl(rawHref: string, baseUrl?: string): string | null {
  const trimmed = rawHref.trim();
  if (trimmed.length === 0 || trimmed.startsWith('#')) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  parsed.hash = '';

  const filtered = new URLSearchParams();
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      filtered.append(key, value);
    }
  }
  filtered.sort();
  parsed.search = filtered.toString();

  return parsed.toString();
}

/**
 * Returns true if targetUrl shares the exact origin (scheme, hostname, port) of siteStartUrl.
 */
export function isInternalUrl(
  targetUrl: string,
  siteStartUrl: string,
): boolean {
  try {
    return new URL(targetUrl).origin === new URL(siteStartUrl).origin;
  } catch {
    return false;
  }
}
