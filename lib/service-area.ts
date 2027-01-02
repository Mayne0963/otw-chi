import type { OtwConfig } from './otw-config';
import { calculateRequestRouteMiles } from './request-stops';

export const OUT_OF_AREA = 'One of those addresses is outside the OTW service area. Contact us and we will tell you if we can help.';
export const outsideServiceArea = ({ serviceArea: area }: OtwConfig, points: Array<{ lat: number; lng: number }>) =>
  points.some(point => calculateRequestRouteMiles([{ lat: area.latitude, lng: area.longitude }, point]) > area.radiusMiles);
