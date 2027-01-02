import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import ActionForm, { field } from '@/components/admin/ActionForm';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { requireRole } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { getOtwConfig, otwFeatures } from '@/lib/otw-config';
import { COMMITTED, exposureCents, extendDueCents } from '@/lib/otw-extend';
import { formatCents } from '@/lib/service-quote';
import { reviewExtend, updateAdvance } from '../actions';

export const dynamic = 'force-dynamic';

export default async function ExtendPage() {
  await requireRole(['ADMIN']);
  const db = getPrisma();
  const { config } = await getOtwConfig(db);
  const on = otwFeatures().extend;
  const data = await Promise.all([
    db.extendAdvance.findMany({ include: { user: { select: { email: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    db.extendAdvance.findMany({ where: { status: { in: COMMITTED } } }),
    db.driverProfile.findMany({ select: { id: true, user: { select: { name: true, email: true } } }, take: 200 }),
  ]).catch(() => null);
  const amount = <label className="space-y-1 text-sm"><span>Amount ($)</span><input name="amount" required className={field} /></label>;
  const reason = <label className="space-y-1 text-sm"><span>Reason</span><input name="reason" className={field} /></label>;
  return (
    <div className="space-y-6">
      <OtwSectionHeader title="OTW Extend" subtitle="Approved purchases made with company money and paid back at delivery." />
      <p className="rounded-md border border-border/70 bg-card p-3 text-sm">{on ? 'This feature is on.' : 'This feature is off. You can record account reviews, but no purchase can be requested, approved or collected.'}
        {data ? ` Company money out: ${formatCents(exposureCents(data[1]))} of ${formatCents(config.extend.organizationLimitCents)}.` : ' The database update has not been applied yet.'}</p>
      <section className="rounded-2xl border border-border/70 bg-card p-5">
        <h2 className="text-lg font-semibold">Review an account</h2>
        <ActionForm action={reviewExtend} submit="Save review" className="mt-3 grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm"><span>Customer email</span><input name="email" type="email" required className={field} /></label>
          <label className="space-y-1 text-sm"><span>Decision</span><select name="status" className={field}><option value="PENDING">Still reviewing</option><option value="APPROVED">Approve</option><option value="SUSPENDED">Suspend</option></select></label>
          <label className="space-y-1 text-sm"><span>Limit ($)</span><input name="limit" className={field} /></label>
          <label className="space-y-1 text-sm"><span>Reason</span><input name="reason" required minLength={5} className={field} /></label>
          <div className="flex flex-wrap gap-4 text-sm md:col-span-2">{[['identity', 'Identity checked'], ['address', 'Address checked'], ['backupPayment', 'Backup payment checked'], ['standing', 'Good standing']].map(([name, label]) =>
            <label key={name} className="flex gap-2"><input type="checkbox" name={name} /> {label}</label>)}</div>
        </ActionForm>
      </section>
      {(data?.[0] ?? []).map(advance => {
        const step = (name: string, submit: string, children: ReactNode) => <ActionForm key={name + advance.status} action={updateAdvance} submit={submit} className="flex flex-wrap items-end gap-3 border-t border-border/70 pt-3">
          <input type="hidden" name="advanceId" value={advance.id} /><input type="hidden" name="step" value={name} /><input type="hidden" name="key" value={randomUUID()} />{children}</ActionForm>;
        return (
          <section key={advance.id} className="space-y-3 rounded-2xl border border-border/70 bg-card p-5 text-sm">
            <h2 className="text-lg font-semibold">{advance.user.email}: {advance.status.toLowerCase().replace('_', ' ')}</h2>
            <p>Maximum {formatCents(advance.ceilingCents)}. Merchandise {formatCents(advance.merchandiseCents - advance.refundedCents)}. Service {formatCents(advance.serviceCents)}. Mayne Miles {formatCents(advance.creditsCents)}. Due {formatCents(extendDueCents(advance))}.</p>
            <ul className="list-disc pl-5">{(advance.items as Array<{ name: string; quantity: number; maxCents: number; substitute?: string }>).map((item, i) => <li key={i}>{item.quantity} × {item.name}, up to {formatCents(item.maxCents)} each{item.substitute ? ` (or ${item.substitute})` : ''}</li>)}</ul>
            {!on ? null : <>
              {advance.status === 'REQUESTED' ? step('approve', 'Approve', <label className="space-y-1"><span>Representative</span><select name="representativeId" className={field}>{data![2].map(rep => <option key={rep.id} value={rep.id}>{rep.user.name || rep.user.email}</option>)}</select></label>) : null}
              {advance.status === 'APPROVED' ? step('purchase', 'Save receipt', <>{amount}<label className="space-y-1"><span>Store</span><input name="merchant" required className={field} /></label><label className="space-y-1"><span>Receipt number or link</span><input name="receipt" required className={field} /></label><label className="flex gap-2"><input type="checkbox" name="substitutions" /> Customer approved every substitute</label></>) : null}
              {['PURCHASED', 'PAYMENT_FAILED'].includes(advance.status) ? <>{step('collect', 'Record payment collected', amount)}{step('return', 'Record store refund', <>{amount}{reason}</>)}</> : null}
              {advance.status === 'PURCHASED' ? step('failed', 'Customer did not pay', reason) : null}
              {['COLLECTED', 'DISCREPANCY'].includes(advance.status) ? step('reconcile', 'Save cash count', <>{amount}{reason}</>) : null}
            </>}
            {['REQUESTED', 'APPROVED'].includes(advance.status) ? step('cancel', 'Cancel', reason) : null}
          </section>
        );
      })}
    </div>
  );
}
