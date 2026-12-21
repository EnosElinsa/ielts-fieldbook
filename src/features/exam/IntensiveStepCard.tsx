import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { intensiveReviewEnabled } from '../../domain/exam/intensive';
import type { IntensiveSession } from '../../domain/exam/types';

export const INTENSIVE_STAGES = [
  'Blind listening',
  'Sentence dictation',
  'Compare and diagnose',
  'Shadow and record',
  'Listen without text',
  'Delayed review',
];

// Four learner-facing steps cover the six method stages; sessions keep their domain stage numbers.
export const INTENSIVE_STEPS = [
  { title: 'Listen for the gist', stages: [0] },
  { title: 'Dictate and compare', stages: [1, 2] },
  { title: 'Shadow and re-listen', stages: [3, 4] },
  { title: 'Rate and finish', stages: [5] },
];

export type StepState = 'current' | 'done' | 'ready' | 'locked';

/** The step that holds the next action. A compared sentence (stage 2) keeps its comparison open; stage 4 is reached only after the blind replay. */
export const activeStepFor = (stage: number) => (stage >= 4 ? 4 : stage >= 3 ? 3 : stage >= 1 ? 2 : 1);

/** The last step whose work is finished. */
export const finishedStepFor = (stage: number) => (stage >= 6 ? 4 : stage >= 4 ? 3 : stage >= 2 ? 2 : stage >= 1 ? 1 : 0);

export function sentenceStatus(session?: IntensiveSession) {
  if (session?.completedAt && intensiveReviewEnabled(session) && session.nextReviewAt && Date.parse(session.nextReviewAt) <= Date.now()) {
    return { tone: 'due', label: 'Due' };
  }
  if (session?.completedAt) return { tone: 'done', label: 'Done' };
  if (session && (session.stage > 0 || session.listened || session.transcriptInput?.trim() || session.gist?.trim())) {
    return { tone: 'progress', label: 'In progress' };
  }
  return { tone: 'new', label: 'Not started' };
}

export function IntensiveStepCard({
  id,
  number,
  state,
  open,
  onOpenChange,
  children,
}: {
  id: string;
  number: number;
  state: StepState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <details
      id={id}
      className={`panel intensive-step is-${state}`}
      open={open}
      onToggle={(event) => {
        if (event.currentTarget.open !== open) onOpenChange(event.currentTarget.open);
      }}
    >
      <summary
        aria-disabled={state === 'locked' || undefined}
        onClick={(event) => {
          if (state === 'locked') event.preventDefault();
        }}
      >
        <span className="intensive-step-number" aria-hidden="true">
          {state === 'done' ? <Check size={13} aria-hidden="true" /> : number}
        </span>
        <h2>{INTENSIVE_STEPS[number - 1].title}</h2>
        <span className="intensive-step-state">
          {state === 'done'
            ? 'Done'
            : state === 'current'
              ? 'Current step'
              : state === 'ready'
                ? 'Ready'
                : `Available after step ${number - 1}`}
        </span>
      </summary>
      <div className="intensive-step-body">{children}</div>
    </details>
  );
}
