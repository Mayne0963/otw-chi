import type { OtwConfig, ServiceKey } from './otw-config';

/** Safe for the browser: prices only, no operating costs. */
export const URGENCY = ['SCHEDULED', 'PRIORITY', 'EXPRESS', 'RESCUE', 'DEDICATED'] as const;
export type Urgency = (typeof URGENCY)[number];
export const SERVICE_NAMES: Record<ServiceKey, string> = {
  FOOD: 'Food pickup', STORE: 'Store pickup or courier', FRAGILE: 'Fragile delivery', CONCIERGE: 'Concierge errand', RIDE: 'Scheduled ride',
};
export const URGENCY_NAMES: Record<Urgency, string> = {
  SCHEDULED: 'Scheduled', PRIORITY: 'Priority', EXPRESS: 'Express', RESCUE: 'OTW Rescue', DEDICATED: 'Dedicated concierge',
};

export type ServiceQuoteInput = {
  serviceType: ServiceKey;
  serviceMiles: number;
  serviceAt: Date;
  urgency?: Urgency;
  extraStops?: number;
  shoppingMinutes?: number;
  waitingMinutes?: number;
  returnOrExchange?: boolean;
  specialHandling?: boolean;
  dedicatedHours?: number;
};
export type QuoteLine = { code: string; label: string; cents: number };
export class QuoteInputError extends Error {}

/** Service miles run pickup to dropoff through every stop, rounded to the nearest tenth of a mile. */
export const billableTenths = (miles: number) => Math.round(Math.round(miles * 1000) / 100);

function whole(value: number | undefined, maximum: number, name: string) {
  const number = value ?? 0;
  if (!Number.isInteger(number) || number < 0 || number > maximum) throw new QuoteInputError(`Check the ${name}.`);
  return number;
}

const local = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Indiana/Indianapolis', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', hourCycle: 'h23',
});

export function serviceCalendar(at: Date) {
  const part = Object.fromEntries(local.formatToParts(at).map(p => [p.type, p.value]));
  const month = Number(part.month), day = Number(part.day);
  const nth = Math.ceil(day / 7);
  const holiday = (month === 1 && day === 1) || (month === 7 && day === 4) || (month === 12 && day === 25) ||
    (month === 11 && part.weekday === 'Thu' && nth === 4) || (month === 9 && part.weekday === 'Mon' && nth === 1) ||
    (month === 5 && part.weekday === 'Mon' && day > 24);
  return { hour: Number(part.hour), holiday };
}

/**
 * Stacking rules: one urgency tier per request; a holiday replaces after-hours; fragile service already includes
 * special handling; dedicated hours already include shopping, waiting, stops and returns, so those are not added.
 */
export function quoteService(config: OtwConfig, input: ServiceQuoteInput) {
  const { serviceMiles, serviceAt } = input;
  if (!Number.isFinite(serviceMiles) || serviceMiles < 0 || serviceMiles > 500) throw new QuoteInputError('Check the trip distance.');
  if (!(serviceAt instanceof Date) || Number.isNaN(serviceAt.getTime())) throw new QuoteInputError('Check the service time.');
  const service = Object.hasOwn(config.services, input.serviceType) ? config.services[input.serviceType] : null;
  const urgency = input.urgency ?? 'SCHEDULED';
  if (!service || !URGENCY.includes(urgency)) throw new QuoteInputError('Choose a listed service.');
  const stops = whole(input.extraStops, 20, 'number of stops');
  const shopping = whole(input.shoppingMinutes, 480, 'shopping time');
  const waiting = whole(input.waitingMinutes, 480, 'waiting time');
  const dedicated = urgency === 'DEDICATED';
  const hours = dedicated ? input.dedicatedHours ?? 1 : 0;
  if (dedicated && (!Number.isFinite(hours) || hours < 1 || hours > 12 || hours * 4 % 1)) throw new QuoteInputError('Choose 1 to 12 hours.');

  const tenths = billableTenths(serviceMiles);
  const distance = Math.round(tenths * service.perMile / 10);
  const lines: QuoteLine[] = [];
  const add = (code: string, label: string, cents: number) => { if (cents > 0) lines.push({ code, label, cents }); };
  const trip = Math.max(service.base + distance, service.minimum);

  const hourly = Math.round(hours * config.urgency.dedicatedHourly);
  if (dedicated && hourly >= trip) {
    add('DEDICATED', `Dedicated concierge, ${hours} ${hours === 1 ? 'hour' : 'hours'}`, hourly);
  } else {
    add('BASE', `${SERVICE_NAMES[input.serviceType]} start fee`, service.base);
    add('DISTANCE', `${(tenths / 10).toFixed(1)} miles`, distance);
    add('MINIMUM', 'Minimum price adjustment', trip - service.base - distance);
  }
  if (!dedicated) {
    if (urgency !== 'SCHEDULED') add('URGENCY', `${URGENCY_NAMES[urgency]} service`, config.urgency[urgency as 'PRIORITY' | 'EXPRESS' | 'RESCUE']);
    add('STOPS', `${stops} additional ${stops === 1 ? 'stop' : 'stops'}`, stops * config.extras.additionalStop);
    if (shopping) add('SHOPPING', `Personal shopping, about ${shopping} minutes`, Math.max(config.extras.shoppingMinimum, shopping * config.extras.shoppingPerMinute));
    const extraWait = Math.max(0, waiting - config.extras.includedWaitingMinutes);
    add('WAITING', `${extraWait} extra waiting minutes`, extraWait * config.extras.waitingPerMinute);
    if (input.returnOrExchange) add('RETURN', 'Return or exchange', config.extras.returnOrExchange);
  }
  if (input.specialHandling && input.serviceType !== 'FRAGILE') add('HANDLING', 'Special handling', config.extras.specialHandling);
  const calendar = serviceCalendar(serviceAt);
  if (calendar.holiday) add('HOLIDAY', 'Holiday service', config.extras.holiday);
  else if (calendar.hour < config.extras.dayStartsHour || calendar.hour >= config.extras.dayEndsHour) add('AFTER_HOURS', 'After-hours service', config.extras.afterHours);
  return { serviceMiles: tenths / 10, lines, totalCents: lines.reduce((sum, line) => sum + line.cents, 0) };
}

export const formatCents = (value: number) =>
  (value < 0 ? '-$' : '$') + Math.abs(value / 100).toLocaleString('en-US', { minimumFractionDigits: value % 100 ? 2 : 0, maximumFractionDigits: 2 });

/** Reads "2027-03-10T09:30" as Fort Wayne time, whatever time zone the server uses. */
export function fromServiceTime(value: string) {
  const wanted = Date.parse(value + 'Z');
  const shown = (at: number) => Date.parse(new Date(at).toLocaleString('sv-SE', { timeZone: 'America/Indiana/Indianapolis' }).replace(' ', 'T') + 'Z');
  let at = wanted;
  for (let pass = 0; pass < 2; pass++) at += wanted - shown(at);
  return new Date(at);
}
export const toServiceTime = (at: Date) =>
  at.toLocaleString('sv-SE', { timeZone: 'America/Indiana/Indianapolis' }).replace(' ', 'T').slice(0, 16);
