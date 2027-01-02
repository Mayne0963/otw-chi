import 'server-only';
import type { OtwLead } from '@prisma/client';
import { getPrisma } from '@/lib/db';
import { canEmailCustomers, sendTransactionalEmail } from '@/lib/email/transactional';
import { formatIndianaTime, notifyOwner, renderEmail, type NotificationField } from '@/lib/owner-notification';

const RETRY_DAYS = 7;
const ACKNOWLEDGE_WITHIN_MS = 24 * 60 * 60 * 1000;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null;
const words = (value: string | null) => value ? value.toLowerCase().replace(/_/g, ' ') : null;

// Written only by the signed-in order route; public forms cannot set it.
const isBookingRequest = (metadata: Record<string, unknown>) => Boolean(text(metadata.bookingFingerprint));

export function describeLead(lead: Pick<OtwLead, 'interestType' | 'metadata'>) {
  const metadata = record(lead.metadata);
  if (isBookingRequest(metadata)) {
    return lead.interestType === 'BUSINESS_ACCOUNT' ? 'Business service request' : 'Service request';
  }
  if (text(metadata.invoiceRequestId)) return 'Business membership request';
  if (metadata.waitlist === true) return 'Membership waitlist request';
  if (metadata.businessRoute) return 'Business quote request';
  switch (lead.interestType) {
    case 'BUSINESS_ACCOUNT': return 'Business partnership inquiry';
    case 'MEMBERSHIP_INTEREST': return 'Membership inquiry';
    case 'DRIVER_INTEREST': return 'Driver inquiry';
    case 'GENERAL_CONTACT': return 'Contact message';
    default: return 'Service inquiry';
  }
}

/** Only server-written metadata is read here. Visitor-supplied metadata stays under clientMetadata. */
export function leadDetails(metadataValue: unknown): NotificationField[] {
  const m = record(metadataValue);
  const stops = Array.isArray(m.intermediateStops)
    ? m.intermediateStops.map(stop => text(record(stop).address)).filter(Boolean).join(' → ') : null;
  const route = record(m.businessRoute);
  const number = (value: unknown) => typeof value === 'number' ? value : null;
  const when = (value: unknown) => {
    const date = new Date(text(value) ?? NaN);
    return Number.isNaN(date.getTime()) ? null : formatIndianaTime(date);
  };
  return [
    ['Business', text(m.businessName)],
    ['Plan', text(m.planName)],
    ['Listed price', text(m.planPrice)],
    ['Visits a week', number(route.visitsPerWeek)],
    ['Stops a visit', number(route.stopsPerVisit)],
    ['Schedule', text(route.schedule)],
    ['Pickup and dropoff places', text(route.stops)],
    ['Employees', typeof m.employeeCount === 'number' ? m.employeeCount : null],
    ['Industry', words(text(m.industryType))],
    ['Pickup', text(m.pickup)],
    ['Stops', stops],
    ['Dropoff', text(m.dropoff)],
    ['Requested time', when(m.scheduledFor) ?? (text(m.pickup) ? 'As soon as possible' : null)],
    ['Return trip', when(m.returnFor)],
    ['Urgency', m.urgency === 'SCHEDULED' ? null : words(text(m.urgency))],
    ['Dedicated hours', number(m.dedicatedHours)],
    ['Shopping minutes', number(m.shoppingMinutes) || null],
    ['Extras', [m.specialHandling === true && 'special handling', m.returnOrExchange === true && 'return or exchange'].filter(Boolean).join(', ') || null],
    ['How often', text(m.pickup) ? words(text(m.frequency)) : null],
    ['Estimated service miles', typeof m.estimatedMiles === 'number' ? m.estimatedMiles.toFixed(1) : null],
    ['Service area', m.outsideServiceArea === true ? 'Outside the service area. No estimate was shown.' : null],
    ['Website estimate', typeof m.websitePriceCents === 'number' ? '$' + (m.websitePriceCents / 100).toFixed(2) : null],
  ];
}

