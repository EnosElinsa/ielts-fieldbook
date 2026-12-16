import * as FieldbookModule from '../../context/FieldbookContext';
import { useModal } from '../../context/ModalContext';
import { useToast } from '../../context/ToastContext';
import { attemptLabel, displayName, formatDate, sessionSkill } from '../../lib/format';
import { ModalFrame } from '../../components/ModalFrame';
import { SessionAudioPlayer } from '../../components/SessionAudioPlayer';

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

export function HistoryModal() {
  const fb = useCoreFieldbook();
  const { modal, viewedSession, closeModal } = useModal();
  const { toast } = useToast();
  const open = modal === 'history';
  const session = viewedSession;
  if (!session) return null;

  return (
    <ModalFrame
      open={open}
      size="lg"
      title={`${displayName(session.name)} · ${attemptLabel(session)}`}
      description={`${formatDate(session.date, true)} · ${session.words} words`}
      onClose={() => closeModal()}
      footer={<>
        <button className="btn line" type="button" onClick={() => closeModal()}>Close</button>
        <button
          className="btn primary"
          type="button"
          onClick={async () => {
            try { await fb.startTargetedPractice(session); }
            catch { toast('Could not open this attempt. Try again.'); }
          }}
        >
          Continue in a new draft
        </button>
      </>}
    >
      {sessionSkill(session) === 'speaking' && session.audioId ? (
        <SessionAudioPlayer audioId={session.audioId} label="Playback" />
      ) : null}
      <div className="history-copy">{session.essay}</div>
    </ModalFrame>
  );
}
