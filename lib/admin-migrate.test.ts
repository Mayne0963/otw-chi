import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/admin/migrate/route';

const { session, findUnique, query } = vi.hoisted(() => ({
  session: vi.fn(), findUnique: vi.fn(), query: vi.fn(),
}));
vi.mock('@/lib/auth/server', () => ({
  getNeonSession: session,
  extractNeonAuthUserId: (id: string | null) => id,
}));
vi.mock('@/lib/db', () => ({
  getPrisma: () => ({ user: { findUnique }, $queryRaw: query }),
}));

describe('admin migration diagnostics', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.mockResolvedValue('auth-id');
    findUnique.mockResolvedValue({ role: 'ADMIN' });
  });

  it('requires a session before DB access', async () => {
    session.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);
    expect(findUnique).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it.each([null, 'CUSTOMER', 'DRIVER', 'FRANCHISE'])('denies %s before metadata access', async role => {
    findUnique.mockResolvedValue(role ? { role } : null);
    expect((await POST()).status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it('returns status for a linked administrator', async () => {
    const tables = [{ table_name: 'User' }];
    query.mockResolvedValue(tables);
    const result = await POST();
    expect(findUnique).toHaveBeenCalledWith({ where: { neonAuthId: 'auth-id' }, select: { role: true } });
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ success: true, tables });
  });

  it('keeps provider details private', async () => {
    query.mockRejectedValue(new Error('internal detail'));
    const result = await POST();
    expect(result.status).toBe(500);
    expect(await result.text()).not.toContain('internal detail');
  });
});
