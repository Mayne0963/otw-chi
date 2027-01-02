import type { DriverComplianceKind, Prisma, PrismaClient } from '@prisma/client';

export const DRIVER_COMPLIANCE_LABELS: Record<DriverComplianceKind, string> = {
  LICENSE: 'Driver license',
  BACKGROUND_REVIEW: 'Background review',
  TRAINING: 'Customer service training',
  IDENTITY: 'Identity',
  VEHICLE_CONDITION: 'Vehicle condition',
  CONFIDENTIALITY: 'Confidentiality',
  CONDUCT: 'Professional conduct',
  SERVICE_EVALUATION: 'Service quality evaluation',
};

export function isDriverComplianceKind(value: unknown): value is DriverComplianceKind {
  return typeof value === 'string' && Object.hasOwn(DRIVER_COMPLIANCE_LABELS, value);
}

export function parseRequiredDriverCompliance(value: string | undefined): DriverComplianceKind[] | null {
  if (!value?.trim()) return [];
  const kinds = value.split(',').map((kind) => kind.trim());
  return kinds.every(isDriverComplianceKind) ? [...new Set(kinds)] : null;
}

/** Every check must be recorded by an administrator and current. Nothing here approves anyone automatically. */
export async function missingRepresentativeChecks(db: PrismaClient | Prisma.TransactionClient, driverId: string, now = new Date()) {
  const reviews = await db.driverComplianceReview.findMany({ where: { driverId, revokedAt: null, expiresAt: { gt: now } }, select: { kind: true } });
  const current = new Set(reviews.map(review => review.kind));
  return (Object.keys(DRIVER_COMPLIANCE_LABELS) as DriverComplianceKind[]).filter(kind => !current.has(kind));
}
