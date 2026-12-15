import { ExamBackLink, ExamStudyLink } from './ExamNavigation';
import { SelectField } from '../../components/SelectField';
import { SaveFailure } from '../../components/SaveFailure';
import { ReadingPassage, readingQuestionPrompt, HeadingList, HeadingReference, QuestionReference } from './ReadingPassage';
import { useWorkspacePageState } from '../../lib/workspacePageState';
import { Fragment, createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type KeyboardEvent } from 'react';
import { InlineLoadingState, PageLoadingState, StateMessage } from '../../components/AsyncState';
import { useParams, useSearchParams } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Pause, Play, Compass, Send, Columns2, Rows3, NotebookPen, Map as MapIcon, MoreHorizontal, FilePlus2, Headphones, Keyboard, Trash2, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateTime, plural } from '../../lib/format';
import type { ExamAsset, ExamAttempt, ExamQuestion, ExamSkill } from '../../domain/exam/types';
import { exceedsWordLimit, permitsAnswerNumber } from '../../domain/exam/scoring';
import { isQuestionAnswered, questionAnsweredSlots, questionEndNumber, questionLabel, questionNumberLabel, questionSlotCount, selectedExamChoices } from '../../domain/exam/questionSlots';
import { examVocabularySeed } from './vocabularyCapture';
import { useConfirmationDialog } from '../../components/useConfirmationDialog';
import * as remoteModule from '../../storage/remote';
import { accountId } from '../../storage/remote';
import { ExamSessionHistory } from './ExamSessionHistory';
import { InlineQuestionNotes, QuestionNotes } from './QuestionNotes';
import { recoveredExamSessions } from './sessionRecovery';
import * as FieldbookModule from '../../context/FieldbookContext';
import { MethodGuide } from './MethodGuide';
import { EMPTY_EXAM_CATALOG, examClock, genericSectionTitle, QUESTION_TYPE_NAMES, useExamAsset, useExamCatalog } from './useExamCatalog';
import { mockTimeLimitSeconds, useExamAttempt } from './useExamAttempt';
import { ExamMockAudio } from './ExamMockAudio';
import { ModalFrame } from '../../components/ModalFrame';
import { SourceAnnotations, AnnotatedText, type SourceSelection } from './SourceAnnotations';
import { examGapMatches, examGapNumber, questionPresentation, questionNumberPrefixLength } from './questionPresentation';
import { restoredStimulusImages, stimulusDocument } from './stimulusDocument';
import { stimulusChoiceBank } from './stimulusChoiceBank';
import '../../styles/exam.css';
import '../../styles/listening-practice.css';

type PracticePanel = 'source' | 'questions' | 'answers';
const compactToolsQuery = '(max-width: 560px)';
const singlePanelQuery = '(max-width: 900px)';

let sharedHtmlParser: DOMParser | null = null;
const htmlHasTextCache = new Map<string, boolean>();
const MAX_HTML_CACHE = 256;

function parseHtmlDocument(html: string): Document {
  if (!sharedHtmlParser) sharedHtmlParser = new DOMParser();
  return sharedHtmlParser.parseFromString(html, 'text/html');
}

function hasHtmlTextContent(html: string): boolean {
  if (!html) return false;
  const cached = htmlHasTextCache.get(html);
  if (cached !== undefined) return cached;
  const result = Boolean(parseHtmlDocument(html).body.textContent?.trim());
  if (htmlHasTextCache.size >= MAX_HTML_CACHE) {
    const oldest = htmlHasTextCache.keys().next().value;
    if (oldest !== undefined) htmlHasTextCache.delete(oldest);
  }
  htmlHasTextCache.set(html, result);
  return result;
}

const htmlGapCountsCache = new Map<string, Map<number, number>>();

function getHtmlGapCounts(html: string): Map<number, number> {
  if (!html) return new Map();
  const cached = htmlGapCountsCache.get(html);
  if (cached) return cached;
  const counts = new Map<number, number>();
  const parsed = parseHtmlDocument(html);
  const walker = parsed.createTreeWalker(parsed.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    for (const match of examGapMatches(walker.currentNode.textContent || '')) {
      const number = examGapNumber(match);
      counts.set(number, (counts.get(number) || 0) + 1);
    }
  }
  if (htmlGapCountsCache.size >= MAX_HTML_CACHE) {
    const oldest = htmlGapCountsCache.keys().next().value;
    if (oldest !== undefined) htmlGapCountsCache.delete(oldest);
  }
  htmlGapCountsCache.set(html, counts);
  return counts;
}

function sameStringArray(left?: string[], right?: string[]): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function useCoreFieldbook() {
  let hook: typeof FieldbookModule.useFieldbookCore | undefined;
  try {
    hook = 'useFieldbookCore' in FieldbookModule ? FieldbookModule.useFieldbookCore : undefined;
  } catch {
    hook = undefined;
  }
  return (hook ?? FieldbookModule.useFieldbook)();
}

