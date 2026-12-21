import { useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import * as Tooltip from '@radix-ui/react-tooltip';
import type { ModalContextValue, VocabularySeed } from '../../context/ModalContext';
import type { VocabularyEntry } from '../../domain/vocabulary/types';
import { formatCount } from '../../lib/format';
import { VocabularyNavigation } from './VocabularyNav';
import { useVocabularyPosition } from './vocabularyNavigation';

export {
  STATUS,
  DIMENSIONS,
  label,
  books,
  units,
  bookHierarchy,
  groupStudied,
  bookStudy,
  wordbookEntryIds,
  wordbookWordCount,
  unitPath,
  descendants,
  wordbookDescription,
  studyLink,
  assessmentLink,
  savedDefinitionSense,
  type BookWithEntries,
  type UnitWithStudyEntries,
  type BookStudySummary,
} from './vocabularyCatalogView';

export function editEntry(
  modalActions: Pick<ModalContextValue, 'setEditingVocabularyId' | 'setVocabularySeed' | 'openModal'>,
  entry: VocabularyEntry | null = null,
) {
  modalActions.setEditingVocabularyId(entry?.id || null);
  modalActions.setVocabularySeed((entry || {}) as VocabularySeed);
  modalActions.openModal('vocabulary');
}

export function VocabularyLayout({
  children,
  ready = true,
  embedded = false,
  showNavigation = true,
}: {
  children: ReactNode;
  ready?: boolean;
  embedded?: boolean;
  showNavigation?: boolean;
}) {
  const location = useLocation();
  useVocabularyPosition(location.pathname + location.search + location.hash, ready);
  const Container = embedded ? 'div' : 'section';
  return (
    <Container className={`${embedded ? '' : 'view active '}vocabulary-view vocabulary-workbench`}>
      {!embedded && showNavigation ? <VocabularyNavigation /> : null}
      {children}
    </Container>
  );
}

export type VocabularyStatAction = {
  pressed?: boolean;
  onClick?: () => void;
};

export function VocabularyStats({
  values,
}: {
  values: ReadonlyArray<readonly [string, string | number] | readonly [string, string | number, VocabularyStatAction]>;
}) {
  return (
    <dl className="vocabulary-stats">
      {values.map(([title, value, action]) => {
        const display = typeof value === 'number' ? formatCount(value) : value;
        return (
          <div key={title}>
            <dt>{title}</dt>
            <dd>
              {action?.onClick ? (
                <button
                  type="button"
                  className="vocabulary-stat-button"
                  aria-label={`${title}: ${display}`}
                  aria-pressed={Boolean(action.pressed)}
                  onClick={action.onClick}
                >
                  {display}
                </button>
              ) : (
                display
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function LeechBadge() {
  const [open, setOpen] = useState(false);
  const tip = 'Repeatedly missed word — practise Distinction or Cloze to clear.';
  return (
    <Tooltip.Root open={open} onOpenChange={setOpen}>
      <Tooltip.Trigger asChild>
        <button
          type="button"
          className="pill red vocabulary-leech-badge"
          aria-label="Leech: repeatedly missed word; click or hover for details"
          title={tip}
          onClick={() => setOpen((current) => !current)}
        >
          Leech
        </button>
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content className="tooltip" sideOffset={6}>
          {tip}
          <Tooltip.Arrow />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
