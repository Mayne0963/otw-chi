import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { POST as review } from '@/app/api/admin/disputes/[confirmationId]/resolve/route';
import { POST as submit } from '@/app/api/delivery-request/[id]/dispute/route';
import { POST as confirm } from '@/app/api/delivery-request/[id]/confirm-items/route';
import { db } from './postgres';

const { requireRole, getCurrentUser } = vi.hoisted(() => ({
  requireRole: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/roles', () => ({ requireRole, getCurrentUser }));
vi.mock('@/lib/db', () => ({ getPrisma: () => db }));

beforeEach(() => vi.resetAllMocks());
afterAll(() => db.$disconnect());

function post(body: object) {
  return new Request('http://localhost', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

async function fixture(disputeStatus: 'OPEN' | 'NEEDS_INFO' | 'NONE' = 'OPEN') {
  const customer = await db.user.create({ data: { neonAuthId: randomUUID(), email: randomUUID() + '@example.invalid' } });
  const admin = await db.user.create({ data: { neonAuthId: randomUUID(), email: randomUUID() + '@example.invalid', role: 'ADMIN' } });
  const request = await db.deliveryRequest.create({
    data: {
      userId: customer.id, pickupAddress: 'Pickup', dropoffAddress: 'Destination', serviceType: 'FOOD',
      deliveryFeeCents: 1200, status: 'DELIVERED',
    },
  });
  const confirmation = await db.orderConfirmation.create({ data: {
    userId: customer.id, deliveryRequestId: request.id,
    itemsSnapshot: [{ name: 'Original item', qty: 1, unitPrice: 2 }],
    totalSnapshot: '12.00', customerConfirmed: true, confirmedAt: new Date(), disputeStatus,
  } });
  requireRole.mockResolvedValue(admin);
  getCurrentUser.mockResolvedValue(customer);
  const params = { params: Promise.resolve({ id: request.id }) };
  const decision = (resolution: string, data: object = {}) => review(post({
    resolution, expectedUpdatedAt: confirmation.updatedAt.toISOString(), ...data,
  }), { params: Promise.resolve({ confirmationId: confirmation.id }) });
  return { request, admin, confirmation, params, decision };
}

it('denies other roles and rejects approvals without a positive amount within the recorded total', async () => {
  const { confirmation, admin, decision } = await fixture();
  requireRole.mockRejectedValueOnce(new Error('Forbidden'));
  expect((await decision('APPROVED', { refundAmount: '9.00' })).status).toBe(403);
  expect(requireRole).toHaveBeenCalledWith(['ADMIN']);
  expect((await decision('APPROVED', { refundAmount: '12.001' })).status).toBe(400);
  expect((await decision('APPROVED', { refundAmount: '12.01' })).status).toBe(422);
  expect(await db.auditLog.count({ where: { orderConfirmation: { id: confirmation.id } } })).toBe(0);
  expect((await decision('APPROVED', { refundAmount: '12.00' })).status).toBe(200);
  expect(await db.orderConfirmation.findUnique({ where: { id: confirmation.id } })).toMatchObject({
    disputeStatus: 'RESOLVED_APPROVED', resolvedByUserId: admin.id,
  });
  expect(await db.auditLog.findFirst({ where: { orderConfirmation: { id: confirmation.id } } })).toMatchObject({
    action: 'DISPUTE_RESOLVED', userId: admin.id, newState: {
      disputeStatus: 'RESOLVED_APPROVED', approvedAmount: '12.00',
    },
  });
});

it('accepts only one concurrent review and preserves the outcome against customer submissions and confirmations', async () => {
  const { confirmation, params, decision } = await fixture();
  const first = await Promise.all([
    decision('APPROVED', { refundAmount: '4.00' }), decision('DENIED'),
  ]);
  expect(first.map(response => response.status).sort()).toEqual([200, 409]);
  const saved = await db.orderConfirmation.findUniqueOrThrow({ where: { id: confirmation.id } });
  expect((await decision('NEEDS_INFO', { notes: 'Please send evidence' })).status).toBe(409);
  expect((await submit(post({ disputeNotes: 'New discussion' }), params)).status).toBe(409);
  expect((await confirm(post({ customerConfirmed: true, itemsSnapshot: [{ name: 'Changed', qty: 1 }] }), params)).status).toBe(409);
  expect(await db.orderConfirmation.findUnique({ where: { id: confirmation.id } })).toEqual(saved);
  expect(await db.auditLog.count({ where: { orderConfirmation: { id: confirmation.id } } })).toBe(1);
});

it('requires the current evidence version and preserves the snapshot when confirming an open dispute', async () => {
  const { confirmation, params, decision } = await fixture('NEEDS_INFO');
  expect((await confirm(post({ customerConfirmed: true, itemsSnapshot: [{ name: 'Changed', qty: 1, unitPrice: 500 }] }), params)).status).toBe(200);
  const current = await db.orderConfirmation.findUniqueOrThrow({ where: { id: confirmation.id } });
  expect(current.itemsSnapshot).toEqual(confirmation.itemsSnapshot);
  expect(current.totalSnapshot?.toFixed(2)).toBe('12.00');
  expect((await decision('DENIED')).status).toBe(409);
  expect((await decision('NEEDS_INFO', {
    expectedUpdatedAt: current.updatedAt.toISOString(), notes: 'Please add a receipt photo',
  })).status).toBe(200);
  expect((await submit(post({ disputeNotes: 'Customer response' }), params)).status).toBe(200);
  expect((await decision('DENIED', { expectedUpdatedAt: current.updatedAt.toISOString() })).status).toBe(409);
});

it('does not resolve an order confirmation that has no filed dispute', async () => {
  const { confirmation, decision } = await fixture('NONE');
  expect((await decision('APPROVED', { refundAmount: '4.00' })).status).toBe(409);
  expect(await db.orderConfirmation.findUnique({ where: { id: confirmation.id } })).toMatchObject({
    disputeStatus: 'NONE', refundAmount: null,
  });
});
