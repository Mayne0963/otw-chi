'use client';
import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { ServiceOptions } from './useEstimate';
import { URGENCY, URGENCY_NAMES, type Urgency } from '@/lib/service-quote';

export const fieldLabel = 'text-sm font-medium text-foreground';

export default function ServiceOptionFields({ value, onChange, fragile }: { value: ServiceOptions; onChange: (next: ServiceOptions) => void; fragile: boolean }) {
  const id = useId();
  const set = (change: Partial<ServiceOptions>) => onChange({ ...value, ...change });
  const dedicated = value.urgency === 'DEDICATED';
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={id + 'urgency'} className={fieldLabel}>How urgent is it?</label>
          <Select id={id + 'urgency'} value={value.urgency} onChange={e => set({ urgency: e.target.value as Urgency })}>
            {URGENCY.map(key => <option key={key} value={key}>{URGENCY_NAMES[key]}</option>)}
          </Select>
        </div>
        {dedicated ? (
          <div className="space-y-1.5">
            <label htmlFor={id + 'hours'} className={fieldLabel}>Hours needed</label>
            <Input id={id + 'hours'} type="number" inputMode="numeric" min={1} max={12} step={1} value={value.dedicatedHours}
              onChange={e => set({ dedicatedHours: Math.min(12, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />
          </div>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor={id + 'shopping'} className={fieldLabel}>Shopping time, in minutes</label>
            <Input id={id + 'shopping'} type="number" inputMode="numeric" min={0} max={480} step={5} placeholder="0 if none" value={value.shoppingMinutes || ''}
              onChange={e => set({ shoppingMinutes: Math.min(480, Math.max(0, Math.round(Number(e.target.value)) || 0)) })} />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-3 text-sm sm:flex-row sm:gap-6">
        {fragile ? null : (
          <label className="flex min-h-6 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[#c89b2c]" checked={value.specialHandling} onChange={e => set({ specialHandling: e.target.checked })} />
            Needs special handling
          </label>
        )}
        {dedicated ? null : (
          <label className="flex min-h-6 items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-[#c89b2c]" checked={value.returnOrExchange} onChange={e => set({ returnOrExchange: e.target.checked })} />
            Includes a return or exchange
          </label>
        )}
      </div>
    </div>
  );
}
