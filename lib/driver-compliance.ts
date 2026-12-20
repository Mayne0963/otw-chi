import { DriverComplianceKind } from '@prisma/client';

export const DRIVER_COMPLIANCE_LABELS: Record<DriverComplianceKind, string> = {
  LICENSE: 'Driver license',
  BACKGROUND_REVIEW: 'Background review',
  TRAINING: 'Training',
};

export function isDriverComplianceKind(value: unknown): value is DriverComplianceKind {
  return typeof value === 'string' && Object.hasOwn(DRIVER_COMPLIANCE_LABELS, value);
}

export function parseRequiredDriverCompliance(value: string | undefined): DriverComplianceKind[] | null {
  if (!value?.trim()) return [];
  const kinds = value.split(',').map((kind) => kind.trim());
  return kinds.every(isDriverComplianceKind) ? [...new Set(kinds)] : null;
}
