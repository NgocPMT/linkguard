import { describe, expect, it, vi } from 'vitest';
import { SsrfBlockedError } from './crawler.types.js';
import { assertSafeUrl, isPrivateOrReservedIp } from './ssrf-guard.js';

describe('isPrivateOrReservedIp', () => {
  it('identifies private, loopback, link-local, CGNAT, and mapped IPv6 addresses', () => {
    const blocked = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '100.127.255.254',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.254',
      '192.168.1.10',
      '224.0.0.1',
      '::',
      '::1',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1%eth0',
      'ff02::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:7f00:1',
    ];

    for (const ip of blocked) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be blocked`).toBe(
        true,
      );
    }
  });

  it('allows public IPv4 and IPv6 addresses', () => {
    const allowed = [
      '1.1.1.1',
      '93.184.216.34',
      '100.63.255.255',
      '172.32.0.1',
      '2606:2800:220:1:248:1893:25c8:1946',
      '::ffff:93.184.216.34',
    ];

    for (const ip of allowed) {
      expect(isPrivateOrReservedIp(ip), `expected ${ip} to be allowed`).toBe(
        false,
      );
    }
  });
});

describe('assertSafeUrl', () => {
  it('always rejects non-http(s) URLs regardless of allowPrivateNetworks', async () => {
    await expect(
      assertSafeUrl('file:///etc/passwd', { allowPrivateNetworks: true }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeUrl('ftp://example.com/file', { allowPrivateNetworks: false }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('blocks localhost, literal private IPs, and domains resolving to private IPs when allowPrivateNetworks is false', async () => {
    const publicDns = vi
      .fn()
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(
      assertSafeUrl('http://localhost:3000/test', {
        allowPrivateNetworks: false,
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeUrl('http://api.localhost/test', {
        allowPrivateNetworks: false,
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeUrl('http://192.168.1.50/', {
        allowPrivateNetworks: false,
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeUrl('http://[::1]:8080/', {
        allowPrivateNetworks: false,
        dnsLookup: publicDns,
      }),
    ).rejects.toThrow(SsrfBlockedError);
    expect(publicDns).not.toHaveBeenCalled();

    const mixedDns = vi.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]);
    await expect(
      assertSafeUrl('https://rebind.example.com/hook', {
        allowPrivateNetworks: false,
        dnsLookup: mixedDns,
      }),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('allows public DNS targets when allowPrivateNetworks is false and private targets when true', async () => {
    const publicDns = vi
      .fn()
      .mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    const parsedPublic = await assertSafeUrl('https://example.com/path', {
      allowPrivateNetworks: false,
      dnsLookup: publicDns,
    });
    expect(parsedPublic.hostname).toBe('example.com');
    expect(publicDns).toHaveBeenCalledWith('example.com', { all: true });

    const parsedLocal = await assertSafeUrl('http://127.0.0.1:4000/health', {
      allowPrivateNetworks: true,
    });
    expect(parsedLocal.hostname).toBe('127.0.0.1');
  });
});
