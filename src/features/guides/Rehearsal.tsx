import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Mic, Square, Timer } from 'lucide-react';
import { accountId, accountSignal } from '../../storage/accountIdentity';
import type { Work } from './journal';
import type { Lesson } from './types';

export type RecordingGuard = {
  stopRecording: RefObject<(() => void) | undefined>;
  setRecording: (hasAudio: boolean) => void;
};

type Take = { url: string; ext: string };
type Recording = { recorder: MediaRecorder; stream: MediaStream };

function release(live?: Recording) {
  if (!live) return;
  try { if (live.recorder.state !== 'inactive') live.recorder.stop(); }
  finally { live.stream.getTracks().forEach(t => t.stop()); }
}

export function Rehearsal({ owner, lesson, work, save, stopRecording, setRecording }: RecordingGuard & {
  owner: string | null; lesson: Lesson; work: Work; save: (value: Work) => boolean;
}) {
  const long = lesson.group === 'Part 2';
  const duration = long ? 120 : lesson.group === 'Part 1' ? 30 : 60;
  const [remaining, setRemaining] = useState<number>();
  const [status, setStatus] = useState<'off' | 'asking' | 'on' | 'failed'>('off');
  const [takes, setTakes] = useState<Take[]>([]);
  // MediaRecorder delivers the last data after stop(). Keep the guard through that gap.
  const [capturing, setCapturing] = useState(0);
  const live = useRef<Recording | undefined>(undefined);
  const urls = useRef<string[]>([]);
  const request = useRef(0);
  const countdown = useRef<number | undefined>(undefined);

  function stop() {
    request.current++;
    const active = live.current;
    live.current = undefined;
    release(active);
    setStatus('off');
  }

  useLayoutEffect(() => {
    stopRecording.current = stop;
    return () => { stopRecording.current = undefined; };
  }, [stopRecording]);
  const hasAudio = capturing > 0 || takes.length > 0;
  useLayoutEffect(() => {
    setRecording(hasAudio);
    return () => setRecording(false);
  }, [hasAudio, setRecording]);

  function startTimer(seconds: number) {
    window.clearInterval(countdown.current);
    const until = performance.now() + seconds * 1000;
    setRemaining(seconds);
    countdown.current = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((until - performance.now()) / 1000));
      setRemaining(left);
      if (!left) { window.clearInterval(countdown.current); stop(); }
    }, 250);
  }

  // Changing turns ends capture without discarding earlier takes from this prompt.
  useEffect(() => {
    if (live.current) stop();
    else request.current++;
    window.clearInterval(countdown.current);
    setRemaining(undefined);
    setStatus('off');
  }, [work.phase]);

  useEffect(() => {
    const signal = accountSignal();
    let closed = false;
    function end() {
      closed = true;
      request.current++;
      if (live.current) live.current.recorder.onstop = null;
      release(live.current);
      live.current = undefined;
      window.clearInterval(countdown.current);
      urls.current.forEach(url => URL.revokeObjectURL(url));
      urls.current = [];
    }
    function hide() {
      if (!document.hidden || closed) return;
      stop();
      window.clearInterval(countdown.current);
      setRemaining(undefined);
    }
    signal.addEventListener('abort', end);
    document.addEventListener('visibilitychange', hide);
    return () => {
      signal.removeEventListener('abort', end);
      document.removeEventListener('visibilitychange', hide);
      end();
    };
  }, [owner]);

  async function record() {
    const id = ++request.current;
    const signal = accountSignal();
    const current = () => id === request.current && !signal.aborted && accountId() === owner;
    setStatus('asking');
    let stream: MediaStream | undefined;
    try {
      if (typeof MediaRecorder === 'undefined') throw new Error('Recorder unavailable');
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!current()) { stream.getTracks().forEach(t => t.stop()); return; }
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const bucket = urls.current;
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        if (urls.current !== bucket || signal.aborted || accountId() !== owner) return;
        setCapturing(count => Math.max(0, count - 1));
        if (live.current?.recorder === recorder) stop();
        if (!chunks.length) { if (!live.current) setStatus('failed'); return; }
        const type = recorder.mimeType || chunks[0].type;
        const url = URL.createObjectURL(new Blob(chunks, { type }));
        bucket.push(url);
        setTakes(prev => [...prev, { url, ext: type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm' }]);
      };
      recorder.onerror = () => { if (current()) { stop(); setStatus('failed'); } };
      live.current = { stream, recorder };
      recorder.start();
      setCapturing(count => count + 1);
      setStatus('on');
    } catch {
      stream?.getTracks().forEach(t => t.stop());
      if (current()) { live.current = undefined; setStatus('failed'); }
    }
  }

  return <div className="sg-media">
    {long && work.phase !== 'answer' && work.notes && <details><summary>Preparation notes</summary><p>{work.notes}</p></details>}
    {long && work.phase === 'answer' && <label>Preparation notes (optional)
      <textarea rows={2} maxLength={2000} value={work.notes} onChange={e => save({ ...work, notes: e.target.value })} />
    </label>}
    <div className="sg-row">
      {remaining === undefined || remaining === 0 ? <>
        {long && <button type="button" className="sg-link" onClick={() => startTimer(60)}>Prepare 1 min</button>}
        <button type="button" className="sg-link" onClick={() => startTimer(duration)}><Timer size={16} />Speak {duration} sec</button>
        {remaining === 0 && <small role="status">Time is up.</small>}
      </> : <button type="button" className="sg-link" onClick={() => { window.clearInterval(countdown.current); setRemaining(undefined); }}>
        <Timer size={16} />{remaining}s · Cancel timer</button>}
      {status === 'on' || status === 'asking' ?
        <button type="button" className="btn line" onClick={stop}><Square size={14} />{status === 'on' ? 'Stop recording' : 'Cancel microphone'}</button> :
        <button type="button" className="btn line" onClick={record}><Mic size={15} />{takes.length ? 'Record another take' : 'Record voice'}</button>}
    </div>
    {status === 'failed' && <p role="alert">Microphone unavailable. You can still speak aloud and type key phrases.</p>}
    <small>The timer is optional. Recording stops when time runs out or you change turns. Download audio before leaving this prompt.</small>
    {takes.map(({ url, ext }, i) => <div key={url} className="sg-row">
      <audio aria-label={'Take ' + (i + 1)} controls preload="metadata" src={url} />
      <a className="sg-link" href={url} download={work.id + '-' + (i + 1) + '.' + ext}>Download take {i + 1}</a>
    </div>)}
  </div>;
}
