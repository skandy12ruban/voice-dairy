/** The web app calls its own server (''). The Android and iOS apps load the page from the device, so they need the
 *  server's address, set at build time: VITE_API_URL=https://diary.example.com npm run mobile:build */
export const apiUrl = (path: string) => `${import.meta.env.VITE_API_URL ?? ''}${path}`;
