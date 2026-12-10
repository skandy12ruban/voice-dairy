import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LocateFixed } from 'lucide-react';
import { useT } from '../i18n';
import { Button } from './ui';
/** Tap the map to put the memory's pin, or use where the phone is now. Loaded only when opened (Leaflet is big). */
export default function LocationPicker({ initial, onSave, onCancel }) {
    const { t } = useT();
    const el = useRef(null);
    const mapRef = useRef(null);
    const pinRef = useRef(null);
    const [loc, setLoc] = useState(initial);
    const [locating, setLocating] = useState(false);
    const [error, setError] = useState('');
    const place = (l, zoom) => {
        setLoc(l);
        const map = mapRef.current;
        pinRef.current?.remove();
        const color = getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim() || '#5B2EE5';
        pinRef.current = L.circleMarker([l.lat, l.lon], { radius: 11, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map);
        if (zoom)
            map.setView([l.lat, l.lon], zoom);
    };
    useEffect(() => {
        const map = L.map(el.current).setView(initial ? [initial.lat, initial.lon] : [21, 79], initial ? 15 : 4); // India when there's no pin yet
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(map);
        mapRef.current = map;
        if (initial)
            place(initial);
        map.on('click', (e) => place({ lat: +e.latlng.lat.toFixed(6), lon: +e.latlng.lng.toFixed(6) }));
        const t1 = setTimeout(() => map.invalidateSize(), 300); // the sheet animates in; measure again once it settles
        return () => { clearTimeout(t1); map.remove(); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const here = () => {
        if (!navigator.geolocation)
            return setError(t('loc.unavailable'));
        setLocating(true);
        setError('');
        navigator.geolocation.getCurrentPosition((p) => { setLocating(false); place({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6) }, 16); }, () => { setLocating(false); setError(t('loc.unavailable')); }, { timeout: 20000, maximumAge: 60000 });
    };
    return (_jsxs("div", { className: "flex flex-col gap-3", children: [_jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: t('loc.title') }), _jsx("p", { className: "m-0 text-base text-muted", children: t('loc.hint') }), _jsx("div", { ref: el, className: "h-[45vh] min-h-64 overflow-hidden rounded-2xl border border-line", "aria-label": t('loc.title') }), _jsxs(Button, { onClick: here, disabled: locating, children: [_jsx(LocateFixed, { size: 18, "aria-hidden": true }), locating ? '…' : t('loc.here')] }), error && _jsx("p", { role: "alert", className: "m-0 text-base font-semibold text-danger", children: error }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: onCancel, children: t('c.cancel') }), _jsx(Button, { variant: "primary", disabled: !loc, onClick: () => onSave(loc), children: t('c.save') })] }), initial && _jsx(Button, { variant: "danger", onClick: () => onSave(undefined), children: t('loc.remove') })] }));
}
