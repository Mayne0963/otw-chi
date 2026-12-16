import { NextResponse } from 'next/server';
import { getNeonSession } from '@/lib/auth/server';

export const runtime = 'nodejs';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export async function GET() {
  const result = record(await getNeonSession());
  const session = record(result.session);
  const user = record(result.user);
  if (typeof user.id !== 'string' || typeof session.id !== 'string' || session.userId !== user.id) {
    return NextResponse.json(null, { headers: privateHeaders });
  }

  // Retain the Better Auth response shape while keeping the bearer token in HttpOnly cookies.
  return NextResponse.json(
    {
      session: {
        id: session.id,
        userId: session.userId,
        expiresAt: session.expiresAt,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      },
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        image: user.image,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    },
    { headers: privateHeaders },
  );
}
