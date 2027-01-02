import { MAYNE_MILE_CENTS } from '@/lib/otw-config';
import { formatCents } from '@/lib/service-quote';

export default function MayneMilesExplainer() {
  return (
    <div className="rounded-2xl border border-otwGold/30 bg-otwGold/5 p-5 text-sm">
      <h3 className="text-lg font-semibold">How Mayne Miles work</h3>
      <ul className="mt-3 list-disc space-y-2 pl-5">
        <li>One Mayne Mile is worth {formatCents(MAYNE_MILE_CENTS)} of OTW service. A $35 delivery uses $35 of your balance, whatever its distance.</li>
        <li>If your balance is short, use what you have and pay the rest. With $24 left, a $35 delivery costs you $11 more.</li>
        <li>The same prices and minimums apply to members and one-time customers.</li>
        <li>The value you paid for rolls over and does not expire. The extra promotional value is planned to last 90 days, with notice first.</li>
        <li>Mayne Miles pay for OTW service only. They do not buy store items, food or gift cards, and have no cash value.</li>
        <li>Every request still depends on availability and a confirmed quote.</li>
      </ul>
    </div>
  );
}
