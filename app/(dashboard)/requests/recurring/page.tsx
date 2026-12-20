import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { createRecurringBookingSeries, cancelRecurringBookingSeries } from '@/lib/recurring-booking';
import { deliveryOperationsActive } from '@/lib/delivery-activation';
import { prismaTransactionErrorCode } from '@/lib/prisma-transaction-error';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';

async function saveSeries(form: FormData) {
  'use server';
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  const result = await createRecurringBookingSeries(user.id, Object.fromEntries(form));
  redirect(`/requests/recurring?result=${result}`);
}

async function cancelSeries(id: string) {
  'use server';
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  const result = await cancelRecurringBookingSeries(user.id, id);
  redirect(`/requests/recurring?result=${result}`);
}

const messages = {
  saved: 'Series saved. Each date needs a quote and booking confirmation.',
  canceled: 'The series was canceled. Confirmed bookings can be managed under Requests.',
  conflict: 'This form was already submitted with different details. Reload before saving again.',
  invalid: 'Check the date, time zone and number of visits. Choose a time that exists on every date.',
  unavailable: 'Choose an eligible scheduled request with a saved road quote.',
} as const;

export default async function RecurringRequestsPage({ searchParams }: {
  searchParams: Promise<{ result?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in');
  const { result } = await searchParams;
  const db = getPrisma();
  const series = await db.recurringBookingSeries.findMany({
    where: { userId: user.id },
    include: { occurrences: { orderBy: { scheduledAt: 'asc' } } },
    orderBy: { createdAt: 'desc' },
    take: 30,
  }).catch((error: unknown) => {
    if (prismaTransactionErrorCode(error) === 'P2021') return null;
    throw error;
  });
  const sources = series === null ? [] : await db.deliveryRequest.findMany({
    where: { userId: user.id, isScheduled: true, status: { notIn: ['DRAFT', 'CANCELED'] },
      serviceType: { not: 'RIDE' }, otwTrueBenefitType: null },
    select: { id: true, pickupAddress: true, dropoffAddress: true },
    orderBy: { createdAt: 'desc' },
    take: 40,
  });
  const active = deliveryOperationsActive();
  const now = new Date();
  const message = result && Object.hasOwn(messages, result) ? messages[result as keyof typeof messages] : null;
  const control = 'mt-1 block w-full rounded border border-white/20 bg-black/40 p-2';

  return (
    <OtwPageShell>
      <Link href="/requests" className="text-sm underline">Requests</Link>
      <OtwSectionHeader title="Recurring service" subtitle="Save a schedule and confirm each visit from a fresh quote." />
      {message && <p role="status" className="mb-3">{message}</p>}
      {series === null && <p>Recurring schedules are temporarily unavailable.</p>}
      {!active && <p className="mb-3">You can save a schedule while operational bookings are unavailable.</p>}
      {!!sources.length && (
        <OtwCard className="mb-4 p-4">
          <h2 className="mb-3 font-semibold">New schedule</h2>
          <form action={saveSeries} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="idempotencyKey" value={randomUUID()} />
            <label className="sm:col-span-2">Repeat a route
              <select name="sourceRequestId" required className={control}>
                {sources.map((source) => <option key={source.id} value={source.id}>{source.pickupAddress} → {source.dropoffAddress}</option>)}
              </select>
            </label>
            <label>First visit <input type="datetime-local" name="firstLocalTime" required className={control} /></label>
            <label>Time zone <input name="timeZone" defaultValue="America/Indiana/Indianapolis" maxLength={80} required className={control} /></label>
            <label>Repeat
              <select name="cadence" defaultValue="WEEKLY" className={control}>
                <option value="DAILY">Every day</option>
                <option value="WEEKLY">Every week</option>
                <option value="BIWEEKLY">Every two weeks</option>
              </select>
            </label>
            <label>Number of visits <input type="number" name="count" min="2" max="366" defaultValue="4" required className={control} /></label>
            <OtwButton type="submit" variant="gold">Save schedule</OtwButton>
          </form>
        </OtwCard>
      )}
      {series !== null && !sources.length && <p className="mb-4">Schedule a regular request before repeating its route.</p>}
      {series?.map((item) => {
        const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: item.timeZone });
        return (
          <OtwCard key={item.id} className="mb-4 space-y-3 p-4">
            <h2 className="font-semibold">{item.addresses[0]} → {item.addresses.at(-1)}</h2>
            <p className="text-sm">{item.timeZone}{item.canceledAt ? ' · Canceled' : ''}</p>
            <details>
              <summary className="cursor-pointer">{item.occurrences.length} visits</summary>
              <ul className="mt-2 divide-y divide-white/10">
                {item.occurrences.map((visit) => (
                  <li key={visit.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <time dateTime={visit.scheduledAt.toISOString()}>{date.format(visit.scheduledAt)}</time>
                    {visit.deliveryRequestId ? (
                      <Link className="underline" href={`/requests/${visit.deliveryRequestId}`}>View booking</Link>
                    ) : active && !item.canceledAt && visit.scheduledAt > now ? (
                      <Link className="underline" href={`/service-miles?occurrence=${visit.id}`}>Quote this visit</Link>
                    ) : (
                      <span>{item.canceledAt ? 'Canceled' : visit.scheduledAt <= now ? 'Past date' : 'Awaiting booking'}</span>
                    )}
                  </li>
                ))}
              </ul>
            </details>
            {!item.canceledAt && (
              <form action={cancelSeries.bind(null, item.id)}>
                <OtwButton type="submit" variant="outline" size="sm">Cancel remaining visits</OtwButton>
              </form>
            )}
          </OtwCard>
        );
      })}
    </OtwPageShell>
  );
}
