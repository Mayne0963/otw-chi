import { NextRequest, NextResponse } from 'next/server';
import { expect, it, vi } from 'vitest';
import { middleware } from './middleware';

vi.mock('@/lib/auth/server', () => ({
  auth: {
    middleware: () => (request: NextRequest) => {
      const response = NextResponse.redirect(new URL('/sign-in', request.url));
      response.cookies.set('auth-test', 'value');
      return response;
    },
  },
}));

it.each(['/faq', '/pricing/compare'])('lets anonymous visitors open %s', async (path) => {
  const response = await middleware(new NextRequest('https://otw.example.invalid' + path));

  expect(response.status).toBe(200);
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(response.headers.has('location')).toBe(false);
  expect(response.cookies.get('auth-test')?.value).toBe('value');
});

it.each(['/admin/fleet', '/pricing/compare/private'])('redirects anonymous visitors away from %s', async (path) => {
  const response = await middleware(new NextRequest('https://otw.example.invalid' + path));

  expect(response.status).toBe(307);
  expect(response.headers.get('location')).toBe('https://otw.example.invalid/sign-in');
});
