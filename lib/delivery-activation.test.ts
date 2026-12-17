import { afterEach, expect, it, vi } from 'vitest';
import { deliveryProgramActive } from './delivery-activation';

afterEach(() => vi.unstubAllEnvs());

it('keeps passenger and roadside activation independent from ordinary deliveries', () => {
  vi.stubEnv('OTW_DELIVERY_OPERATIONS_ACTIVE', 'true');
  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', undefined);
  vi.stubEnv('OTW_ROADSIDE_OPERATIONS_ACTIVE', undefined);
  expect(deliveryProgramActive('FOOD')).toBe(true);
  expect(deliveryProgramActive('RIDE')).toBe(false);
  expect(deliveryProgramActive('CONCIERGE', 'ROADSIDE_ASSIST')).toBe(false);

  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', 'true');
  expect(deliveryProgramActive('RIDE', 'COMMUTE_RIDE')).toBe(true);
  expect(deliveryProgramActive('RIDE', 'ROADSIDE_ASSIST')).toBe(false);

  vi.stubEnv('OTW_PASSENGER_OPERATIONS_ACTIVE', 'false');
  vi.stubEnv('OTW_ROADSIDE_OPERATIONS_ACTIVE', 'true');
  expect(deliveryProgramActive('RIDE')).toBe(false);
  expect(deliveryProgramActive('CONCIERGE', 'ROADSIDE_ASSIST')).toBe(true);
});
