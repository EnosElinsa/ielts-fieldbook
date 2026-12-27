import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Headphones, Square } from 'lucide-react';
import { assist, type Work } from './journal';
import type { Item } from './types';

const clips = import.meta.glob<string>('./audio/*.mp3', { query: '?url', import: 'default' });

export function Listen({ item, work, save }: { item: Item; work: Work; save: (value: Work) => boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [failed, setFailed] = useState(false);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let active = true;
    const load = clips['./audio/' + item.id + '.mp3'];
    if (load) void load().then(value => { if (active) setUrl(value); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [item.id]);
  const [playing, setPlaying] = useState(false);
  const attempt = useRef(0);
  const latest = useRef({work, save});
  useLayoutEffect(() => { latest.current = {work, save}; }, [work, save]);
  useLayoutEffect(() => () => { attempt.current = 0; }, []);
  const transcript = work.support.includes('transcript');
  const reviewing = work.phase === 'review' || work.phase === 'done';
  useEffect(() => {
    const node = audio.current!;
    const stop = () => { if (document.hidden) node.pause(); };
    document.addEventListener('visibilitychange', stop);
    return () => {
      document.removeEventListener('visibilitychange', stop);
      node.pause();
    };
  }, [work.phase]);

  function event(work: Work, event: 'start' | 'end' | 'failure' | 'pause'): Work {
    return {...work, playback: [...work.playback ?? [], { event, at:Math.max(Date.now(),work.updated) }]};
  }
  function stop(reason: 'end' | 'failure' | 'pause', expected = attempt.current) {
    if (!expected || attempt.current !== expected) return;
    attempt.current = 0;
    setPlaying(false);
    if (reason === 'failure') setFailed(true);
    const current = latest.current;
    current.save(event({...current.work, playedThrough:current.work.playedThrough || reason === 'end'},reason));
  }

  function play() {
    const node = audio.current!;
    if (playing) { node.pause(); stop('pause'); return; }
    const next = event({ ...work, plays: work.plays + 1 }, 'start');
    const started = work.plays ? assist(next, 'replay') : next;
    if (!save(started)) return;
    latest.current = { work:started, save };
    attempt.current = next.plays;
    if (failed) node.load();
    setFailed(false);
    setPlaying(true);
    node.currentTime = 0;
    void node.play().catch(() => stop('failure', next.plays));
  }

  return <div className="sg-media">
    <audio ref={audio} src={url} preload="none"
      onPause={e => { if (e.currentTarget.paused && !e.currentTarget.ended && !e.currentTarget.error) stop('pause'); }}
      onError={() => stop('failure')} onEnded={() => stop('end')} />
    <div className="sg-row">
      <button type="button" className="btn line" disabled={!url} onClick={play}>
        {playing ? <Square size={15} /> : <Headphones size={17} />}
        {playing ? 'Stop audio' : work.plays ? 'Replay audio' : 'Play audio'}
      </button>
      <small>Synthetic voice · {work.plays ? 'Play attempts ' + work.plays : 'Listen once.'}</small>
    </div>
    {work.playback?.length ? <small>Playback history · {work.playback.map((p,i,events) =>
      p.event === 'start' && (events[i+1]?.event === 'start' || (!playing && i === events.length-1)) ? 'interrupted' : p.event).join(' · ')}</small> : null}
    {!work.playedThrough && !transcript && !reviewing && <small>Listen to the end or open the transcript to check your answer.</small>}
    {failed && <p role="alert">Audio unavailable. Try again or use the transcript.</p>}
    {!reviewing && !transcript && <button type="button" className="sg-link" onClick={() => save(assist(work, 'transcript'))}>Show transcript with help</button>}
    {(transcript || reviewing) && <details open={!reviewing}><summary>Transcript</summary><p>{item.source}</p></details>}
  </div>;
}
