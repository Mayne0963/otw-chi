'use client';

import { useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { Button } from '@/components/ui/button';
import OtwSessionIdField from '@/components/analytics/OtwSessionIdField';
import { submitContactMessage, type ContactState } from './actions';

function SendButton() {
  const { pending } = useFormStatus();
  return <Button variant="gold" className="w-full" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send'}</Button>;
}

export default function ContactForm({ email, submissionId }: { email: string; submissionId: string }) {
  const [stableSubmissionId] = useState(submissionId);
  const [state, action] = useFormState<ContactState, FormData>(submitContactMessage, {});
  return (
    <form action={action} className="space-y-3">
      <OtwSessionIdField name="otwSessionId" />
      <input type="hidden" name="submissionId" value={stableSubmissionId} />
      {state.error && <p role="alert" className="text-sm text-red-200">{state.error}</p>}
      <div>
        <label htmlFor="contact-email" className="mb-1 block text-xs font-bold uppercase tracking-wider text-white/50">Email</label>
        <input
          id="contact-email" name="email" type="email" autoComplete="email"
          defaultValue={state.values?.email ?? email}
          aria-invalid={Boolean(state.errors?.email)} aria-describedby={state.errors?.email ? 'contact-email-error' : undefined}
          className="w-full rounded-xl border border-white/15 bg-otwBlack/40 px-3 py-2" required
        />
        {state.errors?.email && <p id="contact-email-error" role="alert" className="mt-1 text-sm text-red-200">Enter a valid email address.</p>}
      </div>
      <div>
        <label htmlFor="contact-message" className="mb-1 block text-xs font-bold uppercase tracking-wider text-white/50">Message</label>
        <textarea
          id="contact-message" name="message" minLength={2} defaultValue={state.values?.message ?? ''}
          aria-invalid={Boolean(state.errors?.message)} aria-describedby={state.errors?.message ? 'contact-message-error' : undefined}
          className="min-h-[120px] w-full rounded-xl border border-white/15 bg-otwBlack/40 px-3 py-2" required
        />
        {state.errors?.message && <p id="contact-message-error" role="alert" className="mt-1 text-sm text-red-200">Enter a message of at least two characters.</p>}
      </div>
      <SendButton />
    </form>
  );
}
