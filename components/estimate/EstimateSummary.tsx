import { formatCents } from '@/lib/service-quote';
import type { useEstimate } from './useEstimate';

export default function EstimateSummary({ estimate, error, loading }: ReturnType<typeof useEstimate>) {
  return (
    <div aria-live="polite" className="rounded-xl border border-otwGold/40 bg-otwGold/10 p-4">
      {error ? <p className="text-sm">{error}</p> : loading ? <p className="text-sm">Working out your estimate…</p> : !estimate ? (
        <p className="text-sm text-muted-foreground">Choose a pickup and a dropoff to see your estimate.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">Your estimate</p>
          <p className="text-4xl font-bold tabular-nums">{formatCents(estimate.totalCents)}</p>
          <dl className="mt-3 space-y-1.5 text-sm">
            {estimate.lines.map(line => (
              <div key={line.code} className="flex justify-between gap-4"><dt>{line.label}</dt><dd className="tabular-nums">{formatCents(line.cents)}</dd></div>
            ))}
          </dl>
          {estimate.mayBeHigher ? <p className="mt-3 text-sm">Your confirmed price may be higher, because of the distance OTW drives to reach you and return. You will see it and can say no.</p> : null}
          <p className="mt-3 text-xs text-muted-foreground">
            {estimate.roadDistance ? 'Uses the road distance.' : 'Uses an approximate distance.'} This is not a charge. OTW confirms availability and your price, and you approve the price before anyone is sent.
          </p>
        </>
      )}
    </div>
  );
}
