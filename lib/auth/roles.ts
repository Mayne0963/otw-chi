import { getNeonSession } from '@/lib/auth/server';
import { resolveSessionUser } from '@/lib/auth/session-user';

export async function getCurrentUser() {
  try {
    return await resolveSessionUser(await getNeonSession());
  } catch {
    console.error('Could not resolve the signed-in account');
    return null;
  }
}

export async function requireRole(allowed: Array<'CUSTOMER' | 'DRIVER' | 'ADMIN' | 'FRANCHISE'>) {
  const user = await getCurrentUser();
  if (!user) {
    throw new Error('Unauthorized');
  }
  if (!allowed.includes(user.role)) {
    throw new Error('Forbidden');
  }
  return user;
}
