import type { UpdaterManifest } from './types';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SEMVER_RE =
  /^[vV]?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const NUMERIC_IDENT_RE = /^\d+$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const ALLOWED_HOST_PATTERN_RE =
  /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasUnsafeKeysDeep(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasUnsafeKeysDeep(item, seen)) return true;
    }
    return false;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (UNSAFE_KEYS.has(key)) return true;
    const child = (value as Record<string, unknown>)[key];
    if (hasUnsafeKeysDeep(child, seen)) return true;
  }
  return false;
}

function parseSemver(raw: string): ParsedSemver {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid semver version: expected string, got ${typeof raw}`);
  }
  const trimmed = raw.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid semver version: "${raw}"`);
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Compares two SemVer 2.0.0 strings (ignoring optional leading `v`/`V` and `+build` metadata).
 * Returns `< 0`, `0`, or `> 0`. Throws an Error if either string is invalid SemVer.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const idA = aPre[i];
    const idB = bPre[i];
    if (idA === idB) continue;

    const numA = NUMERIC_IDENT_RE.test(idA);
    const numB = NUMERIC_IDENT_RE.test(idB);
    if (numA && numB) {
      return Number(idA) < Number(idB) ? -1 : 1;
    }
    if (numA !== numB) {
      return numA ? -1 : 1;
    }
    return idA < idB ? -1 : 1;
  }

  if (aPre.length === bPre.length) return 0;
  return aPre.length < bPre.length ? -1 : 1;
}

/**
 * Checks whether a URL uses HTTPS without embedded credentials and matches an entry in `allowedHosts`.
 */
export function isAllowedUpdateUrl(rawUrl: string, allowedHosts: string[]): boolean {
  if (typeof rawUrl !== 'string' || !Array.isArray(allowedHosts) || allowedHosts.length === 0) {
    return false;
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return false;
  }

  // Reject any `@` inside authority (catches empty-user `https://@host` in addition to username/password).
  const authMatch = /^https:\/\/([^/?#]*)/i.exec(trimmed);
  if (authMatch && authMatch[1].includes('@')) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname.endsWith('.')) return false;

  for (const entry of allowedHosts) {
    if (typeof entry !== 'string') continue;
    const pattern = entry.trim().toLowerCase();
    if (!pattern || !ALLOWED_HOST_PATTERN_RE.test(pattern)) continue;

    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(1); // '.domain.tld'
      if (hostname.endsWith(suffix) && hostname.length > suffix.length) {
        return true;
      }
    } else if (hostname === pattern) {
      return true;
    }
  }

  return false;
}

/** Validates a 64-character hexadecimal SHA-256 digest string. */
export function isValidSha256Hex(sha: string): boolean {
  return typeof sha === 'string' && SHA256_HEX_RE.test(sha);
}

/**
 * Validates and normalizes an untrusted remote `UpdaterManifest` payload against `allowedHosts`.
 */
export function validateUpdaterManifest(
  raw: unknown,
  allowedHosts: string[],
): { ok: true; manifest: UpdaterManifest } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Manifest payload must be a plain JSON object.' };
  }
  if (hasUnsafeKeysDeep(raw)) {
    return { ok: false, error: 'Manifest payload contains unsafe object keys.' };
  }

  if (typeof raw.version !== 'string' || !raw.version.trim()) {
    return { ok: false, error: 'Manifest version must be a non-empty SemVer string.' };
  }
  const version = raw.version.trim();
  try {
    parseSemver(version);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Manifest version is not valid SemVer.',
    };
  }

  if (typeof raw.releasedAt !== 'string' || !raw.releasedAt.trim()) {
    return { ok: false, error: 'Manifest releasedAt must be a non-empty string.' };
  }
  const releasedAt = raw.releasedAt.trim();

  if (!Array.isArray(raw.notes) || !raw.notes.every((entry) => typeof entry === 'string')) {
    return { ok: false, error: 'Manifest notes must be an array of strings.' };
  }
  const notes = [...raw.notes];

  let minHostVersion: string | undefined;
  if (raw.minHostVersion !== undefined) {
    if (typeof raw.minHostVersion !== 'string' || !raw.minHostVersion.trim()) {
      return { ok: false, error: 'Manifest minHostVersion must be a non-empty string when present.' };
    }
    minHostVersion = raw.minHostVersion.trim();
  }

  if (typeof raw.packageUrl !== 'string' || !isAllowedUpdateUrl(raw.packageUrl, allowedHosts)) {
    return { ok: false, error: 'Manifest packageUrl must be an allowlisted HTTPS URL.' };
  }
  const packageUrl = raw.packageUrl.trim();

  if (typeof raw.sha256 !== 'string' || !isValidSha256Hex(raw.sha256)) {
    return { ok: false, error: 'Manifest sha256 must be a valid 64-character hex digest.' };
  }

  const manifest: UpdaterManifest = {
    version,
    releasedAt,
    notes,
    ...(minHostVersion !== undefined ? { minHostVersion } : {}),
    packageUrl,
    sha256: raw.sha256,
  };
  return { ok: true, manifest };
}
