import { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Square, Volume2, VolumeX } from 'lucide-react';
import { InlineLoadingState, StateMessage } from '../../components/AsyncState';
import type { VocabularyEntry, VocabularySense } from '../../domain/vocabulary/types';
import { getVocabularyMedia, type VocabularyAccent, type VocabularyRecording } from '../../domain/vocabulary/audioMedia';
import { getVocabularyPronunciation } from '../../domain/vocabulary/sensePronunciation';
import { createVocabularyPlayback, type VocabularyPlaybackOptions, type VocabularyPlaybackResult } from './playback';
import { playbackMessage } from './playbackMessages';
import '../../styles/vocabulary-media.css';
export { playbackMessage } from './playbackMessages';
/** The IPA shown for a meaning: regional, then general, then the entry's own when the reading cannot differ. */
export function pronunciationIpa(entry: VocabularyEntry, sense?: VocabularySense, accent: VocabularyAccent = 'uk', mode?: VocabularyPlaybackOptions['pronunciation']): string | undefined {
  const pronunciation = getVocabularyPronunciation(entry, sense, mode);
  const readingSensitive = getVocabularyPronunciation(entry, sense).required;
  return pronunciation.group?.ipa[accent] || pronunciation.group?.ipa.general || (!readingSensitive ? entry.pronunciation?.ipa : undefined);
}
export function Pronunciation({ entry, sense: selectedSense, accent = 'uk', options = {}, compact = false, onMedia }: { entry: VocabularyEntry; sense?: VocabularySense | null; accent?: VocabularyAccent; options?: VocabularyPlaybackOptions; compact?: boolean; onMedia?: (recordings: VocabularyRecording[]) => void }) {
  const sense = selectedSense === null ? undefined : selectedSense || entry.senses?.[0];
  const pronunciation = getVocabularyPronunciation(entry, sense, options.pronunciation);
  const readingSensitive = getVocabularyPronunciation(entry, sense).required;
  const meaningKey = JSON.stringify([entry.id,entry.term,sense?.id,sense?.definition,sense?.pos,sense?.source,options.pronunciation]);
  const player = useMemo(() => createVocabularyPlayback(), []);
  const generation = useRef(0);
  const mediaRequest = useRef(0);
  const playAttempt = useRef(0);
  const [activeAction, setActiveAction] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [playback, setPlayback] = useState<VocabularyPlaybackResult | null>(null);
  const [failedAccent, setFailedAccent] = useState<VocabularyAccent>();
  const [others, setOthers] = useState<VocabularyRecording[]>([]);
  const [mediaError, setMediaError] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(!compact);
  const loadedToken = useRef(0);
  const load = async (token: number, retry = false) => {
    loadedToken.current = token;
    const request = ++mediaRequest.current;
    const current = () => token === generation.current && request === mediaRequest.current;
    setMediaLoading(true); setMediaError(false);
    try {
      const media = pronunciation.required ? { recordings: pronunciation.recordings, loadError: false } : await getVocabularyMedia(entry, { retry });
      if (!current()) return;
      setMediaError(Boolean(media.loadError)); onMedia?.(media.recordings);
      setOthers(media.recordings.filter(recording => recording.status !== 'missing' && (recording.availability !== 'failed' || recording.status === 'verified' && recording.wordformConfirmed === true) && recording.wordformConfirmed !== false));
    } catch { if (current()) setMediaError(true); }
    finally { if (current()) setMediaLoading(false); }
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  const ensureMediaLoaded = () => {
    const token = generation.current;
    if (loadedToken.current === token) return Promise.resolve();
    return load(token);
  };
  useEffect(() => {
    const token = ++generation.current;
    loadedToken.current = 0;
    setOthers([]); setMessage(''); setPlayback(null); setFailedAccent(undefined); setActiveAction(null); setMediaError(false);
    if (!compact) void loadRef.current(token);
    else setMediaLoading(false);
    return () => { generation.current += 1; playAttempt.current += 1; player.stop(); };
  }, [meaningKey, accent, player, compact]);
  const play = async (recording?: VocabularyRecording, requestedAccent = accent, deviceOnly = false) => {
    const action = deviceOnly ? `device:${requestedAccent}` : recording?.url || (requestedAccent === accent ? 'target' : `accent:${requestedAccent}`);
    const attempt = ++playAttempt.current;
    if (activeAction === action) { player.stop(); setActiveAction(null); setPlayback(null); setMessage('Stopped.'); return; }
    const token = generation.current; setActiveAction(action); setMessage(''); setPlayback(null);
    if (!recording && !deviceOnly) setFailedAccent(undefined);
    // The compact button should follow playback, even if credits are still loading.
    if (compact) void ensureMediaLoaded();
    const result = await player.play(entry, { ...options, sense, accent: requestedAccent, recording, deviceOnly: deviceOnly || options.deviceOnly });
    if (token !== generation.current || attempt !== playAttempt.current) return;
    setActiveAction(null); setPlayback(result); setMessage(playbackMessage(result));
    if (!result.ok && result.reason !== 'cancelled' && !recording && !deviceOnly) setFailedAccent(requestedAccent);
  };
  const visibleMessage = !compact && playback?.ok
    ? `${playback.accent === 'uk' ? 'British' : playback.accent === 'us' ? 'American' : playback.accent === 'other' ? 'Other accent' : 'Unverified accent'} · ${playback.source === 'speech' ? 'Device voice' : 'Recorded pronunciation'}${playback.senseMatch === 'matched' ? ' · matches this meaning' : playback.senseMatch === 'unverified' ? ' · reading unverified' : playback.senseMatch === 'legacy' && readingSensitive ? ' · meaning match not saved' : ''}`
    : message;
  const recovery = Boolean(failedAccent || playback && !playback.ok && playback.reason !== 'cancelled' || others.some(recording => recording.url === activeAction) || activeAction?.startsWith('device:') || playback?.senseMatch === 'unverified');
  const alternatives = others.filter(recording => {
    if (pronunciation.required || recording.url === activeAction) return true;
    if (recording.status === 'unknown' && recording.wordformConfirmed === true) return true;
    return recording.accent !== (failedAccent ?? accent) && (!compact || recording.status === 'verified');
  });
  const regionalIpa = pronunciation.group?.ipa[accent];
  const ipa = pronunciationIpa(entry, sense, accent, options.pronunciation);
  return <div
    className={`vocabulary-pronunciation${compact ? ' is-compact' : ''}`}
    onMouseEnter={compact ? () => void ensureMediaLoaded() : undefined}
    onFocus={compact ? () => void ensureMediaLoaded() : undefined}
  >
    {ipa && !compact ? <span className="vocabulary-ipa">{pronunciation.group ? `${regionalIpa ? accent.toUpperCase() : 'IPA'} ${ipa}` : ipa}</span> : null}
    <div className="vocabulary-pronunciation-actions" role="group" aria-label="Word pronunciation">
      {(compact ? [accent] : ['uk', 'us'] as const).map(target => {
        const action = target === accent ? 'target' : `accent:${target}`;
        const missing = pronunciation.required && !pronunciation.recordings.some(recording=>recording.accent===target);
        const retry = pronunciation.required ? pronunciation.recordings.find(recording=>recording.accent===target&&recording.status==='verified'&&recording.wordformConfirmed===true&&recording.availability==='failed') : undefined;
        const playing = activeAction === (retry?.url || action);
        const failed = failedAccent === target && !missing;
        const text = playing ? 'Stop' : missing ? `${target.toUpperCase()} · No matched audio` : retry || failed ? `Retry · ${target.toUpperCase()} audio` : compact ? `Play ${target.toUpperCase()}` : target === 'uk' ? 'Listen · UK' : 'Listen · US';
        // Compact lists use a 44 px icon button; the visible state moves to the tooltip.
        const icon = playing ? <Square size={14} aria-hidden="true" /> : missing ? <VolumeX size={18} aria-hidden="true" /> : retry || failed ? <RotateCcw size={16} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />;
        return <button key={target} className={`btn line${compact ? ' vocabulary-play-button' : ''}`} type="button" title={compact ? text : undefined} aria-label={`${playing ? 'Stop' : failed ? 'Retry' : 'Play'} ${target.toUpperCase()} pronunciation of ${entry.term}`} onClick={() => void play(retry, target)}>{compact ? icon : text}</button>;
      })}
    </div>
    {pronunciation.legacy && readingSensitive ? <span className="vocabulary-pronunciation-note">Meaning match was not saved for this session.</span> : null}
    {visibleMessage ? <span role="status">{visibleMessage}</span> : null}
    {!compact && mediaLoading ? <InlineLoadingState message="Loading pronunciation details…" onRetry={() => void load(generation.current, true)} retryLabel="Retry media metadata" /> : null}
    {!compact && mediaError && <StateMessage inline kind="error" message="Pronunciation details could not be loaded." onRetry={() => void load(generation.current, true)} retryLabel="Retry media metadata" />}
    {recovery && (alternatives.length > 0 || pronunciation.required) ? <div className="vocabulary-audio-recovery" role="group" aria-label="Alternative pronunciations">
      {alternatives.map(recording => {
        const label = recording.accent === 'unknown' ? 'Unverified accent' : recording.accent === 'other' ? 'Other accent' : recording.accent.toUpperCase();
        return <button className="btn line" type="button" key={recording.url} onClick={() => void play(recording)}>
          {activeAction === recording.url ? 'Stop ' : ''}{label}{recording.author ? ` — ${recording.author}` : ' recording'}
        </button>;
      })}
      {pronunciation.required ? <button className="btn line" type="button" onClick={() => void play(undefined, accent, true)}>{activeAction === `device:${accent}` ? 'Stop ' : ''}Use {accent.toUpperCase()} device voice (reading unverified)</button> : null}
    </div> : null}
  </div>;
}
