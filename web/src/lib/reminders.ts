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
    // id 1 is the daily reminder
    notifications: [{ id: 2 + Math.floor(Math.random() * (2 ** 31 - 2)), title: r.what, body, schedule: { at: new Date(r.when), allowWhileIdle: true } }],
  });
  return true;
}

/** Starting over: every scheduled notification goes, the daily one and those set from memories. */
export async function cancelAllReminders() {
  const { notifications } = await LocalNotifications.getPending();
  if (notifications.length) await LocalNotifications.cancel({ notifications });
}

const DAILY_ID = 1; // fixed, so a new time replaces the old one

/** Every day at `time` ("HH:MM"), or off with null. False when notifications are not allowed. */
export async function setDailyReminder(time: string | null, title = '', body = ''): Promise<boolean> {
  await LocalNotifications.cancel({ notifications: [{ id: DAILY_ID }] }).catch(() => {});
  if (!time) return true;
  if ((await LocalNotifications.requestPermissions()).display !== 'granted') return false;
  const [hour, minute] = time.split(':').map(Number);
  await LocalNotifications.schedule({ notifications: [{ id: DAILY_ID, title, body, schedule: { on: { hour, minute }, allowWhileIdle: true } }] });
  return true;
}
