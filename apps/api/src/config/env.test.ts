import { describe, expect, it } from 'vitest';

import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
  BETTER_AUTH_URL: 'https://app.example.gr',
  S3_BUCKET: 'parkfairy-uploads',
  OWNER_DATA_KEY: Buffer.alloc(32, 7).toString('base64'),
  CALENDAR_URL_KEY: Buffer.alloc(32, 9).toString('base64'),
};

describe('loadEnv', () => {
  it('always trusts the auth origin and normalizes extra trusted origins', () => {
    const env = loadEnv({
      ...base,
      TRUSTED_ORIGINS: 'https://admin.example.gr/, https://app.example.gr',
    });
    expect(env.trustedOrigins).toEqual(['https://app.example.gr', 'https://admin.example.gr']);
  });

  it('trusts the staff origin only through ADMIN_URL, never as a path or a blank', () => {
    expect(
      loadEnv({ ...base, ADMIN_URL: 'https://staff.example.gr/some/path' }).trustedOrigins,
    ).toEqual(['https://app.example.gr', 'https://staff.example.gr']);
    expect(loadEnv({ ...base, ADMIN_URL: '' }).trustedOrigins).toEqual(['https://app.example.gr']);
    expect(() => loadEnv({ ...base, ADMIN_URL: 'not a url' })).toThrow(/ADMIN_URL/);
  });

  it('confirms bookings without payment on this machine only (decision #33)', () => {
    expect(loadEnv({ ...base }).bookingWithoutPayment).toBe(false);
    expect(
      loadEnv({ ...base, BETTER_AUTH_URL: 'http://localhost:3000' }).bookingWithoutPayment,
    ).toBe(true);
    expect(
      loadEnv({ ...base, BETTER_AUTH_URL: 'https://localhost.example.gr' }).bookingWithoutPayment,
    ).toBe(false);
  });

  it('takes Stripe’s test keys as a pair, and then never the stand-in (decisions #46, #47)', () => {
    const keys = { STRIPE_SECRET_KEY: 'sk_test_abc123', STRIPE_WEBHOOK_SECRET: 'whsec_def456' };
    const local = { ...base, BETTER_AUTH_URL: 'http://localhost:3000' };
    expect(loadEnv({ ...base }).stripe).toBeNull();
    expect(loadEnv({ ...local, ...keys })).toMatchObject({
      stripe: { secretKey: 'sk_test_abc123', webhookSecrets: ['whsec_def456'] },
      bookingWithoutPayment: false,
      webOrigin: 'http://localhost:3000',
    });
    // The platform's endpoint and the Connect endpoint each sign with their own.
    expect(
      loadEnv({ ...base, ...keys, STRIPE_WEBHOOK_SECRET: 'whsec_def456,whsec_ghi789' }).stripe
        ?.webhookSecrets,
    ).toEqual(['whsec_def456', 'whsec_ghi789']);
    expect(() =>
      loadEnv({ ...base, ...keys, STRIPE_WEBHOOK_SECRET: 'whsec_def456,sk_test_x' }),
    ).toThrow(/STRIPE_WEBHOOK_SECRET/);
    // Empty is unset, as elsewhere.
    expect(
      loadEnv({ ...base, STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' }).stripe,
    ).toBeNull();
    // A key without its webhook secret could take money it never hears back about.
    expect(() => loadEnv({ ...base, STRIPE_SECRET_KEY: 'sk_test_abc123' })).toThrow(
      /STRIPE_WEBHOOK_SECRET/,
    );
    expect(() => loadEnv({ ...base, STRIPE_WEBHOOK_SECRET: 'whsec_def456' })).toThrow(
      /STRIPE_WEBHOOK_SECRET/,
    );
    // Real money waits for #18 and #19.
    expect(() => loadEnv({ ...base, ...keys, STRIPE_SECRET_KEY: 'sk_live_abc123' })).toThrow(
      /Live Stripe keys/,
    );
    expect(() => loadEnv({ ...base, ...keys, STRIPE_SECRET_KEY: 'pk_test_abc123' })).toThrow(
      /STRIPE_SECRET_KEY/,
    );
  });

  it('searches addresses with its own Mapbox token, else the public one on this machine only', () => {
    const local = { ...base, BETTER_AUTH_URL: 'http://localhost:3000' };
    expect(loadEnv({ ...base }).mapboxSearchToken).toBeNull();
    expect(loadEnv({ ...local, MAPBOX_PUBLIC_TOKEN: 'pk.public' }).mapboxSearchToken).toBe(
      'pk.public',
    );
    // The public token reaches every browser: never the server's elsewhere, nor the same one.
    expect(loadEnv({ ...base, MAPBOX_PUBLIC_TOKEN: 'pk.public' }).mapboxSearchToken).toBeNull();
    expect(() =>
      loadEnv({ ...base, MAPBOX_PUBLIC_TOKEN: 'pk.same', MAPBOX_SEARCH_TOKEN: 'pk.same' }),
    ).toThrow(/MAPBOX_SEARCH_TOKEN/);
    expect(
      loadEnv({ ...base, MAPBOX_PUBLIC_TOKEN: 'pk.public', MAPBOX_SEARCH_TOKEN: 'sk.server' })
        .mapboxSearchToken,
    ).toBe('sk.server');
    expect(() => loadEnv({ ...base, MAPBOX_SEARCH_TOKEN: 'tk.other' })).toThrow(
      /MAPBOX_SEARCH_TOKEN/,
    );
    expect(loadEnv({ ...base }).MAPBOX_SEARCH_HOURLY_LIMIT).toBe(2000);
    expect(loadEnv({ ...base, MAPBOX_SEARCH_HOURLY_LIMIT: '' }).MAPBOX_SEARCH_HOURLY_LIMIT).toBe(
      2000,
    );
  });

  it('parses TRUST_PROXY into the forms Express accepts', () => {
    expect(loadEnv({ ...base, TRUST_PROXY: '2' }).trustProxy).toBe(2);
    expect(loadEnv({ ...base, TRUST_PROXY: 'true' }).trustProxy).toBe(true);
    expect(loadEnv({ ...base }).trustProxy).toBe('loopback');
  });

  it('requires Redis in production, so rate limits are shared across instances', () => {
    const production = { ...base, NODE_ENV: 'production', TRUST_PROXY: '10.0.1.0/24' } as const;
    expect(() => loadEnv(production)).toThrow(/REDIS_URL/);
    expect(loadEnv({ ...production, REDIS_URL: 'redis://cache:6379' }).REDIS_URL).toBe(
      'redis://cache:6379',
    );
    expect(loadEnv({ ...base }).REDIS_URL).toBeUndefined();
  });

  it('requires an explicit proxy setting in production (a wrong default lets visitors pick their key)', () => {
    const production = {
      ...base,
      NODE_ENV: 'production',
      REDIS_URL: 'redis://cache:6379',
    } as const;
    expect(() => loadEnv(production)).toThrow(/TRUST_PROXY/);
    expect(() => loadEnv({ ...production, TRUST_PROXY: '' })).toThrow(/TRUST_PROXY/);
    expect(loadEnv({ ...production, TRUST_PROXY: '10.0.1.0/24' }).trustProxy).toBe('10.0.1.0/24');
    // Express would take the left-most X-Forwarded-For entry, which visitors write.
    expect(() => loadEnv({ ...production, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
  });

  it('keeps uploads on disk on this machine only', () => {
    const local = { ...base, BETTER_AUTH_URL: 'http://localhost:3000' };
    const { S3_BUCKET: _bucket, ...noBucket } = local;
    expect(loadEnv(noBucket).objectStoreDir).toMatch(/\.uploads$/);
    const { S3_BUCKET: _other, ...elsewhere } = base;
    expect(() => loadEnv(elsewhere)).toThrow(/S3_BUCKET/);
  });

  it('needs a real key for tax details anywhere but this machine', () => {
    const { OWNER_DATA_KEY: _key, ...noKey } = base;
    expect(() => loadEnv(noKey)).toThrow(/OWNER_DATA_KEY/);
    expect(() => loadEnv({ ...base, OWNER_DATA_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/);
    expect(loadEnv({ ...noKey, BETTER_AUTH_URL: 'http://127.0.0.1:3000' }).OWNER_DATA_KEY).toBe(
      undefined,
    );
  });

  it('needs a key of its own for calendar addresses anywhere but this machine (5A.7)', () => {
    const { CALENDAR_URL_KEY: _key, ...noKey } = base;
    expect(() => loadEnv(noKey)).toThrow(/CALENDAR_URL_KEY/);
    expect(() => loadEnv({ ...base, CALENDAR_URL_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/);
    expect(
      loadEnv({ ...noKey, BETTER_AUTH_URL: 'http://127.0.0.1:3000' }).CALENDAR_URL_KEY,
    ).toBeUndefined();
  });

  it('rejects a short auth secret', () => {
    expect(() => loadEnv({ ...base, BETTER_AUTH_SECRET: 'short' })).toThrow(/BETTER_AUTH_SECRET/);
  });
});
