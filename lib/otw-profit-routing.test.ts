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
