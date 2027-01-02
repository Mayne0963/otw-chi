'use client';
import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import OtwButton from '@/components/ui/otw/OtwButton';
import { AddressSearch } from '@/components/ui/address-search';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { GeocodedAddress } from '@/lib/geocoding';
import EstimateSummary from './EstimateSummary';
import ServiceOptionFields, { fieldLabel } from './ServiceOptionFields';
import { DEFAULT_OPTIONS, useEstimate } from './useEstimate';

const MAX_STOPS = 5;

export default function EstimateCalculator() {
  const router = useRouter();
  const id = useId();
  const [pickup, setPickup] = useState<GeocodedAddress | null>(null);
  const [dropoff, setDropoff] = useState<GeocodedAddress | null>(null);
  const [stops, setStops] = useState<Array<{ id: string; address: GeocodedAddress | null }>>([]);
  const [serviceType, setServiceType] = useState<'FOOD' | 'STORE' | 'FRAGILE' | 'CONCIERGE'>('FOOD');
  const [when, setWhen] = useState('');
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const places = [pickup, ...stops.map(stop => stop.address), dropoff];
  const complete = places.every((place): place is GeocodedAddress => Boolean(place));
  const time = when ? new Date(when) : null;
  const result = useEstimate(complete ? places.map(p => ({ lat: p!.latitude, lng: p!.longitude })) : null, serviceType, options,
    time && !Number.isNaN(time.getTime()) ? time.toISOString() : undefined);

  const request = () => {
    try {
      window.sessionStorage.setItem('otw-order-draft-v1', JSON.stringify({
        pickupAddress: pickup, dropoffAddress: dropoff, intermediateStops: stops.map(stop => stop.address).filter(Boolean), serviceType, options,
        ...(when ? { deliveryTiming: 'SCHEDULED', scheduledDate: when.slice(0, 10), scheduledTime: when.slice(11, 16) } : {}),
      }));
    } catch {
      // The request form still works without the saved details.
    }
    router.push('/order');
  };

  return (
    <div className="grid gap-6 rounded-2xl border border-border/70 bg-card/90 p-5 text-left sm:p-6 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-4">
        <div className="space-y-1.5">
          <span className={fieldLabel}>Pickup</span>
          <AddressSearch ariaLabel="Pickup address" placeholder="Pickup address or business" onSelect={setPickup} />
        </div>
        {stops.map((stop, index) => (
          <div key={stop.id} className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className={fieldLabel}>Stop {index + 1}</span>
              <button type="button" className="min-h-8 text-sm underline" onClick={() => setStops(list => list.filter(item => item.id !== stop.id))}>Remove stop {index + 1}</button>
            </div>
            <AddressSearch ariaLabel={`Stop ${index + 1} address`} placeholder="Stop address"
              onSelect={address => setStops(list => list.map(item => item.id === stop.id ? { ...item, address } : item))} />
          </div>
        ))}
        <div className="space-y-1.5">
          <span className={fieldLabel}>Dropoff</span>
          <AddressSearch ariaLabel="Dropoff address" placeholder="Dropoff address" onSelect={setDropoff} />
        </div>
        {stops.length < MAX_STOPS ? (
          <button type="button" className="min-h-8 text-sm underline" onClick={() => setStops(list => [...list, { id: crypto.randomUUID(), address: null }])}>Add a stop</button>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={id + 'service'} className={fieldLabel}>What do you need?</label>
            <Select id={id + 'service'} value={serviceType} onChange={e => setServiceType(e.target.value as typeof serviceType)}>
              <option value="FOOD">Food pickup</option><option value="STORE">Store pickup or courier</option>
              <option value="FRAGILE">Fragile delivery</option><option value="CONCIERGE">Concierge errand</option>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor={id + 'when'} className={fieldLabel}>Date and time (optional)</label>
            <Input id={id + 'when'} type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} />
          </div>
        </div>
        <ServiceOptionFields value={options} onChange={setOptions} fragile={serviceType === 'FRAGILE'} />
      </div>
      <div className="flex flex-col gap-4">
        <EstimateSummary {...result} />
        <OtwButton onClick={request} className="h-12 w-full">Continue with this request</OtwButton>
      </div>
    </div>
  );
}
