import { describe, expect, it } from 'vitest';
import { isInternalUrl, normalizeUrl } from '../url.js';

describe('normalizeUrl', () => {
  it('resolves relative paths against baseUrl and strips fragments', () => {
    expect(
      normalizeUrl('/docs/getting-started#install', 'https://Example.COM/'),
    ).toBe('https://example.com/docs/getting-started');
    expect(
      normalizeUrl('about.html#team', 'https://example.com/company/index.html'),
    ).toBe('https://example.com/company/about.html');
  });

  it('ignores non-http(s) schemes and empty/fragment-only hrefs', () => {
    const base = 'https://example.com/';
    expect(normalizeUrl('', base)).toBeNull();
    expect(normalizeUrl('   ', base)).toBeNull();
    expect(normalizeUrl('#section', base)).toBeNull();
    expect(normalizeUrl('mailto:hello@example.com', base)).toBeNull();
    expect(normalizeUrl('tel:+1234567890', base)).toBeNull();
    expect(normalizeUrl('javascript:void(0)', base)).toBeNull();
    expect(normalizeUrl('data:text/plain;base64,SGVsbG8=', base)).toBeNull();
    expect(normalizeUrl('blob:https://example.com/123', base)).toBeNull();
    expect(normalizeUrl('ftp://example.com/file.zip', base)).toBeNull();
  });

  it('strips default ports and lowercases hostname', () => {
    expect(normalizeUrl('http://EXAMPLE.COM:80/path')).toBe(
      'http://example.com/path',
    );
    expect(normalizeUrl('https://EXAMPLE.COM:443/path')).toBe(
      'https://example.com/path',
    );
    expect(normalizeUrl('https://EXAMPLE.COM:8443/path')).toBe(
      'https://example.com:8443/path',
    );
  });

  it('keeps non-tracking query strings and sorts remaining params deterministically', () => {
    expect(normalizeUrl('https://example.com/search?b=2&a=1')).toBe(
      'https://example.com/search?a=1&b=2',
    );
  });

  it('strips known tracking parameters (case-insensitive) including utm_*', () => {
    const url =
      'https://example.com/pricing?utm_source=google&UTM_MEDIUM=cpc&fbclid=123&gclid=456&dclid=7&msclkid=8&mc_cid=9&mc_eid=10&igshid=11&yclid=12&ref=ph&_hsenc=13&_hsmi=14&plan=pro&annual=true';
    expect(normalizeUrl(url)).toBe(
      'https://example.com/pricing?annual=true&plan=pro',
    );
  });

  it('preserves non-root trailing slashes while normalizing root path', () => {
    expect(normalizeUrl('https://example.com')).toBe('https://example.com/');
    expect(normalizeUrl('https://example.com/docs/')).toBe(
      'https://example.com/docs/',
    );
    expect(normalizeUrl('https://example.com/docs')).toBe(
      'https://example.com/docs',
    );
  });

  it('returns null on malformed URLs', () => {
    expect(normalizeUrl('http://[::1')).toBeNull();
  });
});

describe('isInternalUrl', () => {
  it('matches exact origin (scheme + hostname + port)', () => {
    expect(
      isInternalUrl('https://example.com/docs', 'https://example.com'),
    ).toBe(true);
    expect(
      isInternalUrl('http://example.com/docs', 'https://example.com'),
    ).toBe(false);
    expect(
      isInternalUrl('https://sub.example.com/docs', 'https://example.com'),
    ).toBe(false);
    expect(
      isInternalUrl('https://example.com:8443/docs', 'https://example.com'),
    ).toBe(false);
  });
});
