import { describe, expect, it } from 'vitest';
import { DEFAULT_UPDATER_ALLOWED_HOSTS } from '../src/shared/types';
import {
  compareSemver,
  isAllowedUpdateUrl,
  isValidSha256Hex,
  validateUpdaterManifest,
} from '../src/shared/updaterRules';

describe('updaterRules', () => {
  describe('compareSemver', () => {
    it('compares major, minor, and patch versions numerically', () => {
      expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
      expect(compareSemver('v1.2.3', 'V1.2.3')).toBe(0);
      expect(compareSemver('2.0.0', '1.9.9')).toBeGreaterThan(0);
      expect(compareSemver('1.10.0', '1.2.9')).toBeGreaterThan(0);
      expect(compareSemver('1.2.3', '1.2.4')).toBeLessThan(0);
      expect(compareSemver('0.10.0', '0.2.0')).toBeGreaterThan(0);
    });

    it('treats prerelease versions as lower precedence than release and compares segments', () => {
      expect(compareSemver('1.0.0-alpha', '1.0.0')).toBeLessThan(0);
      expect(compareSemver('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
      expect(compareSemver('1.0.0-1', '1.0.0-alpha')).toBeLessThan(0);
      expect(compareSemver('1.0.0-alpha.2', '1.0.0-alpha.10')).toBeLessThan(0);
      expect(compareSemver('1.0.0-alpha', '1.0.0-alpha.1')).toBeLessThan(0);
      expect(compareSemver('1.0.0-alpha', '1.0.0-beta')).toBeLessThan(0);
      expect(compareSemver('1.0.0-rc.1+build.1', '1.0.0-rc.1+build.99')).toBe(0);
    });

    it('throws a clear Error on invalid semver strings', () => {
      for (const bad of ['', '   ', 'v', '1.2', '1.2.3.4', '01.0.0', '1.0.0-', '1.0.0+', 'abc']) {
        expect(() => compareSemver(bad, '1.0.0')).toThrow(/semver/i);
        expect(() => compareSemver('1.0.0', bad)).toThrow(/semver/i);
      }
    });
  });

  describe('isAllowedUpdateUrl', () => {
    it('allows HTTPS URLs matching exact hosts and wildcard subdomains case-insensitively', () => {
      expect(
        isAllowedUpdateUrl(
          'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json',
          DEFAULT_UPDATER_ALLOWED_HOSTS,
        ),
      ).toBe(true);
      expect(
        isAllowedUpdateUrl(
          'https://GITHUB.COM/willzmkv/Albert/releases/download/v1.1.0/Albert-1.1.0.zip',
          DEFAULT_UPDATER_ALLOWED_HOSTS,
        ),
      ).toBe(true);
      expect(
        isAllowedUpdateUrl(
          'https://objects.githubusercontent.com/github-production-release-asset/12345',
          DEFAULT_UPDATER_ALLOWED_HOSTS,
        ),
      ).toBe(true);
      expect(
        isAllowedUpdateUrl(
          'https://release-assets.githubusercontent.com/abc/Albert-1.1.0.zip',
          DEFAULT_UPDATER_ALLOWED_HOSTS,
        ),
      ).toBe(true);
    });

    it('rejects non-https schemes, credentials, malformed URLs, and empty allowlists', () => {
      expect(
        isAllowedUpdateUrl('http://github.com/willzmkv/Albert/releases/latest', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(isAllowedUpdateUrl('file:///C:/temp/albert.json', DEFAULT_UPDATER_ALLOWED_HOSTS)).toBe(false);
      expect(isAllowedUpdateUrl('ftp://github.com/albert.zip', DEFAULT_UPDATER_ALLOWED_HOSTS)).toBe(false);
      expect(
        isAllowedUpdateUrl('https://user:pass@github.com/willzmkv/Albert', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(
        isAllowedUpdateUrl('https://token@github.com/willzmkv/Albert', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(
        isAllowedUpdateUrl('https://@github.com/willzmkv/Albert', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(isAllowedUpdateUrl('not-a-valid-url', DEFAULT_UPDATER_ALLOWED_HOSTS)).toBe(false);
      expect(isAllowedUpdateUrl('', DEFAULT_UPDATER_ALLOWED_HOSTS)).toBe(false);
      expect(isAllowedUpdateUrl('https://github.com/willzmkv/Albert', [])).toBe(false);
    });

    it('enforces dot subdomain boundary on exact and wildcard hosts', () => {
      expect(isAllowedUpdateUrl('https://evil-github.com/albert.zip', DEFAULT_UPDATER_ALLOWED_HOSTS)).toBe(
        false,
      );
      expect(
        isAllowedUpdateUrl('https://evilgithubusercontent.com/albert.zip', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(
        isAllowedUpdateUrl('https://githubusercontent.com/albert.zip', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
      expect(
        isAllowedUpdateUrl('https://github.com.attacker.tld/albert.zip', DEFAULT_UPDATER_ALLOWED_HOSTS),
      ).toBe(false);
    });
  });

  describe('isValidSha256Hex', () => {
    it('accepts 64-character hex digests and rejects invalid formats', () => {
      expect(isValidSha256Hex('a'.repeat(64))).toBe(true);
      expect(isValidSha256Hex('0123456789ABCDEF'.repeat(4))).toBe(true);
      expect(isValidSha256Hex('a'.repeat(63))).toBe(false);
      expect(isValidSha256Hex('a'.repeat(65))).toBe(false);
      expect(isValidSha256Hex('g'.repeat(64))).toBe(false);
      expect(isValidSha256Hex(` ${'a'.repeat(64)}`)).toBe(false);
    });
  });

  describe('validateUpdaterManifest', () => {
    const validRaw = {
      version: '1.2.0',
      releasedAt: '2026-12-05T12:00:00.000Z',
      notes: ['Added auto-updater', 'Bug fixes'],
      minHostVersion: '24.0.0',
      packageUrl: 'https://github.com/willzmkv/Albert/releases/download/v1.2.0/Albert-1.2.0.zip',
      sha256: 'b'.repeat(64),
    };

    it('validates a well-formed manifest against allowedHosts', () => {
      const res = validateUpdaterManifest(validRaw, DEFAULT_UPDATER_ALLOWED_HOSTS);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.manifest).toEqual(validRaw);
      }
    });

    it('rejects non-plain objects and unsafe prototype-pollution keys', () => {
      expect(validateUpdaterManifest(null, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(false);
      expect(validateUpdaterManifest([], DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(false);
      expect(validateUpdaterManifest('string', DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(false);

      const withProto = JSON.parse(
        JSON.stringify({ ...validRaw }).replace('{', '{"__proto__":{"polluted":true},'),
      );
      expect(validateUpdaterManifest(withProto, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(false);

      const withConstructor = { ...validRaw, constructor: { evil: true } };
      expect(validateUpdaterManifest(withConstructor, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(false);
    });

    it('rejects manifests with invalid version, releasedAt, notes, packageUrl, or sha256', () => {
      expect(validateUpdaterManifest({ ...validRaw, version: '1.2' }, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(
        false,
      );
      expect(validateUpdaterManifest({ ...validRaw, releasedAt: '   ' }, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(
        false,
      );
      expect(validateUpdaterManifest({ ...validRaw, notes: 'not-array' }, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(
        false,
      );
      expect(validateUpdaterManifest({ ...validRaw, notes: ['ok', 123] }, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(
        false,
      );
      expect(
        validateUpdaterManifest(
          { ...validRaw, packageUrl: 'https://evil.com/Albert-1.2.0.zip' },
          DEFAULT_UPDATER_ALLOWED_HOSTS,
        ).ok,
      ).toBe(false);
      expect(validateUpdaterManifest({ ...validRaw, sha256: 'bad-sha' }, DEFAULT_UPDATER_ALLOWED_HOSTS).ok).toBe(
        false,
      );
    });
  });
});
