import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Frequently Asked Questions | OTW',
  description: 'Answers about OTW delivery requests, service estimates, recurring business support, memberships and account help.',
  alternates: { canonical: '/faq' },
};

const questions = [
  {
    question: 'What can I request through OTW?',
    answer: <>Explore delivery, pickup, errand and business support options on our <Link href="/services">services page</Link>. Availability depends on the service, location and requested time. Use the request process to provide your details for review.</>,
  },
  {
    question: 'Does submitting a request confirm my service?',
    answer: <>A request or preliminary estimate does not confirm availability or dispatch. Review the status and any proposed terms in your account. When a service is not currently available, you can still send an inquiry for planning.</>,
  },
  {
    question: 'How do I find the price for my request?',
    answer: <>Visit <Link href="/pricing">delivery options and pricing</Link> to compare one-time requests and published memberships. A service estimate depends on your request details. Review the quoted amount and applicable terms before proceeding; choosing a membership is a separate decision.</>,
  },
  {
    question: 'Can my business request recurring service?',
    answer: <>Yes. Include your recurring schedule, locations and service needs in a <Link href="/request">service request</Link>. Eligible recurring business requests can receive a preliminary proposal in the account. A proposal is separate from an accepted agreement or invoice.</>,
  },
  {
    question: 'Where can I review membership benefits and service credits?',
    answer: <>The <Link href="/pricing/compare">membership comparison</Link> lists published plan benefits. Review the selected plan&apos;s credit allowances, eligibility and terms before joining. Sign in to review your account&apos;s membership and credit records.</>,
  },
  {
    question: 'How do I access or create my account?',
    answer: <>Use <Link href="/auth/sign-in">sign in</Link> to access an existing account, or <Link href="/auth/sign-up">create an account</Link> to get started. The sign-in page also offers password recovery.</>,
  },
  {
    question: 'Where can I ask about a request, cancellation or payment?',
    answer: <>Use <Link href="/contact">contact OTW</Link> and include your request or invoice reference when available. Review the <Link href="/terms">terms</Link> and any accepted service agreement for the terms that apply to your request.</>,
  },
];

export default function FaqPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-widest text-amber-800 dark:text-otwGold">OTW help</p>
        <h1 className="text-3xl font-bold sm:text-4xl">Frequently asked questions</h1>
        <p className="text-otwOffWhite/80">Find your next step for service requests, memberships and account support.</p>
      </header>
      <div className="divide-y divide-otwOffWhite/20 rounded-xl border border-otwOffWhite/20 px-5">
        {questions.map(({ question, answer }) => (
          <details key={question} className="group py-5">
            <summary className="cursor-pointer rounded text-base font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-800 dark:focus-visible:outline-otwGold">{question}</summary>
            <p className="mt-3 leading-relaxed text-otwOffWhite/85 [&_a]:font-medium [&_a]:text-amber-800 dark:[&_a]:text-otwGold [&_a]:underline [&_a]:underline-offset-4">{answer}</p>
          </details>
        ))}
      </div>
      <p className="text-otwOffWhite/80">Still need help? <Link href="/contact" className="font-medium text-amber-800 underline underline-offset-4 dark:text-otwGold">Contact OTW</Link>.</p>
    </div>
  );
}
