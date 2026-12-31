import { useNavigate, useLocation } from 'react-router-dom';
import { ArrowRight, ChevronDown, Pencil, Trash2 } from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { FilterMenu } from '../../components/ui';
import type { VocabularyRecording } from '../../domain/vocabulary/audioMedia';
import {
  isVocabularyAntonymReference,
  isVocabularyMeaningGroup,
  isVocabularyPracticeReference,
  isVocabularySpellingReference,
  isVocabularyUsageReference,
} from '../../domain/vocabulary/readiness';
import type {
  VocabularyEntry,
  VocabularyMode,
  VocabularySense,
} from '../../domain/vocabulary/types';
import { modeLabel } from './practicePresentation';
import { Pronunciation } from './Pronunciation';
import { VocabularyLink as Link, vocabularyForwardState } from './VocabularyRouteLink';
import { groupPath, practiceUrl } from './vocabularyNavigation';

export function VocabularyEntryHeader({
  entry,
  primary,
  validGroup,
  bookId,
  unitId,
  status,
  accent,
  onAccentChange,
  saved,
  dictionaryPreview,
  saving,
  savingPractice,
  practiceModes,
  suggestedMode,
  context,
  origin,
  saveError,
  onEdit,
  onArchive,
  onRestore,
  onPractiseDictionaryMeaning,
  onMedia,
}: {
  entry: VocabularyEntry;
  primary: VocabularySense | undefined;
  validGroup: boolean;
  bookId?: string;
  unitId?: string;
  status: 'loading' | 'ready' | 'error';
  accent: 'uk' | 'us';
  onAccentChange: (accent: 'uk' | 'us') => void;
  saved: boolean;
  dictionaryPreview: boolean;
  saving: boolean;
  savingPractice: boolean;
  practiceModes: VocabularyMode[];
  suggestedMode?: VocabularyMode;
  context: { bookId?: string; unitId?: string; lesson?: 'default' };
  origin: string;
  saveError: string;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onPractiseDictionaryMeaning: (mode?: VocabularyMode) => void;
  onMedia: (recordings: VocabularyRecording[]) => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const isArchived = entry.tags.includes('archived');
  const canPractise = Boolean(
    primary && !isArchived && !isVocabularyPracticeReference(entry.id, primary),
  );

  return (
    <>
      <div className="vocabulary-entry-hero">
        <div className="page-tools vocabulary-entry-heading">
          <div>
            {validGroup && bookId && unitId ? (
              <p className="vocabulary-group-path">{groupPath(bookId, unitId)}</p>
            ) : null}
            <h1>{entry.term}</h1>
          </div>
          <div className="actions">
            <FilterMenu
              label="Pronunciation accent"
              value={accent}
              onChange={(value) => onAccentChange(value as 'uk' | 'us')}
              options={[
                { value: 'uk', label: 'UK' },
                { value: 'us', label: 'US' },
              ]}
            />
            {saved ? (
              <>
                <button type="button" className="btn line" onClick={onEdit}>
                  <Pencil size={16} aria-hidden="true" />
                  Edit
                </button>
                {!isArchived ? (
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Archive vocabulary"
                    onClick={onArchive}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        <Pronunciation
          entry={entry}
          sense={primary || null}
          accent={accent}
          onMedia={onMedia}
        />
        <div className="vocabulary-entry-practice">
          {canPractise && primary ? (
            dictionaryPreview ? (
              <button
                type="button"
                className="btn primary"
                disabled={saving || savingPractice}
                onClick={() => onPractiseDictionaryMeaning()}
              >
                {savingPractice ? 'Saving…' : 'Practise this word'}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : (
              <Link
                className="btn primary"
                to={practiceUrl(entry.id, primary.id, context, origin)}
              >
                Practise this word
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )
          ) : null}
          {canPractise && primary && practiceModes.length ? (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="btn line vocabulary-practice-modes"
                  disabled={saving || savingPractice}
                >
                  Choose a mode
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content
                  className="dropdown-content"
                  align="start"
                  sideOffset={6}
                  collisionPadding={12}
                >
                  <DropdownMenu.Label className="dropdown-label">
                    Practise this meaning
                  </DropdownMenu.Label>
                  {practiceModes.map((mode) => (
                    <DropdownMenu.Item
                      key={mode}
                      className="dropdown-item"
                      onSelect={() => {
                        if (dictionaryPreview) onPractiseDictionaryMeaning(mode);
                        else {
                          navigate(practiceUrl(entry.id, primary.id, context, origin, mode), {
                            state: vocabularyForwardState(location),
                          });
                        }
                      }}
                    >
                      {modeLabel(mode)}
                      {mode === suggestedMode ? (
                        <span className="dropdown-hint">Suggested</span>
                      ) : null}
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          ) : null}
          {primary && isVocabularyAntonymReference(entry.id, primary) ? (
            <p className="vocabulary-muted">Choose a specific meaning below to practise this word.</p>
          ) : null}
          {primary && isVocabularySpellingReference(entry.id, primary) ? (
            <p className="vocabulary-muted">
              Spelling reference · Choose a valid meaning below to practise this word.
            </p>
          ) : null}
          {primary && isVocabularyMeaningGroup(entry.id, primary) ? (
            <p className="vocabulary-muted">
              Meaning group · Choose a specific meaning below to practise this word.
            </p>
          ) : null}
          {primary && isVocabularyUsageReference(entry.id, primary) ? (
            <p className="vocabulary-muted">
              Usage reference · This note lists phrases. Choose a specific meaning below to
              practise.
            </p>
          ) : null}
          {isArchived ? (
            <>
              <span className="pill">Archived · Excluded from practice</span>
              {saved ? (
                <button
                  type="button"
                  className="btn primary"
                  disabled={saving || savingPractice}
                  onClick={onRestore}
                >
                  Restore to My words
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      {bookId && unitId && !validGroup && status === 'ready' ? (
        <p className="vocabulary-muted">
          The requested group does not contain this word. Showing its common meaning.
        </p>
      ) : null}
      {saveError ? (
        <p className="vocabulary-error" role="alert">
          {saveError}
        </p>
      ) : null}
    </>
  );
}
