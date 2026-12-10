import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useT } from '../i18n';
/** Every memory that has a location, as a tappable pin on an OpenStreetMap map. Loaded only when the Map tab opens. */
export default function MemoryMap({ memories }) {
    const { t, locale } = useT();
    const el = useRef(null);
    const pinned = memories.filter((m) => m.location);
    useEffect(() => {
        if (!el.current || !pinned.length)
            return;
        const map = L.map(el.current);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(map);
        const css = getComputedStyle(document.documentElement);
        const color = css.getPropertyValue('--color-primary').trim() || '#5B2EE5';
        for (const m of pinned) {
            // Built with textContent: titles are the user's own words, never HTML.
            const box = document.createElement('a');
            box.href = `#/memory/${m.id}`;
            box.style.cssText = 'display:flex;flex-direction:column;gap:2px;text-decoration:none;color:inherit;font-size:15px';
            const title = document.createElement('strong');
            title.textContent = m.ai.title;
            const date = document.createElement('span');
            date.textContent = new Date(m.memoryDate).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
            box.append(title, date);
            L.circleMarker([m.location.lat, m.location.lon], { radius: 11, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 })
                .bindPopup(box).addTo(map);
        }
        map.fitBounds(L.latLngBounds(pinned.map((m) => [m.location.lat, m.location.lon])), { padding: [40, 40], maxZoom: 15 });
        return () => { map.remove(); };
    }, [pinned.map((m) => m.id).join(), locale]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!pinned.length) {
        return _jsx("p", { className: "m-0 rounded-2xl border border-dashed border-line-strong p-5 text-center text-muted", children: t('mem.mapEmpty') });
    }
    return (_jsxs("section", { className: "flex flex-col gap-2", "aria-label": t('mem.map'), children: [_jsx("p", { className: "m-0 text-muted", children: t('mem.mapCount', { n: pinned.length }) }), _jsx("div", { ref: el, className: "h-[60vh] min-h-80 overflow-hidden rounded-3xl border border-line" })] }));
}
