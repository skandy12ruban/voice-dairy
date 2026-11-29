import { useSyncExternalStore } from 'react';

const read = () => window.location.hash.replace(/^#/, '') || '/home';

/** Tiny hash router: '#/memory/abc?new=1' -> { path: ['memory','abc'], query } */
export function useRoute() {
  const hash = useSyncExternalStore((l) => (window.addEventListener('hashchange', l), () => window.removeEventListener('hashchange', l)), read);
  const [p, q = ''] = hash.split('?');
  return { path: p.split('/').filter(Boolean), query: new URLSearchParams(q) };
}

export const navigate = (to: string) => { window.location.hash = to; };
