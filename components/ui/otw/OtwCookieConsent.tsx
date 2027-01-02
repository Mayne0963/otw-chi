'use client';

import { useEffect, useState } from 'react';

const KEY = 'otw_cookie_consent';

/** Sits at the end of the page instead of over it, so it never covers a button or a form. */
export default function OtwCookieConsent() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShow(!window.localStorage.getItem(KEY));
    } catch {
      // Storage may be blocked. The notice is optional.
    }
  }, []);

  const close = (choice: string) => {
    try { window.localStorage.setItem(KEY, choice); } catch { /* Nothing to remember. */ }
    setShow(false);
  };

  if (!show) return null;
  return (
    <section aria-label="Cookie notice" className="border-t border-border/70 bg-card px-4 py-3 text-sm text-foreground">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p>OTW uses cookies to keep you signed in. May we also count visits to improve the site? <a href="/privacy" className="underline">Privacy Policy</a></p>
        <div className="flex gap-2">
          <button type="button" onClick={() => close('declined')} className="min-h-9 rounded-md border border-border px-4">No thanks</button>
          <button type="button" onClick={() => close('true')} className="min-h-9 rounded-md border border-border px-4 font-semibold">Allow</button>
        </div>
      </div>
    </section>
  );
}
