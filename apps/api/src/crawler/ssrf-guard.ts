import { type LookupAddress } from 'node:dns';
import { lookup as defaultDnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { SsrfBlockedError } from './crawler.types.js';

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<LookupAddress[]>;

export interface AssertSafeUrlOptions {
  allowPrivateNetworks: boolean;
  dnsLookup?: DnsLookupFn;
}

function isPrivateIpv4Tuple(
  a: number,
  b: number,
  c: number,
  _d: number,
): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 192 && b === 0 && c === 0) {
    return true;
  }
  return false;
}

function parseIpv4Tuple(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function expandIpv6Part(segment: string): number[] | null {
  if (segment === '') {
    return [];
  }
  const tokens = segment.split(':');
  const words: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.includes('.') && i === tokens.length - 1) {
      const v4 = parseIpv4Tuple(token);
      if (!v4) {
        return null;
      }
      words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    } else {
      const value = Number.parseInt(token, 16);
      if (!Number.isInteger(value) || value < 0 || value > 0xffff) {
        return null;
      }
      words.push(value);
    }
  }
  return words;
}

function parseIpv6Words(ip: string): number[] | null {
  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) {
    return null;
  }

  if (doubleColonParts.length === 1) {
    const words = expandIpv6Part(doubleColonParts[0]!);
    return words && words.length === 8 ? words : null;
  }

  const left = expandIpv6Part(doubleColonParts[0]!);
  const right = expandIpv6Part(doubleColonParts[1]!);
  if (!left || !right) {
    return null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) {
    return null;
  }
  return [...left, ...Array.from({ length: missing }, () => 0), ...right];
}

/**
 * Returns true if an IPv4 or IPv6 literal belongs to a loopback, private,
 * link-local, CGNAT, unspecified, ULA, multicast, or IPv4-mapped reserved range.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.split('%')[0] ?? rawIp;
  const family = isIP(ip);

  if (family === 4) {
    const tuple = parseIpv4Tuple(ip);
    return tuple ? isPrivateIpv4Tuple(...tuple) : true;
  }

  if (family === 6) {
    const words = parseIpv6Words(ip);
    if (!words) {
      return true;
    }

    const firstZero6 = words.slice(0, 6).every((w) => w === 0);
    if (firstZero6 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
      return true;
    }

    const isIpv4Mapped =
      words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
    if (isIpv4Mapped || firstZero6) {
      const w6 = words[6]!;
      const w7 = words[7]!;
      return isPrivateIpv4Tuple(
        (w6 >> 8) & 0xff,
        w6 & 0xff,
        (w7 >> 8) & 0xff,
        w7 & 0xff,
      );
    }

    const first = words[0]!;
    const isUla = (first & 0xfe00) === 0xfc00;
    const isLinkLocal = (first & 0xffc0) === 0xfe80;
    const isMulticast = (first & 0xff00) === 0xff00;
    return isUla || isLinkLocal || isMulticast;
  }

  return false;
}

function stripIpv6Brackets(hostname: string): string {
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    return hostname.slice(1, -1);
  }
  return hostname;
}

/**
 * Validates that a URL uses HTTP(S) and, unless allowPrivateNetworks is true,
 * neither references nor DNS-resolves to a localhost or private/reserved IP address.
 */
export async function assertSafeUrl(
  rawUrl: string,
  options: AssertSafeUrlOptions,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError(rawUrl, 'invalid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfBlockedError(
      rawUrl,
      `unsupported protocol ${parsed.protocol}`,
    );
  }

  if (options.allowPrivateNetworks) {
    return parsed;
  }

  const host = stripIpv6Brackets(parsed.hostname.toLowerCase());
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new SsrfBlockedError(rawUrl, 'localhost');
  }

  if (isIP(host) !== 0) {
    if (isPrivateOrReservedIp(host)) {
      throw new SsrfBlockedError(rawUrl, 'private IP address');
    }
    return parsed;
  }

  const lookupFn = options.dnsLookup ?? defaultDnsLookup;
  const result = await lookupFn(host, { all: true });
  const addresses = Array.isArray(result) ? result : [result];
  for (const entry of addresses) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new SsrfBlockedError(rawUrl, 'private IP address');
    }
  }

  return parsed;
}
