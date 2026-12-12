import { useEffect } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { useT } from '../i18n';
import { speak, stopSpeaking, useSpeaking } from '../lib/tts';
import { IconButton } from './ui';

/** Reads `text` aloud on tap (DhVaani or the phone's voice, as chosen in Settings); tap again to stop. */
export function ReadAloud({ text }: { text: string }) {
  const { t } = useT();
  const on = useSpeaking() === text;
  useEffect(() => () => { if (on) stopSpeaking(); }, [on]); // leaving the screen stops it
  return (
    <IconButton label={t(on ? 'c.stopReading' : 'c.readAloud')} aria-pressed={on} disabled={!text.trim()}
      onClick={() => (on ? stopSpeaking() : void speak(text))} className={`shrink-0 ${on ? 'border-0 bg-primary text-white' : ''}`}>
      {on ? <Square size={18} fill="currentColor" aria-hidden /> : <Volume2 size={22} aria-hidden />}
    </IconButton>
  );
}
