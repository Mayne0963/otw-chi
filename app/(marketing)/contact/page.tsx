import { randomUUID } from 'node:crypto';
import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import { Card } from '@/components/ui/card';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Contact OTW',
  description:
    'Get in touch with OTW for Fort Wayne delivery, dispatch, business handoffs, and membership questions.',
  alternates: { canonical: '/contact' },
};
import ContactForm from './ContactForm';
import { getCurrentUser } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';

type Props = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

export default async function ContactPage({ searchParams }: Props) {
  const user = await getCurrentUser();
  const params = await searchParams;
  const sent = params?.sent === '1';
  return (
    <OtwPageShell>
      <OtwSectionHeader title="Contact OTW" subtitle="Reach the team for support or ops." />
      {sent ? (
        <Card role="status" className="mt-3 border-emerald-400/25 bg-emerald-500/10 p-4 text-sm text-emerald-800 dark:text-emerald-50">
          <div className="font-semibold">Message received</div>
          <div className="mt-1 text-emerald-800 dark:text-emerald-50/80">
            Thanks for reaching out. OTW will respond as soon as possible.
          </div>
        </Card>
      ) : null}
      <Card className="mt-3 space-y-3 p-5 sm:p-6">
        <ContactForm email={user?.email ?? ''} submissionId={randomUUID()} />
      </Card>
    </OtwPageShell>
  );
}
