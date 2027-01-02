import OtwPageShell from '@/components/ui/otw/OtwPageShell';
import OtwSectionHeader from '@/components/ui/otw/OtwSectionHeader';
import OtwCard from '@/components/ui/otw/OtwCard';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'FAQ',
  description:
    'Answers to common questions about OTW delivery and dispatch in Fort Wayne — pricing, memberships, what we deliver, the Broski’s Kitchen partnership, and becoming a driver.',
  alternates: { canonical: '/faq' },
};

type Faq = { q: string; a: ReactNode; plain: string };

const faqs: Faq[] = [
  {
    q: 'How does OTW work?',
    a: 'Submit the pickup and dropoff details for your delivery, confirm the fee before dispatch, and OTW handles the last-mile pickup and handoff. You can follow the delivery with real-time tracking.',
    plain:
      'Submit the pickup and dropoff details for your delivery, confirm the fee before dispatch, and OTW handles the last-mile pickup and handoff, with real-time tracking.',
  },
  {
    q: 'Do I need a membership?',
    a: (
      <>
        No. You can request a one-time delivery whenever you need it. Memberships are optional and
        built for recurring users who want ongoing support. See{' '}
        <Link href="/pricing" className="text-secondary hover:underline">
          Pricing
        </Link>
        .
      </>
    ),
    plain:
      'No. You can request a one-time delivery whenever you need it. Memberships are optional and built for recurring users who want ongoing support.',
  },
  {
    q: 'How is pricing set?',
    a: 'The price is a start fee plus a rate for each mile from pickup to dropoff, with a minimum. OTW confirms your final price, and you approve it before anyone is sent. Current rates are on the Pricing page.',
    plain:
      'The price is a start fee plus a rate for each mile from pickup to dropoff, with a minimum. OTW confirms your final price, and you approve it before anyone is sent. Current rates are on the Pricing page.',
  },
  ...[
    ['What are Mayne Miles?', 'Mayne Miles are credit for OTW service that comes with a membership. One Mayne Mile is worth $3. A $35 delivery uses $35 of your balance. If your balance is short, you can use what is left and pay the rest.'],
    ['Do Mayne Miles expire?', 'The value you paid for rolls over and does not expire. Memberships also add promotional value, which is planned to last 90 days, and you would be told before it ends.'],
    ['Can Mayne Miles pay for food or store items?', 'No. They pay for OTW service only. They do not buy merchandise or gift cards and have no cash value.'],
    ['Is urgent service guaranteed?', 'No. Priority, Express and Rescue move your request ahead, but each depends on who is available. OTW tells you the expected timing before you approve your quote. OTW is not an emergency service. For a medical, police or fire emergency, call 911.'],
    ['When can I buy a membership?', 'Memberships are not on sale yet. You can join the waitlist on the Pricing page for free.'],
    ['Will OTW buy something for me and let me pay at delivery?', 'Not yet. This is planned for approved Elite and Black members who meet account, verification and history requirements.'],
  ].map(([q, a]) => ({ q, a, plain: a })),
  {
    q: 'Does OTW place or pay for my order?',
    a: 'No. For food and store pickups, you order and pay the merchant directly. OTW picks the order up and delivers it. Add the order name/number or a pickup code so your driver can collect it smoothly.',
    plain:
      'No. For food and store pickups, you order and pay the merchant directly. OTW picks the order up and delivers it.',
  },
  {
    q: 'What areas do you serve?',
    a: (
      <>
        Fort Wayne, with active coverage across Downtown, the West Side, and the South Side, and more
        zones on the way. See{' '}
        <Link href="/cities" className="text-secondary hover:underline">
          Cities
        </Link>{' '}
        for current coverage.
      </>
    ),
    plain:
      'Fort Wayne, with active coverage across Downtown, the West Side, and the South Side, and more zones on the way.',
  },
  {
    q: 'What can OTW deliver?',
    a: 'Food and catering, grocery and store runs, fragile or high-value items with careful handling, and local business handoffs.',
    plain:
      'Food and catering, grocery and store runs, fragile or high-value items with careful handling, and local business handoffs.',
  },
  {
    q: 'How do I order from Broski’s Kitchen?',
    a: (
      <>
        Order through{' '}
        <a
          href="https://broskiskitchen.com"
          target="_blank"
          rel="noopener noreferrer"
          className="text-secondary hover:underline"
        >
          Broski&apos;s Kitchen
        </a>{' '}
        directly. OTW runs the last-mile delivery behind the scenes, so you never leave the Broski&apos;s
        experience.
      </>
    ),
    plain:
      'Order through Broski’s Kitchen directly. OTW runs the last-mile delivery behind the scenes.',
  },
  {
    q: 'Can I track my delivery?',
    a: 'OTW confirms availability and next steps with you first. Once a delivery is confirmed and assigned, you can follow its status in your OTW account.',
    plain:
      'OTW confirms availability and next steps with you first. Once a delivery is confirmed and assigned, you can follow its status in your OTW account.',
  },
  {
    q: 'How do I become a driver?',
    a: (
      <>
        Apply on the{' '}
        <Link href="/driver/apply" className="text-secondary hover:underline">
          Drive with Us
        </Link>{' '}
        page. You&apos;ll sign in so your application is attached to your OTW account for review.
      </>
    ),
    plain:
      'Apply on the Drive with Us page and sign in so your application is attached to your OTW account for review.',
  },
  {
    q: 'How do I contact OTW?',
    a: (
      <>
        Reach the team through the{' '}
        <Link href="/contact" className="text-secondary hover:underline">
          Contact
        </Link>{' '}
        page and OTW will respond as soon as possible.
      </>
    ),
    plain: 'Reach the team through the Contact page and OTW will respond as soon as possible.',
  },
];

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqs.map((faq) => ({
    '@type': 'Question',
    name: faq.q,
    acceptedAnswer: { '@type': 'Answer', text: faq.plain },
  })),
};

export default function FaqPage() {
  return (
    <OtwPageShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <div className="space-y-8">
        <OtwSectionHeader
          title="Frequently Asked Questions"
          subtitle="How OTW delivery and dispatch works in Fort Wayne."
        />

        <div className="space-y-4">
          {faqs.map((faq) => (
            <OtwCard key={faq.q} variant="default" className="p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-foreground">{faq.q}</h2>
              <div className="mt-2 text-sm text-muted-foreground">{faq.a}</div>
            </OtwCard>
          ))}
        </div>

        <OtwCard variant="red" className="p-6 text-center">
          <h2 className="text-xl font-semibold">Still have a question?</h2>
          <p className="mt-2 text-sm opacity-90">
            Submit a delivery request or reach the team directly.
          </p>
          <div className="mt-4 flex flex-col sm:flex-row justify-center gap-3">
            <Link
              href="/order"
              className="inline-flex h-11 items-center justify-center rounded-md bg-otwGold px-5 text-sm font-semibold text-black hover:bg-otwGold/90"
            >
              Request Delivery
            </Link>
            <Link
              href="/contact"
              className="inline-flex h-11 items-center justify-center rounded-md border border-white/20 bg-white/5 px-5 text-sm font-semibold text-white hover:bg-white/10"
            >
              Contact OTW
            </Link>
          </div>
        </OtwCard>
      </div>
    </OtwPageShell>
  );
}
