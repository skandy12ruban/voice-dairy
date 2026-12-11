import { expect, it } from 'vitest';
import { localNow } from './reminders';

it('localNow gives local date, time and weekday', () => {
  expect(localNow(new Date(2026, 11, 11, 7, 5))).toBe('2026-12-11T07:05 Friday');
});
