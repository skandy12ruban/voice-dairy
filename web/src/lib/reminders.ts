import { LocalNotifications } from '@capacitor/local-notifications';

/** A task found in a memory; `when` is the phone's local time, "YYYY-MM-DDTHH:MM". */
export type Reminder = { what: string; when: string };

/** The phone's local time for the server, so "tomorrow evening" can be placed: "2026-12-11T17:40 Friday". */
export function localNow(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())} ${d.toLocaleDateString('en-US', { weekday: 'long' })}`;
}

/** Schedules a phone notification; false when notifications are not allowed. */
export async function setReminder(r: Reminder, body: string): Promise<boolean> {
  if ((await LocalNotifications.requestPermissions()).display !== 'granted') return false;
  await LocalNotifications.schedule({
    notifications: [{ id: Math.floor(Math.random() * 2 ** 31), title: r.what, body, schedule: { at: new Date(r.when), allowWhileIdle: true } }],
  });
  return true;
}
