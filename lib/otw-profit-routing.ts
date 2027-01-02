import { fetchHere } from './navigation/hereEnv';
import { buildRoutingV8Url, type HereRouteResponse } from './here';

type Point = { lat: number; lng: number };
export function validPoint(point: Point) {
  return (
    Number.isFinite(point.lat) &&
    Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lng) &&
    Math.abs(point.lng) <= 180
  );
}

export async function getProfitRoadRoute(
  points: Point[],
  base: Point,
  apiKey: string,
  fetcher: typeof fetch = fetch,
) {
  if (points.length < 2 || !apiKey || ![base, ...points].every(validPoint))
    throw new Error('Routing unavailable');
  const leg = async (origin: Point, stops: Point[]) => {
    const url = buildRoutingV8Url({ origin, stops, apiKey });
    const response = await fetchHere(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000) }, undefined, fetcher);
    if (!response.ok) throw new Error('Routing unavailable');
    const data = (await response.json()) as HereRouteResponse;
    const sections = data.routes?.[0]?.sections;
    if (sections?.length !== stops.length) throw new Error('Incomplete road route');
    const legs = sections.map(({ summary }) => {
      if (
        !summary ||
        typeof summary.length !== 'number' ||
        !Number.isFinite(summary.length) ||
        summary.length < 0 ||
        typeof summary.duration !== 'number' ||
        !Number.isFinite(summary.duration) ||
        summary.duration < 0
      )
        throw new Error('Incomplete road route');
      return { meters: summary.length, seconds: summary.duration };
    });
    return {
      legs,
      meters: legs.reduce((n, s) => n + s.meters, 0),
      seconds: legs.reduce((n, s) => n + s.seconds, 0),
    };
  };
  const [outbound, service, returnLeg] = await Promise.all([
    leg(base, [points[0]]),
    leg(points[0], points.slice(1)),
    leg(points[points.length - 1], [base]),
  ]);
  return {
    serviceMiles: service.meters / 1609.344,
    repositionMiles: (outbound.meters + returnLeg.meters) / 1609.344,
    minutes: Math.ceil(
      (outbound.seconds + service.seconds + returnLeg.seconds) / 60 + 10 + points.length * 5,
    ),
    drivingMinutes: (outbound.seconds + service.seconds + returnLeg.seconds) / 60,
    travelMinutes: Math.ceil(service.seconds / 60),
    positioning: outbound.legs[0],
    serviceLegs: service.legs,
    repositioning: returnLeg.legs[0],
  };
}