function cloneProfileScope<T extends Record<string, any>>(state: T): T {
  let remoteClone: typeof remoteModule.cloneCollections | undefined;
  try {
    remoteClone = 'cloneCollections' in remoteModule ? remoteModule.cloneCollections : undefined;
  } catch {
    remoteClone = undefined;
  }
  if (remoteClone) return remoteClone(state, ['settings']);
  const next = Object.defineProperties(
    Object.create(Object.getPrototypeOf(state)),
    Object.getOwnPropertyDescriptors(state),
  ) as T;
  if (Object.prototype.hasOwnProperty.call(state, 'settings')) {
    Object.defineProperty(next, 'settings', {
      value: structuredClone(state.settings),
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  return next;
}

const GapRendererContext = createContext<((number: number) => ReactNode) | undefined>(undefined);

function InlineGapSlot({ number, fallback }: { number: number; fallback: string }) {
  const renderGap = useContext(GapRendererContext);
  const rendered = renderGap?.(number);
  return (
    <span className="exam-inline-gap" data-exam-gap={number} tabIndex={renderGap ? undefined : -1}>
      {renderGap && <wbr />}
      {rendered || fallback}
      {renderGap && <wbr />}
    </span>
  );
}

function ExamTimer({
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
      <strong role="timer">{mode === 'mock' ? timeLimit ? examClock(timeLimit - (hasAttempt ? elapsed : 0)) : '—' : examClock(elapsed)}</strong>
    </div>
  );
}

function ExamMockAudioTrack({
  subscribeClock,
  getClockSeconds,
  assets,
  startPosition,
  completed,
  onPosition,
}: {
  subscribeClock: (listener: () => void) => () => void;
  getClockSeconds: () => number;
  assets: ExamAsset[];
  startPosition: number;
  completed: boolean;
  onPosition: (position: number) => void;
}) {
  const elapsed = useSyncExternalStore(subscribeClock, getClockSeconds, getClockSeconds);
  return (
    <ExamMockAudio
      assets={assets}
      elapsedSeconds={elapsed}
      startPosition={startPosition}
      completed={completed}
      onPosition={onPosition}
    />
  );
}

/** Map labelling and diagram questions need their picture next to the answers. */
export function hasVisualStimulus(question: Pick<ExamQuestion, 'type' | 'stimulusHtml'>) {
  return question.type === 'map' || /<img\b/i.test(question.stimulusHtml || '');
}
const visualName = (question: Pick<ExamQuestion, 'type'>) => question.type === 'map' ? 'map' : 'diagram';
export function examWordLimitLabel(question: Pick<ExamQuestion, 'maxWords' | 'instructions'>) {
  if (!question.maxWords) return '';
  return `Maximum ${question.maxWords} ${question.maxWords === 1 ? 'word' : 'words'}${permitsAnswerNumber(question) ? ' and/or a number' : ''}`;
}
const WHITESPACE_ONLY = /^[\s\u00a0]*$/;
const isBlankNode = (node: Node | null) => !!node && (node.nodeType === Node.TEXT_NODE ? WHITESPACE_ONLY.test(node.textContent || '') : node instanceof Element && ['span', 'strong', 'b', 'em', 'i', 'u'].includes(node.tagName.toLowerCase()) && WHITESPACE_ONLY.test(node.textContent || '') && !node.querySelector('img,br'));
const isImageNode = (node: Node | null) => node instanceof Element && (node.tagName.toLowerCase() === 'img' || (['span', 'p', 'div'].includes(node.tagName.toLowerCase()) && node.childNodes.length === 1 && node.firstChild instanceof Element && node.firstChild.tagName.toLowerCase() === 'img'));
const nearestContent = (start: Node, step: 'previousSibling' | 'nextSibling') => { let sibling = start[step]; while (isBlankNode(sibling)) sibling = sibling![step]; return sibling; };
/** Spacer text (mostly &nbsp;) beside an image only pushes the picture around. Nothing is removed from the DOM, so source block IDs keep their indices. */
function isImageSpacer(node: Node): boolean {
  return isBlankNode(node) && (isImageNode(nearestContent(node, 'previousSibling')) || isImageNode(nearestContent(node, 'nextSibling')));
}
/** A wrong-answer retry lists only the parts that had mistakes (all parts when the old attempt has no question snapshot). */
export function sectionsWithMistakes(attempt: Pick<ExamAttempt, 'sectionIds' | 'results' | 'questionSnapshot'>): string[] {
  const wrong = new Set(Object.entries(attempt.results || {}).filter(([, correct]) => !correct).map(([id]) => id));
  const rows = attempt.questionSnapshot;
  if (!rows) return attempt.sectionIds;
  const matched = attempt.sectionIds.filter(id => rows.some(question => question.sectionId === id && wrong.has(question.id)));
  return matched.length ? matched : attempt.sectionIds;
}
function repeatsPreviousImage(node: Element): boolean {
  const source = node.getAttribute('src') || '';
  const previous = nearestContent(node, 'previousSibling');
  return !!source && previous instanceof Element && previous.tagName.toLowerCase() === 'img' && previous.getAttribute('src') === source;
}

/** Catalog load state, so an image that has not arrived yet explains itself and can be retried. */
export type ExamCatalogStatus = { loading: boolean; error: string; onRetry: () => void };
function MissingSourceImage({ status, inline }: { status?: ExamCatalogStatus; inline?: boolean }) {
  if (status?.error) return <StateMessage inline={inline} kind="error" message={`The source image could not load. ${status.error}`} onRetry={status.onRetry} retryLabel="Retry source" />;
  if (status?.loading) return <InlineLoadingState message="Loading source image…" onRetry={status.onRetry} retryLabel="Retry source" />;
  return <span className="exam-missing-image">Source image unavailable.{status && <button type="button" className="btn line" onClick={status.onRetry}>Retry source</button>}</span>;
}
export function ExamImage({ asset, label, inline = false, status, expected = false }: { asset?: ExamAsset; label: string; inline?: boolean; status?: ExamCatalogStatus; expected?: boolean }) {
  const { url, error, reload } = useExamAsset(asset);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const retry = () => { setFailedImage(null); reload(); };
  const imageError = error || (failedImage === `${asset?.id}:${url}` ? 'The source image could not load. Check your connection and retry.' : '');
  const image = <img src={url} alt={label} onError={() => setFailedImage(`${asset?.id}:${url}`)} />;
  if (inline) return imageError ? <StateMessage inline kind="error" message={imageError} onRetry={retry} retryLabel="Retry image" /> : url ? <span className="exam-figure exam-inline-figure">{image}</span> : asset ? <InlineLoadingState message="Loading source image…" onRetry={retry} retryLabel="Retry image" /> : expected && status ? <MissingSourceImage status={status} inline /> : null;
  return imageError ? <StateMessage kind="error" message={imageError} onRetry={retry} retryLabel="Retry image" /> : url ? <figure className="exam-figure">{image}</figure> : asset ? <InlineLoadingState message="Loading source image…" onRetry={retry} retryLabel="Retry image" /> : expected && status ? <MissingSourceImage status={status} /> : null;
}
// Source HTML is converted into React nodes through a restricted tag/attribute list.
export function examStimulusBlockIds(html: string, blockPrefix: string): string[] {
  const parsed = stimulusDocument(html);
  const blocks: string[] = [];
  const visit = (node: Node, key: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || ''; let offset = 0;
      for (const match of examGapMatches(text)) {
        // Bracket blanks used to be one annotated text node. Keep its old ID
        // eligible so a saved note remains in the list if its text is now an input.
        if (match[2]) blocks.push(`${blockPrefix}:${key}:0`);
        if (match.index! > offset) blocks.push(`${blockPrefix}:${key}:${offset}`);
        offset = match.index! + match[0].length;
      }
      if (offset < text.length) blocks.push(`${blockPrefix}:${key}:${offset}`);
    } else if (node instanceof Element && !['img', 'script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'].includes(node.tagName.toLowerCase())) {
      Array.from(node.childNodes).forEach((child, index) => visit(child, `${key}-${index}`));
    }
  };
  Array.from(parsed.body.childNodes).forEach((node, index) => visit(node, String(index)));
  return [...new Set(blocks)];
}
export function ExamStimulus({ html, assets = [], renderGap, blockPrefix = 'stimulus', version = '', status }: { html: string; assets?: ExamAsset[]; renderGap?: (number: number) => ReactNode; blockPrefix?: string; version?: string; status?: ExamCatalogStatus }) {
  const retryRef = useRef(status?.onRetry); retryRef.current = status?.onRetry;
  const hasStatus = Boolean(status); const statusLoading = Boolean(status?.loading); const statusError = status?.error || '';
  const hasGapRenderer = Boolean(renderGap);
  const nodes = useMemo(() => {
    const document = stimulusDocument(html);
    const noteParagraph = (node: Element) => node.tagName.toLowerCase() === 'p' && !node.closest('td,th') && /(?:^|[\n\r])\s*[·•●]/.test((node.innerHTML || '').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]+>/g, ''));
    const hasNotes = Array.from(document.body.children).some(noteParagraph);
    const allowed = new Set(['p', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'ul', 'ol', 'li', 'h3', 'h4', 'h5', 'blockquote', 'sup', 'sub']);
    const convert = (node: Node, key: string, hiddenPrefixLength = 0): ReactNode => {
      if (node.nodeType === Node.TEXT_NODE) {
        // Returning null keeps every sibling's child index (and so its saved block ID).
        if (isImageSpacer(node)) return null;
        const text = node.textContent || ''; const result: ReactNode[] = []; let offset = 0;
        for (const match of examGapMatches(text)) {
          if (match.index! > offset) result.push(<AnnotatedText key={`${key}:${offset}`} blockId={`${blockPrefix}:${key}:${offset}`} text={text.slice(offset, match.index)} version={version} hiddenPrefixLength={Math.max(0,hiddenPrefixLength-offset)} />);
          const gapNum = examGapNumber(match);
          const fallback = match[2] ? match[0] : `[${gapNum}]`;
          result.push(
            hasGapRenderer
              ? <InlineGapSlot key={`${key}:gap:${match.index}`} number={gapNum} fallback={fallback} />
              : <span key={`${key}:gap:${match.index}`} className="exam-inline-gap" data-exam-gap={gapNum} tabIndex={-1}>{fallback}</span>,
          );
          offset = match.index! + match[0].length;
        }
        if (offset < text.length) result.push(<AnnotatedText key={`${key}:${offset}`} blockId={`${blockPrefix}:${key}:${offset}`} text={text.slice(offset)} version={version} hiddenPrefixLength={Math.max(0,hiddenPrefixLength-offset)} />);
        return result;
      }
      if (!(node instanceof Element)) return null;
      const tag = node.tagName.toLowerCase();
      if (tag !== 'img' && isImageSpacer(node)) return null;
      const tableLine = tag === 'p' && ['td', 'th'].includes(node.parentElement?.tagName.toLowerCase() || '');
      if (['p', 'div'].includes(tag) && !node.textContent?.trim() && !node.querySelector('img')) return tableLine ? <span key={key} className="exam-table-break" aria-hidden="true"> </span> : null;
      if (tag === 'img') {
        if (repeatsPreviousImage(node)) return null;
        const source = node.getAttribute('src') || '';
        const asset = source.startsWith('exam-asset:') ? assets.find(row => row.id === source.slice('exam-asset:'.length) && row.kind === 'image') : undefined;
        return asset
          ? <ExamImage inline key={key} asset={asset} label={node.getAttribute('alt') || 'Source diagram'} />
          : <MissingSourceImage key={key} inline status={hasStatus ? { loading: statusLoading, error: statusError, onRetry: () => retryRef.current?.() } : undefined} />;
      }
      if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'].includes(tag)) return null;
      if (tag === 'table') {
        const bank = stimulusChoiceBank(node, key);
        if (bank) return <ul key={key} className="exam-choice-bank" aria-label="Answer choices">{bank.map(choice => <li key={choice.code.key}><span className="exam-choice-bank-code"><AnnotatedText blockId={`${blockPrefix}:${choice.code.key}:0`} text={choice.code.text} version={version} trimWhitespace /></span>{' '}<span>{choice.description.map((fragment, index) => <Fragment key={fragment.key}><AnnotatedText blockId={`${blockPrefix}:${fragment.key}:0`} text={fragment.text} version={version} trimWhitespace />{index < choice.description.length - 1 && (/\s$/.test(fragment.text) || /^\s/.test(choice.description[index + 1].text)) ? ' ' : null}</Fragment>)}</span></li>)}</ul>;
      }
      if (noteParagraph(node)) {
        // Wrap printed note lines while keeping their original child-index keys:
        // saved annotations still point to exactly the same source text blocks.
        const lines: { nodes: {node:Node;key:string}[]; text: string }[] = [{nodes: [], text: ''}];
        Array.from(node.childNodes).forEach((child, index) => {
          if (child instanceof Element && child.tagName.toLowerCase() === 'br') lines.push({nodes: [], text: ''});
          else { const line = lines[lines.length - 1]; line.nodes.push({node:child,key:`${key}-${index}`}); line.text += child.textContent || ''; }
        });
        const regions:ReactNode[]=[];
        let items:{key:number;content:ReactNode[];nested:ReactNode[]}[]=[];
        const flush=()=>{if(items.length)regions.push(<ul key={`list-${items[0].key}`} className="exam-note-list">{items.map(item=><li key={item.key} className="exam-note-item">{item.content}{item.nested.length>0&&<ul className="exam-note-sublist">{item.nested}</ul>}</li>)}</ul>);items=[];};
        lines.forEach((line,index)=>{
          if(!line.text.trim())return;
          const marker=/^\s*([·•●]|-(?=\s|\p{L}))\s*/u.exec(line.text);
          // Hide only the printed marker. Its original characters remain in the
          // source block DOM/registry, preserving saved annotation range offsets.
          let prefix=marker?.[0].length||0;
          const content=line.nodes.map(child=>{const hidden=prefix;prefix=Math.max(0,prefix-(child.node.textContent?.length||0));return convert(child.node,child.key,hidden);});
          if(marker?.[1]==='-'&&items.length)items[items.length-1].nested.push(<li key={index}>{content}</li>);
          else if(marker)items.push({key:index,content,nested:[]});
          else {flush();regions.push(<span key={`title-${index}`} className="exam-note-section-title">{content}</span>);}
        });
        flush();
        return <div key={key} className="exam-note-lines">{regions}</div>;
      }
      let prefix=hiddenPrefixLength;
      const children = Array.from(node.childNodes).map((child, index) => {const hidden=prefix;prefix=Math.max(0,prefix-(child.textContent?.length||0));return convert(child, `${key}-${index}`,hidden);});
      if (!allowed.has(tag)) return children;
      const props: Record<string, unknown> = {}; if (tag === 'td' || tag === 'th') { const span = Number(node.getAttribute('colspan')); if (span > 0 && span < 20) props.colSpan = span; const row = Number(node.getAttribute('rowspan')); if (row > 0 && row < 20) props.rowSpan = row; }
      if (tag === 'span' && node.textContent?.trim() === 'NB' && node.parentElement?.tagName === 'P') props.className = 'exam-instruction-label';
      if (hasNotes && node.parentElement === document.body && tag === 'div' && !node.querySelector('p,div,table,img,br') && node.textContent!.trim().length < 100) props.className = 'exam-note-title';
      if (tag === 'table') {
        const columns = Math.max(1, ...Array.from(node.querySelectorAll('tr')).map(row => Array.from(row.children).reduce((count, cell) => count + Math.max(1, Math.min(20, Number(cell.getAttribute('colspan')) || 1)), 0)));
        props.style = { '--exam-table-columns': columns };
      }
      if (tableLine) { props.className = 'exam-table-line'; children.push(' '); }
      return <SourceTag key={key} tag={tag} props={props}>{children}</SourceTag>;
    };
    return Array.from(document.body.childNodes).map((node, index) => convert(node, String(index)));
  }, [html, assets, hasGapRenderer, blockPrefix, version, hasStatus, statusLoading, statusError]);
  return (
    <GapRendererContext.Provider value={renderGap}>
      <div className="exam-stimulus">{nodes}</div>
    </GapRendererContext.Provider>
  );
}
function SourceTag({ tag, props, children }: { tag: string; props: Record<string, unknown>; children: ReactNode }) { if (tag === 'br') return <br />; if (tag === 'table') return <ExamTable props={props}>{children}</ExamTable>; const Tag = tag as 'div'; return <Tag {...props}>{children}</Tag>; }
function ExamTable({ props, children }: { props: Record<string, unknown>; children: ReactNode }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const region = scroll.current;
    if (!region) return;
    const measure = () => setOverflow(region.scrollWidth > region.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(region);
    if (region.firstElementChild) observer.observe(region.firstElementChild);
    return () => observer.disconnect();
  }, [children]);
  return <div className="exam-table-frame">
    {overflow && <p className="exam-table-hint">Scroll horizontally to see all columns.</p>}
    <div ref={scroll} className="exam-table-scroll" role={overflow ? 'region' : undefined} aria-label={overflow ? 'Question table' : undefined} tabIndex={overflow ? 0 : undefined}><table {...props}>{children}</table></div>
  </div>;
}
function ExamOptionText({ option }: { option: string }) {
  const parts = option.match(/^([A-Z])([.)]\s*|\s+)(\S[\s\S]*)$/);
  return parts ? <span className="exam-option-copy"><span className="exam-option-code">{parts[1]}{parts[2].trim()}</span>{' '}<span className="exam-option-description">{parts[3]}</span></span> : <span>{option}</span>;
}
function ExamChoiceInstructions({ question, questions }: { question: ExamQuestion; questions: ExamQuestion[] }) {
  const text = (question.instructions || '').replace(/\s+/g, ' ').trim();
  const parts = text.match(/^(Questions?\s+\d+(?:\s*[-–—]\s*\d+)?)\s+(.+)$/i);
  const start = questions[0].number; const end = questionEndNumber(questions.at(-1)!);
  const title = start === end ? `Question ${start}` : `Questions ${start}–${end}`;
  const sourceHasText = hasHtmlTextContent(question.stimulusHtml || '');
  const fallback = question.type === 'true-false' ? 'TRUE: agrees with the passage. FALSE: contradicts the passage. NOT GIVEN: there is not enough information.' : question.type === 'yes-no' ? "YES: agrees with the writer. NO: contradicts the writer. NOT GIVEN: the writer’s view is not stated." : '';
  return <div className="exam-choice-instructions"><strong>{title}</strong>{['true-false','yes-no'].includes(question.type) && sourceHasText ? <ExamStimulus html={question.stimulusHtml!} blockPrefix={`stimulus:${question.groupId || question.id}`} version={question.provenance.contentHash || question.provenance.sourceVersion} /> : <p>{parts?.[2] || text || fallback}</p>}</div>;
}
export function ExamAnswerInput({ question, value, onChange, disabled, describedBy, compactOptions = false }: { question: ExamQuestion; value: string | string[]; onChange: (value: string | string[]) => void; disabled: boolean; describedBy?: string; compactOptions?: boolean }) {
  const options = question.type === 'true-false' ? ['TRUE', 'FALSE', 'NOT GIVEN'] : question.type === 'yes-no' ? ['YES', 'NO', 'NOT GIVEN'] : question.options || [];
  if (question.type === 'multiple') {
    const selected = selectedExamChoices(value).filter(choice => options.includes(choice));
    const limit = question.points || options.length;
    const selectionId = `exam-selection-${question.id}`;
    return <fieldset className="exam-multiple" aria-describedby={selectionId}>
      <legend>{question.points ? `Choose ${limit} ${limit === 1 ? 'option' : 'options'}` : 'Choose the required options'}</legend>
      <p id={selectionId} className={`exam-choice-count${selected.length === limit ? ' is-complete' : ''}`} role="status" aria-label={`Selection for ${questionLabel(question).toLowerCase()}`}>{question.points ? `${selected.length} / ${limit} selected` : `${selected.length} selected`}{selected.length === limit ? ' · Deselect an option to change your choices.' : ''}</p>
      <div className="exam-options">{options.map(option => <label key={option}><input type="checkbox" disabled={disabled || selected.length >= limit && !selected.includes(option)} aria-describedby={selectionId} checked={selected.includes(option)} onChange={event => onChange(event.target.checked ? [...selected, option] : selected.filter(item => item !== option))} /><ExamOptionText option={option} /></label>)}</div>
    </fieldset>;
  }
  if (question.type === 'single' || question.type === 'true-false' || question.type === 'yes-no') return <div className="exam-options">{options.map(option => <label key={option}><input type="radio" name={question.id} disabled={disabled} checked={value === option} onChange={() => onChange(option)} /><ExamOptionText option={option} /></label>)}</div>;
  if (options.length) return <SelectField aria-label={`Answer ${question.number}`} title={typeof value === 'string' && value ? value : question.type === 'heading' ? 'Choose a heading' : undefined} value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.target.value)} disabled={disabled}><option value="">{question.type === 'heading' || compactOptions ? '—' : 'Choose an answer'}</option>{options.map(option => {
    const code = (compactOptions || question.type === 'heading') && option.match(/^([A-Z]|[ivxlcdm]+)(?=$|[.)\s])/i)?.[1];
    return <option key={option} value={option}>{code ? <span className="exam-heading-choice"><span>{code}</span><span className="exam-heading-choice-title">{option.slice(code.length)}</span></span> : option}</option>;
  })}</SelectField>;
  const exceeded = exceedsWordLimit(question, value);
  return <input className="exam-gap" aria-label={`Answer ${question.number}`} aria-describedby={describedBy} aria-invalid={exceeded || undefined} value={typeof value === 'string' ? value : ''} onChange={event => onChange(event.target.value)} disabled={disabled} autoComplete="off" spellCheck={false} placeholder="Your answer" />;
}
const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;

