'use client';
import { useEffect, useState } from 'react';
import type { QuoteLine, ServiceQuoteInput, Urgency } from '@/lib/service-quote';

export type ServiceOptions = {
  urgency: Urgency; shoppingMinutes: number; specialHandling: boolean; returnOrExchange: boolean; dedicatedHours: number;
};
export const DEFAULT_OPTIONS: ServiceOptions = { urgency: 'SCHEDULED', shoppingMinutes: 0, specialHandling: false, returnOrExchange: false, dedicatedHours: 1 };
export type Estimate = { serviceMiles: number; lines: QuoteLine[]; totalCents: number; roadDistance: boolean; mayBeHigher: boolean };

export const optionPayload = (o: ServiceOptions) => ({ ...o, dedicatedHours: o.urgency === 'DEDICATED' ? o.dedicatedHours : undefined });

/** Accept only known fields, because saved drafts and links can hold anything. */
export function readOptions(value: unknown): ServiceOptions {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<ServiceOptions>;
  return {
    urgency: ['PRIORITY', 'EXPRESS', 'RESCUE', 'DEDICATED'].includes(String(v.urgency)) ? v.urgency! : 'SCHEDULED',
    shoppingMinutes: Number.isInteger(v.shoppingMinutes) ? Math.min(480, Math.max(0, v.shoppingMinutes!)) : 0,
    specialHandling: v.specialHandling === true, returnOrExchange: v.returnOrExchange === true,
    dedicatedHours: Number.isInteger(v.dedicatedHours) ? Math.min(12, Math.max(1, v.dedicatedHours!)) : 1,
  };
}

/** Prices always come from the server. */
export function useEstimate(points: Array<{ lat: number; lng: number }> | null, serviceType: ServiceQuoteInput['serviceType'], options: ServiceOptions, serviceAt?: string) {
  const body = points && points.length > 1 && serviceType !== 'RIDE' ? JSON.stringify({ points, serviceType, serviceAt, ...optionPayload(options) }) : null;
  const [result, setResult] = useState<{ body: string; estimate?: Estimate; error?: string } | null>(null);
  useEffect(() => {
    if (!body) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/otw/estimate/quote', { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: controller.signal });
        const data = await response.json();
        setResult(response.ok ? { body, estimate: data } : { body, error: data.error ?? 'An estimate is not available right now.' });
      } catch {
        if (!controller.signal.aborted) setResult({ body, error: 'An estimate is not available right now. You can still send your request.' });
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [body]);
  const current = result && result.body === body ? result : null;
  return { estimate: current?.estimate, error: current?.error, loading: Boolean(body) && !current };
}
