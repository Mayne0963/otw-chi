import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';

export async function syncUserOnDashboard() {
  const user = await getCurrentUser();
  if (!user) return null;

  try {
    const prisma = getPrisma();
    // Ensure profiles
    await prisma.customerProfile.upsert({
      where: { userId: user.id },
      update: {},
      create: { userId: user.id },
    });
    
    if (user.role === 'DRIVER' || user.role === 'ADMIN') {
      await prisma.driverProfile.upsert({
        where: { userId: user.id },
        update: {},
        create: { userId: user.id, status: 'OFFLINE' },
      });
    }
    
    return user;
  } catch {
    console.error("Profile sync failed");
    return user;
  }
}
