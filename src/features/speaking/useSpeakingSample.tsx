import { InlineLoadingState } from '../../components/AsyncState';
import { useEffect, useState } from 'react';
import { useCoreFieldbook } from '../../context/useCoreFieldbook';


export function useSpeakingSample(topicId?: string) {
  const fb = useCoreFieldbook();
  const [status, setStatus] = useState('');
  const [revision, setRevision] = useState(0);
  const { ensureSpeakingSample } = fb;
  useEffect(() => {
    if (!topicId || !ensureSpeakingSample) return;
    let alive = true;
    setStatus('loading');
    ensureSpeakingSample(topicId, { force: revision > 0 }).then(() => { if (alive) setStatus(''); }, () => { if (alive) setStatus('error'); });
    return () => { alive = false; };
  }, [topicId, ensureSpeakingSample, revision]);
  return {status, retry: () => setRevision(value => value + 1)};
}

export function SpeakingSampleStatus({status, retry}: ReturnType<typeof useSpeakingSample>) {
  if (status === 'loading') return <InlineLoadingState message="Loading sample…" onRetry={retry} retryLabel="Retry sample" />;
  if (status === 'error') return <p role="alert">Sample could not be loaded. <button type="button" className="btn text" onClick={retry}>Retry</button></p>;
  return null;
}
