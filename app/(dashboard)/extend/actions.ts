'use server';
import { revalidatePath } from 'next/cache';
import type { ActionState } from '@/app/admin/otw/actions';
import { afterResponse } from '@/lib/after-response';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { getOtwConfig } from '@/lib/otw-config';
import { ExtendError, requestAdvance } from '@/lib/otw-extend';
import { notifyOwner } from '@/lib/owner-notification';
import { formatCents } from '@/lib/service-quote';

const cents = (value: FormDataEntryValue | undefined) => /^\$?\d{1,5}(\.\d{1,2})?$/.test(String(value ?? '').trim()) ? Math.round(Number(String(value).trim().replace('$', '')) * 100) : 0;

export async function askExtend(_: ActionState, data: FormData): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: 'Please sign in again.' };
  const list = (name: string) => data.getAll(name).map(value => String(value).trim());
  const names = list('name'), quantities = list('quantity'), prices = data.getAll('price'), substitutes = list('substitute');
  const items = names.map((name, i) => ({ name, quantity: Number(quantities[i] || 1), maxCents: cents(prices[i]), ...(substitutes[i] ? { substitute: substitutes[i] } : {}) })).filter(item => item.name);
  try {
    const db = getPrisma();
    const advance = await requestAdvance(db, (await getOtwConfig(db)).config, {
      userId: user.id, quoteId: String(data.get('quoteId') ?? '') || undefined, category: String(data.get('category') ?? ''), items,
      ceilingCents: items.reduce((sum, item) => sum + item.maxCents * item.quantity, 0), approved: data.get('approved') === 'on',
    });
    await afterResponse(async () => { await notifyOwner({ key: 'extend-' + advance.id, subject: 'OTW Extend request to review', fields: [['Customer', user.email], ['Maximum', formatCents(advance.ceilingCents)], ['Reference', advance.id]] }); });
    revalidatePath('/extend');
    return { ok: 'Request sent. Nothing is bought until OTW approves it.' };
  } catch (error) {
    if (error instanceof ExtendError) return { error: error.message };
    console.error('[extend] request failed', error instanceof Error ? error.name : 'unknown');
    return { error: 'This could not be sent. Please try again.' };
  }
}
