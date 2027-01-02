import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { creditSummary } from '@/lib/mayne-credits';
import { otwFeatures } from '@/lib/otw-config';
import { notifyOwner } from '@/lib/owner-notification';
import { afterResponse } from '@/lib/after-response';
import { formatCents } from '@/lib/service-quote';
import { CreditError } from '@/lib/mayne-credits';
import { decideQuote, findQuoteByToken, publicQuote, QuoteError } from '@/lib/service-quotes';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Your quote', robots: { index: false, follow: false }, referrer: 'no-referrer' };

async function decide(token: string, decision: 'ACCEPT' | 'DECLINE', data: FormData) {
  'use server';
  const db = getPrisma();
  let error = '';
  try {
    const viewer = await getCurrentUser();
    if (decision === 'ACCEPT' && data.get('agree') !== 'on') throw new QuoteError('Check the box to approve the price.');
    const quote = await decideQuote(db, token, decision, { viewerId: viewer?.id, useCredits: data.get('credits') === 'on' });
    await afterResponse(async () => {
      await notifyOwner({
        key: `quote-${quote.id}-${quote.status}`, subject: decision === 'ACCEPT' ? 'OTW quote accepted' : 'OTW quote declined',
        fields: [['Quote', quote.id], ['Request', quote.leadId], ['Price', formatCents(quote.priceCents)], ['Mayne Miles used', formatCents(quote.creditsCents)], ['Left to pay', formatCents(quote.dueCents ?? 0)]],
      });
    });
  } catch (failure) {
    if (!(failure instanceof QuoteError) && !(failure instanceof CreditError)) console.error('[quote] decision failed', failure instanceof Error ? failure.name : 'unknown');
    error = failure instanceof QuoteError || failure instanceof CreditError ? failure.message : 'Your answer could not be saved. Please try again.';
  }
  redirect(`/quote/${token}${error ? '?error=' + encodeURIComponent(error) : ''}`);
}

const MESSAGES: Record<string, string> = {
  ACCEPTED: 'You approved this quote. OTW will contact you about timing. No card has been charged.',
  DECLINED: 'You declined this quote. Nothing will be scheduled.',
  EXPIRED: 'This quote has expired. Contact OTW for a new one.',
  REPLACED: 'OTW sent you a newer quote. Please use the latest link.',
  CANCELED: 'This quote was canceled.', COMPLETED: 'This service is complete. Thank you.',
};

export default async function QuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const [{ token }, { error }] = await Promise.all([params, searchParams]);
  const db = getPrisma();
  const row = await findQuoteByToken(db, token).catch(() => null);
  if (!row) notFound();
  const quote = publicQuote(row);
  const viewer = otwFeatures().mayneCredits && row.userId ? await getCurrentUser() : null;
  const balance = viewer && viewer.id === row.userId ? (await creditSummary(db, viewer.id)).totalCents : 0;
  const open = quote.status === 'SENT';
  const higher = quote.customerEstimateCents !== null && quote.priceCents > quote.customerEstimateCents;
  return (
    <OtwPageShell className="max-w-xl">
      <h1 className="text-3xl font-bold">{open ? 'Your quote from OTW' : 'OTW quote'}</h1>
      {error ? <p role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm">{error.slice(0, 200)}</p> : null}
      {open ? null : <p role="status" className="mt-4">{MESSAGES[quote.status]}</p>}
      <section className="mt-6 rounded-2xl border border-border/70 bg-card p-5">
        <p className="text-5xl font-bold tabular-nums">{formatCents(quote.priceCents)}</p>
        {higher ? <p className="mt-3 rounded-lg border border-otwGold/50 bg-otwGold/10 p-3 text-sm"><strong>This is {formatCents(quote.priceCents - quote.customerEstimateCents!)} more than your {formatCents(quote.customerEstimateCents!)} estimate.</strong> {quote.customerNote}</p>
          : quote.customerNote ? <p className="mt-3 text-sm">{quote.customerNote}</p> : null}
        <dl className="mt-5 space-y-2 text-sm">
          {quote.lines.map(line => <div key={line.label} className="flex justify-between gap-4"><dt>{line.label}</dt><dd className="tabular-nums">{formatCents(line.cents)}</dd></div>)}
          {quote.creditsCents ? <div className="flex justify-between gap-4 border-t border-border/70 pt-2"><dt>Mayne Miles used</dt><dd>{formatCents(-quote.creditsCents)}</dd></div> : null}
          {quote.dueCents !== null ? <div className="flex justify-between gap-4 font-semibold"><dt>Left to pay</dt><dd>{formatCents(quote.dueCents)}</dd></div> : null}
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">This covers OTW service only, not merchandise. OTW is not an emergency service.</p>
      </section>
      {open ? (
        <div className="mt-6 space-y-3">
          <form action={decide.bind(null, token, 'ACCEPT')} className="space-y-4">
            {balance > 0 ? <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="credits" className="mt-0.5 h-5 w-5" />
              <span>Use Mayne Miles: {formatCents(Math.min(balance, quote.priceCents))} now, {formatCents(Math.max(0, quote.priceCents - balance))} left to pay</span></label> : null}
            <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="agree" required className="mt-0.5 h-5 w-5" /><span>I approve the price of {formatCents(quote.priceCents)}.</span></label>
            <button className="min-h-12 w-full rounded-lg bg-otwGold px-5 font-semibold text-black">Approve this quote</button>
          </form>
          <form action={decide.bind(null, token, 'DECLINE')}><button className="min-h-12 w-full rounded-lg border border-border px-5">Decline</button></form>
          <p className="text-center text-xs text-muted-foreground">Good until {new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Indiana/Indianapolis' }).format(quote.expiresAt)}</p>
        </div>
      ) : null}
    </OtwPageShell>
  );
}
