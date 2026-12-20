import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { POST as proxyAuth } from '@/app/api/auth/[...path]/route';
import { GET as getSession } from '@/app/api/auth/get-session/route';
import { GET as getCurrentUser } from '@/app/api/auth/me/route';
import { POST as checkAdmin } from '@/app/api/admin/migrate/route';
import { db } from './postgres';

const upstream = vi.hoisted(() => ({ fetch: vi.fn(), headers: new Headers() }));

vi.mock('next/headers', () => ({
  headers: async () => upstream.headers,
  cookies: async () => ({ set: vi.fn() }),
}));

vi.mock('@/lib/db', async () => {
  const { db } = await import('./postgres');
  return { getPrisma: () => db, prisma: db };
});

const subject = randomUUID();
const email = subject + '@example.invalid';
let fixture: Record<string, unknown>;
beforeEach(() => {
  fixture = {
    session: {
      id: randomUUID(),
      userId: subject,
      token: 'private-bearer-token',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
      ipAddress: '192.0.2.1',
    },
    user: { id: subject, email, name: 'Fixture', role: 'ADMIN', privateMetadata: 'internal' },
    sessionClaims: { email, internal: 'internal' },
  };
  upstream.headers = new Headers({
    origin: 'https://staging.example.invalid',
    cookie: '__Secure-neon-auth.session_token=fixture-cookie; app-session=unrelated',
  });
  upstream.fetch.mockReset().mockImplementation(async () => {
    return Response.json(fixture);
  });
  vi.stubGlobal('fetch', upstream.fetch);
});

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => {
  await db.user.deleteMany({ where: { neonAuthId: subject } });
  await db.$disconnect();
});

it('restores a valid SDK session while dropping credentials and private metadata', async () => {
  const result = await getSession();
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  const safe = await result.json();
  expect(safe).toEqual({
    session: { id: expect.any(String), userId: subject, expiresAt: expect.any(String) },
    user: { id: subject, email, name: 'Fixture' },
  });
  expect(upstream.fetch).toHaveBeenCalledTimes(1);
  const [url, options] = upstream.fetch.mock.calls[0];
  expect(url).toBe('https://auth.invalid/test/get-session');
  expect(new Headers(options.headers).get('cookie')).toBe(
    '__Secure-neon-auth.session_token=fixture-cookie',
  );
});

it.each(['expired', 'malformed', 'absent'])('denies a %s SDK session', async (state) => {
  if (state === 'absent') upstream.fetch.mockImplementation(async () => Response.json(null));
  else
    fixture.session = {
      ...(fixture.session as object),
      expiresAt: state === 'expired' ? new Date(Date.now() - 1000).toISOString() : 'invalid',
    };
  expect(await (await getSession()).json()).toBeNull();
  expect(await (await getCurrentUser()).json()).toEqual({ user: null });
  expect((await checkAdmin()).status).toBe(401);
});

it('projects the database user and denies an upstream-only admin role', async () => {
  const account = await db.user.create({
    data: {
      email,
      neonAuthId: subject,
      name: 'Saved Fixture',
      role: 'DRIVER',
      dob: new Date('1990-01-01T00:00:00Z'),
    },
  });
  const result = await getCurrentUser();
  expect(result.headers.get('cache-control')).toBe('private, no-store');
  expect(await result.json()).toEqual({
    user: { id: account.id, email, name: 'Saved Fixture', role: 'DRIVER' },
  });
  expect((await checkAdmin()).status).toBe(403);
});

it.each([
  ['sign-up/email', { email, name: 'Fixture', password: 'fixture-password-only' }],
  ['sign-in/email', { email, password: 'fixture-password-only' }],
  ['sign-out', {}],
  [
    'request-password-reset',
    { email, redirectTo: 'https://staging.example.invalid/auth/reset-password' },
  ],
  ['reset-password', { token: 'synthetic-reset-token', newPassword: 'another-fixture-only' }],
] as const)('routes %s to the configured SDK upstream', async (path, body) => {
  upstream.fetch.mockImplementation(async () => Response.json({ status: true }));
  const origin = 'https://staging.example.invalid';
  const result = await proxyAuth(
    new NextRequest(origin + '/api/auth/' + path, {
      method: 'POST',
      headers: { ...Object.fromEntries(upstream.headers), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ path: path.split('/') }) },
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ status: true });
  const [url, options] = upstream.fetch.mock.calls[0];
  expect(new URL(url).href).toBe('https://auth.invalid/test/' + path);
  expect(options.method).toBe('POST');
  expect(JSON.parse(options.body)).toEqual(body);
  expect(new Headers(options.headers).get('origin')).toBe(origin);
});

it('preserves the provider rejection without setting a session cookie for an unusable reset token', async () => {
  const providerError = { code: 'INVALID_TOKEN', message: 'Invalid token' };
  upstream.fetch.mockResolvedValue(Response.json(providerError, { status: 400 }));
  const origin = 'https://staging.example.invalid';
  const response = await proxyAuth(
    new NextRequest(origin + '/api/auth/reset-password', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'synthetic-unusable-token', newPassword: 'fixture-password-only' }),
    }),
    { params: Promise.resolve({ path: ['reset-password'] }) },
  );

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(providerError);
  expect(response.headers.get('set-cookie')).toBeNull();
});