function customerReceipt(lead: OtwLead, kind: string) {
  // Never echo visitor text here: the address is unverified and must not become a relay.
  const booking = isBookingRequest(record(lead.metadata));
  return {
    subject: `OTW received your ${kind.toLowerCase()}`,
    ...renderEmail([
      ['Reference', lead.id],
      ['Received', formatIndianaTime(lead.createdAt)],
      ['Next step', booking
        ? 'This is a request, not a confirmed booking. OTW will contact you about availability and price. No payment has been taken.'
        : 'OTW will review your message and reply to this address.'],
    ], 'Thanks for contacting On The Way (OTW).'),
  };
}

/**
 * Emails the owner about a saved lead and, when customer email is set up, sends a receipt.
 * Never throws. Outcomes are saved on the lead so the daily job can retry failures.
 */
export async function deliverLeadNotifications(leadId: string, now = new Date()) {
  try {
    const prisma = getPrisma();
    const lead = await prisma.otwLead.findUnique({ where: { id: leadId } });
    if (!lead) return;
    const previous = record(record(lead.metadata).notification);
    const kind = describeLead(lead);

    const owner = previous.owner === 'SENT' ? 'SENT' : await notifyOwner({
      key: `lead-owner-${lead.id}`,
      subject: `New OTW ${kind.toLowerCase()}`,
      replyTo: lead.email,
      fields: [
        ['Type', kind], ['Name', lead.name], ['Email', lead.email], ['Phone', lead.phone],
        ['Service', words(lead.serviceType)], ...leadDetails(lead.metadata),
        ['Access instructions', text(record(lead.metadata).pickupInstructions) || text(record(lead.metadata).dropoffInstructions)
          ? 'Saved on your admin screen' : null],
        ['Message', lead.message], ['Submitted', formatIndianaTime(lead.createdAt)],
        ['Page', lead.sourcePage], ['Reference', lead.id],
      ],
    });

    let customer = previous.customer;
    if (customer !== 'SENT' && lead.email && canEmailCustomers() &&
        now.getTime() - lead.createdAt.getTime() < ACKNOWLEDGE_WITHIN_MS) {
      try {
        await sendTransactionalEmail({
          toEmail: lead.email, ...customerReceipt(lead, kind),
          replyTo: process.env.CONTACT_NOTIFICATION_EMAIL?.trim() || undefined,
          idempotencyKey: `lead-receipt-${lead.id}`,
        });
        customer = 'SENT';
      } catch (error) {
        console.error('[lead-notification] receipt failed', lead.id, error instanceof Error ? error.message : 'unknown');
        customer = 'FAILED';
      }
    }

    // Merge in SQL so a sales update saved meanwhile is not overwritten.
    const outcome = JSON.stringify({ notification: { owner, customer: customer ?? 'NOT_SENT', updatedAt: now.toISOString() } });
    await prisma.$executeRaw`
      UPDATE "OtwLead" SET "metadata" =
        (CASE WHEN jsonb_typeof("metadata") = 'object' THEN "metadata" ELSE '{}'::jsonb END) || ${outcome}::jsonb
      WHERE "id" = ${lead.id}`;
  } catch (error) {
    console.error('[lead-notification] delivery failed', leadId, error instanceof Error ? error.name : 'unknown');
  }
}

/** Daily retry for owner emails that never went out. */
export async function drainLeadNotifications(now = new Date()) {
  const oldest = new Date(now.getTime() - RETRY_DAYS * 86_400_000);
  const settled = new Date(now.getTime() - 5 * 60_000);
  const leads = await getPrisma().$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "OtwLead"
    WHERE "createdAt" BETWEEN ${oldest} AND ${settled}
      AND "metadata" #>> '{notification,owner}' IS DISTINCT FROM 'SENT'
    ORDER BY "createdAt" ASC LIMIT 25`;
  for (let start = 0; start < leads.length; start += 5) {
    await Promise.all(leads.slice(start, start + 5).map(({ id }) => deliverLeadNotifications(id, now)));
  }
  return leads.length;
}
