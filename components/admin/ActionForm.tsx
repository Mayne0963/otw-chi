'use client';
import { startTransition, useActionState, useEffect, useRef, type ReactNode } from 'react';
import type { ActionState } from '@/app/admin/otw/actions';

export const field = 'block w-full min-h-10 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground';

export default function ActionForm({ action, submit, children, className = 'space-y-4' }: {
  action: (state: ActionState, data: FormData) => Promise<ActionState>; submit: string; children: ReactNode; className?: string;
}) {
  const [state, run, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.ok) form.current?.reset(); }, [state]);
  return (
    // Submitting through a transition keeps what was typed when the server reports a problem.
    <form ref={form} action={run} onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => run(data)); }} className={className}>
      {children}
      {state.error ? <p role="alert" className="rounded-md border border-red-500/50 bg-red-500/10 p-3 text-sm">{state.error}</p> : null}
      {state.ok ? <p role="status" className="rounded-md border border-emerald-500/50 bg-emerald-500/10 p-3 text-sm">{state.ok}</p> : null}
      {state.link ? <input readOnly aria-label="Customer link" value={state.link} onFocus={event => event.target.select()} className={field} /> : null}
      <button disabled={pending} className="min-h-10 rounded-md bg-otwGold px-5 text-sm font-semibold text-black disabled:opacity-60">{pending ? 'Saving…' : submit}</button>
    </form>
  );
}
