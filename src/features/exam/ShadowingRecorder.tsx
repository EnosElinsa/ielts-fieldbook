import { memo, useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { audioFileExtension } from '../../lib/audioExtension';
import { RecordingPlayer, SessionAudioPlayer } from '../../components/SessionAudioPlayer';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import { accountId } from '../../storage/remote';
import { putAudio } from '../../storage/audio';
import { deletePendingAudio, readPendingAudio, writePendingAudio } from '../../storage/pendingAudio';

export const ShadowingRecorder = memo(function ShadowingRecorder({
  owner,
  sectionId,
  sentenceId,
  enabled,
  audioId,
  onSaved,
  onPendingChange,
}: {
  owner: string | null;
  sectionId: string;
  sentenceId: string;
  enabled: boolean;
  audioId?: string;
  onSaved: (id: string) => Promise<boolean>;
  onPendingChange?: (pending: boolean) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [opening, setOpening] = useState(false);
  const requesting = useRef(false);
  const scopeGeneration = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  const recordingId = useRef<string | null>(null);
  const pendingKey = `intensive:${sectionId}`;
  const { confirm, dialog } = useConfirmationDialog(`${owner}:${pendingKey}:${sentenceId}`);

  useEffect(() => {
    const generation = ++scopeGeneration.current;
    mounted.current = true;
    requesting.current = false;
    setOpening(false);
    void readPendingAudio(owner, pendingKey, sentenceId)
      .then((value) => {
        if (mounted.current && scopeGeneration.current === generation && accountId() === owner && value) {
          setBlob(value);
        }
      })
      .catch(() => {});
    return () => {
      mounted.current = false;
      scopeGeneration.current += 1;
      requesting.current = false;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, [owner, pendingKey, sentenceId]);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);

  useEffect(() => {
    onPendingChange?.(Boolean(recording || blob));
  }, [recording, blob, onPendingChange]);

  useEffect(() => () => {
    onPendingChange?.(false);
  }, [onPendingChange]);

  async function start() {
    if (!enabled || accountId() !== owner || requesting.current || recording) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is unavailable in this browser. Use a supported browser over HTTPS.');
      return;
    }
    const generation = scopeGeneration.current;
    requesting.current = true;
    try {
      if (
        blob &&
        !(await confirm({
          title: 'Replace pending shadowing recording?',
          description:
            'The pending recording will be replaced when you stop the new recording. Save or download it first if you want to keep it.',
          confirmLabel: 'Record again',
          destructive: true,
        }))
      ) {
        return;
      }
      if (!mounted.current || scopeGeneration.current !== generation || accountId() !== owner) return;
      setOpening(true);
      const nextStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current || scopeGeneration.current !== generation || accountId() !== owner) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = nextStream;
      const nextRecorder = new MediaRecorder(nextStream);
      recorder.current = nextRecorder;
      const chunks: Blob[] = [];
      recordingId.current = null;
      nextRecorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      nextRecorder.onstop = () => {
        nextStream.getTracks().forEach((track) => track.stop());
        if (
          !mounted.current ||
          scopeGeneration.current !== generation ||
          recorder.current !== nextRecorder ||
          accountId() !== owner
        ) {
          return;
        }
        const value = new Blob(chunks, { type: nextRecorder.mimeType || 'audio/webm' });
        if (value.size) {
          void writePendingAudio(owner, pendingKey, sentenceId, value)
            .then((ok) => {
              if (ok === false && mounted.current && scopeGeneration.current === generation && accountId() === owner) {
                setError('Could not save your recording locally (storage space may be full). Download or save it before leaving.');
              }
            })
            .catch(() => {});
        }
        setRecording(false);
        if (value.size) setBlob(value);
        else setError('No audio was recorded. Check the microphone and try again.');
      };
      nextRecorder.onerror = () => {
        nextStream.getTracks().forEach((track) => track.stop());
        if (
          mounted.current &&
          scopeGeneration.current === generation &&
          recorder.current === nextRecorder &&
          accountId() === owner
        ) {
          setRecording(false);
          setError('Microphone recording failed. Try recording again.');
        }
      };
      nextRecorder.start(1000);
      setRecording(true);
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop());
      if (mounted.current && scopeGeneration.current === generation && accountId() === owner) {
        setError('Microphone permission was denied or the device is unavailable. Allow access and retry.');
      }
    } finally {
      if (mounted.current && scopeGeneration.current === generation && accountId() === owner) {
        requesting.current = false;
        setOpening(false);
      }
    }
  }

  async function upload() {
    if (!blob || !owner || accountId() !== owner || uploading) return;
    setUploading(true);
    setError('');
    const id = recordingId.current || `intensive-${crypto.randomUUID()}`;
    recordingId.current = id;
    try {
      await writePendingAudio(owner, pendingKey, sentenceId, blob);
      if (accountId() !== owner) return;
      await putAudio(id, blob, owner);
      if (!mounted.current || accountId() !== owner) return;
      const saved = await onSaved(id);
      if (!saved) {
        setError('Recording uploaded but progress could not save. Retry saving this recording.');
        return;
      }
      await deletePendingAudio(owner, pendingKey, sentenceId);
      if (mounted.current && accountId() === owner) {
        setBlob(null);
        recordingId.current = null;
      }
    } catch {
      if (mounted.current && accountId() === owner) {
        setError('Recording could not upload. Your recording is kept here; retry or download it.');
      }
    } finally {
      if (mounted.current && accountId() === owner) setUploading(false);
    }
  }

  return (
    <div className="intensive-shadowing">
      {dialog}
      <p>Echo the rhythm, word stress and linking. Listen to your recording beside the original before rating it.</p>
      <button
        type="button"
        className={`btn ${recording ? 'warn' : 'line'}`}
        aria-describedby="intensive-recording-hint"
        disabled={!enabled || uploading || opening || !owner}
        onClick={() => (recording ? recorder.current?.stop() : void start())}
      >
        {recording ? <Square size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
        {opening ? 'Opening microphone…' : recording ? 'Stop recording' : 'Record shadowing'}
      </button>
      <p className="intensive-action-hint" id="intensive-recording-hint">
        {recording
          ? 'Recording… Stop when you finish, then listen back and save.'
          : !enabled
            ? 'Compare your dictation with the transcript to unlock recording.'
            : 'Record, listen back, then save your shadowing to continue.'}
      </p>
      {!owner ? <p role="status">Sign in to save a shadowing recording.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {url ? (
        <>
          <RecordingPlayer src={url} label="Shadowing preview" />
          <div className="intensive-actions">
            <button type="button" className="btn" disabled={uploading || recording} onClick={() => void upload()}>
              {uploading ? 'Saving recording…' : 'Save shadowing recording'}
            </button>
            <a className="btn line" href={url} download={`ielts-shadowing${audioFileExtension(blob?.type)}`}>
              Download recording
            </a>
          </div>
        </>
      ) : audioId ? (
        <SessionAudioPlayer audioId={audioId} label="Saved shadowing" />
      ) : null}
    </div>
  );
});
