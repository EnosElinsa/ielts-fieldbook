import type { KeyboardEvent } from 'react';
import type { VocabularyPracticeMode, VocabularyPreferences } from '../../domain/vocabulary/preferences';

export function practiceKeyboard(event: KeyboardEvent<HTMLElement>, actions: {
  index: number; count: number; pageStart: number; autoAdvance: boolean;
  layout?: VocabularyPreferences['layout'];
  feedback?: VocabularyPreferences['feedback'];
  mode?: VocabularyPracticeMode;
  revealed?: boolean;
  hasResponse?: boolean;
  move: (index: number) => void; finalize: (index: number) => void;
  play: () => void; pause: () => void;
  submit?: () => void;
}) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey) return;
  const target = event.target as HTMLElement;
  if (target.closest('[role="dialog"], [role="listbox"], [role="menu"], [role="combobox"], .select-field, .filter-menu') ||
      document.querySelector('[role="dialog"], .filter-menu.is-open, [role="menu"][data-state="open"]')) return;
  const input = target instanceof HTMLInputElement && target.type === 'text';
  const editing = input || target instanceof HTMLTextAreaElement || target.isContentEditable;
  const modifier = event.ctrlKey || event.metaKey;
  const perform = (action: () => void) => { event.preventDefault(); event.stopPropagation(); action(); };
  if (event.key === 'Escape') return perform(actions.pause);
  if (modifier) {
    if (event.key === 'Enter') perform(actions.play);
    return;
  }
  const focusImmediate = actions.layout === 'cards' && actions.feedback === 'immediate' && actions.mode !== 'audio';
  const allowRevealedEnter = focusImmediate && Boolean(actions.revealed) && event.key === 'Enter' && !event.shiftKey;
  if (target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && !input && !allowRevealedEnter)) return;
  if (editing && !input) return;
  const interactive = Boolean(target.closest('a, summary, button, select, input, [role="button"], [role="link"]'));
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    perform(() => actions.move(Math.max(0, Math.min(actions.count - 1, actions.index + (event.key === 'ArrowDown' ? 1 : -1)))));
  } else if (focusImmediate && event.key === 'Enter' && !event.shiftKey && (input || (actions.revealed && (!interactive || target instanceof HTMLInputElement)))) {
    if (actions.revealed) {
      perform(() => {
        if (actions.index < actions.count - 1) actions.move(actions.index + 1);
        else actions.submit?.();
      });
    } else if (input) {
      perform(() => {
        if (actions.hasResponse) actions.finalize(actions.index);
      });
    }
  } else if (event.key === 'Enter' && !event.shiftKey && input) {
    perform(() => { actions.finalize(actions.index); if (actions.autoAdvance && actions.index < actions.count - 1) actions.move(actions.index + 1); });
  } else if (!editing && (event.key.toLowerCase() === 'r' || (event.key === ' ' && !interactive))) {
    perform(actions.play);
  } else if (!editing && /^[1-9]$/.test(event.key)) {
    const index = actions.pageStart + Number(event.key) - 1;
    if (index < actions.count) perform(() => actions.move(index));
  } else if (!editing && event.key === 'Enter' && !interactive) {
    perform(() => actions.move(actions.index));
  }
}
