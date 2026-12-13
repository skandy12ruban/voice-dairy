import { apiUrl } from './api';
import { diarySecret, setDiarySecret } from './diaryApi';

const LEFT = 'voice-diary:left';

export const leftDiaries = (): string[] => JSON.parse(localStorage.getItem(LEFT) ?? '[]');
const keep = (secrets: string[]) => (secrets.length ? localStorage.setItem(LEFT, JSON.stringify(secrets)) : localStorage.removeItem(LEFT));

export function leaveDiary(secret = diarySecret()) {
  if (!secret) return;
  keep([...leftDiaries(), secret]);
  setDiarySecret(null);
}

export function returnToDiary(secret: string) {
  setDiarySecret(secret);
  keep(leftDiaries().filter((s) => s !== secret));
}

export async function removeLeftDiaries(): Promise<boolean> {
  for (const secret of leftDiaries()) {
    const res = await fetch(apiUrl('/api/diary'), {
      method: 'DELETE', headers: { 'X-Diary-Mode': 'private', Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!res || (!res.ok && res.status !== 401)) return false;
    keep(leftDiaries().filter((s) => s !== secret));
  }
  return true;
}
