import { isIP } from 'node:net';

/** Built-in XKOVA sandbox API origin; the only API origin accepted without explicit server configuration. */
export const DEFAULT_XKOVA_API_ORIGIN = 'https://sandbox-api.xkova.com';
/** Built-in XKOVA-hosted signing page origin used unless `XKOVA_SIGNING_ORIGIN` names another installation. */
export const DEFAULT_XKOVA_SIGNING_ORIGIN = 'https://sign.xkova.com';
/** Production API origin. This sandbox-only starter refuses it even when it is listed explicitly. */
const PRODUCTION_API_ORIGIN = 'https://api.xkova.com';

/**
 * Parses one exact HTTPS origin: no path, query, fragment, credentials,
 * trailing slash, wildcard or IP literal.
 *
 * @param value Candidate origin text.
 * @param name Configuration name used in the error message (never echoes the value).
 * @returns The normalized origin, identical to the input.
 * @throws When the value is not an exact `https://` host origin.
 * @example parseExactHttpsOrigin('https://api.example.test', 'XKOVA_SIGNING_ORIGIN')
 */
export function parseExactHttpsOrigin(value: string, name: string): string {
  const invalid = new Error(`${name} must contain exact https:// origins`);
  if (!value || value !== value.trim() || value.includes('*')) throw invalid;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.origin !== value ||
    url.username ||
    url.password ||
    isIP(host) !== 0 ||
    !host.includes('.')
  )
    throw invalid;
  return url.origin;
}

/**
 * Parses optional `XKOVA_ALLOWED_API_ORIGINS`: a comma-separated list of exact
 * HTTPS origins for another XKOVA installation, added to the built-in sandbox
 * origin. Empty items, duplicates and the production API origin are refused.
 *
 * @param raw Environment value, or undefined when not configured.
 * @returns The additional origins, in configured order.
 * @throws When any item is invalid.
 */
export function parseAllowedApiOrigins(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  const name = 'XKOVA_ALLOWED_API_ORIGINS';
  const origins = raw
    .split(',')
    .map((item) => parseExactHttpsOrigin(item.trim(), name));
  if (new Set(origins).size !== origins.length)
    throw new Error(`${name} must not repeat an origin`);
  if (origins.includes(PRODUCTION_API_ORIGIN))
    throw new Error(`${name} must not include the production API origin`);
  return origins;
}

/**
 * Resolves the exact XKOVA API and hosted-signing origins from server
 * configuration. `XKOVA_API_URL` must name the built-in sandbox origin or one
 * listed in `XKOVA_ALLOWED_API_ORIGINS`; nothing is derived from browser input.
 *
 * @throws When an origin is missing, malformed or not allowed.
 */
export function resolveXKOVAOrigins(env: NodeJS.ProcessEnv): {
  apiUrl: string;
  signingOrigin: string;
} {
  const allowed = [
    DEFAULT_XKOVA_API_ORIGIN,
    ...parseAllowedApiOrigins(env.XKOVA_ALLOWED_API_ORIGINS),
  ];
  const apiUrl = parseExactHttpsOrigin(
    env.XKOVA_API_URL ?? '',
    'XKOVA_API_URL',
  );
  if (!allowed.includes(apiUrl))
    throw new Error(
      'XKOVA_API_URL must be the XKOVA sandbox origin or listed in XKOVA_ALLOWED_API_ORIGINS',
    );
  const signingOrigin =
    env.XKOVA_SIGNING_ORIGIN === undefined
      ? DEFAULT_XKOVA_SIGNING_ORIGIN
      : parseExactHttpsOrigin(env.XKOVA_SIGNING_ORIGIN, 'XKOVA_SIGNING_ORIGIN');
  return { apiUrl, signingOrigin };
}
