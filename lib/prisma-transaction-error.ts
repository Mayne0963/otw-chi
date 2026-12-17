import { Prisma } from '@prisma/client';

export function prismaTransactionErrorCode(error: unknown): string | undefined {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code;

  // The pg and Neon adapters can throw this directly at transaction commit.
  if (
    error instanceof Error &&
    error.name === 'DriverAdapterError' &&
    typeof error.cause === 'object' &&
    error.cause !== null &&
    'kind' in error.cause &&
    error.cause.kind === 'TransactionWriteConflict'
  ) {
    return 'P2034';
  }
  return undefined;
}
