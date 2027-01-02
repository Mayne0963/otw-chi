import { fetchHere } from '@/lib/navigation/hereEnv';
import { z } from 'zod';
import { getProfitRoadRoute, validPoint } from './otw-profit-routing';
import { buildRequestRouteSnapshot } from './request-stops';

export const bookingAddress = z.string().trim().min(5).max(500);
const stop = z.object({
  address: bookingAddress,
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});
const leg = z.object({ meters: z.number().nonnegative(), seconds: z.number().nonnegative() });
export const roadSchema = z.object({
  version: z.literal(1),
  provider: z.literal('HERE'),
  estimatedAt: z.string().datetime(),
  stops: z.array(stop).min(2).max(22),
  serviceMiles: z.number().positive(),
  repositionMiles: z.number().nonnegative(),
  minutes: z.number().int().positive(),
  travelMinutes: z.number().int().positive(),
  positioning: leg,
  serviceLegs: z.array(leg).min(1).max(21),
  repositioning: leg,
});
export type BookingRoad = z.infer<typeof roadSchema>;
export class BookingRouteError extends Error {
  constructor(public status: 422 | 503 = 503) {
    super(
      status === 422
        ? 'Check each street address and include the city and postal code.'
        : 'Road routing is unavailable. Please try again before booking.',
    );
  }
}

async function resolveAddress(address: string, key: string) {
  const url = new URL('https://geocode.search.hereapi.com/v1/geocode');
  url.searchParams.set('q', address);
  url.searchParams.set('limit', '2');
  url.searchParams.set('apiKey', key);
  const response = await fetchHere(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new BookingRouteError();
  const { items } = await response.json();
  const match = items?.[0];
  if (
    !match?.position ||
    !validPoint(match.position) ||
    !['houseNumber', 'place'].includes(match.resultType) ||
    typeof match.scoring?.queryScore !== 'number' ||
    match.scoring.queryScore < 0.85 ||
    match.scoring.queryScore === items[1]?.scoring?.queryScore ||
    !bookingAddress.safeParse(match.address?.label).success
  )
    throw new BookingRouteError(422);
  return { address: match.address.label, lat: match.position.lat, lng: match.position.lng };
}

export async function getBookingRoad(addresses: string[]): Promise<BookingRoad> {
  const key = process.env.HERE_API_KEY?.trim();
  const lat = process.env.OTW_DISPATCH_BASE_LAT?.trim();
  const lng = process.env.OTW_DISPATCH_BASE_LNG?.trim();
  const base = { lat: Number(lat), lng: Number(lng) };
  if (!key || !lat || !lng || !validPoint(base)) throw new BookingRouteError();
  const parsed = z.array(bookingAddress).min(2).max(22).safeParse(addresses);
  if (!parsed.success) throw new BookingRouteError(422);
  try {
    const stops = [];
    for (let i = 0; i < parsed.data.length; i += 5) {
      stops.push(
        ...(await Promise.all(parsed.data.slice(i, i + 5).map((a) => resolveAddress(a, key)))),
      );
    }
    const road = await getProfitRoadRoute(stops, base, key);
    if (road.serviceLegs.some((l) => !l.meters || !l.seconds)) throw new BookingRouteError(422);
    return roadSchema.parse({
      ...road,
      stops,
      version: 1,
      provider: 'HERE',
      estimatedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error instanceof BookingRouteError) throw error;
    throw new BookingRouteError();
  }
}

export function bookingLocations(road: BookingRoad) {
  const pickupLocation = road.stops[0];
  const dropoffLocation = road.stops[road.stops.length - 1];
  const intermediateStops = road.stops.slice(1, -1);
  const routeStops = buildRequestRouteSnapshot({
    pickup: pickupLocation,
    dropoff: dropoffLocation,
    intermediateStops,
  });
  if (!routeStops) throw new BookingRouteError();
  return { pickupLocation, dropoffLocation, intermediateStops, routeStops };
}
