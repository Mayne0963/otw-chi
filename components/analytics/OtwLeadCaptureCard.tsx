'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import OtwCard from '@/components/ui/otw/OtwCard';
import OtwButton from '@/components/ui/otw/OtwButton';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import { trackOtwEvent, type OtwServiceType } from '@/lib/analytics/otwTrack';

export type OtwLeadInterestType =
  | 'SERVICE_REQUEST'
  | 'MEMBERSHIP_INTEREST'
  | 'DRIVER_INTEREST'
  | 'BUSINESS_ACCOUNT'
  | 'FRAGILE_DELIVERY'
  | 'STORE_PICKUP'
  | 'FOOD_DELIVERY'
  | 'ERRAND_SERVICE'
  | 'PEER_TO_PEER_DELIVERY'
  | 'GENERAL_CONTACT'
  | 'LAUNCH_LIST';

type Choice = { value: string; label: string };

export default function OtwLeadCaptureCard({
  title,
  subtitle,
  interestType,
  serviceType,
  ctaLabel = 'Submit',
  compact = false,
  waitlistPlans,
  routes,
  defaultChoice,
}: {
  title: string;
  subtitle?: string;
  interestType: OtwLeadInterestType;
  serviceType?: OtwServiceType;
  ctaLabel?: string;
  compact?: boolean;
  /** Turns the card into a membership waitlist form. */
  waitlistPlans?: Choice[];
  /** Turns the card into a business quote form. */
  routes?: Choice[];
  defaultChoice?: string;
}) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [businessName, setBusinessName] = useState('');
  const choices = waitlistPlans ?? routes;
  const [choice, setChoice] = useState(choices?.some(({ value }) => value === defaultChoice) ? defaultChoice! : choices?.at(-1)?.value ?? '');
  const [schedule, setSchedule] = useState('');
  const [stops, setStops] = useState('');
  const [visitsPerWeek, setVisitsPerWeek] = useState('');
  const [stopsPerVisit, setStopsPerVisit] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const submissionId = useRef<string | null>(null);
  const fieldId = useId();
  const askBusiness = interestType === 'BUSINESS_ACCOUNT';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (loading) return;
    const trimmedEmail = email.trim();
    const trimmedPhone = phone.trim();
    const trimmedMessage = message.trim();

    if (!trimmedEmail && !trimmedPhone) {
      setError('Enter an email address or phone number so we can follow up.');
      return;
    }

    setLoading(true);
    setError(null);
    setReference(null);
    try {
      submissionId.current ??= crypto.randomUUID();
      const payload = {
        submissionId: submissionId.current,
        website: website || undefined,
        businessName: (askBusiness && businessName.trim()) || undefined,
        name: name.trim() || undefined,
        email: trimmedEmail || undefined,
        phone: trimmedPhone || undefined,
        interestType,
        serviceType: serviceType ?? undefined,
        sourcePage: window.location.pathname,
        message: trimmedMessage || undefined,
        waitlistPlan: waitlistPlans ? choice : undefined,
        businessRoute: routes ? {
          plan: choice, schedule: schedule.trim(), stops: stops.trim(),
          visitsPerWeek: Number(visitsPerWeek) || undefined, stopsPerVisit: Number(stopsPerVisit) || undefined,
        } : undefined,
        metadata: {
          compact,
        },
      };

      const res = await fetch('/api/otw/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => null)) as { error?: string; id?: string } | null;
      if (!res.ok || !body?.id) {
        // The next attempt may be edited, so it must not reuse a rejected ID.
        if (res.status === 409) submissionId.current = null;
        throw new Error(body?.error || 'Your message could not be sent. Please try again.');
      }
      submissionId.current = null;
      setReference(body.id);

      toast({
        title: 'Thanks',
        description: 'We received your info and will follow up soon.',
      });

      void trackOtwEvent('CONTACT_SUBMITTED', {
        page: window.location.pathname,
        serviceType: serviceType ?? undefined,
        metadata: { interestType },
      });

      setName('');
      setEmail('');
      setPhone('');
      setMessage('');
      setBusinessName('');
      setSchedule('');
      setStops('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Your message could not be sent. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <OtwCard className="bg-card/50 border-white/5">
      <div className="p-6 space-y-4">
        <div className="space-y-1">
          <div className="text-lg font-semibold">{title}</div>
          {subtitle ? <div className="text-sm text-muted-foreground">{subtitle}</div> : null}
        </div>

        <form onSubmit={(event) => void submit(event)} className="relative space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {choices ? (
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor={fieldId + '-choice'} className="text-xs font-semibold uppercase tracking-wide text-white/60">{routes ? 'Route' : 'Membership'}</label>
                <Select id={fieldId + '-choice'} value={choice} onChange={(e) => setChoice(e.target.value)}>
                  {choices.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </div>
            ) : null}
            <div className="space-y-1">
              <label htmlFor={fieldId + '-name'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Name (optional)</label>
              <Input id={fieldId + '-name'} value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoComplete="name" maxLength={120} />
            </div>
            {askBusiness ? (
              <div className="space-y-1">
                <label htmlFor={fieldId + '-business'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Business name (optional)</label>
                <Input id={fieldId + '-business'} value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Business name" autoComplete="organization" maxLength={160} />
              </div>
            ) : null}
            <div className="space-y-1">
              <label htmlFor={fieldId + '-email'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Email</label>
              <Input id={fieldId + '-email'} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" type="email" autoComplete="email" maxLength={254} />
            </div>
            <div className="space-y-1">
              <label htmlFor={fieldId + '-phone'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Phone (email or phone required)</label>
              <Input id={fieldId + '-phone'} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" type="tel" autoComplete="tel" minLength={7} maxLength={40} />
            </div>
            {routes ? (
              <>
                <div className="space-y-1">
                  <label htmlFor={fieldId + '-visits'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Visits a week (optional)</label>
                  <Input id={fieldId + '-visits'} type="number" inputMode="numeric" min={1} max={14} value={visitsPerWeek} onChange={(e) => setVisitsPerWeek(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <label htmlFor={fieldId + '-stops-count'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Stops each visit (optional)</label>
                  <Input id={fieldId + '-stops-count'} type="number" inputMode="numeric" min={1} max={100} value={stopsPerVisit} onChange={(e) => setStopsPerVisit(e.target.value)} />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor={fieldId + '-schedule'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Days and times</label>
                  <Input id={fieldId + '-schedule'} required minLength={2} maxLength={500} value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="Monday and Thursday, 9 to 11 am" />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label htmlFor={fieldId + '-stops'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Pickup and dropoff places</label>
                  <Textarea id={fieldId + '-stops'} required minLength={2} maxLength={1000} value={stops} onChange={(e) => setStops(e.target.value)} placeholder="Where the route starts, where it stops, and how many packages" className="min-h-[90px]" />
                </div>
              </>
            ) : null}
            <div className="space-y-1 sm:col-span-2">
              <label htmlFor={fieldId + '-message'} className="text-xs font-semibold uppercase tracking-wide text-white/60">Message (optional)</label>
              <Textarea
                id={fieldId + '-message'}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={routes ? 'Anything else OTW should know' : askBusiness ? 'Industry, what you need, how often and preferred times' : 'What do you need help with?'}
                maxLength={4000}
                className="min-h-[90px]"
              />
            </div>
          </div>

          <div aria-hidden="true" className="absolute left-[-9999px] h-px w-px overflow-hidden">
            <label htmlFor={fieldId + '-website'}>Leave this empty</label>
            <input id={fieldId + '-website'} value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" />
          </div>

          {error ? <p role="alert" className="text-sm text-red-800 dark:text-red-200">{error}</p> : null}
          {reference ? (
            <p role="status" className="text-sm text-emerald-800 dark:text-emerald-200">
              We received your information and will follow up. Reference: <span className="break-all">{reference}</span>
            </p>
          ) : null}

          <div className="flex justify-end">
            <OtwButton type="submit" disabled={loading} variant="gold">
              {loading ? 'Sending...' : ctaLabel}
            </OtwButton>
          </div>
        </form>
      </div>
    </OtwCard>
  );
}

