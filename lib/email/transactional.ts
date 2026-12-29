import 'server-only';

function normalizeText(value?: string | null) {
  return typeof value === 'string' ? value.trim() : '';
}

export function getDefaultFromEmail() {
  return normalizeText(process.env.FROM_EMAIL) || 'onboarding@resend.dev';
}

export function getDefaultFromName() {
  return normalizeText(process.env.FROM_NAME) || 'OTW';
}

export function canSendTransactionalEmails() {
  return Boolean(normalizeText(process.env.RESEND_API_KEY));
}

export class TransactionalEmailError extends Error {
  constructor(public status: number) {
    super(`Resend email request failed with status ${status}`);
  }
}

export async function sendTransactionalEmail(input: {
  toEmail: string;
  toName?: string | null;
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
  from?: string;
  replyTo?: string;
}) {
  const apiKey = normalizeText(process.env.RESEND_API_KEY);
  if (!apiKey) {
    throw new Error('RESEND_API_KEY is not configured.');
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
    },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({
      from: input.from ?? `${getDefaultFromName()} <${getDefaultFromEmail()}>`,
      to: [input.toEmail],
      subject: input.subject,
      html: input.html,
      text: input.text,
      ...(input.replyTo ? { reply_to: input.replyTo } : {}),
    }),
  });

  if (!response.ok) throw new TransactionalEmailError(response.status);
  const result = await response.json().catch(() => null);
  return typeof result?.id === 'string' ? result.id : null;
}
