import { describe,it,expect,vi } from 'vitest';
import { getProfitRoadRoute } from './otw-profit-routing';
import { estimateBookingOpportunity } from './otw-profit-engine';
const points=[{lat:41.1,lng:-85.1},{lat:41.2,lng:-85.2}];
describe('OTW road routing',()=>{
 it('includes outbound, service and return mileage',async()=>{
  const mock=vi.fn(async()=>new Response(JSON.stringify({routes:[{sections:[{summary:{length:1609.344,duration:120}}]}]})));
  const roadRoute=await getProfitRoadRoute(points,points[0],'test',mock);
  expect(mock).toHaveBeenCalledTimes(3);
  expect(roadRoute.serviceMiles).toBeCloseTo(1);
  expect(roadRoute.repositionMiles).toBeCloseTo(2);
  expect(roadRoute.minutes).toBe(26);
  expect(estimateBookingOpportunity({straightLineMiles:1,stops:2,frequency:'ONCE',customerType:'PERSONAL',roadRoute}).verified).toBe(true);
 });
 it('rejects incomplete provider summaries',async()=>{
  const mock=vi.fn(async()=>new Response(JSON.stringify({routes:[{sections:[{}]}]})));
  await expect(getProfitRoadRoute(points,points[0],'test',mock)).rejects.toThrow();
 });
});

it('retries a refused map key with the allowed site address, but not other failures', async () => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://ontheeway.com');
  const body = { routes: [{ sections: [{ summary: { length: 1609.344, duration: 60 } }] }] };
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) =>
    (init?.headers as Record<string, string>)?.Origin === 'https://ontheeway.com' ? Response.json(body) : new Response('', { status: 401 }));
  const a = { lat: 41.08, lng: -85.14 }, b = { lat: 41.13, lng: -85.13 };
  expect((await getProfitRoadRoute([a, b], a, 'key', fetcher as never)).serviceMiles).toBeCloseTo(1);
  const broken = vi.fn(async () => new Response('', { status: 500 }));
  await expect(getProfitRoadRoute([a, b], a, 'key', broken as never)).rejects.toThrow();
  expect(broken).toHaveBeenCalledTimes(3);
  vi.unstubAllEnvs();
});
