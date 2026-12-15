import { buildRoutingV8Url, type HereRouteResponse } from './here';
type Point = {lat:number;lng:number};
export async function getProfitRoadRoute(points:Point[], base:Point, apiKey:string, fetcher:typeof fetch=fetch) {
  if(points.length<2 || !apiKey) throw new Error('Routing unavailable');
  const leg=async (origin:Point, stops:Point[])=>{
    const url=buildRoutingV8Url({origin,stops,apiKey});
    const response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok) throw new Error('Routing unavailable');
    const data=await response.json() as HereRouteResponse;
    const sections=data.routes?.[0]?.sections;
    if(!sections?.length || sections.some(s=>typeof s.summary?.length!=='number'||!Number.isFinite(s.summary.length)||s.summary.length<0||typeof s.summary.duration!=='number'||!Number.isFinite(s.summary.duration)||s.summary.duration<0)) throw new Error('Incomplete road route');
    return {meters:sections.reduce((n,s)=>n+s.summary!.length!,0),seconds:sections.reduce((n,s)=>n+s.summary!.duration!,0)};
  };
  const [outbound,service,returnLeg]=await Promise.all([leg(base,[points[0]]),leg(points[0],points.slice(1)),leg(points[points.length-1],[base])]);
  return {serviceMiles:service.meters/1609.344,repositionMiles:(outbound.meters+returnLeg.meters)/1609.344,minutes:Math.ceil((outbound.seconds+service.seconds+returnLeg.seconds)/60+10+points.length*5)};
}
