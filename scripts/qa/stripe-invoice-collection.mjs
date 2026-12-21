import { createServer } from 'node:http';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import Stripe from 'stripe';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { forwardInvoiceEvent, invoiceEvents, verifyInvoiceFixture, verifyQaEnvironment } from './stripe-invoice-guards.mjs';

const exec = promisify(execFile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const env = process.env;
const report = { events: [], checks: [], paymentInterface: 'Stripe test API', nativeSignatureRelay: false };
let db, server, listener, directory;
let saving = Promise.resolve();
const save = () => saving = saving.then(async () => {
  if (!env.OTW_QA_RESULT_FILE) return;
  await writeFile(env.OTW_QA_RESULT_FILE, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  await chmod(env.OTW_QA_RESULT_FILE, 0o600);
});
const check = (name, passed) => {
  report.checks.push({ name, passed });
  if (!passed) throw new Error(name);
};

async function run() {
  if (Number(process.versions.node.split('.')[0]) !== 22) throw new Error('node_22_required');
  if (!env.OTW_QA_STRIPE_CLI || !env.OTW_QA_VERCEL_SCOPE || !env.OTW_QA_DEPLOYMENT_ID || !env.OTW_QA_PREVIEW_URL) throw new Error('missing_qa_target');
  const { stdout } = await exec(env.OTW_QA_VERCEL_CLI || 'vercel', [
    'inspect', env.OTW_QA_PREVIEW_URL, '--scope', env.OTW_QA_VERCEL_SCOPE, '--json',
  ], { timeout: 20000, maxBuffer: 2 * 1024 * 1024 });
  const deployment = JSON.parse(stdout);
  const origin = verifyQaEnvironment(env, deployment);
  report.deployment = { id: deployment.id, url: deployment.url, target: deployment.target };
  const cliVersion = await exec(env.OTW_QA_STRIPE_CLI, ['--version'], { timeout: 10000 });
  check('verified_cli_version', cliVersion.stdout.trim() === 'stripe version 1.56.4');
  const stripe = new Stripe(env.STRIPE_SECRET_KEY, { apiVersion: '2026-02-25.clover', maxNetworkRetries: 1 });
  const account = await stripe.accounts.retrieve();
  report.chargesEnabled = account.charges_enabled;
  for await (const endpoint of stripe.webhookEndpoints.list({ limit: 100 })) {
    if (endpoint.status === 'enabled') throw new Error('sandbox_has_enabled_webhook_destinations');
  }
  check('no_enabled_sandbox_callbacks', true);

  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
  const identity = await db.$queryRaw`SELECT current_database() AS name`;
  check('designated_synthetic_database', identity[0]?.name === 'otw_synthetic_staging');
  const invoiceId = env.OTW_QA_INVOICE_ID;
  const delivery = await db.businessMembershipInvoiceDelivery.findUnique({
    where: { stripeInvoiceId: invoiceId },
    include: { agreement: true, invoiceRequest: { include: { user: { select: { id: true, email: true } } } } },
  });
  if (!delivery) throw new Error('missing_released_test_invoice');
  let invoice = await stripe.invoices.retrieve(invoiceId);
  const customer = await stripe.customers.retrieve(delivery.stripeCustomerId);
  verifyInvoiceFixture(delivery, invoice, customer);
  check('owned_synthetic_invoice', true);
  report.invoiceId = invoiceId;
  report.requestId = delivery.invoiceRequestId;
  report.expectedCents = delivery.agreement.monthlyAmountCents;
  report.initialProviderStatus = invoice.status;
  if (invoice.status === 'paid') throw new Error('fixture_already_paid_use_fresh_invoice_for_native_events');

  directory = await mkdtemp(join(tmpdir(), 'otw-qa-stripe-'));
  await chmod(directory, 0o700);
  const config = join(directory, 'config.toml');
  await writeFile(config, '', { mode: 0o600 });
  const cliEnv = { ...env, STRIPE_API_KEY: env.STRIPE_SECRET_KEY };
  const cliAccount = await exec(env.OTW_QA_STRIPE_CLI, [
    '--config', config, '--project-name', 'otw-synthetic-qa', 'get', '/v1/account',
  ], { env: cliEnv, timeout: 20000, maxBuffer: 1024 * 1024 });
  check('cli_uses_bound_sandbox', JSON.parse(cliAccount.stdout).id === account.id);

  let listenerSecret;
  const originals = new Map();
  server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/events') { res.writeHead(404).end(); return; }
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1024 * 1024) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      const signature = req.headers['stripe-signature'];
      const input = { stripe, body, signature, listenerSecret, webhookSecret: env.STRIPE_WEBHOOK_SECRET, invoiceId, origin, oidcToken: env.VERCEL_OIDC_TOKEN };
      let result;
      for (let attempt = 0; attempt < 3; attempt++) {
        result = await forwardInvoiceEvent(input);
        if (result.outcome === 'ignored_other_invoice') break;
        report.events.push({ ...result, attempt: attempt + 1 });
        await save();
        if (result.status < 500) break;
        await delay(1000 * 2 ** attempt);
      }
      if (result.outcome === 'forwarded') originals.set(result.eventId, input);
      res.writeHead(result.status).end();
    } catch { res.writeHead(500).end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  listener = spawn(env.OTW_QA_STRIPE_CLI, [
    '--config', config, '--project-name', 'otw-synthetic-qa', 'listen', '--skip-update',
    '--events', invoiceEvents.join(','), '--forward-to', `http://127.0.0.1:${port}/events`,
  ], { env: cliEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('listener_start_timeout')), 20000);
    let output = '';
    const read = chunk => {
      output = (output + chunk.toString()).slice(-8192);
      const secret = output.match(/whsec_[A-Za-z0-9]+/)?.[0];
      if (!secret) return;
      clearTimeout(timer);
      listenerSecret = secret;
      if (secret !== env.STRIPE_WEBHOOK_SECRET) reject(new Error('listener_secret_not_bound_to_preview'));
      else resolve();
    };
    listener.stdout.on('data', read);
    listener.stderr.on('data', read);
    listener.once('error', () => { clearTimeout(timer); reject(new Error('listener_start_failed')); });
    listener.once('exit', () => { clearTimeout(timer); reject(new Error('listener_exited_before_ready')); });
  });
  check('original_signing_secret_bound', true);
  report.nativeSignatureRelay = true;
  console.log(JSON.stringify({ ready: true, invoiceId, paymentInterface: report.paymentInterface }));
  if (env.OTW_QA_PAY_TEST_INVOICE === 'true' && invoice.status === 'open') {
    check('unpaid_exact_test_amount', invoice.amount_paid === 0 && invoice.amount_remaining === report.expectedCents);
    // Stripe documents pm_card_visa for code-based sandbox tests. Never accept a
    // caller-supplied card, live method, out-of-band settlement or account override.
    const method = await stripe.paymentMethods.attach('pm_card_visa', { customer: customer.id }, {
      idempotencyKey: `otw_qa_invoice:${invoiceId}:test_method`,
    });
    check('test_payment_method', method.livemode === false && method.customer === customer.id);
    report.operation = 'pay_test_invoice';
    // Omit paid_out_of_band: Stripe treats its presence, even false, as mutually
    // exclusive with payment_method. Normal provider capture is the default.
    invoice = await stripe.invoices.pay(invoiceId, { payment_method: method.id }, {
      idempotencyKey: `otw_qa_invoice:${invoiceId}:pay`,
    });
  }
  report.provider = { status: invoice.status, paidCents: invoice.amount_paid, livemode: invoice.livemode };
  if (invoice.status !== 'paid') {
    report.outcome = 'awaiting_payment';
    await save();
    return;
  }
  check('provider_paid_exact_amount', invoice.livemode === false && invoice.amount_paid === report.expectedCents);
  const receipts = () => db.paymentTransaction.findMany({ where: { businessInvoiceRequestId: delivery.invoiceRequestId }, orderBy: { id: 'asc' } });
  let rows = [];
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    rows = await receipts();
    if (rows.reduce((sum, row) => sum + row.amountCents, 0) === report.expectedCents && originals.size) break;
    if (listener.exitCode !== null) throw new Error('listener_exited');
    await delay(1000);
  }
  check('one_verified_test_receipt', rows.length === 1 && rows[0].amountCents === report.expectedCents &&
    rows[0].status === 'SUCCEEDED' && rows[0].provider === 'STRIPE' && rows[0].currency === 'usd' &&
    rows[0].userId === delivery.invoiceRequest.userId && rows[0].metadata?.livemode === false && originals.size > 0);
  const chargeId = rows[0].metadata?.chargeId;
  check('receipt_has_charge_reference', /^ch_[A-Za-z0-9]+$/.test(chargeId ?? ''));
  const charge = await stripe.charges.retrieve(chargeId);
  check('captured_test_funding', charge.livemode === false && charge.customer === customer.id &&
    charge.currency === 'usd' && charge.paid && charge.captured && charge.status === 'succeeded' &&
    charge.amount_captured === report.expectedCents && charge.amount_refunded === 0);
  report.funding = { status: charge.status, capturedCents: charge.amount_captured, refundedCents: charge.amount_refunded, livemode: charge.livemode };
  const before = JSON.stringify(rows);
  for (const input of originals.values()) {
    for (let repeat = 0; repeat < 2; repeat++) {
      const result = await forwardInvoiceEvent(input);
      report.events.push({ ...result, replay: true });
      check('original_event_replay_accepted', result.status === 200 && result.outcome === 'forwarded');
    }
  }
  check('receipt_unchanged_after_replays', JSON.stringify(await receipts()) === before);
  const updated = await db.businessMembershipInvoiceDelivery.findUnique({ where: { stripeInvoiceId: invoiceId } });
  check('provider_paid_reconciled', updated.providerPaidCents === report.expectedCents && Boolean(updated.reconciledAt));
  report.receipt = { count: rows.length, cents: rows[0].amountCents, livemode: rows[0].metadata.livemode };
  report.outcome = 'reconciled';
  await save();
}

try { await run(); console.log(JSON.stringify({ outcome: report.outcome, checks: report.checks })); }
catch (error) {
  report.outcome = 'failed';
  // SDK and CLI error strings can contain credentials, URLs or customer details.
  report.error = /^[a-z0-9_]+$/.test(error.message ?? '') ? error.message : 'qa_runtime_failure';
  if (/^[a-z_]+$/.test(error.code ?? '')) report.providerErrorCode = error.code;
  if (/^[A-Za-z]+$/.test(error.type ?? '')) report.providerErrorType = error.type;
  if (Number.isInteger(error.statusCode)) report.providerHttpStatus = error.statusCode;
  await save();
  console.error(JSON.stringify({ outcome: report.outcome, error: report.error, providerErrorCode: report.providerErrorCode }));
  process.exitCode = 1;
} finally {
  if (listener && listener.exitCode === null) listener.kill('SIGTERM');
  if (server) await new Promise(resolve => server.close(resolve));
  if (db) await db.$disconnect();
  if (directory) await rm(directory, { recursive: true, force: true });
}
