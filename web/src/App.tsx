import { useEffect, useState } from 'react';
import { Mic } from 'lucide-react';
import { useT } from './i18n';
import { Layout } from './components/Layout';
import { Button, ProblemSheet, Toaster } from './components/ui';
import { useRoute, navigate } from './lib/router';
import { discardDraft, useAppState } from './lib/store';
import { Ask } from './screens/Ask';
import { Home } from './screens/Home';
import { Memories } from './screens/Memories';
import { MemoryDetail } from './screens/MemoryDetail';
import { RecordFlow } from './screens/RecordFlow';
import { Settings } from './screens/Settings';
import { Welcome } from './screens/Welcome';

export default function App() {
  const { settings, draft } = useAppState();
  const { path } = useRoute();
  const { t, lang } = useT();
  const [draftAsked, setDraftAsked] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.size = settings.textSize;
    root.lang = lang;
  }, [settings.theme, settings.textSize, lang]);

  if (!settings.onboarded) return <><Welcome /><Toaster /></>;

  const [page, id] = path;
  let content;
  if (page === 'record') content = <RecordFlow key={window.location.hash} />;
  else if (page === 'memory' && id) content = <MemoryDetail id={id} />;
  else if (page === 'settings') content = <Settings />;
  else if (page === 'memories') content = <Layout tab="memories"><Memories /></Layout>;
  else if (page === 'ask') content = <Layout tab="ask"><Ask /></Layout>;
  else content = <Layout tab="home"><Home /></Layout>;

  const showDraft = !!draft && !draftAsked && page !== 'record';

  return (
    <>
      {content}
      <ProblemSheet open={showDraft} icon={<Mic size={28} />} title={t('p.unfinishedTitle')}
        body={t('p.unfinished', { time: draft ? new Date(draft.createdAt).toLocaleTimeString(lang === 'ta' ? 'ta-IN' : 'en-IN', { hour: 'numeric', minute: '2-digit' }) : '' })}
        actions={<>
          <Button variant="primary" onClick={() => { setDraftAsked(true); navigate('/record?resume=1'); }}>{t('c.continue')}</Button>
          <Button variant="danger" onClick={() => { setDraftAsked(true); discardDraft(); }}>{t('c.discard')}</Button>
        </>} />
      <Toaster />
    </>
  );
}
