import { useEffect, useRef, useState } from 'react';
import type { StudyState } from '../../domain/state';
import { buildUnitPracticeQueue } from '../../domain/vocabulary/selection';
import { vocabularyGroupProgress } from '../../domain/vocabulary/progress';
import { VOCABULARY_CATALOG } from '../../domain/vocabulary/catalog';
import type { VocabularyMode } from '../../domain/vocabulary/types';
import '../../styles/vocabulary-workbench.css';

type VocabularyGroupPickerProps = {
  state: Partial<StudyState>;
  bookId: string;
  currentUnitId?: string;
  onSelect: (unitId: string) => void;
  onClose: () => void;
};

export function VocabularyGroupPicker({ state, bookId, currentUnitId, onSelect, onClose }: VocabularyGroupPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const composingRef = useRef(false);
  const suppressCancelRef = useRef(false);
  const suppressTimerRef = useRef<number | undefined>(undefined);
  const pointerDownInsideRef = useRef(false);
  const [search, setSearch] = useState('');
  const [chapterId, setChapterId] = useState(() => VOCABULARY_CATALOG.units.find(unit => unit.bookId === bookId && unit.id === currentUnitId)?.parentId || '');
  const book = VOCABULARY_CATALOG.books.find(book => book.id === bookId);
  const units = VOCABULARY_CATALOG.units.filter(unit => unit.bookId === bookId).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const chapters = units.filter(unit => unit.kind === 'chapter' || units.some(child => child.parentId === unit.id));
  const groups = units.filter(unit => unit.kind !== 'chapter' && !units.some(child => child.parentId === unit.id));
  const within = (group: (typeof units)[number], id: string) => {
    let current: (typeof units)[number] | undefined = group;
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      if (current.id === id) return true;
      seen.add(current.id);
      const parentId: string | null = current.parentId;
      current = parentId ? units.find(unit => unit.id === parentId) : undefined;
    }
    return false;
  };
  const path = (group: (typeof units)[number]) => {
    const titles = [group.title];
    let parent = group.parentId;
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      const unit = units.find(unit => unit.id === parent);
      if (!unit) break;
      titles.unshift(unit.title);
      parent = unit.parentId;
    }
    return [book?.title, ...titles].filter(Boolean).join(' / ');
  };
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.showModal?.();
    requestAnimationFrame(() => dialog.current?.querySelector('[aria-current=true]')?.scrollIntoView?.({ block: 'nearest' }));
    return () => {
      if (suppressTimerRef.current !== undefined) window.clearTimeout(suppressTimerRef.current);
      previous?.focus?.();
    };
  }, []);
  const shown = groups.filter(group => (search.trim() || !chapterId || chapterId === '*' || within(group, chapterId)) && path(group).toLowerCase().includes(search.toLowerCase().trim()));
  const modes: VocabularyMode[] = ['dictation', 'cloze', 'synonym', 'distinction'];
  const isOutsideDialog = (clientX: number, clientY: number) => {
    const el = dialog.current;
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return true;
    return clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom;
  };
  return (
    <dialog
      className="vocabulary-group-picker"
      ref={dialog}
      aria-labelledby="group-picker-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCompositionStart={() => { composingRef.current = true; }}
      onCompositionEnd={() => {
        composingRef.current = false;
        requestAnimationFrame(() => { suppressCancelRef.current = false; });
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') {
          suppressCancelRef.current = false;
          return;
        }
        const native = event.nativeEvent as KeyboardEvent & { keyCode?: number };
        if (composingRef.current || native.isComposing || event.keyCode === 229 || native.keyCode === 229) {
          suppressCancelRef.current = true;
          if (suppressTimerRef.current !== undefined) window.clearTimeout(suppressTimerRef.current);
          suppressTimerRef.current = window.setTimeout(() => { suppressCancelRef.current = false; }, 0);
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        event.preventDefault();
        onClose();
      }}
      onCancel={event => {
        event.preventDefault();
        const native = event.nativeEvent as Event & { isComposing?: boolean };
        const suppressed = suppressCancelRef.current;
        suppressCancelRef.current = false;
        if (composingRef.current || suppressed || native.isComposing) return;
        onClose();
      }}
      onClose={() => onClose()}
      onPointerDown={event => {
        const el = dialog.current;
        pointerDownInsideRef.current = Boolean(el && (event.target !== el || !isOutsideDialog(event.clientX, event.clientY)));
      }}
      onClick={event => {
        const el = dialog.current;
        const startedInside = pointerDownInsideRef.current;
        pointerDownInsideRef.current = false;
        if (!el || !el.open || event.target !== el || startedInside) return;
        if (isOutsideDialog(event.clientX, event.clientY)) onClose();
      }}
    >
      <header>
        <div>
          <h2 id="group-picker-title">Choose a group</h2>
          <p>{book?.title}</p>
        </div>
        <button className="btn line" type="button" onClick={onClose}>Close</button>
      </header>
      <label className="vocabulary-picker-search">Search chapters and groups<input autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Search groups" /></label>
      <div className={`vocabulary-picker-columns${chapterId || search.trim() ? ' has-chapter' : ''}`}>
        <nav aria-label="Wordbook chapters">
          <button className="btn line" type="button" aria-pressed={!chapterId || chapterId === '*'} onClick={() => setChapterId('*')}>All chapters</button>
          {chapters.map(chapter => <button className="btn line" type="button" key={chapter.id} aria-pressed={chapterId === chapter.id} onClick={() => setChapterId(chapter.id)}>{chapter.title}</button>)}
        </nav>
        <section aria-label="Study groups">
          <button className="btn text vocabulary-picker-back" type="button" onClick={() => setChapterId('')}>Back to chapters</button>
          {shown.map(group => {
            const ids = [...new Set([...VOCABULARY_CATALOG.memberships.filter(item => item.bookId === bookId && item.unitId === group.id).map(item => item.entryId), ...(group.entryIds || [])])];
            const active = ids.filter(id => !(state.vocabulary || []).find(entry => entry.id === id)?.tags?.includes('archived'));
            const status = vocabularyGroupProgress(state, { ...group, studyEntryIds: active });
            return (
              <button type="button" className="vocabulary-picker-group" key={group.id} aria-current={currentUnitId === group.id ? 'true' : undefined} disabled={!active.length} onClick={() => { onSelect(group.id); onClose(); }}>
                <strong>{group.title}{currentUnitId === group.id ? ' · Current group' : ''}</strong>
                <small>{path(group)}</small>
                <span>{status} · {active.length}{group.totalSourceWords ? `/${group.totalSourceWords}` : ''} words available</span>
                <small>{modes.map(mode => `${mode}: ${buildUnitPracticeQueue(state, bookId, group.id, mode).eligibleWords}/${active.length}`).join(' · ')}</small>
              </button>
            );
          })}
          {!shown.length ? <p>No groups match your search.</p> : null}
        </section>
      </div>
    </dialog>
  );
}
