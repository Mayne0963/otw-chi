import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth/roles';
import { getPrisma } from '@/lib/db';
import { costsConfigured, getOtwConfig } from '@/lib/otw-config';
import { ROAD_FACTOR } from '@/lib/otw-profit-engine';
import { getProfitRoadRoute } from '@/lib/otw-profit-routing';
import { calculateRequestRouteMiles } from '@/lib/request-stops';
import { OUT_OF_AREA, outsideServiceArea } from '@/lib/service-area';
import { reviewQuote, type RouteEstimate } from '@/lib/service-economics';
import { QuoteInputError, quoteService, URGENCY } from '@/lib/service-quote';

export const runtime = 'nodejs';

const point = z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }).strict();
const schema = z.object({
  points: z.array(point).min(2).max(12),
  serviceType: z.enum(['FOOD', 'STORE', 'FRAGILE', 'CONCIERGE']),
  serviceAt: z.string().datetime().optional(),
  urgency: z.enum(URGENCY).default('SCHEDULED'),
  shoppingMinutes: z.number().int().min(0).max(480).default(0),
  specialHandling: z.boolean().default(false),
  returnOrExchange: z.boolean().default(false),
  dedicatedHours: z.number().min(1).max(12).optional(),
}).strict();

/** Public estimate. It returns customer prices only, never costs, margins or the price floor. */
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the addresses and options, then try again.' }, { status: 400 });
  const { points, serviceAt, ...options } = parsed.data;
  const { config, version } = await getOtwConfig(getPrisma());
  if (!config.availability.acceptingRequests) return NextResponse.json({ error: 'OTW is not taking new requests right now.' }, { status: 503 });
  if (options.urgency !== 'SCHEDULED' && !config.availability.acceptingUrgent) {
    return NextResponse.json({ error: 'Urgent service is not available right now. Choose Scheduled.' }, { status: 409 });
  }
  if (outsideServiceArea(config, points)) return NextResponse.json({ error: OUT_OF_AREA, outsideServiceArea: true }, { status: 422 });
  let serviceMiles = Math.max(0.1, calculateRequestRouteMiles(points)) * ROAD_FACTOR;
  let roadDistance = false;
  let route: RouteEstimate | undefined;
  const key = process.env.HERE_API_KEY;
  const base = { lat: Number(process.env.OTW_DISPATCH_BASE_LAT || NaN), lng: Number(process.env.OTW_DISPATCH_BASE_LNG || NaN) };
  // Paid road routing is limited to signed-in customers.
  if (key && Number.isFinite(base.lat) && Number.isFinite(base.lng) && await getCurrentUser()) {
    const road = await getProfitRoadRoute(points, base, key).catch(() => null);
    if (road) { serviceMiles = road.serviceMiles; roadDistance = true; route = { drivingMiles: road.serviceMiles + road.repositionMiles, drivingMinutes: road.drivingMinutes }; }
  }
  try {
    const input = { ...options, serviceMiles, serviceAt: serviceAt ? new Date(serviceAt) : new Date(), extraStops: points.length - 2 };
    const quote = quoteService(config, input);
    // Only a yes or no leaves the server, never the amount or the reason.
    const mayBeHigher = costsConfigured(config) && reviewQuote(config, input, quote.totalCents, { route }).recommendedCents > quote.totalCents;
    return NextResponse.json({ ...quote, roadDistance, mayBeHigher, priceVersion: version }, { headers: { 'cache-control': 'no-store' } });
  } catch (error) {
    if (error instanceof QuoteInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
