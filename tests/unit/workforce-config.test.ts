import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadWorkforceSettings } from '../../apps/api/src/sandbox/config.js';
import {
  DEFAULT_XKOVA_SIGNING_ORIGIN,
  parseAllowedApiOrigins,
  resolveXKOVAOrigins,
} from '../../apps/api/src/sandbox/origins.js';

const provider = {
  provider: 'auth0',
  issuer: 'https://staff.example.test/',
  clientId: 'synthetic-client',
  clientSecret: 'synthetic-secret-only',
  jwksUri: 'https://staff.example.test/jwks',
  apiKey: 'xkv_test_synthetic_only',
  workforceKey: `xkova_wf_${'a'.repeat(43)}`,
  applicationId: '00000000-0000-4000-8000-000000000001',
  tenantId: '00000000-0000-4000-8000-000000000002',
  workspaceId: '00000000-0000-4000-8000-000000000003',
  providerNamespace: 'synthetic-workforce',
  allowedChainRefs: ['43113'],
  walletOrigins: [],
};

async function settings(value: unknown, extra: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'treasury-config-'));
  try {
    const file = join(directory, 'workforce.json');
    await writeFile(file, JSON.stringify(value), { mode: 0o600 });
    return await loadWorkforceSettings(
      {
        APP_MODE: 'sandbox',
        XKOVA_API_URL: 'https://sandbox-api.xkova.com',
        WORKFORCE_CONFIG_FILE: file,
        DATABASE_URL: 'postgresql://synthetic-only',
        RECORD_ENCRYPTION_KEY: 'a'.repeat(64),
        CSRF_SECRET: 'b'.repeat(64),
        ...extra,
      },
      'https://localhost:5443',
      'treasury',
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

describe('workforce callback configuration, no provider calls', () => {
  it('accepts an Auth0 connection name and rejects it for Cognito', async () => {
    const actionConnection = 'fixture-passkeys';
    expect(
      (await settings({ ...provider, actionConnection })).provider
        .actionConnection,
    ).toBe(actionConnection);
    await expect(
      settings({ ...provider, provider: 'cognito', actionConnection }),
    ).rejects.toThrow('Invalid private workforce registration file');
  });

  it('accepts the generic oidc provider ID and still rejects an unknown ID or an oidc action connection', async () => {
    expect(
      (await settings({ ...provider, provider: 'oidc' })).provider,
    ).toMatchObject({
      provider: 'oidc',
    });
    await expect(settings({ ...provider, provider: 'okta' })).rejects.toThrow(
      'Invalid private workforce registration file',
    );
    await expect(
      settings({
        ...provider,
        provider: 'oidc',
        actionConnection: 'fixture-passkeys',
      }),
    ).rejects.toThrow('Invalid private workforce registration file');
  });

  it('preserves dedicated callbacks when the routing choice is omitted', async () => {
    expect((await settings(provider)).provider.callbackMode).toBeUndefined();
  });
  it.each(['dedicated', 'shared'] as const)(
    'accepts explicit %s routing',
    async (callbackMode) => {
      expect(
        (await settings({ ...provider, callbackMode })).provider.callbackMode,
      ).toBe(callbackMode);
    },
  );
  it('rejects an arbitrary callback URL as a routing mode', async () => {
    await expect(
      settings({
        ...provider,
        callbackMode: 'https://elsewhere.example.test/callback',
      }),
    ).rejects.toThrow('Invalid private workforce registration file');
  });
  it('rejects an extra callback override field', async () => {
    await expect(
      settings({
        ...provider,
        callbackMode: 'shared',
        callbackUrl: 'https://elsewhere.example.test/callback',
      }),
    ).rejects.toThrow('Invalid private workforce registration file');
  });
});

describe('XKOVA installation origins, no network calls', () => {
  it('defaults to the sandbox API and hosted signing origins', async () => {
    const loaded = await settings(provider);
    expect(loaded.apiUrl).toBe('https://sandbox-api.xkova.com');
    expect(loaded.signingOrigin).toBe('https://sign.xkova.com');
    expect(DEFAULT_XKOVA_SIGNING_ORIGIN).toBe('https://sign.xkova.com');
  });
  it('accepts an explicitly allowed exact installation origin and signing origin', async () => {
    const loaded = await settings(provider, {
      XKOVA_API_URL: 'https://api.example.test',
      XKOVA_ALLOWED_API_ORIGINS:
        'https://other.example.test, https://api.example.test',
      XKOVA_SIGNING_ORIGIN: 'https://sign.example.test',
    });
    expect(loaded.apiUrl).toBe('https://api.example.test');
    expect(loaded.signingOrigin).toBe('https://sign.example.test');
  });
  it('refuses an API origin that is not allowlisted', async () => {
    await expect(
      settings(provider, { XKOVA_API_URL: 'https://api.example.test' }),
    ).rejects.toThrow('XKOVA_ALLOWED_API_ORIGINS');
  });
  it('parses exact origins and refuses unset input as empty', () => {
    expect(parseAllowedApiOrigins(undefined)).toEqual([]);
    expect(parseAllowedApiOrigins('https://api.example.test')).toEqual([
      'https://api.example.test',
    ]);
  });
  it.each([
    '',
    'http://api.example.test',
    'https://api.example.test/',
    'https://api.example.test/v1',
    'https://*.example.test',
    'https://192.0.2.10',
    'https://[2001:db8::1]',
    'https://api.example.test,,https://other.example.test',
    'https://api.example.test,',
    'https://user@api.example.test',
    'https://localhost',
    'https://api.example.test,https://api.example.test',
    'https://api.xkova.com',
  ])('rejects allowlist value %j', (value) => {
    expect(() => parseAllowedApiOrigins(value)).toThrow(
      'XKOVA_ALLOWED_API_ORIGINS',
    );
  });
  it.each([
    'http://sign.example.test',
    'https://sign.example.test/path',
    'https://*.example.test',
    'https://198.51.100.4',
    '',
  ])('rejects signing origin %j', (value) => {
    expect(() =>
      resolveXKOVAOrigins({
        XKOVA_API_URL: 'https://sandbox-api.xkova.com',
        XKOVA_SIGNING_ORIGIN: value,
      }),
    ).toThrow('XKOVA_SIGNING_ORIGIN');
  });
});