function SourceAudio({ asset, mock, started, paused, startPosition, onPosition }: { asset: ExamAsset; mock: boolean; started: boolean; paused: boolean; startPosition: number; onPosition: (value: number) => void }) {
  const { url, error, reload } = useExamAsset(asset); const [mediaError, setMediaError] = useState(false); const audio = useRef<HTMLAudioElement>(null); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(1); const position = useRef(startPosition);
  useEffect(() => setMediaError(false), [url]);
  const wasPlaying = useRef(false); const resumeAfterPause = useRef(false);
  useEffect(() => { if (!audio.current || !url) return; audio.current.currentTime = position.current; audio.current.playbackRate = mock ? 1 : speed; if (mock && started && !paused) void audio.current.play().catch(() => setPlaying(false)); }, [url, started, mock]);
  useEffect(() => { if (audio.current) audio.current.playbackRate = mock ? 1 : speed; }, [speed, url, mock]);
  useEffect(() => { if (paused) { resumeAfterPause.current = wasPlaying.current; audio.current?.pause(); } else if (resumeAfterPause.current && url) { resumeAfterPause.current = false; void audio.current?.play().catch(() => setPlaying(false)); } }, [paused, url]);
  const skipBy = (delta: number) => {
    if (!audio.current || !url || paused || mock) return;
    const max = Number.isFinite(audio.current.duration) ? audio.current.duration : Infinity;
    const nextTime = Math.max(0, Math.min(max, audio.current.currentTime + delta));
    audio.current.currentTime = nextTime;
    position.current = nextTime;
    onPosition(nextTime);
  };
  return <div className="exam-source-audio">{error || mediaError ? <StateMessage kind="error" message={error || 'The recording could not play. Check your connection and retry.'} onRetry={() => { setMediaError(false); reload(); }} retryLabel="Retry recording" /> : <>{!url && <InlineLoadingState message="Loading recording…" onRetry={reload} retryLabel="Retry recording" />}<audio ref={audio} src={url || undefined} controls={!mock} aria-label="Practice recording" onLoadedMetadata={() => { if (audio.current) { audio.current.currentTime = position.current; audio.current.playbackRate = mock ? 1 : speed; } }} onError={() => { if (url) setMediaError(true); }} onPlay={() => { if (paused) { audio.current?.pause(); return; } wasPlaying.current = true; setPlaying(true); }} onPause={() => { wasPlaying.current = false; setPlaying(false); }} onTimeUpdate={event => { position.current = event.currentTarget.currentTime; onPosition(position.current); }} onEnded={() => { wasPlaying.current = false; setPlaying(false); }} preload="metadata" />{!mock && <div className="exam-source-audio-controls" role="group" aria-label="Recording playback controls"><button type="button" className="btn line" aria-label="Skip back 5 seconds" disabled={!url || paused} onClick={() => skipBy(-5)}>−5s</button><button type="button" className="btn line" aria-label="Skip forward 5 seconds" disabled={!url || paused} onClick={() => skipBy(5)}>+5s</button><label className="exam-audio-speed"><span>Speed</span><SelectField aria-label="Playback speed" disabled={!url || paused} value={String(speed)} onValueChange={value => { const nextSpeed = Number(value); setSpeed(nextSpeed); if (audio.current) audio.current.playbackRate = nextSpeed; }}>{PLAYBACK_SPEEDS.map(rate => <option key={rate} value={String(rate)}>{rate}×</option>)}</SelectField></label></div>}{mock && <><p>{playing ? 'Recording playing · continuous exam playback' : 'Recording ready'}</p>{!playing && started && <button type="button" className="btn line" onClick={() => void audio.current?.play()}>Continue recording</button>}</>}</>}</div>;
}

