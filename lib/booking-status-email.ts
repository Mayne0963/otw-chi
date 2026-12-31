import 'server-only';
import { getPrisma } from '@/lib/db';
import { canEmailCustomers, sendTransactionalEmail } from '@/lib/email/transactional';
import { formatIndianaTime, notifyOwner, renderEmail } from '@/lib/owner-notification';

type BookingEvent = 'CONFIRMED' | 'CANCELED';

const words = (value: string) => value.toLowerCase().replace(/_/g, ' ');

async function loadBooking(requestId: string) {
  return getPrisma().deliveryRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, status: true, serviceType: true, pickupAddress: true, dropoffAddress: true, scheduledFor: true,
      createdAt: true, paymentRequired: true, notes: true, user: { select: { email: true, name: true } },
    },
  });
}

/** Tells the owner about a new operational booking. Never throws. */
export async function notifyOwnerOfBooking(requestId: string) {
  try {
    const booking = await loadBooking(requestId);
    if (!booking) return;
    await notifyOwner({
      key: `booking-owner-${booking.id}`, subject: 'New OTW booking', replyTo: booking.user.email,
      fields: [
        ['Type', 'Booking awaiting your review'], ['Name', booking.user.name], ['Email', booking.user.email],
        ['Service', words(booking.serviceType)], ['Pickup', booking.pickupAddress], ['Dropoff', booking.dropoffAddress],
        ['Requested time', booking.scheduledFor ? formatIndianaTime(booking.scheduledFor) : 'As soon as possible'],
        ['Payment', booking.paymentRequired ? 'Not paid yet' : 'No payment due now'], ['Notes', booking.notes],
        ['Submitted', formatIndianaTime(booking.createdAt)], ['Reference', booking.id],
      ],
    });
  } catch (error) {
    console.error('[booking-status-email] owner notice failed', requestId, error instanceof Error ? error.name : 'unknown');
  }
}

/** Sends only what the saved booking currently supports. Never throws. */
export async function sendBookingStatusEmail(requestId: string, event: BookingEvent) {
  if (process.env.OTW_SYNTHETIC_STAGING === 'true' || !canEmailCustomers()) return;
  try {
    const booking = await loadBooking(requestId);
    const expected = event === 'CONFIRMED' ? 'ASSIGNED' : 'CANCELED';
    if (!booking?.user.email || booking.status !== expected) return;
    const confirmed = event === 'CONFIRMED';
    await sendTransactionalEmail({
      toEmail: booking.user.email,
      subject: confirmed ? 'Your OTW booking is confirmed' : 'Your OTW booking was canceled',
      ...renderEmail([
        ['Service', words(booking.serviceType)], ['Pickup', booking.pickupAddress], ['Dropoff', booking.dropoffAddress],
        ['Time', booking.scheduledFor ? formatIndianaTime(booking.scheduledFor) : 'As soon as possible'],
        ['Reference', booking.id],
        ['Need a change?', 'Reply to this email. To move a booking to another time, cancel it and book the new time.'],
      ], confirmed ? 'OTW approved your booking and assigned a driver.' : 'This booking is canceled.'),
      replyTo: process.env.CONTACT_NOTIFICATION_EMAIL?.trim() || undefined,
      idempotencyKey: `booking-${event.toLowerCase()}-${booking.id}`,
    });
  } catch (error) {
    console.error('[booking-status-email] failed', event, requestId, error instanceof Error ? error.message : 'unknown');
  }
}
