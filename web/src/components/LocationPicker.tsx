import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed } from 'lucide-react';
import { useT } from '../i18n';
import type { Memory } from '../lib/types';
import { Button } from './ui';

type Loc = NonNullable<Memory['location']>;

/** Tap the map to put the memory's pin, or use where the phone is now. Loaded only when opened (Leaflet is big). */
export default function LocationPicker({ initial, onSave, onCancel }: { initial?: Loc; onSave: (loc: Loc | undefined) => void; onCancel: () => void }) {
  const { t } = useT();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const pinRef = useRef<L.CircleMarker | null>(null);
  const [loc, setLoc] = useState<Loc | undefined>(initial);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState('');

  const place = (l: Loc, zoom?: number) => {
    setLoc(l);
    const map = mapRef.current!;
    pinRef.current?.remove();
    const color = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim() || '#4B3F8F';
    pinRef.current = L.circleMarker([l.lat, l.lon], { radius: 11, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map);
    if (zoom) map.setView([l.lat, l.lon], zoom);
  };

  useEffect(() => {
    const map = L.map(el.current!).setView(initial ? [initial.lat, initial.lon] : [21, 79], initial ? 15 : 4); // India when there's no pin yet
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    mapRef.current = map;
    if (initial) place(initial);
    map.on('click', (e) => place({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }));
    const t1 = setTimeout(() => map.invalidateSize(), 300); // the sheet animates in; measure again once it settles
    return () => { clearTimeout(t1); map.remove(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const here = () => {
    if (!navigator.geolocation) return setError(t('loc.unavailable'));
    setLocating(true); setError('');
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(false); place({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) }, 16); },
      () => { setLocating(false); setError(t('loc.unavailable')); },
      { timeout: 20000, maximumAge: 60000 },
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <h2 className="m-0 text-[1.375rem] font-bold">{t('loc.title')}</h2>
      <p className="m-0 text-base text-muted">{t('loc.hint')}</p>
      <div ref={el} className="h-[45vh] min-h-64 overflow-hidden rounded-2xl border border-line" aria-label={t('loc.title')} />
      <Button onClick={here} disabled={locating}><LocateFixed size={18} aria-hidden />{locating ? '…' : t('loc.here')}</Button>
      {error && <p role="alert" className="m-0 text-base font-semibold text-danger">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <Button onClick={onCancel}>{t('c.cancel')}</Button>
        <Button variant="primary" disabled={!loc} onClick={() => onSave(loc)}>{t('c.save')}</Button>
      </div>
      {initial && <Button variant="danger" onClick={() => onSave(undefined)}>{t('loc.remove')}</Button>}
    </div>
  );
}
