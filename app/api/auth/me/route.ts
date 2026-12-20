import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/roles';

export const runtime = 'nodejs';

export async function GET() {
  const account = await getCurrentUser();
  const user = account
    ? { id: account.id, email: account.email, name: account.name, role: account.role }
    : null;
  return NextResponse.json({ user }, { headers: { 'Cache-Control': 'private, no-store' } });
}
