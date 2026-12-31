import 'server-only';
import { after } from 'next/server';

/** Run follow-up work after the response. Outside a request scope (scripts, tests) run it now. */
export async function afterResponse(task: () => Promise<unknown>) {
  try {
    after(task);
  } catch {
    await task();
  }
}
