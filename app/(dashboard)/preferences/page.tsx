import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { getCurrentUser } from '@/lib/auth/roles';
import { hasHouseholdProfiles, preferencesSchema, readPreferences } from '@/lib/customer-preferences';
import { getPrisma } from '@/lib/db';
import { getActiveSubscription } from '@/lib/membership';

export const dynamic = 'force-dynamic';

async function save(data: FormData) {
  'use server';
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/preferences');
  const household = hasHouseholdProfiles((await getActiveSubscription(user.id))?.plan?.name);
  const keys = Object.keys(preferencesSchema.shape);
  const parsed = preferencesSchema.safeParse(Object.fromEntries(keys.filter(key => household || key !== 'householdContacts').map(key => [key, data.get(key) ?? undefined])));
  let result = 'saved';
  if (data.get('consent') !== 'on') result = 'consent';
  else if (!parsed.success) result = 'invalid';
  else {
    const row = { preferences: parsed.data, consentedAt: new Date() };
    await getPrisma().customerPreference.upsert({ where: { userId: user.id }, create: { userId: user.id, ...row }, update: row }).catch(() => { result = 'failed'; });
  }
  revalidatePath('/preferences');
  redirect('/preferences?result=' + result);
}

async function remove() {
  'use server';
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/preferences');
  let result = 'removed';
  await getPrisma().customerPreference.deleteMany({ where: { userId: user.id } }).catch(() => { result = 'failed'; });
  redirect('/preferences?result=' + result);
}

const MESSAGES: Record<string, string> = {
  saved: 'Your preferences are saved.', removed: 'Your preferences are deleted.', consent: 'Check the box to let OTW keep these details.',
  invalid: 'One of the answers is too long.', failed: 'Preferences are not available right now. Please try again later.',
};
const AREAS = [
  ['stores', 'Favorite stores and brands'], ['deliveryInstructions', 'Delivery instructions'], ['recurringRequests', 'Requests you repeat'], ['specialInstructions', 'Anything else'],
] as const;

export default async function PreferencesPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect('/sign-in?redirect_url=/preferences');
  const { result } = await searchParams;
  const [row, subscription] = await Promise.all([
    getPrisma().customerPreference.findUnique({ where: { userId: user.id } }).catch(() => null), getActiveSubscription(user.id).catch(() => null),
  ]);
  const saved = readPreferences(row?.preferences);
  return (
    <div className="max-w-2xl space-y-6">
      <OtwSectionHeader title="Service preferences" subtitle="Tell OTW once. Your representative sees these only for your requests." />
      {result && MESSAGES[result] ? <p role="status" className="rounded-lg border border-border/70 bg-card p-3">{MESSAGES[result]}</p> : null}
      <form action={save} className="space-y-5">
        <label className="block space-y-1.5"><span>Best way to reach you</span>
          <Select name="contactBy" defaultValue={saved.contactBy}><option value="ANY">Any way is fine</option><option value="TEXT">Text</option><option value="CALL">Call</option><option value="EMAIL">Email</option></Select></label>
        <label className="block space-y-1.5"><span>If an item is unavailable</span>
          <Select name="substitutions" defaultValue={saved.substitutions}><option value="ASK">Ask me first</option><option value="SIMILAR">Choose something similar</option><option value="NONE">Leave it out</option></Select></label>
        <label className="block space-y-1.5"><span>Preferred representative</span><Input name="preferredRepresentative" maxLength={120} defaultValue={saved.preferredRepresentative} />
          <span className="block text-sm text-muted-foreground">OTW will try, when that person is available.</span></label>
        {AREAS.map(([name, label]) => <label key={name} className="block space-y-1.5"><span>{label}</span><Textarea name={name} maxLength={1000} defaultValue={saved[name]} /></label>)}
        {hasHouseholdProfiles(subscription?.plan?.name) ? <label className="block space-y-1.5"><span>Household contacts</span><Textarea name="householdContacts" maxLength={1000} defaultValue={saved.householdContacts} />
          <span className="block text-sm text-muted-foreground">Only add people who agreed to be listed.</span></label> : null}
        <p className="text-sm text-muted-foreground">Please do not save door codes, passwords, card numbers or medical details here.</p>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="consent" defaultChecked={Boolean(row)} className="mt-0.5 h-5 w-5" /><span>OTW may keep these details to serve my requests. I can delete them at any time.</span></label>
        <button className="min-h-11 rounded-lg bg-otwGold px-6 font-semibold text-black">Save preferences</button>
      </form>
      {row ? <form action={remove}><button className="text-sm underline">Delete my saved preferences</button></form> : null}
    </div>
  );
}
