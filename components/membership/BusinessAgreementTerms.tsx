import type { BusinessMembershipAgreement } from '@prisma/client';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export default function BusinessAgreementTerms({ agreement }: { agreement: BusinessMembershipAgreement }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-white/75">
        {agreement.testMode ? 'Test agreement · ' : ''}Version {agreement.version} ·
        {' '}{usd.format(agreement.monthlyAmountCents / 100)} per month · {agreement.termMonths} {agreement.termMonths === 1 ? 'month' : 'months'}
      </p>
      {agreement.monthlyLimit !== null && (
        <p className="text-sm text-white/75">Monthly limit of {agreement.monthlyLimit} {agreement.serviceUnit}</p>
      )}
      <p className="text-sm text-white/75">Offer expires {date.format(agreement.expiresAt)} UTC</p>
      <div className="whitespace-pre-wrap break-words rounded-lg bg-black/30 p-4">{agreement.terms}</div>
      {agreement.acceptedAt && (
        <p className="text-sm text-emerald-700 dark:text-emerald-300">
          Accepted by {agreement.signerName} on {date.format(agreement.acceptedAt)} UTC
        </p>
      )}
      {agreement.withdrawnAt && <p className="text-sm text-white/75">Withdrawn {date.format(agreement.withdrawnAt)} UTC</p>}
    </div>
  );
}
