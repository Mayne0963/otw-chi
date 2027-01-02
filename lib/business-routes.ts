import type { OtwConfig } from './otw-config';
import { formatCents } from './service-quote';

const NAMES = { STARTER: 'Starter Route', REGULAR: 'Regular Route', DAILY: 'Daily Route' } as const;
export type RouteKey = keyof typeof NAMES;

/** One Business Mayne Mile is one included route mile. It is never personal Mayne Miles credit. */
export function businessRoutesFor({ routes, routeTerms: t }: OtwConfig) {
  return (Object.keys(NAMES) as RouteKey[]).map(key => {
    const route = routes[key];
    return {
      id: 'route-' + key.toLowerCase(), key, name: NAMES[key], price: formatCents(route.priceCents) + ' / month',
      features: [
        `${route.visitsPerWeek} ${route.visitsPerWeek === 1 ? 'visit' : 'visits'} a week, up to ${t.hoursPerVisit} hours each`,
        `${route.milesPerMonth} Business Mayne Miles a month (1 is 1 route mile)`,
        `Up to ${t.stopsPerVisit} stops a visit`,
        `Extra, if you approve it: ${formatCents(t.overageMileCents)} a mile, ${formatCents(t.extraStopCents)} a stop, ${formatCents(t.extraHourCents)} an hour`,
      ],
    };
  });
}
