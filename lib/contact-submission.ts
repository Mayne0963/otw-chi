import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { PrismaClient } from '@prisma/client';

type Submission = { id: string; userId: string | null; email: string; message: string };

export async function saveContactSubmission(
  db: PrismaClient,
  input: Submission,
  source: string | null,
  now = new Date(),
) {
  const emailMax = process.env.OTW_CONTACT_EMAIL_HOURLY_LIMIT ?? '5';
  const sourceMax = process.env.OTW_CONTACT_SOURCE_HOURLY_LIMIT ?? '20';
  const validLimit = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
  if (!validLimit(emailMax) || !validLimit(sourceMax)) return 'unavailable';
  const sourceAddress = source?.trim();
  if (process.env.VERCEL === '1' && (!sourceAddress || !isIP(sourceAddress))) return 'unavailable';
  const admissionSource = sourceAddress && isIP(sourceAddress)
    ? createHash('sha256').update('otw-contact-source:' + sourceAddress).digest('hex')
    : null;

  return db.$transaction(async (tx) => {
    // Lock retries first, then quota identities in a fixed order across workers.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'contact:id:' + input.id}, 0))`;
    const prior = await tx.contactMessage.findUnique({ where: { id: input.id } });
    if (prior) {
      return prior.userId === input.userId && prior.email === input.email && prior.message === input.message
        ? 'saved' : 'conflict';
    }
    const email = input.email.toLowerCase();
    const keys = ['contact:email:' + email];
    if (admissionSource) keys.push('contact:source:' + admissionSource);
    for (const key of keys.sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    const since = new Date(now.getTime() - 3_600_000);
    const byEmail = await tx.contactMessage.count({
      where: { email: { equals: email, mode: 'insensitive' }, createdAt: { gt: since } },
    });
    if (byEmail >= Number(emailMax)) return 'limited';
    if (admissionSource) {
      const bySource = await tx.contactMessage.count({
        where: { admissionSource, createdAt: { gt: since } },
      });
      if (bySource >= Number(sourceMax)) return 'limited';
    }
    await tx.contactMessage.create({ data: { ...input, admissionSource, createdAt: now } });
    return 'saved';
  }, { isolationLevel: 'ReadCommitted' });
}
