import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { putAudio } from '../../storage/audio';
import { deletePendingAudio, readPendingAudio, writePendingAudio } from '../../storage/pendingAudio';
import { accountId } from '../../storage/remote';

type SpeechRecognitionAlternativeLike = { transcript?: string };
type SpeechRecognitionResultLike = { isFinal?: boolean; [index: number]: SpeechRecognitionAlternativeLike | undefined };
type SpeechRecognitionEventLike = { resultIndex?: number; results?: { length: number; [index: number]: SpeechRecognitionResultLike | undefined } };
type SpeechRecognitionErrorEventLike = { error?: string };
type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop?: () => void;
  abort?: () => void;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type WindowWithSpeech = Window & {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
};

type ConfirmOptions = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
};

export function useSpeakingRecorder({
  owner,
  topicId,
  part,
  promptKey,
  promptKeysSignature,
  promptKeys,
  scope,
  scopeRef,
  mountedRef,
  transcriptRef,
  notesRef,
  accent,
  confirm,
  toast,
  onTranscriptUpdate,
  onStartRecordingState,
  onRecordingStoppedPhase,
  onRecordingTimerPause,
}: {
  owner: string | null;
  topicId: string | undefined;
  part: string;
  promptKey: string | undefined;
  promptKeysSignature: string;
  promptKeys: string[];
  scope: string;
  scopeRef: MutableRefObject<string>;
  mountedRef: MutableRefObject<boolean>;
  transcriptRef: MutableRefObject<string>;
  notesRef: MutableRefObject<string>;
  accent: 'uk' | 'us' | string;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  toast: (message: string) => void;
  onTranscriptUpdate: (next: string, notes: string) => void;
  onStartRecordingState: () => void;
  onRecordingStoppedPhase: () => void;
  onRecordingTimerPause: () => void;
}) {
  const [recording, setRecording] = useState(false);
  const [requestingMicrophone, setRequestingMicrophone] = useState(false);
  const microphoneRequestPending = useRef(false);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [audioSaved, setAudioSaved] = useState(false);
  const [audioAssessed, setAudioAssessed] = useState(false);
  const [recordedSeconds, setRecordedSeconds] = useState(0);
  const [liveTranscriptActive, setLiveTranscriptActive] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [speechError, setSpeechError] = useState('');
  const [legacyAudio, setLegacyAudio] = useState<Blob | null>(null);
  const [legacyAudioUrl, setLegacyAudioUrl] = useState<string | null>(null);
  const [pendingAudioKeys, setPendingAudioKeys] = useState<Set<string>>(() => new Set());

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const activeCapture = useRef<{ owner: string | null; topicId: string; part: string; promptKey?: string } | null>(null);
  const microphoneGeneration = useRef(0);
  const recordStartedAtRef = useRef(0);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const audioSavedRef = useRef(audioSaved);
  audioSavedRef.current = audioSaved;
  const recordingRef = useRef(recording);
  recordingRef.current = recording;

  const speechWindow = typeof window !== 'undefined' ? (window as WindowWithSpeech) : undefined;
  const speechGlobal = globalThis as unknown as WindowWithSpeech;
  const SpeechRecognitionCtor = typeof window !== 'undefined'
    ? (speechWindow?.SpeechRecognition || speechWindow?.webkitSpeechRecognition || speechGlobal.SpeechRecognition || speechGlobal.webkitSpeechRecognition)
    : undefined;

  const latestRef = useRef({
    owner,
    topicId,
    part,
    promptKey,
    promptKeys,
    scopeRef,
    mountedRef,
    toast,
    onRecordingStoppedPhase,
  });
  latestRef.current = {
    owner,
    topicId,
    part,
    promptKey,
    promptKeys,
    scopeRef,
    mountedRef,
    toast,
    onRecordingStoppedPhase,
  };

  const stopSpeechRecognition = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.stop?.(); } catch { /* ignore */ }
      try { rec.abort?.(); } catch { /* ignore */ }
    }
    if (latestRef.current.mountedRef.current) {
      setLiveTranscriptActive(false);
      setInterimTranscript('');
    }
  }, []);

  const resetRecording = useCallback(() => {
    microphoneGeneration.current += 1;
    microphoneRequestPending.current = false;
    setRequestingMicrophone(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        const recorder = mediaRecorderRef.current;
        const capture = activeCapture.current;
        const chunks = chunksRef.current;
        recorder.onstop = () => {
          if (capture && chunks.length) {
            void writePendingAudio(capture.owner, capture.topicId, capture.part, new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }), capture.promptKey).then((ok) => {
              if (ok === false && capture.owner === accountId()) {
                latestRef.current.toast('Could not store your recording locally. Keep this page open or download it before leaving.');
              }
            }).catch(() => {});
          }
        };
        mediaRecorderRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    activeCapture.current = null;
    setRecording(false);
    setAudioBlob(null);
    setAudioSaved(false);
    setAudioAssessed(false);
    setRecordedSeconds(0);
    setUploading(false);
    setUploadError(false);
    setAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  const clearRecording = () => {
    if (topicId) void deletePendingAudio(owner, topicId, part, promptKey);
    resetRecording();
  };

  useEffect(() => {
    const {
      owner: currentOwner,
      topicId: currentTopicId,
      part: currentPart,
      promptKey: currentPromptKey,
      scopeRef: currentScopeRef,
      onRecordingStoppedPhase: notifyStoppedPhase,
    } = latestRef.current;
    if (!currentTopicId) return;
    stopSpeechRecognition();
    setSpeechError('');
    resetRecording();
    setMicError(null);
    let active = true;
    void readPendingAudio(currentOwner, currentTopicId, currentPart, currentPromptKey).then((blob) => {
      if (!active || !blob || currentOwner !== accountId() || currentScopeRef.current !== scope) return;
      setAudioBlob(blob);
      setAudioUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return URL.createObjectURL(blob);
      });
      setAudioSaved(false);
      notifyStoppedPhase();
    });
    return () => { active = false; stopSpeechRecognition(); };
  }, [scope, stopSpeechRecognition, resetRecording]);

  useEffect(() => {
    setLegacyAudio(null);
    setLegacyAudioUrl(null);
    let active = true;
    let url: string | null = null;
    if (topicId) {
      void readPendingAudio(owner, topicId, part).then((blob) => {
        if (!active || owner !== accountId() || !blob) return;
        url = URL.createObjectURL(blob);
        setLegacyAudio(blob);
        setLegacyAudioUrl(url);
      });
    }
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [owner, topicId, part]);

  useEffect(() => {
    const {
      promptKeys: currentPromptKeys,
      scopeRef: currentScopeRef,
      mountedRef: currentMountedRef,
    } = latestRef.current;
    if (!topicId || (part !== '1' && part !== '3')) {
      setPendingAudioKeys(new Set());
      return undefined;
    }
    if (!currentPromptKeys.length) {
      setPendingAudioKeys(new Set());
      return undefined;
    }
    let active = true;
    const checkScope = scope;
    const checkOwner = owner;
    void Promise.all(
      currentPromptKeys.map(async (pKey) => ((await readPendingAudio(checkOwner, topicId, part, pKey)) ? pKey : null)),
    ).then((matches) => {
      if (!active || !currentMountedRef.current || checkOwner !== accountId() || currentScopeRef.current !== checkScope) return;
      setPendingAudioKeys(new Set(matches.filter((key): key is string => Boolean(key))));
    });
    return () => { active = false; };
  }, [owner, topicId, part, promptKeysSignature, scope, audioBlob, audioSaved]);

  useEffect(() => () => { stopSpeechRecognition(); resetRecording(); }, [stopSpeechRecognition, resetRecording]);

  const startRecording = async () => {
    if (!topicId || microphoneRequestPending.current) return;
    if (
      audioBlob &&
      !(await confirm({
        title: 'Replace recording?',
        description: 'The current recording will be replaced when the microphone starts.',
        confirmLabel: 'Replace recording',
        destructive: true,
      }))
    ) {
      return;
    }
    if (scopeRef.current !== scope || owner !== accountId()) return;
    onRecordingTimerPause();
    setMicError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setMicError('This browser cannot record. You can still type the transcript.');
      return;
    }
    const captureOwner = owner;
    const generation = microphoneGeneration.current;
    let requestedStream: MediaStream | null = null;
    let requestedRecorder: MediaRecorder | null = null;
    microphoneRequestPending.current = true;
    setRequestingMicrophone(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      requestedStream = stream;
      if (generation !== microphoneGeneration.current || captureOwner !== accountId() || scopeRef.current !== scope) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      requestedRecorder = recorder;
      const chunks: Blob[] = [];
      let recordingGeneration = microphoneGeneration.current;
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (captureOwner !== accountId() || scopeRef.current !== scope || recordingGeneration !== microphoneGeneration.current) return;
        streamRef.current = null;
        mediaRecorderRef.current = null;
        setRecording(false);
        onRecordingTimerPause();
        setMicError('Recording failed. Try recording again, or type the transcript.');
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        stream.getTracks().forEach((track) => track.stop());
        if (captureOwner !== accountId() || scopeRef.current !== scope || recordingGeneration !== microphoneGeneration.current) return;
        if (!blob.size) {
          streamRef.current = null;
          mediaRecorderRef.current = null;
          setRecording(false);
          onRecordingTimerPause();
          setMicError('No audio was recorded. Check your microphone and try again.');
          return;
        }
        void writePendingAudio(captureOwner, topicId, part, blob, promptKey).then((ok) => {
          if (ok === false && captureOwner === accountId() && scopeRef.current === scope && recordingGeneration === microphoneGeneration.current) {
            setMicError('Could not save your recording locally (storage space may be full). Download or upload it before leaving.');
          }
        }).catch(() => {});
        if (recordStartedAtRef.current > 0) {
          setRecordedSeconds(Math.max(1, Math.round((Date.now() - recordStartedAtRef.current) / 1000)));
        }
        setAudioBlob(blob);
        setAudioUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
        streamRef.current = null;
        setRecording(false);
        onRecordingTimerPause();
        onRecordingStoppedPhase();
      };
      recorder.start(1000);
      recordStartedAtRef.current = Date.now();
      // Replace recoverable audio only once a new recording has started.
      if (audioBlob) void deletePendingAudio(captureOwner, topicId, part, promptKey);
      resetRecording();
      streamRef.current = stream;
      chunksRef.current = chunks;
      activeCapture.current = { owner: captureOwner, topicId, part, promptKey };
      recordingGeneration = microphoneGeneration.current;
      mediaRecorderRef.current = recorder;
      setRecording(true);
      onStartRecordingState();
      setUploadError(false);
      setAudioSaved(false);
    } catch (error) {
      try {
        if (requestedRecorder?.state === 'recording') requestedRecorder.stop();
      } catch {
        /* Release tracks even when the recorder cannot stop. */
      }
      requestedStream?.getTracks().forEach((track) => track.stop());
      if (generation !== microphoneGeneration.current || captureOwner !== accountId() || scopeRef.current !== scope) return;
      const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name) : '';
      setMicError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Microphone permission was denied. You can still type the transcript.'
          : name === 'NotFoundError'
            ? 'No microphone was found. Connect one and retry, or type the transcript.'
            : name === 'NotReadableError'
              ? 'The microphone is unavailable or in use. Retry, or type the transcript.'
              : 'Recording could not start. Retry, or type the transcript.',
      );
    } finally {
      if (captureOwner === accountId() && scopeRef.current === scope) {
        microphoneRequestPending.current = false;
        setRequestingMicrophone(false);
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const toggleLiveTranscript = () => {
    if (!SpeechRecognitionCtor) return;
    if (liveTranscriptActive) {
      stopSpeechRecognition();
      return;
    }
    setSpeechError('');
    try {
      const rec = new SpeechRecognitionCtor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = accent === 'us' ? 'en-US' : 'en-GB';
      rec.onresult = (event) => {
        if (!mountedRef.current || scopeRef.current !== scope || owner !== accountId()) return;
        let finalized = '';
        let interim = '';
        for (let i = event.resultIndex || 0; i < (event.results?.length || 0); i += 1) {
          const result = event.results?.[i];
          const chunk = result?.[0]?.transcript ? String(result[0].transcript).trim() : '';
          if (!chunk) continue;
          if (result?.isFinal) {
            finalized += `${finalized ? ' ' : ''}${chunk}`;
          } else {
            interim += `${interim ? ' ' : ''}${chunk}`;
          }
        }
        setInterimTranscript(interim);
        if (finalized) {
          const prev = transcriptRef.current;
          const next = prev.trim() ? `${prev.trim()} ${finalized}` : finalized;
          transcriptRef.current = next;
          onTranscriptUpdate(next, notesRef.current);
        }
      };
      rec.onerror = (event) => {
        if (!mountedRef.current) return;
        const code = event?.error;
        setSpeechError(
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'Speech recognition permission denied. You can continue typing or recording.'
            : 'Live transcript stopped because speech recognition encountered an error. You can continue typing.',
        );
        stopSpeechRecognition();
      };
      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          if (mountedRef.current) {
            setLiveTranscriptActive(false);
            setInterimTranscript('');
          }
        }
      };
      recognitionRef.current = rec;
      rec.start();
      setLiveTranscriptActive(true);
    } catch {
      setSpeechError('Browser speech recognition could not start. Type your transcript instead.');
      stopSpeechRecognition();
    }
  };

  const uploadRecording = async (attemptId: string, onFailure: () => void): Promise<string | null | false> => {
    if (!audioBlob || !topicId) return null;
    if (!audioBlob.size) {
      clearRecording();
      setMicError('No audio was recorded. Check your microphone and try again.');
      return false;
    }
    const generation = microphoneGeneration.current;
    const stillCurrent = () => owner === accountId() && generation === microphoneGeneration.current && scopeRef.current === scope;
    setAudioSaved(false);
    setUploading(true);
    setUploadError(false);
    try {
      await writePendingAudio(owner, topicId, part, audioBlob, promptKey);
      if (!stillCurrent()) return false;
      await putAudio(attemptId, audioBlob, owner);
      if (!stillCurrent()) return false;
      setAudioSaved(true);
      return attemptId;
    } catch {
      if (!stillCurrent()) return false;
      setUploadError(true);
      onFailure();
      return false;
    } finally {
      if (stillCurrent()) setUploading(false);
    }
  };

  const associateLegacyAudio = async () => {
    if (!legacyAudio || !topicId) return;
    const stored = await writePendingAudio(owner, topicId, part, legacyAudio, promptKey);
    if (scopeRef.current !== scope || owner !== accountId()) return;
    if (!stored) {
      setMicError('Could not save your recording locally (storage space may be full). Download or upload it before leaving.');
    }
    setAudioBlob(legacyAudio);
    setAudioUrl((previous) => {
      if (previous) URL.revokeObjectURL(previous);
      return URL.createObjectURL(legacyAudio);
    });
    setAudioSaved(false);
    onRecordingStoppedPhase();
  };

  return {
    recording,
    requestingMicrophone,
    audioBlob,
    audioUrl,
    micError,
    uploadError,
    uploading,
    audioSaved,
    setAudioSaved,
    audioAssessed,
    setAudioAssessed,
    recordedSeconds,
    setRecordedSeconds,
    liveTranscriptActive,
    interimTranscript,
    speechError,
    legacyAudio,
    legacyAudioUrl,
    pendingAudioKeys,
    SpeechRecognitionCtor,
    mediaRecorderRef,
    audioSavedRef,
    recordingRef,
    startRecording,
    stopRecording,
    clearRecording,
    toggleLiveTranscript,
    uploadRecording,
    associateLegacyAudio,
  };
}
