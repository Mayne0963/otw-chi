import { NextResponse } from 'next/server';
import { extractNeonAuthUserId, getNeonSession } from '@/lib/auth/server';
import { getPrisma } from '@/lib/db';

export const runtime = 'nodejs';

export async function POST() {
  try {
    const neonAuthId = extractNeonAuthUserId(await getNeonSession());
    if (!neonAuthId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Diagnostics must never provision or relink accounts by email.
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { neonAuthId },
      select: { role: true },
    });
    if (user?.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const tables = await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name
    `;
    return NextResponse.json({
      success: tables.length > 0,
      message: tables.length
        ? `Database is set up with ${tables.length} tables`
        : 'No tables found. Review the database migration history.',
      tables,
    });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Database status unavailable' },
      { status: 500 },
    );
  }
}
