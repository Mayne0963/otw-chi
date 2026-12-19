import { Prisma } from '@prisma/client';

export function prismaTransactionErrorCode(error: unknown): string | undefined {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // A serialization conflict surfaced through a parameterized SQL operation.
    if (error.code === 'P2010' && error.meta?.code === '40001') return 'P2034';
    return error.code;
  }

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
