import { getPrisma } from '@/lib/db';
import { extractNeonAuthEmail, extractNeonAuthUserId } from '@/lib/auth/server';

// Only pass server-authenticated Neon session data. Never accept a request body here.
export async function resolveSessionUser(session: unknown) {
  const neonAuthId = extractNeonAuthUserId(session);
  if (!neonAuthId || neonAuthId.startsWith('broskis-partner:')) return null;
  const identity = (session as { user?: { id?: string; name?: string; emailVerified?: boolean } })?.user;
  if (identity?.id && identity.id !== neonAuthId) return null;

  const { user } = getPrisma();
  const bySubject = () => user.findUnique({ where: { neonAuthId } });
  const linked = await bySubject();
  if (linked) return linked;

  const email = extractNeonAuthEmail(session)?.trim().toLowerCase();
  if (!email) return null;
  const matches = await user.findMany({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, neonAuthId: true, role: true, email: true },
    take: 2,
  });

  try {
    if (!matches.length) {
      return await user.create({
        data: {
          neonAuthId, email, role: 'CUSTOMER',
          name: identity?.name?.trim() || email.split('@')[0],
          customerProfile: { create: {} },
        },
      });
    }

    const [match] = matches;
    if (matches.length !== 1) return null;
    if (match.neonAuthId === neonAuthId) return bySubject();
    const placeholder = 'broskis-partner:' + email;
    if (identity?.emailVerified !== true || match.role !== 'CUSTOMER' ||
        match.email !== email || match.neonAuthId !== placeholder) return null;

    // Compare and swap. A concurrent claim or role change invalidates this write.
    await user.updateMany({
      where: { id: match.id, email, role: 'CUSTOMER', neonAuthId: placeholder },
      data: { neonAuthId },
    });
  } catch (error) {
    // Concurrent provisioning may have won the unique constraint.
    if (!(error instanceof Error && 'code' in error && error.code === 'P2002')) throw error;
  }
  return bySubject();
}