export function ExamPracticePage({ skill }: { skill: ExamSkill }) {
  const [mapPreview, setMapPreview] = useState<ExamQuestion | null>(null);
  const mapTrigger = useRef<HTMLButtonElement | null>(null);
  const fb = useCoreFieldbook(); const { sectionId, paperId } = useParams(); const [params, setParams] = useSearchParams(); const mode = paperId ? 'mock' : 'practice'; const sourceId = paperId || sectionId || ''; const retryId = params.get('retry');
  const owner = accountId();
  const sessionRows = useMemo(() => recoveredExamSessions(owner, skill, fb.state.examAttempts || []), [owner, skill, fb.state.examAttempts, params.get('attempt'), retryId, params.get('new')]);
  const retryAttempt = sessionRows.find(attempt => attempt.id === retryId);
  const retryQuestionIds = retryAttempt ? new Set(Object.entries(retryAttempt.results || {}).filter(([, correct]) => !correct).map(([id]) => id)) : null;
  const requestedAttempt = sessionRows.find(row => row.id === params.get('attempt') && row.skill === skill && row.sourceId === sourceId);
  const boundPlanId = requestedAttempt?.planId || params.get('planId');
  const plan = ((fb.state.plans || []) as import('../../domain/plans').StudyPlan[]).find(row => row.id === boundPlanId && row.status === 'in_progress');
  const target = plan?.target;
  const plannedQuestionIds = mode === 'practice' && target?.type === 'section' && target.skill === skill && target.sectionId === sectionId && target.questionIds?.length ? new Set(target.questionIds) : null;
  const metadata = useExamCatalog(skill); const selectedIds = useMemo(() => retryAttempt ? sectionsWithMistakes(retryAttempt) : metadata.catalog.sections.filter(section => section.skill === skill && (paperId ? section.paperId === paperId : section.id === sectionId)).sort((a, b) => a.part - b.part).map(section => section.id), [metadata.catalog, paperId, sectionId, skill, retryAttempt]);
  const source = useExamCatalog(skill, undefined, selectedIds); const catalog = source.catalog;
  const sections = catalog.sections.filter(section => selectedIds.includes(section.id) && section.skill === skill).sort((a, b) => a.part - b.part);
  const questionRows = useMemo(() => requestedAttempt?.questionSnapshot
    ? requestedAttempt.questionSnapshot.map(question => {
      const stimulusHtml = restoredStimulusImages(question.stimulusHtml, catalog.questions.find(row => row.id === question.id)?.stimulusHtml);
      return stimulusHtml === (question.stimulusHtml || '') ? question : { ...question, stimulusHtml };
    })
    : catalog.questions, [requestedAttempt?.questionSnapshot, catalog.questions]);
  const questions = questionRows.filter(question => selectedIds.includes(question.sectionId) && question.skill === skill && (!retryQuestionIds || retryQuestionIds.has(question.id)) && (!plannedQuestionIds || plannedQuestionIds.has(question.id))).sort((a, b) => a.number - b.number);
  const valid = sections.length > 0 && sections.every(section => section.status === 'ready' && catalog.questions.filter(question => question.sectionId === section.id).length > 0 && (skill === 'reading' ? catalog.passages.some(passage => passage.sectionId === section.id) : catalog.assets.some(asset => asset.kind === 'audio' && (asset.id === section.assetId || asset.sectionId === section.id || !asset.sectionId)))) && (mode !== 'mock' || (sections.length === (skill === 'reading' ? 3 : 4) && (skill !== 'listening' || catalog.assets.filter(asset => asset.kind === 'audio').every(asset => !!asset.duration))));
  const scoped = useMemo(() => valid ? { ...catalog, sections, questions } : EMPTY_EXAM_CATALOG, [catalog, selectedIds.join('|'), questions.map(question => question.id).join('|'), valid]);
  const controller = useExamAttempt(skill, sourceId, mode, scoped, params.get('attempt'), retryId, boundPlanId, params.get('new') === '1'); const { attempt, update } = controller;
  const { confirm, dialog: sessionDialog } = useConfirmationDialog(`${accountId()}:${attempt?.id}`);
  useEffect(() => {
    // A different requested session is still restoring; do not put the previous
    // attempt ID back into the URL while the controller swaps its state.
    if (params.get('attempt') && params.get('attempt') !== attempt?.id) return;
    if (!attempt || params.get('attempt') === attempt.id && !params.has('new')) return;
    const next = new URLSearchParams(params); next.set('attempt', attempt.id); next.delete('new');
    setParams(next, { replace: true });
  }, [attempt?.id, params, setParams]);
  const discardSession = async () => {
    if (await confirm({ title: 'Discard this session?', description: 'This session will end without a score. Other sessions, completed results and passage annotations are kept.', confirmLabel: 'Discard session', destructive: true })) await controller.discard();
  };
  const startNewSession = async () => {
    if (await confirm({ title: 'Start a new session?', description: 'This session will be paused and kept for Resume. The new session starts with blank answers and separate review notes.', confirmLabel: 'Start new session' })) {
      if (!await controller.keepSession()) return;
      const next = new URLSearchParams(params); next.delete('attempt'); next.set('new', '1'); setParams(next);
    }
  };
  const [activeSectionId, setActiveSectionId] = useWorkspacePageState(`exam:${skill}:${mode}:${sourceId}:${retryId || ''}:section`, ''); const [focusedQuestion, setFocusedQuestion] = useState(''); const [mobileTab, setMobileTab] = useWorkspacePageState<PracticePanel>(`exam:${skill}:${mode}:${sourceId}:tab`, skill === 'listening' ? 'questions' : 'source', (value): value is PracticePanel => value === 'source' || value === 'questions' || value === 'answers');
  const preferredLayout = (fb.state.settings as { examPractice?: { layoutBySkill?: Partial<Record<ExamSkill, 'integrated' | 'split'>> } }).examPractice?.layoutBySkill?.[skill];
  const [layout, setLayout] = useWorkspacePageState<'integrated' | 'split'>(`exam:${skill}:${mode}:layout`, mode === 'mock' ? 'split' : preferredLayout || 'integrated', (value): value is 'integrated' | 'split' => value === 'integrated' || value === 'split');
  const [layoutError, setLayoutError] = useState('');
  // A saved attempt has a single audioPosition. With several parts it would seek one part's recording to another part's time, so each part remembers its own.
  const [partAudioPositions, setPartAudioPositions] = useWorkspacePageState<Record<string, number>>(`exam:${skill}:${mode}:${sourceId}:${attempt?.id || ''}:audio-positions`, {});
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [openNotes, setOpenNotes] = useState<string[]>([]);
  const [inlineNotesId, setInlineNotesId] = useState('');
  const singlePanelMedia = useMemo(() => window.matchMedia?.(singlePanelQuery) ?? null, []);
  const [compactTools, setCompactTools] = useState(() => window.matchMedia?.(compactToolsQuery).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(compactToolsQuery);
    if (!media) return;
    const sync = () => setCompactTools(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  useEffect(() => { setOpenNotes([]); setInlineNotesId(''); setFocusedQuestion(''); }, [attempt?.id]);
  useEffect(() => { if (selectedIds.length && !selectedIds.includes(activeSectionId)) setActiveSectionId(selectedIds[0]); setFocusedQuestion(''); }, [sourceId, selectedIds.join('|')]);
  const activeSection = sections.find(section => section.id === activeSectionId) || sections[0]; const currentQuestions = questions.filter(question => question.sectionId === activeSection?.id); const passages = catalog.passages.filter(passage => passage.sectionId === activeSection?.id);
  const paper = metadata.catalog.papers.find(row => row.id === sections[0]?.paperId); const disabled = !attempt || attempt.status !== 'active' || controller.saving;
  const answerSlots = questions.reduce((sum, question) => sum + questionSlotCount(question), 0);
  const completeSectionQuestions = catalog.questions.filter(question => selectedIds.includes(question.sectionId) && question.skill === skill);
  const completeSectionSlots = completeSectionQuestions.reduce((sum, question) => sum + questionSlotCount(question), 0);
  const truncatedPlan = mode === 'practice' && !retryId && attempt?.planId && ['active', 'paused'].includes(attempt.status) && answerSlots < completeSectionSlots;
  const answered = questions.reduce((sum, question) => sum + questionAnsweredSlots(question, attempt?.responses[question.id]), 0);
  const sourcePanel = useRef<HTMLDivElement>(null);
  const [sourceScroll, setSourceScroll] = useWorkspacePageState(`exam:${skill}:${mode}:${sourceId}:${retryId || ''}:${activeSection?.id || ''}:source-scroll`, 0, (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  const pendingScrollTop = useRef<number | null>(null);
  const flushSourceScrollRef = useRef<() => void>(() => {});
  flushSourceScrollRef.current = () => {
    if (pendingScrollTop.current === null) return;
    const next = pendingScrollTop.current;
    pendingScrollTop.current = null;
    setSourceScroll(next);
  };
  useEffect(() => {
    if (sourcePanel.current && !singlePanelMedia?.matches) sourcePanel.current.scrollTop = sourceScroll;
  }, [activeSection?.id, mobileTab, source.loading, metadata.loading, attempt?.id, singlePanelMedia]);
  useEffect(() => {
    const element = sourcePanel.current;
    if (!element) return;
    let rafId: number | null = null;
    let debounceTimer: number | null = null;
    const flush = () => {
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
      if (debounceTimer !== null) { window.clearTimeout(debounceTimer); debounceTimer = null; }
      flushSourceScrollRef.current();
    };
    const handleScroll = () => {
      if (singlePanelMedia?.matches || !sourcePanel.current) return;
      pendingScrollTop.current = sourcePanel.current.scrollTop;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (!sourcePanel.current || singlePanelMedia?.matches) return;
        pendingScrollTop.current = sourcePanel.current.scrollTop;
        if (debounceTimer !== null) window.clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          debounceTimer = null;
          flushSourceScrollRef.current();
        }, 250);
      });
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    element.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('beforeunload', flush);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      element.removeEventListener('scroll', handleScroll);
      window.removeEventListener('beforeunload', flush);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', handleVisibility);
      flush();
    };
  }, [activeSection?.id, singlePanelMedia, skill, metadata.loading, source.loading, attempt?.id]);
  const questionWorkspace = useRef<HTMLElement>(null);
  const workspaceRoot = useRef<HTMLElement>(null);
  // The sticky recording sets how far the question navigation must sit from the top; measure it instead of guessing.
  useLayoutEffect(() => {
    const root = workspaceRoot.current;
    const recording = root?.querySelector<HTMLElement>('.exam-practice-recording');
    if (!root || !recording) { root?.style.removeProperty('--exam-recording-height'); return; }
    const measure = () => root.style.setProperty('--exam-recording-height', `${Math.ceil(recording.getBoundingClientRect().height)}px`);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(recording);
    return () => { observer.disconnect(); root.style.removeProperty('--exam-recording-height'); };
  }, [attempt?.id, activeSectionId, skill, mode, metadata.loading, source.loading]);
  const panelOffsets = useRef(new Map<string, number>());
  const pendingPanelOffset = useRef<number | null>(null);
  const activePanel = layout === 'integrated' && mobileTab === 'answers' ? 'questions' : mobileTab;
  const panelOffsetKey = (panel: PracticePanel) => `${owner}:${attempt?.id}:${activeSection?.id}:${panel === 'source' ? '' : layout}:${panel}`;
  const selectPanel = (panel: PracticePanel, restorePosition = false) => {
    if (panel !== activePanel && (skill === 'reading' || layout === 'split') && questionWorkspace.current && window.matchMedia?.(singlePanelQuery).matches) {
      // Keep the offset within the workspace, even when controls above it change height.
      const top = questionWorkspace.current.getBoundingClientRect().top;
      panelOffsets.current.set(panelOffsetKey(activePanel), Math.max(0, -top));
      const saved = panelOffsets.current.get(panelOffsetKey(panel)) ?? 0;
      if (restorePosition && (top <= 0 || saved > 0)) pendingPanelOffset.current = saved;
    }
    setMobileTab(panel);
  };
  useLayoutEffect(() => {
    const offset = pendingPanelOffset.current;
    pendingPanelOffset.current = null;
    if (offset === null || !questionWorkspace.current) return;
    const top = questionWorkspace.current.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top + offset, behavior: 'instant' });
  }, [activePanel]);
  const panels: PracticePanel[] = [...(skill === 'reading' ? ['source' as const] : []), 'questions', ...(layout === 'split' ? ['answers' as const] : [])];
  const unanswered = questions.filter(question => !isQuestionAnswered(question, attempt?.responses[question.id]));
  const focusAnswer = (question: ExamQuestion) => {
    setActiveSectionId(question.sectionId); setFocusedQuestion(question.id); selectPanel(layout === 'split' ? 'answers' : 'questions');
    requestAnimationFrame(() => { const target = document.getElementById(`exam-inline-${question.id}`) || document.getElementById(`exam-question-${question.id}`); target?.scrollIntoView?.({ block: 'center' }); const input = target?.querySelector<HTMLElement>('input:not([type="hidden"]),[role="combobox"],select,textarea') || target; input?.focus({ preventScroll: true }); });
  };
  const goToUnanswered = () => {
    const question = unanswered[0];
    if (!question) return;
    setConfirmSubmit(false); focusAnswer(question);
  };
  const requestSubmit = () => { if (attempt?.status !== 'completed' && unanswered.length) setConfirmSubmit(true); else void controller.submit(); };
  const handleShortcut = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat || disabled || confirmSubmit || mapPreview || event.target instanceof Element && event.target.closest('[role="dialog"],[role="listbox"],[contenteditable="true"]') || document.querySelector('[role="dialog"]')) return;
    const target = event.target as HTMLElement;
    const answer = target.closest('[id^="exam-inline-"],[id^="exam-question-"]');
    const targetIndex = questions.findIndex(question => answer?.id === `exam-inline-${question.id}` || answer?.id === `exam-question-${question.id}`);
    const index = targetIndex >= 0 ? targetIndex : questions.findIndex(question => question.id === focusedQuestion);
    const altOnly = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !(target instanceof HTMLTextAreaElement) && !target.isContentEditable) { event.preventDefault(); requestSubmit(); return; }
    if (altOnly && event.key.toLowerCase() === 'u') { event.preventDefault(); goToUnanswered(); return; }
    if (altOnly && event.key.toLowerCase() === 'p' && skill === 'listening' && mode === 'practice') {
      const audio = event.currentTarget.querySelector<HTMLAudioElement>('audio');
      if (audio?.src) { event.preventDefault(); if (audio.paused) void audio.play().catch(() => fb.toast('Use the recording controls to start playback.')); else audio.pause(); }
      return;
    }
    if (altOnly && (event.key === '[' || event.key === ']') && skill === 'listening' && mode === 'practice') {
      const audio = event.currentTarget.querySelector<HTMLAudioElement>('audio');
      if (audio?.src) {
        event.preventDefault();
        const max = Number.isFinite(audio.duration) ? audio.duration : Infinity;
        const nextTime = Math.max(0, Math.min(max, audio.currentTime + (event.key === '[' ? -5 : 5)));
        audio.currentTime = nextTime;
        handlePracticeAudioPosition(nextTime);
      }
      return;
    }
    const textEnter = event.key === 'Enter' && target instanceof HTMLInputElement && target.classList.contains('exam-gap') && !event.altKey && !event.ctrlKey && !event.metaKey;
    const arrow = altOnly && ['ArrowLeft', 'ArrowRight'].includes(event.key) && !(target instanceof HTMLTextAreaElement);
    if (!textEnter && !arrow) return;
    const direction = event.shiftKey || event.key === 'ArrowLeft' ? -1 : 1;
    const next = index < 0 ? currentQuestions[0] : questions[index + direction];
    event.preventDefault();
    if (next) focusAnswer(next);
  };
  const captureVocabulary = (selection: SourceSelection) => {
    if (!selection.quote || mode === 'mock') return;
    const seed = examVocabularySeed(selection, { catalog, sectionId: activeSection!.id, skill, attemptId: attempt?.id });
    if (!seed) return;
    fb.setEditingVocabularyId(null);
    fb.setVocabularySeed(seed);
    fb.openModal('vocabulary');
  };
  const chooseLayout = (next: 'integrated' | 'split') => {
    if (next === layout) return;
    setLayout(next); setLayoutError('');
    if (next === 'integrated' && mobileTab === 'answers') setMobileTab('questions');
    if (mode === 'practice') {
      const draft = cloneProfileScope(fb.stateRef.current);
      const prior = draft.settings.examPractice || {};
      draft.settings.examPractice = { ...prior, layoutBySkill: { ...prior.layoutBySkill, [skill]: next } };
      let message = '';
      void fb.persistNow(draft, { collections: ['profile'], onError: (feedback: string) => { message = feedback; } }).then((saved: boolean) => { if (!saved) setLayoutError(`${message || 'Layout preference could not sync.'} This view is still available.`); }).catch(() => setLayoutError('Layout preference could not sync. This view is still available.'));
    }
  };
  const response = (question: ExamQuestion, value: string | string[]) => { if (!attempt) return; update({ responses: { ...attempt.responses, [question.id]: value } }); };
  const audioAsset = catalog.assets.find(asset => asset.kind === 'audio' && (asset.id === activeSection?.assetId || asset.sectionId === activeSection?.id || !asset.sectionId));
  const handlePracticeAudioPosition = (value: number) => {
    if (audioAsset && Math.abs(value - (partAudioPositions[audioAsset.id] ?? 0)) >= 3) {
      setPartAudioPositions(positions => ({ ...positions, [audioAsset.id]: value }));
    }
    if (Math.abs(value - (attempt?.audioPosition || 0)) >= 3) {
      update({ audioPosition: value });
    }
  };
  const mockAssets = useMemo(() => { const ordered = sections.flatMap(section => { const asset = catalog.assets.find(row => row.kind === 'audio' && (row.id === section.assetId || row.sectionId === section.id || !row.sectionId)); return asset ? [asset] : []; }); return [...new Map(ordered.map(asset => [asset.id, asset])).values()]; }, [catalog.assets, selectedIds.join('|')]);
  const materialGroups = currentQuestions.filter((question, index) => !question.groupId || currentQuestions[index - 1]?.groupId !== question.groupId);
  const presentation = useMemo(() => questionPresentation(currentQuestions), [catalog.questions, requestedAttempt?.questionSnapshot, activeSection?.id, currentQuestions.map(question => question.id).join('|')]);
  const gapCounts = useMemo(() => {
    const counts = new Map<number, number>();
    materialGroups.forEach(question => {
      const html = question.stimulusHtml || '';
      if (!html) return;
      getHtmlGapCounts(html).forEach((count, number) => counts.set(number, (counts.get(number) || 0) + count));
    });
    return counts;
  }, [presentation]);
  const embeddedAssetIds = useMemo(() => new Set(materialGroups.flatMap(question => {
    const html = question.stimulusHtml || '';
    if (!html || !html.includes('exam-asset:')) return [];
    const parsed = parseHtmlDocument(html);
    return [...parsed.querySelectorAll('img')].map(image => image.getAttribute('src') || '').filter(src => src.startsWith('exam-asset:')).map(src => src.slice('exam-asset:'.length));
  })), [presentation]);
  const inlineQuestions = new Set(layout === 'integrated' ? currentQuestions.filter(question => gapCounts.get(question.number) === 1 && (!question.options?.length || question.type === 'summary') && ['gap', 'summary', 'map', 'flow'].includes(question.type)).map(question => question.id) : []);
  const limitId = (question: ExamQuestion) => { const info = presentation[currentQuestions.indexOf(question)]; return `exam-limit-${info.sharedLimit ? info.group[0].id : question.id}`; };
  const wordLimit = (question: ExamQuestion) => examWordLimitLabel(question);
  const noteAdded = (question: ExamQuestion) => Boolean(attempt?.evidence[question.id]?.trim() || attempt?.keywords[question.id]?.trim());
  const selectInlineNotes = (id: string, focus = false) => {
    setInlineNotesId(id);
    if (focus) requestAnimationFrame(() => { const panel = document.getElementById(`exam-notes-${id}`); panel?.closest('.exam-inline-notes')?.scrollIntoView?.({ block: 'start' }); panel?.querySelector('textarea')?.focus({ preventScroll: true }); });
  };
  const closeInlineNotes = () => {
    const id = inlineNotesId; setInlineNotesId('');
    requestAnimationFrame(() => { const trigger = document.getElementById(`exam-inline-notes-toggle-${id}`); trigger?.scrollIntoView?.({ block: 'center' }); trigger?.focus({ preventScroll: true }); });
  };
  const groupHeading = (question: ExamQuestion, index: number) => {
    const info = presentation[index];
    if (!info.groupStart || info.group.length < 2 || info.instructionOnly) return null;
    return <div className="exam-question-group-heading"><strong>Questions {info.group[0].number}–{questionEndNumber(info.group.at(-1)!)}</strong>{info.sharedType && <span>{QUESTION_TYPE_NAMES[question.type]}</span>}{info.sharedLimit && <span id={limitId(question)}>{wordLimit(question)}</span>}</div>;
  };
  const renderGap = (number: number) => {
    const question = currentQuestions.find(row => row.number === number && inlineQuestions.has(row.id));
    if (!question) return null;
    const value = attempt?.responses[question.id] || '';
    const info = presentation[currentQuestions.indexOf(question)];
    const exceeded = exceedsWordLimit(question, value);
    const errorId = `exam-inline-limit-error-${question.id}`;
    return <span id={`exam-inline-${question.id}`} className="exam-inline-answer" onFocus={() => setFocusedQuestion(question.id)}><span className="exam-inline-number">{number}</span><span className="exam-inline-field"><ExamAnswerInput question={question} value={value} disabled={disabled} compactOptions={Boolean(question.options?.length)} describedBy={`${limitId(question)}${exceeded ? ` ${errorId}` : ''}`} onChange={value => response(question, value)} />{question.maxWords && !info.sharedLimit && <span id={limitId(question)} className="exam-word-limit">{wordLimit(question)}</span>}{exceeded && <span id={errorId} className="exam-word-limit exam-word-limit-error" role="alert">Question {number} · word limit exceeded</span>}</span>{mode === 'practice' && attempt && <button id={`exam-inline-notes-toggle-${question.id}`} type="button" className="exam-notes-toggle exam-inline-notes-button" aria-label={`Evidence & paraphrase for ${questionLabel(question).toLowerCase()}`} aria-expanded={inlineNotesId === question.id} aria-controls={`exam-notes-${question.id}`} title={`Notes for ${questionLabel(question).toLowerCase()}${noteAdded(question) ? ' · Notes added' : ''}`} onClick={() => inlineNotesId === question.id ? closeInlineNotes() : selectInlineNotes(question.id, true)}><NotebookPen size={16} aria-hidden="true" />{noteAdded(question) && <span className="exam-note-dot" role="img" aria-label="Notes added" />}</button>}</span>;
  };
  const headingPrompt = (question: ExamQuestion) => readingQuestionPrompt(question, catalog.questions, passages.flatMap(passage => passage.paragraphs));
  const headingList = (question: ExamQuestion) => <HeadingList question={question} />;
  const questionNavigation = <nav className="exam-question-nav" aria-label="Question navigation">{currentQuestions.map(question => {
    const count = questionAnsweredSlots(question, attempt?.responses[question.id]);
    const complete = isQuestionAnswered(question, attempt?.responses[question.id]);
    const status = complete ? 'answered' : count ? `${count} of ${questionSlotCount(question)} answered` : 'unanswered';
    return <a key={question.id} href={`#exam-question-${question.id}`} className={complete ? 'answered' : count ? 'partial' : ''} aria-current={focusedQuestion === question.id ? 'location' : undefined} aria-label={`Go to ${questionLabel(question).toLowerCase()} · ${status}`} onClick={event => { event.preventDefault(); focusAnswer(question); }}>{questionNumberLabel(question)}</a>;
  })}</nav>;
  const renderQuestionMaterial = (question: ExamQuestion, index: number) => {
    const info = presentation[index];
    const showStimulus = (info.hasMaterial || info.instructionOnly) && info.groupStart;
    const image = catalog.assets.find(asset => asset.id === question.assetId && asset.kind === 'image');
    return <div key={question.id}>{info.showInstructions && <p className="exam-instruction">{question.instructions}</p>}{showStimulus && (info.instructionOnly ? <ExamChoiceInstructions question={question} questions={info.group} /> : <ExamStimulus html={question.stimulusHtml!} assets={catalog.assets} blockPrefix={`stimulus:${question.groupId || question.id}`} version={question.provenance.contentHash || question.provenance.sourceVersion} />)}{info.groupStart && headingList(question)}
      {(info.showPrompt || image) && <article className="exam-question-material"><span className={`exam-number${questionSlotCount(question) > 1 ? " is-range" : ""}`}>{questionNumberLabel(question)}</span>{info.showPrompt && <p className="exam-prompt"><AnnotatedText blockId={`question:${question.id}`} text={headingPrompt(question)} hiddenPrefixLength={questionNumberPrefixLength(headingPrompt(question), question.number, questionEndNumber(question))} version={question.provenance.contentHash || question.provenance.sourceVersion} /></p>}<ExamImage asset={image} label={`${questionLabel(question)} diagram`} /></article>}</div>;
  };
  const renderAnswer = (question: ExamQuestion, index: number, grouped = false) => {
    const info = presentation[index]; const value = attempt?.responses[question.id] || (question.type === 'multiple' ? [] : '');
    const visual = question.type !== 'heading' && hasVisualStimulus(question);
    const exceeded = exceedsWordLimit(question, value);
    const showTools = !inlineQuestions.has(question.id) || info.showPrompt || Boolean(question.assetId);
    const showStimulus = layout === 'integrated' && (info.hasMaterial || info.instructionOnly) && info.groupStart;
    const compact = layout === 'split' && !question.options?.length && ['gap', 'summary', 'map', 'flow'].includes(question.type);
    const headingAnswer = layout === 'integrated' && (grouped || question.type === 'heading');
    const notesOpen = openNotes.includes(question.id);
    const hasNotes = Boolean(attempt?.evidence[question.id]?.trim() || attempt?.keywords[question.id]?.trim());
    return <div key={question.id}>{!grouped && <>{groupHeading(question, index)}{layout === 'integrated' && info.showInstructions && <p className="exam-instruction">{question.instructions}</p>}{showStimulus && (info.instructionOnly ? <ExamChoiceInstructions question={question} questions={info.group} /> : <ExamStimulus html={question.stimulusHtml!} assets={catalog.assets} renderGap={renderGap} blockPrefix={`stimulus:${question.groupId || question.id}`} version={question.provenance.contentHash || question.provenance.sourceVersion} />)}{layout === 'integrated' && info.groupStart && headingList(question)}</>}
      {showTools && <article id={`exam-question-${question.id}`} tabIndex={-1} aria-label={`${questionLabel(question)} details`} className={`exam-question${['true-false','yes-no'].includes(question.type) ? ' exam-statement-question' : ''}${compact ? ' exam-question-compact' : ''}${headingAnswer ? ' exam-heading-answer' : ''}${grouped && visual ? ` exam-map-answer${mode === 'mock' ? ' exam-map-no-notes' : ''}` : ''}`} onFocus={() => setFocusedQuestion(question.id)}>
        <div className="exam-question-heading"><span className={`exam-number${questionSlotCount(question) > 1 ? " is-range" : ""}`}>{questionNumberLabel(question)}</span>{!info.sharedType && !headingAnswer && <span className="exam-eyebrow">{QUESTION_TYPE_NAMES[question.type]}</span>}{mode === 'practice' && attempt && !inlineQuestions.has(question.id) && <button type="button" className="exam-notes-toggle" aria-label={`Evidence & paraphrase for ${questionLabel(question).toLowerCase()}`} aria-expanded={notesOpen} aria-controls={`exam-notes-${question.id}`} title={hasNotes ? 'Evidence & paraphrase · Notes added' : 'Evidence & paraphrase'} onClick={() => setOpenNotes(ids => notesOpen ? ids.filter(id => id !== question.id) : [...ids, question.id])}><NotebookPen size={16} aria-hidden="true" />{hasNotes && <span className="exam-note-dot" role="img" aria-label="Notes added" />}</button>}</div>
        {layout === 'integrated' && <>{info.showPrompt && <p className="exam-prompt"><AnnotatedText blockId={`question:${question.id}`} text={headingPrompt(question)} hiddenPrefixLength={questionNumberPrefixLength(headingPrompt(question), question.number, questionEndNumber(question))} version={question.provenance.contentHash || question.provenance.sourceVersion} /></p>}<ExamImage asset={catalog.assets.find(asset => asset.id === question.assetId && asset.kind === 'image')} label={`${questionLabel(question)} diagram`} /></>}
        {!inlineQuestions.has(question.id) && <ExamAnswerInput question={question} value={value} disabled={disabled} compactOptions={grouped} describedBy={limitId(question)} onChange={value => response(question, value)} />}
        {grouped && visual && <button type="button" className="exam-notes-toggle exam-map-toggle" aria-label={`View ${visualName(question)} for ${questionLabel(question).toLowerCase()}`} title={`View ${visualName(question)}`} onClick={event => { mapTrigger.current = event.currentTarget; setMapPreview(question); }}><MapIcon size={16} aria-hidden="true" /></button>}
        {question.maxWords && !info.sharedLimit && !inlineQuestions.has(question.id) && <span id={limitId(question)} className="exam-word-limit">{wordLimit(question)}</span>}
        {exceeded && !inlineQuestions.has(question.id) && <span className="exam-word-limit exam-word-limit-error" role="alert">Question {question.number} · word limit exceeded</span>}
        {mode === 'practice' && attempt && !inlineQuestions.has(question.id) && notesOpen && <QuestionNotes question={question} skill={skill} disabled={disabled} evidence={attempt.evidence[question.id] || ''} keywords={attempt.keywords[question.id] || ''} onEvidence={value => update({ evidence: { ...attempt.evidence, [question.id]: value } })} onKeywords={value => update({ keywords: { ...attempt.keywords, [question.id]: value } })} />}

      </article>}</div>;
  };
  const renderIntegratedQuestions = () => currentQuestions.flatMap((question, index) => {
    const info = presentation[index];
    const inlineRows = info.group.filter(row => inlineQuestions.has(row.id));
    if (inlineRows.length) {
      if (!info.groupStart) return [];
      return [<section key={question.id} className="exam-inline-group" role="group" aria-label={info.group.length > 1 ? `Questions ${question.number}–${questionEndNumber(info.group.at(-1)!)} · ${QUESTION_TYPE_NAMES[question.type]}` : questionLabel(question)}>
        {info.group.map(row => renderAnswer(row, currentQuestions.indexOf(row)))}
        {mode === 'practice' && attempt && <InlineQuestionNotes questions={inlineRows} selectedId={inlineNotesId} onSelect={id => selectInlineNotes(id)} onClose={closeInlineNotes} onReturn={focusAnswer} skill={skill} disabled={disabled} evidence={attempt.evidence} keywords={attempt.keywords} onEvidence={(id, value) => update({ evidence: { ...attempt.evidence, [id]: value } })} onKeywords={(id, value) => update({ keywords: { ...attempt.keywords, [id]: value } })} />}
      </section>];
    }
    const sharedChoices = question.options?.length && info.group.every(row => row.type === question.type && sameStringArray(row.options, question.options) && row.stimulusHtml === question.stimulusHtml && !catalog.assets.some(asset => asset.id === row.assetId && asset.kind === 'image'));
    if (!['heading', 'matching', 'map'].includes(question.type) || !sharedChoices || (question.type === 'map' && !question.stimulusHtml)) return [renderAnswer(question, index)];
    if (!info.groupStart) return [];
    const range = info.group.length > 1 ? `Questions ${question.number}–${info.group.at(-1)!.number}` : `Question ${question.number}`;
    const map = question.type !== 'heading' && hasVisualStimulus(question);
    const source = question.stimulusHtml && <ExamStimulus html={question.stimulusHtml} assets={catalog.assets} blockPrefix={`stimulus:${question.groupId || question.id}`} version={question.provenance.contentHash || question.provenance.sourceVersion} />;
    return [<section key={question.id} className={`exam-heading-group exam-group-${map ? 'map' : question.type}${!map && question.type === 'matching' && question.options!.every(option => /^[A-Z]\.?$/.test(option.trim())) ? ' exam-letter-choices' : ''}`} role="group" aria-label={`${range} · ${QUESTION_TYPE_NAMES[question.type]}`}>
      <header className="exam-heading-group-header"><div className="exam-question-group-heading"><strong>{range}</strong><span>{QUESTION_TYPE_NAMES[question.type]}</span></div>{(info.showInstructions || (!map && source)) && <details className="exam-group-instructions"><summary>Instructions</summary>{info.showInstructions && <p className="exam-instruction">{question.instructions}</p>}{!map && source}</details>}</header>
      <div className="exam-heading-workspace">{question.type === 'heading' ? <HeadingReference question={question} /> : <QuestionReference label={map ? `${visualName(question)[0].toUpperCase()}${visualName(question).slice(1)} reference` : 'Answer choices'} count={map ? undefined : question.options!.length}>{map ? source : <ul className="exam-heading-list" aria-label="Answer choices">{question.options!.map(option => <li key={option}>{option}</li>)}</ul>}</QuestionReference>}<div className="exam-heading-answers">{info.group.map(row => renderAnswer(row, currentQuestions.indexOf(row), true))}</div></div>
    </section>];
  });
  if (metadata.loading || source.loading) return <section className="view active"><PageLoadingState variant="workbench" message="Loading source material…" onRetry={() => { metadata.reload(); source.reload(); }} /></section>;
  if (metadata.error || source.error) return <section className="view active"><StateMessage kind="error" message={metadata.error || source.error} onRetry={() => { metadata.reload(); source.reload(); }} /></section>;
  if (!valid) return <section className="view active"><ExamBackLink fallback={`/${skill}`} fallbackLabel="Back to bank" /><StateMessage title={`This ${mode === 'mock' ? 'full test' : 'part'} is not ready.`} message="The source content, answer key or required parts are incomplete. Practice will open when the verified source is available." /></section>;
  if (!attempt && controller.error) return <section className="view active"><ExamBackLink fallback={`/${skill}`} fallbackLabel="Back to bank" /><StateMessage message={controller.error} /></section>;
  if (mode === 'practice' && !attempt) return <section className="view active"><PageLoadingState variant="workbench" message="Restoring your practice…" /></section>;
  const sectionLabel = skill === 'reading' ? 'Passage' : 'Part';
  // A listening mock without recording lengths has no meaningful limit until the source is fixed.
  const mockLimit = skill === 'reading' || catalog.assets.some(asset => asset.kind === 'audio' && asset.duration) ? mockTimeLimitSeconds(skill, catalog.assets) : 0;
  const timeLimit = attempt?.timeLimitSeconds || mockLimit;
  const sessionLocked = controller.saving || attempt?.status === 'completed';
  const sessionStatus = attempt ? [attempt.status === 'paused' ? 'Paused' : attempt.status === 'completed' ? 'Submission pending' : 'In progress', `started ${formatDateTime(attempt.startedAt || attempt.updatedAt)}`, ...(attempt.retryOfAttemptId ? ['Wrong-answer retry'] : []), ...(mode === 'mock' ? ['the clock keeps running while you are away'] : [])].join(' · ') : '';
  const visualGroup = mapPreview ? currentQuestions.filter(row => row.type !== 'heading' && hasVisualStimulus(row) && (mapPreview.groupId ? row.groupId === mapPreview.groupId : row.stimulusHtml === mapPreview.stimulusHtml)) : [];
  const visualIndex = visualGroup.findIndex(row => row.id === mapPreview?.id);
  const visualToggle = (id: string) => document.getElementById(`exam-question-${id}`)?.querySelector<HTMLButtonElement>('.exam-map-toggle') ?? null;
  const stepVisual = (direction: -1 | 1) => {
    const next = visualGroup[visualIndex + direction];
    if (!next) return;
    // Focus returns to the toggle of the question the reader ended on.
    mapTrigger.current = visualToggle(next.id) || mapTrigger.current;
    setMapPreview(next); setFocusedQuestion(next.id);
  };
  const closeVisual = () => { setMapPreview(null); requestAnimationFrame(() => mapTrigger.current?.focus({ preventScroll: true })); };
  const moveToolbarFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length].focus();
  };
  return <section ref={workspaceRoot} className={`view active exam-workspace exam-workspace-${skill}`} onKeyDown={handleShortcut}><div className="exam-workspace-head"><ExamBackLink fallback={`/${skill}`} fallbackLabel="Bank" /><div className="exam-workspace-title"><span className="exam-eyebrow">{paper ? `Cambridge ${paper.book} · Test ${paper.test}` : skill} · {mode === 'mock' ? 'Full mock' : `${sectionLabel} practice`}</span><h2>{mode === 'mock' ? paper?.title || 'Full mock' : activeSection?.title}</h2>{sessionStatus && <p className="exam-session-status">{sessionStatus}</p>}</div><ExamTimer subscribeClock={controller.subscribeClock} getClockSeconds={controller.getClockSeconds} mode={mode} timeLimit={timeLimit} hasAttempt={Boolean(attempt)} /></div>
    <SaveFailure failed={Boolean(controller.error)} role="alert" message={controller.error} saving={controller.saving} onRetry={attempt?.status !== 'completed' ? () => void controller.retrySave() : () => void controller.submit()} />
    {mode === 'mock' && !attempt ? <div className="exam-start"><div className="exam-start-copy"><span className="exam-eyebrow">Exam conditions</span><h3>Settle in before you start.</h3><p>{skill === 'reading' ? 'You have 60 minutes for all three passages.' : 'The recording plays continuously, followed by two minutes to check your answers.'} The clock continues if you leave this page. Method notes and answer checks become available after submission.</p></div>
      <dl className="exam-start-summary"><div><dt>{sectionLabel}s</dt><dd>{sections.length}</dd></div><div><dt>Questions</dt><dd>{sections.reduce((sum, section) => sum + section.questionCount, 0)}</dd></div><div><dt>Time limit</dt><dd>{mockLimit ? examClock(mockLimit) : '—'}</dd></div></dl>
      <ol className="exam-start-parts" aria-label={`${sectionLabel}s in this test`}>{sections.map(section => { const recording = skill === 'listening' ? catalog.assets.find(asset => asset.kind === 'audio' && (asset.id === section.assetId || asset.sectionId === section.id)) : undefined; return <li key={section.id}><strong>{sectionLabel} {section.part}</strong><span>{[genericSectionTitle(section.title, sectionLabel, section.part) ? '' : section.title, plural(section.questionCount, 'question'), recording?.duration ? `${examClock(Math.ceil(recording.duration))} recording` : ''].filter(Boolean).join(' · ')}</span></li>; })}</ol>
      <button type="button" className="btn primary" onClick={controller.start}><Play size={16} aria-hidden="true" />Start mock</button></div> : <>
      <div className="exam-practice-toolbar" role="toolbar" aria-label="Practice tools" onKeyDown={moveToolbarFocus}>
        {sections.length > 1 && <div className="exam-part-tabs" role="group" aria-label="Test parts">{sections.map(section => <button type="button" aria-pressed={section.id === activeSection?.id} className={section.id === activeSection?.id ? 'active' : ''} key={section.id} onClick={() => setActiveSectionId(section.id)}>{sectionLabel} {section.part}</button>)}</div>}
        {unanswered.length > 0 && <button type="button" className="btn text" onClick={goToUnanswered}>Next unanswered</button>}
        {mode === 'practice' && <><button type="button" className="btn line" onClick={controller.pause} disabled={sessionLocked}>{attempt?.status === 'paused' ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}<span className="exam-tool-label">{attempt?.status === 'paused' ? 'Resume' : 'Pause'}</span></button><button type="button" className="btn line" aria-pressed={attempt?.hintsEnabled} onClick={() => update({ hintsEnabled: !attempt?.hintsEnabled })}><Compass size={15} aria-hidden="true" /><span className="exam-tool-label">Method notes</span></button></>}
        <div className="exam-toolbar-end">
          {!compactTools && <div className="exam-layout-controls" role="group" aria-label="Question layout"><button className="exam-layout-option" type="button" aria-label="Integrated view" title="Keep each answer with its question" aria-pressed={layout === 'integrated'} onClick={() => chooseLayout('integrated')}><Rows3 size={16} aria-hidden="true" /><span>Integrated</span></button><button className="exam-layout-option" type="button" aria-label="Split view" title="Show answers in a separate panel" aria-pressed={layout === 'split'} onClick={() => chooseLayout('split')}><Columns2 size={16} aria-hidden="true" /><span>Split</span></button></div>}
          <button type="button" className="btn line" disabled={sessionLocked} onClick={() => void controller.saveAndExit()}>{controller.saving ? 'Saving…' : 'Save & exit'}</button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><button type="button" className="btn line exam-more-actions" aria-label="More session actions"><MoreHorizontal size={18} aria-hidden="true" /></button></DropdownMenu.Trigger>
            <DropdownMenu.Portal><DropdownMenu.Content className="dropdown-content exam-session-actions" align="end" sideOffset={6} collisionPadding={12}>
              {compactTools && <>
                <DropdownMenu.Label className="dropdown-label">Question layout</DropdownMenu.Label>
                <DropdownMenu.RadioGroup value={layout} onValueChange={value => chooseLayout(value === 'split' ? 'split' : 'integrated')}>
                  <DropdownMenu.RadioItem className="dropdown-item" value="integrated"><Rows3 size={16} aria-hidden="true" />Integrated view<DropdownMenu.ItemIndicator className="item-check"><Check size={15} aria-hidden="true" /></DropdownMenu.ItemIndicator></DropdownMenu.RadioItem>
                  <DropdownMenu.RadioItem className="dropdown-item" value="split"><Columns2 size={16} aria-hidden="true" />Split view<DropdownMenu.ItemIndicator className="item-check"><Check size={15} aria-hidden="true" /></DropdownMenu.ItemIndicator></DropdownMenu.RadioItem>
                </DropdownMenu.RadioGroup>
                <DropdownMenu.Separator className="dropdown-separator" />
              </>}
              <DropdownMenu.Label className="dropdown-label">Session</DropdownMenu.Label>
              {mode === 'practice' && <DropdownMenu.Item className="dropdown-item" disabled={sessionLocked} onSelect={() => void startNewSession()}><FilePlus2 size={16} aria-hidden="true" />New session</DropdownMenu.Item>}
              {mode === 'practice' && skill === 'listening' && activeSection && <DropdownMenu.Item className="dropdown-item" asChild><ExamStudyLink to={`/listening/intensive/${activeSection.id}`}><Headphones size={16} aria-hidden="true" />Open part intensive</ExamStudyLink></DropdownMenu.Item>}
              <DropdownMenu.Item className="dropdown-item" onSelect={() => setShortcutsOpen(true)}><Keyboard size={16} aria-hidden="true" />Keyboard shortcuts</DropdownMenu.Item>
              <DropdownMenu.Separator className="dropdown-separator" />
              <DropdownMenu.Item className="dropdown-item exam-discard-action" disabled={sessionLocked} onSelect={() => void discardSession()}><Trash2 size={16} aria-hidden="true" />Discard session</DropdownMenu.Item>
            </DropdownMenu.Content></DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {layoutError && <p className="exam-layout-feedback" role="status">{layoutError}</p>}
      {truncatedPlan && <aside className="exam-completeness-notice" role="status" aria-label={skill === 'reading' ? 'Passage completeness' : 'Part completeness'}><div><strong>This saved task contains {answerSlots} of {completeSectionSlots} questions.</strong><p>Add the missing questions to continue the full {skill === 'reading' ? 'passage' : 'part'}. Your answers, notes and practice time are kept.</p></div><button type="button" className="btn primary" disabled={controller.saving} onClick={() => void controller.expandToFullSection(completeSectionQuestions)}>Continue full {skill === 'reading' ? 'passage' : 'part'}</button></aside>}
      {mode === 'practice' && skill === 'listening' && audioAsset && <div className="exam-practice-recording"><span className="exam-eyebrow">Part {activeSection?.part} · recording</span><SourceAudio key={`${attempt?.id}:${audioAsset.id}`} asset={audioAsset} mock={false} started={!!attempt} paused={attempt?.status === 'paused'} startPosition={sections.length > 1 ? partAudioPositions[audioAsset.id] ?? 0 : attempt?.audioPosition || 0} onPosition={handlePracticeAudioPosition} /></div>}
      {mode === 'practice' && attempt?.hintsEnabled && <MethodGuide skill={skill} types={activeSection?.questionTypes} onClose={() => update({ hintsEnabled: false })} />}
      {attempt?.status === 'paused' && <p className="exam-notice" role="status">Practice paused. Switching to the background pauses the timer and recording. Resume when you are ready.</p>}
      {mode === 'mock' && skill === 'listening' && attempt && <ExamMockAudioTrack key={attempt.id} subscribeClock={controller.subscribeClock} getClockSeconds={controller.getClockSeconds} assets={mockAssets} startPosition={attempt.audioPosition || 0} completed={attempt.status === 'completed'} onPosition={value => { if (Math.abs(value - (attempt.audioPosition || 0)) >= 3) update({ audioPosition: value }); }} />}
      <section className="exam-question-workspace" aria-label="Questions and answers" ref={questionWorkspace}>
      {panels.length > 1 && <div className="exam-mobile-tabs" role="group" aria-label="Practice panels">{panels.map(tab => <button key={tab} type="button" aria-pressed={activePanel === tab} aria-controls={`exam-panel-${tab}`} onClick={() => selectPanel(tab, true)}>{tab === 'source' ? 'Passage' : tab === 'answers' ? 'Answers' : layout === 'integrated' ? 'Questions & answers' : 'Questions'}</button>)}</div>}
      <SourceAnnotations key={`${skill}:${activeSection?.id}`} sourceId={activeSection?.id || ''} skill={skill} mock={mode === 'mock'} disabled={disabled} questions={currentQuestions} focusedQuestion={focusedQuestion} onQuestionChange={setFocusedQuestion} onVocabulary={captureVocabulary} onRevealBlock={blockId => selectPanel(blockId.startsWith('passage:') ? 'source' : 'questions')} onEvidence={(id, quote) => { if (attempt) update({ evidence: { ...attempt.evidence, [id]: quote } }); }}>
        <div className={`exam-split exam-layout-${layout}${skill === 'listening' && layout === 'integrated' ? ' exam-single-panel' : ''}${skill === 'reading' && layout === 'split' ? ' exam-three-panels' : ''}`}>
          {skill === 'reading' && <div id="exam-panel-source" ref={sourcePanel} className={`exam-source-panel exam-practice-source ${activePanel === 'source' ? 'mobile-active' : ''}`}>{activeSection && !genericSectionTitle(activeSection.title, sectionLabel, activeSection.part) && <span className="exam-eyebrow">Passage {activeSection.part}</span>}<h3>{activeSection?.title}</h3>{passages.map(passage => <ReadingPassage key={passage.id} passage={passage} />)}</div>}
          <div id="exam-panel-questions" className={`exam-question-panel ${activePanel === 'questions' ? 'mobile-active' : ''}`}>
            {layout === 'integrated' ? <>{questionNavigation}{renderIntegratedQuestions()}</> : <><h3 className="exam-panel-title">Questions</h3>{currentQuestions.map(renderQuestionMaterial)}</>}
            {catalog.assets.filter(asset => asset.kind === 'image' && asset.sectionId === activeSection?.id && !embeddedAssetIds.has(asset.id) && !questions.some(question => question.assetId === asset.id)).map(asset => <ExamImage key={asset.id} asset={asset} label="Source illustration" />)}
          </div>
          {layout === 'split' && <div id="exam-panel-answers" className={`exam-question-panel exam-answer-panel ${activePanel === 'answers' ? 'mobile-active' : ''}`}><h3 className="exam-panel-title">Answers</h3>{questionNavigation}{currentQuestions.map((question, index) => renderAnswer(question, index))}</div>}
        </div>
      </SourceAnnotations>
      </section>
      <footer className="exam-submit"><span className="exam-submit-progress" role="status">{answered} / {answerSlots} answered</span><p>Submit this session to check answers and locate source evidence.</p><button type="button" className="btn primary" disabled={controller.saving} onClick={requestSubmit}><Send size={15} aria-hidden="true" />{controller.saving ? 'Saving…' : attempt?.status === 'completed' ? 'Retry submission' : 'Submit answers'}</button></footer>
      {sessionRows.some(row => row.mode === mode && row.sourceId === sourceId && row.id !== attempt?.id) && <section className="exam-previous-sessions" aria-labelledby="exam-previous-sessions-title"><h3 id="exam-previous-sessions-title">Previous sessions</h3><ExamSessionHistory sessions={sessionRows.filter(row => row.mode === mode && row.sourceId === sourceId)} currentId={attempt?.id} /></section>}
    </>}
    {sessionDialog}
    {controller.leaveDialog}
    <ModalFrame open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts" description="Tab moves between controls and arrow keys select choices. Shortcuts pause while a dialog is open."><ul className="exam-shortcut-list"><li><span><kbd>Enter</kbd> / <kbd>Shift + Enter</kbd></span>Next / previous text answer</li><li><span><kbd>Alt + →</kbd> / <kbd>Alt + ←</kbd></span>Next / previous question</li><li><span><kbd>Alt + U</kbd></span>First unanswered question</li><li><span><kbd>Ctrl / ⌘ + Enter</kbd></span>Submit answers</li>{skill === 'listening' && mode === 'practice' && <><li><span><kbd>Alt + P</kbd></span>Play / pause recording</li><li><span><kbd>Alt + [</kbd> / <kbd>Alt + ]</kbd></span>Skip back / forward 5 seconds</li></>}</ul></ModalFrame>
    <ModalFrame open={confirmSubmit} onClose={() => setConfirmSubmit(false)} title="Submit with unanswered questions?" header="Check before submitting" description={`${answerSlots - answered} answer${answerSlots - answered === 1 ? '' : 's'} still missing. Missing answers receive no marks; your current selections are kept.`} footer={<><button type="button" className="btn line" onClick={goToUnanswered}>Return to unanswered</button><button type="button" className="btn primary" disabled={controller.saving} onClick={() => { setConfirmSubmit(false); void controller.submit(); }}>Submit anyway</button></>}><p>Unanswered: {unanswered.map(question => `${questionNumberLabel(question)}${questionSlotCount(question) > 1 ? ` (${questionSlotCount(question) - questionAnsweredSlots(question, attempt?.responses[question.id])} more selection${questionSlotCount(question) - questionAnsweredSlots(question, attempt?.responses[question.id]) === 1 ? '' : 's'} needed)` : ''}`).join(', ')}</p></ModalFrame>
    <ModalFrame open={Boolean(mapPreview && mapPreview.sectionId === activeSection?.id)} onClose={closeVisual} title={mapPreview ? `${visualName(mapPreview) === 'map' ? 'Map' : 'Diagram'} reference` : 'Map reference'} size="lg"
      footer={mapPreview && <div className="exam-map-dialog-answer">
        <p><strong>{questionLabel(mapPreview)}</strong>{mapPreview.prompt && <span>{mapPreview.prompt}</span>}</p>
        <ExamAnswerInput question={mapPreview} value={attempt?.responses[mapPreview.id] || ''} disabled={disabled} compactOptions onChange={value => response(mapPreview, value)} />
        {visualGroup.length > 1 && <div className="exam-map-stepper" role="group" aria-label="Questions for this picture">
          <button type="button" className="btn line" aria-label="Previous question" disabled={visualIndex <= 0} onClick={() => stepVisual(-1)}><ChevronLeft size={16} aria-hidden="true" />Prev</button>
          <span role="status">{visualIndex + 1} of {visualGroup.length}</span>
          <button type="button" className="btn line" aria-label="Next question" disabled={visualIndex < 0 || visualIndex >= visualGroup.length - 1} onClick={() => stepVisual(1)}>Next<ChevronRight size={16} aria-hidden="true" /></button>
        </div>}
      </div>}>
      <ExamStimulus html={mapPreview?.stimulusHtml || ''} assets={catalog.assets} blockPrefix="map-preview" />
    </ModalFrame>
  </section>;
}
