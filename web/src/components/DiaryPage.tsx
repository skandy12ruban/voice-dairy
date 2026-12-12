import type { ReactNode } from 'react';
import { PenLine } from 'lucide-react';

/** Ruled diary page (Settings → Diary page look): date written at the top, text sitting on the lines. */
export function DiaryPage({ date, corner, className = '', children }: { date: string; corner?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={`diary-page fade-in w-full ${className}`}>
      <div className="diary-head">
        <span className="diary-date">{date}</span>
        {corner && <span className="text-sm opacity-70">{corner}</span>}
      </div>
      <div className="diary-lines">{children}</div>
    </div>
  );
}

/** Words being written as you speak: settled words in ink, words the recognizer may still change in pencil,
 *  and a pen at the end of the line that moves while you're speaking. */
export function DiaryInk({ final, interim = '', writing = true }: { final: string; interim?: string; writing?: boolean }) {
  return (
    <p className="m-0">
      {final}{final && interim ? ' ' : ''}<span className="diary-pencil">{interim}</span>
      <PenLine aria-hidden className={`diary-pen ${writing ? 'writing' : ''}`} />
    </p>
  );
}
