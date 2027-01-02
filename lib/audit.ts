import 'server-only';
import type { Prisma } from '@prisma/client';

/** Write inside the same transaction as the change, so neither can exist alone. */
export const recordAudit = (tx: Prisma.TransactionClient, event: {
  actorId: string; action: string; subjectType: string; subjectId: string; reason?: string | null;
  before?: Prisma.InputJsonValue; after?: Prisma.InputJsonValue;
}) => tx.otwAuditEvent.create({ data: event });
