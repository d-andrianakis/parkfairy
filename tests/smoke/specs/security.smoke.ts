import { expect, test } from '@playwright/test';

import { API_URL, SIGNED_IN_STATE, WEB_URL } from '../support/env';
import { trackCspViolations } from '../support/fixtures';

// Feature: security baseline — headers, CSP nonces, cookie flags, CSRF and redirects.

test('pages send a strict, per-request nonce CSP and hardening headers', async ({ request }) => {
  const first = await request.get('/en');
  const second = await request.get('/en');
  const headers = first.headers();
  const csp = headers['content-security-policy'] ?? '';

  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  expect(second.headers()['content-security-policy']).not.toBe(csp);

  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['strict-transport-security']).toContain('max-age=');
  expect(headers['x-powered-by']).toBeUndefined();
});

test('every script on the page carries the response nonce', async ({ request }) => {
  const response = await request.get('/en/sign-in');
  const nonce = /'nonce-([^']+)'/.exec(response.headers()['content-security-policy'] ?? '')?.[1];
  const html = await response.text();
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];

  expect(nonce).toBeTruthy();
  expect(scripts.length).toBeGreaterThan(0);
  for (const tag of scripts) expect(tag).toContain(`nonce="${nonce}"`);
});

test('the app runs without CSP violations', async ({ page }) => {
  const violations = await trackCspViolations(page);
  await page.goto('/en/sign-in');
  // Client-side validation proves the hydrated JavaScript executed under the policy.
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter a valid email address')).toBeVisible();
  expect(await violations()).toEqual([]);
});

test.describe('API', () => {
  test.skip(!API_URL, 'API is not reachable from this runner');

  test('sends hardening headers', async ({ request }) => {
    const headers = (await request.get(`${API_URL}/health`)).headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-security-policy']).toContain("default-src 'self'");
    expect(headers['x-powered-by']).toBeUndefined();
  });
});

test.describe('emailed links', () => {
  // Only here: Better Auth skips these checks under NODE_ENV=test, so the integration suite
  // cannot see them. An off-site redirect would carry a live reset token with it.
  for (const path of ['/api/auth/verify-email?token=x', '/api/auth/reset-password/x']) {
    test(`${path} cannot be edited to leave the site`, async ({ request }) => {
      const separator = path.includes('?') ? '&' : '?';
      const response = await request.get(
        `${path}${separator}callbackURL=${encodeURIComponent('https://evil.example/')}`,
        { maxRedirects: 0 },
      );
      expect(response.status()).toBe(403);
      expect(response.headers().location).toBeUndefined();
    });
  }

  test('a reset request cannot name an off-site page', async ({ request }) => {
    const response = await request.post('/api/auth/request-password-reset', {
      headers: { origin: WEB_URL },
      data: { email: 'nobody@example.com', redirectTo: 'https://evil.example/' },
    });
    expect(response.status()).toBe(403);
  });
});

