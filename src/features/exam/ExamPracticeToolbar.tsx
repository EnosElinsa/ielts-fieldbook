import { useSyncExternalStore, type KeyboardEvent } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Check,
  Columns2,
  Compass,
  FilePlus2,
  Headphones,
  Keyboard,
  MoreHorizontal,
  Pause,
  Play,
  Rows3,
  Trash2,
} from 'lucide-react';
import type { ExamSection, ExamSkill } from '../../domain/exam/types';
import { ExamStudyLink } from './ExamNavigation';
import { examClock } from './useExamCatalog';

export function ExamTimer({
  subscribeClock,
  getClockSeconds,
  mode,
  timeLimit,
  hasAttempt,
}: {
  subscribeClock: (listener: () => void) => () => void;
  getClockSeconds: () => number;
  mode: 'practice' | 'mock';
  timeLimit: number;
  hasAttempt: boolean;
}) {
  const elapsed = useSyncExternalStore(subscribeClock, getClockSeconds, getClockSeconds);
  return (
    <div className="exam-timer">
      <span>{mode === 'mock' ? 'Time remaining' : 'Practice time'}</span>
      <strong role="timer">
        {mode === 'mock' ? (timeLimit ? examClock(timeLimit - (hasAttempt ? elapsed : 0)) : '—') : examClock(elapsed)}
      </strong>
    </div>
  );
}

export function ExamPracticeToolbar({
  skill,
  mode,
  sections,
  activeSection,
  sectionLabel,
  onSelectSection,
  hasUnanswered,
  onGoToUnanswered,
  sessionLocked,
  attemptStatus,
  hintsEnabled,
  onPause,
  onToggleHints,
  compactTools,
  layout,
  onChooseLayout,
  saving,
  onSaveAndExit,
  onStartNewSession,
  onOpenShortcuts,
  onDiscardSession,
}: {
  skill: ExamSkill;
  mode: 'practice' | 'mock';
  sections: ExamSection[];
  activeSection: ExamSection | undefined;
  sectionLabel: string;
  onSelectSection: (sectionId: string) => void;
  hasUnanswered: boolean;
  onGoToUnanswered: () => void;
  sessionLocked: boolean;
  attemptStatus: string | undefined;
  hintsEnabled: boolean | undefined;
  onPause: () => void;
  onToggleHints: () => void;
  compactTools: boolean;
  layout: 'integrated' | 'split';
  onChooseLayout: (layout: 'integrated' | 'split') => void;
  saving: boolean;
  onSaveAndExit: () => void;
  onStartNewSession: () => void;
  onOpenShortcuts: () => void;
  onDiscardSession: () => void;
}) {
  const moveToolbarFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)
    ) {
      return;
    }
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    items[
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length
    ].focus();
  };

  return (
    <div className="exam-practice-toolbar" role="toolbar" aria-label="Practice tools" onKeyDown={moveToolbarFocus}>
      {sections.length > 1 && (
        <div className="exam-part-tabs" role="group" aria-label="Test parts">
          {sections.map((section) => (
            <button
              type="button"
              aria-pressed={section.id === activeSection?.id}
              className={section.id === activeSection?.id ? 'active' : ''}
              key={section.id}
              onClick={() => onSelectSection(section.id)}
            >
              {sectionLabel} {section.part}
            </button>
          ))}
        </div>
      )}
      {hasUnanswered && (
        <button type="button" className="btn text" onClick={onGoToUnanswered}>
          Next unanswered
        </button>
      )}
      {mode === 'practice' && (
        <>
          <button type="button" className="btn line" onClick={onPause} disabled={sessionLocked}>
            {attemptStatus === 'paused' ? (
              <Play size={15} aria-hidden="true" />
            ) : (
              <Pause size={15} aria-hidden="true" />
            )}
            <span className="exam-tool-label">{attemptStatus === 'paused' ? 'Resume' : 'Pause'}</span>
          </button>
          <button type="button" className="btn line" aria-pressed={hintsEnabled} onClick={onToggleHints}>
            <Compass size={15} aria-hidden="true" />
            <span className="exam-tool-label">Method notes</span>
          </button>
        </>
      )}
      <div className="exam-toolbar-end">
        {!compactTools && (
          <div className="exam-layout-controls" role="group" aria-label="Question layout">
            <button
              className="exam-layout-option"
              type="button"
              aria-label="Integrated view"
              title="Keep each answer with its question"
              aria-pressed={layout === 'integrated'}
              onClick={() => onChooseLayout('integrated')}
            >
              <Rows3 size={16} aria-hidden="true" />
              <span>Integrated</span>
            </button>
            <button
              className="exam-layout-option"
              type="button"
              aria-label="Split view"
              title="Show answers in a separate panel"
              aria-pressed={layout === 'split'}
              onClick={() => onChooseLayout('split')}
            >
              <Columns2 size={16} aria-hidden="true" />
              <span>Split</span>
            </button>
          </div>
        )}
        <button type="button" className="btn line" disabled={sessionLocked} onClick={onSaveAndExit}>
          {saving ? 'Saving…' : 'Save & exit'}
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="btn line exam-more-actions" aria-label="More session actions">
              <MoreHorizontal size={18} aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="dropdown-content exam-session-actions"
              align="end"
              sideOffset={6}
              collisionPadding={12}
            >
              {compactTools && (
                <>
                  <DropdownMenu.Label className="dropdown-label">Question layout</DropdownMenu.Label>
                  <DropdownMenu.RadioGroup
                    value={layout}
                    onValueChange={(value) => onChooseLayout(value === 'split' ? 'split' : 'integrated')}
                  >
                    <DropdownMenu.RadioItem className="dropdown-item" value="integrated">
                      <Rows3 size={16} aria-hidden="true" />
                      Integrated view
                      <DropdownMenu.ItemIndicator className="item-check">
                        <Check size={15} aria-hidden="true" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                    <DropdownMenu.RadioItem className="dropdown-item" value="split">
                      <Columns2 size={16} aria-hidden="true" />
                      Split view
                      <DropdownMenu.ItemIndicator className="item-check">
                        <Check size={15} aria-hidden="true" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  </DropdownMenu.RadioGroup>
                  <DropdownMenu.Separator className="dropdown-separator" />
                </>
              )}
              <DropdownMenu.Label className="dropdown-label">Session</DropdownMenu.Label>
              {mode === 'practice' && (
                <DropdownMenu.Item className="dropdown-item" disabled={sessionLocked} onSelect={onStartNewSession}>
                  <FilePlus2 size={16} aria-hidden="true" />
                  New session
                </DropdownMenu.Item>
              )}
              {mode === 'practice' && skill === 'listening' && activeSection && (
                <DropdownMenu.Item className="dropdown-item" asChild>
                  <ExamStudyLink to={`/listening/intensive/${activeSection.id}`}>
                    <Headphones size={16} aria-hidden="true" />
                    Open part intensive
                  </ExamStudyLink>
                </DropdownMenu.Item>
              )}
              <DropdownMenu.Item className="dropdown-item" onSelect={onOpenShortcuts}>
                <Keyboard size={16} aria-hidden="true" />
                Keyboard shortcuts
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="dropdown-separator" />
              <DropdownMenu.Item
                className="dropdown-item exam-discard-action"
                disabled={sessionLocked}
                onSelect={onDiscardSession}
              >
                <Trash2 size={16} aria-hidden="true" />
                Discard session
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}
