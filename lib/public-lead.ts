import 'server-only';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Prisma, type PrismaClient } from '@prisma/client';

type LeadInput = Pick<Prisma.OtwLeadCreateManyInput,
  'name' | 'email' | 'phone' | 'interestType' | 'serviceType' | 'sourcePage' | 'message'> & {
  id: string; metadata: Prisma.InputJsonObject;
};

const HOURLY_PER_PERSON = 5;
const HOURLY_PER_SOURCE = 20;
const REPEAT_WINDOW_MS = 10 * 60_000;

/** Saves a public lead once, limiting repeats per contact detail and per network address. */
export async function savePublicLead(db: PrismaClient, input: LeadInput, source: string | null, now = new Date()) {
  const email = input.email?.toLowerCase() ?? null;
  const address = source?.split(',')[0]?.trim() ?? '';
  const admissionSource = isIP(address)
    ? createHash('sha256').update('otw-lead-source:' + address).digest('hex') : null;
  const person = email ?? input.phone?.replace(/\D/g, '') ?? null;
  const keys = ['lead:id:' + input.id];
  if (person) keys.push('lead:person:' + person);
  if (admissionSource) keys.push('lead:source:' + admissionSource);

  return db.$transaction(async (tx) => {
    for (const key of keys.sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    const same = (row: { email: string | null; phone: string | null; message: string | null; interestType: string }) =>
      (row.email?.toLowerCase() ?? null) === email && row.phone === (input.phone ?? null) &&
      row.message === (input.message ?? null) && row.interestType === input.interestType;

    const prior = await tx.otwLead.findUnique({ where: { id: input.id } });
    if (prior) return same(prior) ? { status: 'saved' as const, id: prior.id } : { status: 'conflict' as const };

    const since = new Date(now.getTime() - 3_600_000);
    if (person) {
      const recent = await tx.otwLead.findMany({
        where: {
          createdAt: { gt: since },
          ...(email ? { email: { equals: email, mode: 'insensitive' as const } } : { email: null, phone: input.phone }),
        },
        orderBy: { createdAt: 'desc' }, take: 50,
      });
      const repeat = recent.find(row => now.getTime() - row.createdAt.getTime() < REPEAT_WINDOW_MS && same(row));
      if (repeat) return { status: 'saved' as const, id: repeat.id };
      if (recent.length >= HOURLY_PER_PERSON) return { status: 'limited' as const };
    }
    if (admissionSource) {
      const fromSource = await tx.otwLead.count({
        where: { createdAt: { gt: since }, metadata: { path: ['admissionSource'], equals: admissionSource } },
      });
      if (fromSource >= HOURLY_PER_SOURCE) return { status: 'limited' as const };
    }
    const created = await tx.otwLead.create({
      data: { ...input, createdAt: now, metadata: { ...input.metadata, ...(admissionSource ? { admissionSource } : {}) } },
      select: { id: true },
    });
    return { status: 'saved' as const, id: created.id };
  }, { isolationLevel: 'ReadCommitted' });
}