test.describe('signed in', () => {
  test.use({ storageState: SIGNED_IN_STATE });

  test('the session cookie is HttpOnly and SameSite=Lax (Secure on https)', async ({ page }) => {
    await page.goto('/en');
    const cookie = (await page.context().cookies()).find((c) => c.name.endsWith('session_token'));
    expect(cookie).toBeDefined();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Lax');
    expect(cookie?.secure).toBe(WEB_URL.startsWith('https://'));
  });

  test('cookie-authenticated writes from another site are refused (CSRF)', async ({ page }) => {
    await page.goto('/en');
    // page.request carries the real session cookie, exactly as a cross-site form post would.
    const response = await page.request.post('/api/auth/update-user', {
      headers: { origin: 'https://evil.example' },
      data: { name: 'Hijacked' },
    });
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
  });

  test('security settings cannot be changed from another site', async ({ page }) => {
    await page.goto('/en');
    for (const path of ['/api/auth/two-factor/enable', '/api/auth/two-factor/disable']) {
      const response = await page.request.post(path, {
        headers: { origin: 'https://evil.example' },
        data: { password: 'irrelevant' },
      });
      expect(response.status(), path).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
  });

  test('an owner’s data cannot be changed from another site', async ({ page }) => {
    await page.goto('/en');
    const headers = { origin: 'https://evil.example' };
    const created = await page.request.post('/api/v1/owner/listings', { headers });
    expect(created.status()).toBe(403);
    const edited = await page.request.patch('/api/v1/owner/profile', {
      headers,
      data: { firstName: 'Hijacked' },
    });
    expect(edited.status()).toBe(403);
    // Closures change a live listing with no review, so the same holds for them.
    const listing = '11111111-1111-4111-8111-111111111111';
    const closures = await page.request.put(`/api/v1/owner/listings/${listing}/hours-exceptions`, {
      headers,
      data: { exceptions: [] },
    });
    expect(closures.status()).toBe(403);
    expect(await closures.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    const copied = await page.request.post(
      `/api/v1/owner/listings/${listing}/hours-exceptions/copy`,
      { headers, data: { to: [listing] } },
    );
    expect(copied.status()).toBe(403);
    expect(await copied.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    const hoursCopied = await page.request.post(`/api/v1/owner/listings/${listing}/hours/copy`, {
      headers,
      data: { to: [listing] },
    });
    expect(hoursCopied.status()).toBe(403);
    expect(await hoursCopied.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
  });

  test('a listing’s owners cannot be changed from another site', async ({ page }) => {
    await page.goto('/en');
    const headers = { origin: 'https://evil.example' };
    const id = '11111111-1111-4111-8111-111111111111';
    const token = 'A'.repeat(43);
    // Inviting, accepting, shares and leaving (#53–#56): each is a write, wherever it comes from.
    const writes: [method: 'post' | 'put' | 'delete', path: string, data: unknown][] = [
      ['post', `/api/v1/owner/listings/${id}/invites`, { email: 'x@example.com', locale: 'en' }],
      ['delete', `/api/v1/owner/listings/${id}/invites/${id}`, undefined],
      ['put', `/api/v1/owner/listings/${id}/shares`, { shares: [{ ownerId: id, percent: 100 }] }],
      ['delete', `/api/v1/owner/listings/${id}/owners/${id}`, undefined],
      ['post', `/api/v1/owner/listings/${id}/leave`, {}],
      ['post', '/api/v1/owner/invites/preview', { token }],
      ['post', '/api/v1/owner/invites/accept', { token }],
    ];
    for (const [method, path, data] of writes) {
      const response = await page.request[method](path, { headers, data });
      expect(response.status(), `${method} ${path}`).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
  });

  test('bookings cannot be made or changed from another site', async ({ page }) => {
    await page.goto('/en');
    const headers = { origin: 'https://evil.example' };
    const id = '11111111-1111-4111-8111-111111111111';
    const writes: [string, unknown][] = [
      ['/api/v1/bookings', { listing: 'syntagma-square-garage', spaceId: id, start: '', end: '' }],
      [`/api/v1/bookings/${id}/confirm`, { vehiclePlate: 'IKB1234' }],
      [`/api/v1/bookings/${id}/cancel`, {}],
      [`/api/v1/bookings/${id}/occupied`, {}],
      [`/api/v1/bookings/${id}/extension`, { minutes: 60 }],
      [`/api/v1/owner/listings/${id}/bookings/${id}/cancel`, {}],
      [`/api/v1/owner/listings/${id}/bookings/${id}/overstay`, { note: 'A grey Fiat.' }],
      // Answering requests (5A.8).
      [`/api/v1/owner/listings/${id}/requests/${id}/accept`, {}],
      [`/api/v1/owner/listings/${id}/requests/${id}/decline`, { reason: 'other' }],
      // Paying, and setting up payouts (Phase 4).
      [`/api/v1/bookings/${id}/payment`, { vehiclePlate: 'IKB1234' }],
      [`/api/v1/bookings/${id}/payment/settle`, {}],
      ['/api/v1/owner/payouts/onboarding', { locale: 'en' }],
      ['/api/v1/owner/payouts/dashboard', {}],
    ];
    for (const [path, data] of writes) {
      const response = await page.request.post(path, { headers, data });
      expect(response.status(), path).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
    // Switching a listing to requests (5A.8).
    const mode = await page.request.put(`/api/v1/owner/listings/${id}/booking-mode`, {
      headers,
      data: { mode: 'request' },
    });
    expect(mode.status()).toBe(403);
    expect(await mode.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
  });

  test('saved vehicles and favourites cannot be changed from another site', async ({ page }) => {
    await page.goto('/en');
    const headers = { origin: 'https://evil.example' };
    const id = '11111111-1111-4111-8111-111111111111';
    const writes: ['post' | 'put' | 'delete', string, unknown][] = [
      ['post', '/api/v1/vehicles', { plate: 'IKB1234' }],
      ['put', `/api/v1/vehicles/${id}`, { plate: 'IKB1234' }],
      ['delete', `/api/v1/vehicles/${id}`, undefined],
      ['put', '/api/v1/favourites/syntagma-square-garage', undefined],
      ['delete', '/api/v1/favourites/syntagma-square-garage', undefined],
    ];
    for (const [method, path, data] of writes) {
      const response = await page.request[method](path, { headers, data });
      expect(response.status(), `${method} ${path}`).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
  });

  test('the booking pass and the reminders are the signed-in driver’s alone (5A.3)', async ({
    browser,
  }) => {
    const id = '11111111-1111-4111-8111-111111111111';
    const anonymous = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      extraHTTPHeaders: { 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 250) + 1}` },
    });
    const visitor = await anonymous.newPage();
    expect((await visitor.request.get('/api/v1/me/reminders')).status()).toBe(401);
    expect((await visitor.request.get(`/api/v1/bookings/${id}/calendar`)).status()).toBe(401);
    await visitor.goto(`/en/bookings/${id}/pass`);
    await expect(visitor).toHaveURL(/\/en\/sign-in\?next=/);
    // The worker file is checked for a new version each time.
    const worker = await visitor.request.get('/pass-sw.js');
    expect(worker.status()).toBe(200);
    expect(worker.headers()['cache-control']).toBe('no-cache');
    await anonymous.close();
  });

  test('only the booking pass may register a worker (5A.3)', async ({ page }) => {
    const policy = async (path: string) =>
      (await page.request.get(path)).headers()['content-security-policy'] ?? '';
    const id = '11111111-1111-4111-8111-111111111111';
    // A page that asks the browser for a worker gets `worker-src 'self'`; no other page does.
    expect(await policy(`/en/bookings/${id}/pass`)).toContain("worker-src 'self'");
    for (const path of ['/en', '/en/bookings', `/en/bookings/${id}`, '/en/account']) {
      expect(await policy(path), path).not.toContain('worker-src');
    }
    // And where it does, nothing else about scripts is looser.
    const scripts =
      (await policy(`/en/bookings/${id}/pass`))
        .split('; ')
        .find((part) => part.startsWith('script-src')) ?? '';
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-");
  });

  test('space calendars cannot be changed from another site (5A.7)', async ({ page }) => {
    await page.goto('/en');
    const headers = { origin: 'https://evil.example' };
    const listing = '11111111-1111-4111-8111-111111111111';
    const space = `/api/v1/owner/listings/${listing}/calendar-sync/spaces/${listing}`;
    const writes = [
      page.request.post(`${space}/blocks`, { headers, data: {} }),
      page.request.delete(`${space}/blocks/${listing}`, { headers }),
      page.request.post(`${space}/feed`, { headers, data: { locale: 'en' } }),
      page.request.delete(`${space}/feed`, { headers }),
      page.request.post(`${space}/imports`, {
        headers,
        data: { url: 'https://cal.example.com/a.ics' },
      }),
      page.request.delete(`${space}/imports/${listing}`, { headers }),
      page.request.post(`${space}/imports/${listing}/sync`, { headers }),
    ];
    for (const response of await Promise.all(writes)) {
      expect(response.status(), response.url()).toBe(403);
      expect(await response.json()).toMatchObject({ code: 'INVALID_ORIGIN' });
    }
  });

  test('sign-in ignores off-site return URLs', async ({ page }) => {
    await page.goto('/en/sign-in?next=//evil.example/phish');
    await expect(page).toHaveURL('/en/account');
  });
});

test.describe('space calendars signed out (5A.7)', () => {
  const listing = '11111111-1111-4111-8111-111111111111';

  test('the page asks to sign in, and the API answers 401', async ({ page, request }) => {
    await page.goto(`/en/owner/listings/${listing}/calendar-sync`);
    await expect(page).toHaveURL(/\/en\/sign-in/);
    expect((await request.get(`/api/v1/owner/listings/${listing}/calendar-sync`)).status()).toBe(
      401,
    );
  });

  test('a made-up feed address is a 404 that keeps nothing and sets nothing', async ({
    request,
  }) => {
    const response = await request.get(`/api/v1/calendar/feeds/${'A'.repeat(43)}.ics`);
    expect(response.status()).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'FEED_NOT_FOUND' });
    expect(response.headers()['cache-control']).toContain('no-store');
    expect(response.headers()['x-robots-tag']).toBe('noindex');
    expect(response.headers()['set-cookie']).toBeUndefined();
  });
});
