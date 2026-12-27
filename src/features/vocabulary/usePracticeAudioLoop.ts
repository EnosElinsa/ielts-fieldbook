import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { VocabularyRecording } from '../../domain/vocabulary/audioMedia';
import type { VocabularyPreferences } from '../../domain/vocabulary/preferences';
import type { VocabularyPracticeSession } from '../../domain/vocabulary/session';
import type { ReviewCard } from '../../domain/vocabulary/types';
import { createVocabularyPlayback } from './playback';
import { playbackMessage } from './playbackMessages';
import { practiceExample } from '../../domain/vocabulary/content';
import { senseFor } from './practicePresentation';

export type PracticeAudioCallbacks = {
  onAudioListened: (cardId: string) => void;
  onLoopCardStart: (cursor: number) => void;
};

export function usePracticeAudioLoop({
  owned,
  session,
  sessionRef,
  cardsRef,
  preferences,
  preferencesRef,
  currentIndex,
  callbacksRef,
}: {
  owned: () => boolean;
  session: VocabularyPracticeSession | null;
  sessionRef: MutableRefObject<VocabularyPracticeSession | null>;
  cardsRef: MutableRefObject<ReviewCard[]>;
  preferences: VocabularyPreferences;
  preferencesRef: MutableRefObject<VocabularyPreferences>;
  currentIndex: number;
  callbacksRef: MutableRefObject<PracticeAudioCallbacks>;
}) {
  const [audioStatus, setAudioStatus] = useState('');
  const [audioBusy, setAudioBusy] = useState(false);
  const [audioNeedsChoice, setAudioNeedsChoice] = useState(false);
  const [looping, setLooping] = useState(false);
  const audioGeneration = useRef(0);
  const loopGeneration = useRef(0);
  const loopGap = useRef<{ timer: number; resolve: () => void } | null>(null);
  const playedIndex = useRef(-1);
  const playback = useRef<ReturnType<typeof createVocabularyPlayback> | null>(null);
  if (!playback.current) playback.current = createVocabularyPlayback();

  const stopAudio = useCallback(() => {
    audioGeneration.current += 1;
    loopGeneration.current += 1;
    if (loopGap.current) {
      window.clearTimeout(loopGap.current.timer);
      loopGap.current.resolve();
      loopGap.current = null;
    }
    playback.current?.stop();
    setAudioBusy(false);
    setAudioNeedsChoice(false);
    setLooping(false);
  }, []);

  const disposeAudio = useCallback(() => {
    audioGeneration.current += 1;
    loopGeneration.current += 1;
    if (loopGap.current) {
      window.clearTimeout(loopGap.current.timer);
      loopGap.current.resolve();
      loopGap.current = null;
    }
    playback.current?.stop();
  }, []);

  async function playCard(
    index: number,
    options: {
      automatic?: boolean;
      example?: boolean;
      accent?: 'uk' | 'us';
      deviceOnly?: boolean;
      recording?: VocabularyRecording;
    } = {},
  ) {
    const card = cardsRef.current[index];
    if (!card || !owned()) return false;
    const sense = senseFor(card);
    const example = options.example && sense ? practiceExample(card.entryId, sense) : '';
    if (options.example && !example) return false;
    const p = preferencesRef.current;
    if (p.volume === 0) {
      setAudioStatus('Audio is muted');
      return false;
    }
    if (options.automatic && !p.autoPlay) return false;
    const generation = ++audioGeneration.current;
    playback.current?.stop();
    setAudioBusy(true);
    setAudioNeedsChoice(false);
    setAudioStatus('Playing audio');
    const outcome = await playback.current!.play(card.entry, {
      accent: options.accent || p.accent,
      sense,
      pronunciation: card.pronunciation ?? 'legacy',
      deviceOnly: options.deviceOnly,
      ...(options.recording ? { recording: options.recording } : {}),
      rate: p.speechRate,
      volume: p.volume,
      repeatCount: p.repeatCount,
      repeatGapMs: p.repeatGapMs,
      ...(options.example
        ? { example: true, text: example }
        : {}),
    });
    if (!owned() || generation !== audioGeneration.current) return false;
    setAudioBusy(false);
    if (!outcome.ok) {
      setAudioNeedsChoice(
        outcome.reason === 'sense-recording-unavailable' ||
          outcome.reason === 'sense-recording-failed' ||
          Boolean(options.deviceOnly && card.pronunciation && card.pronunciation !== 'legacy'),
      );
      setAudioStatus(
        outcome.reason === 'cancelled'
          ? 'Audio paused'
          : outcome.reason === 'blocked' ||
              outcome.reason === 'click-blocked' ||
              outcome.reason === 'clickBlocked'
            ? 'Select Play to enable audio'
            : playbackMessage(outcome),
      );
      return false;
    }
    setAudioStatus(playbackMessage(outcome));
    if (sessionRef.current?.mode === 'audio') {
      callbacksRef.current.onAudioListened(card.id);
    }
    return true;
  }

  const playCardRef = useRef(playCard);
  playCardRef.current = playCard;

  const sessionId = session?.id;
  const sessionMode = session?.mode;
  const sessionIndex = session?.index;
  useEffect(() => {
    if (
      !sessionId ||
      sessionMode !== 'dictation' ||
      sessionIndex === undefined ||
      !preferences.autoPlay ||
      playedIndex.current === sessionIndex
    ) {
      return;
    }
    playedIndex.current = sessionIndex;
    void playCardRef.current(sessionIndex, { automatic: true });
  }, [sessionId, sessionMode, sessionIndex, preferences.autoPlay]);

  async function runAudioLoop(index = sessionRef.current?.index || 0) {
    if (!owned() || sessionRef.current?.mode !== 'audio') return;
    stopAudio();
    const generation = ++loopGeneration.current;
    setLooping(true);
    let completed = true;
    for (let cursor = index; cursor < cardsRef.current.length; cursor += 1) {
      if (!owned() || generation !== loopGeneration.current || !sessionRef.current) return;
      callbacksRef.current.onLoopCardStart(cursor);
      const ok = await playCardRef.current(cursor);
      if (!ok || generation !== loopGeneration.current) {
        completed = false;
        break;
      }
      const card = cardsRef.current[cursor];
      const sense = card && senseFor(card);
      if (preferencesRef.current.audioExamples && sense && practiceExample(card.entryId, sense)) {
        const exampleOk = await playCardRef.current(cursor, { example: true });
        if (!exampleOk || generation !== loopGeneration.current) {
          completed = false;
          break;
        }
      }
      if (cursor < cardsRef.current.length - 1) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(
            () => {
              loopGap.current = null;
              resolve();
            },
            Math.min(5000, preferencesRef.current.audioGapMs),
          );
          loopGap.current = { timer, resolve };
        });
      }
    }
    if (owned() && generation === loopGeneration.current) {
      setLooping(false);
      if (completed) setAudioStatus('Audio loop complete');
    }
  }

  function replayCard(index = currentIndex) {
    playedIndex.current = index;
    void playCard(index);
  }
  function toggleCurrentAudio() {
    if (audioBusy || looping) {
      stopAudio();
      setAudioStatus('Audio paused');
    } else replayCard();
  }
  function toggleAudioLoop() {
    if (looping) {
      stopAudio();
      setAudioStatus('Audio paused');
    } else void runAudioLoop();
  }

  return {
    audioStatus,
    setAudioStatus,
    audioBusy,
    audioNeedsChoice,
    looping,
    playedIndex,
    stopAudio,
    disposeAudio,
    playCard,
    playCardRef,
    runAudioLoop,
    replayCard,
    toggleCurrentAudio,
    toggleAudioLoop,
  };
}
