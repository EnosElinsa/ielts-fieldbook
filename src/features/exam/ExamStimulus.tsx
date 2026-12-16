import { Fragment, createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { InlineLoadingState, StateMessage } from '../../components/AsyncState';
import type { ExamAsset } from '../../domain/exam/types';
import { useExamAsset } from './useExamCatalog';
import { AnnotatedText } from './SourceAnnotations';
import { examGapMatches, examGapNumber } from './questionPresentation';
import { stimulusDocument } from './stimulusDocument';
import { stimulusChoiceBank } from './stimulusChoiceBank';

const EMPTY_ASSETS: ExamAsset[] = [];

const WHITESPACE_ONLY = /^[\s\u00a0]*$/;
const isBlankNode = (node: Node | null) =>
  !!node &&
  (node.nodeType === Node.TEXT_NODE
    ? WHITESPACE_ONLY.test(node.textContent || '')
    : node instanceof Element &&
      ['span', 'strong', 'b', 'em', 'i', 'u'].includes(node.tagName.toLowerCase()) &&
      WHITESPACE_ONLY.test(node.textContent || '') &&
      !node.querySelector('img,br'));
const isImageNode = (node: Node | null) =>
  node instanceof Element &&
  (node.tagName.toLowerCase() === 'img' ||
    (['span', 'p', 'div'].includes(node.tagName.toLowerCase()) &&
      node.childNodes.length === 1 &&
      node.firstChild instanceof Element &&
      node.firstChild.tagName.toLowerCase() === 'img'));
const nearestContent = (start: Node, step: 'previousSibling' | 'nextSibling') => {
  let sibling = start[step];
  while (isBlankNode(sibling)) sibling = sibling![step];
  return sibling;
};
/** Spacer text (mostly &nbsp;) beside an image only pushes the picture around. Nothing is removed from the DOM, so source block IDs keep their indices. */
function isImageSpacer(node: Node): boolean {
  return isBlankNode(node) && (isImageNode(nearestContent(node, 'previousSibling')) || isImageNode(nearestContent(node, 'nextSibling')));
}
function repeatsPreviousImage(node: Element): boolean {
  const source = node.getAttribute('src') || '';
  const previous = nearestContent(node, 'previousSibling');
  return !!source && previous instanceof Element && previous.tagName.toLowerCase() === 'img' && previous.getAttribute('src') === source;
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

/** Catalog load state, so an image that has not arrived yet explains itself and can be retried. */
export type ExamCatalogStatus = { loading: boolean; error: string; onRetry: () => void };

function MissingSourceImage({ status, inline }: { status?: ExamCatalogStatus; inline?: boolean }) {
  if (status?.error)
    return <StateMessage inline={inline} kind="error" message={`The source image could not load. ${status.error}`} onRetry={status.onRetry} retryLabel="Retry source" />;
  if (status?.loading) return <InlineLoadingState message="Loading source image…" onRetry={status.onRetry} retryLabel="Retry source" />;
  return (
    <span className="exam-missing-image">
      Source image unavailable.
      {status && (
        <button type="button" className="btn line" onClick={status.onRetry}>
          Retry source
        </button>
      )}
    </span>
  );
}

export function ExamImage({
  asset,
  label,
  inline = false,
  status,
  expected = false,
}: {
  asset?: ExamAsset;
  label: string;
  inline?: boolean;
  status?: ExamCatalogStatus;
  expected?: boolean;
}) {
  const { url, error, reload } = useExamAsset(asset);
  const [failedImage, setFailedImage] = useState<string | null>(null);
  const retry = () => {
    setFailedImage(null);
    reload();
  };
  const imageError =
    error || (failedImage === `${asset?.id}:${url}` ? 'The source image could not load. Check your connection and retry.' : '');
  const image = <img src={url} alt={label} onError={() => setFailedImage(`${asset?.id}:${url}`)} />;
  if (inline)
    return imageError ? (
      <StateMessage inline kind="error" message={imageError} onRetry={retry} retryLabel="Retry image" />
    ) : url ? (
      <span className="exam-figure exam-inline-figure">{image}</span>
    ) : asset ? (
      <InlineLoadingState message="Loading source image…" onRetry={retry} retryLabel="Retry image" />
    ) : expected && status ? (
      <MissingSourceImage status={status} inline />
    ) : null;
  return imageError ? (
    <StateMessage kind="error" message={imageError} onRetry={retry} retryLabel="Retry image" />
  ) : url ? (
    <figure className="exam-figure">{image}</figure>
  ) : asset ? (
    <InlineLoadingState message="Loading source image…" onRetry={retry} retryLabel="Retry image" />
  ) : expected && status ? (
    <MissingSourceImage status={status} />
  ) : null;
}

// Source HTML is converted into React nodes through a restricted tag/attribute list.
export function examStimulusBlockIds(html: string, blockPrefix: string): string[] {
  const parsed = stimulusDocument(html);
  const blocks: string[] = [];
  const visit = (node: Node, key: string) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent || '';
      let offset = 0;
      for (const match of examGapMatches(text)) {
        // Bracket blanks used to be one annotated text node. Keep its old ID
        // eligible so a saved note remains in the list if its text is now an input.
        if (match[2]) blocks.push(`${blockPrefix}:${key}:0`);
        if (match.index! > offset) blocks.push(`${blockPrefix}:${key}:${offset}`);
        offset = match.index! + match[0].length;
      }
      if (offset < text.length) blocks.push(`${blockPrefix}:${key}:${offset}`);
    } else if (
      node instanceof Element &&
      !['img', 'script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'].includes(node.tagName.toLowerCase())
    ) {
      Array.from(node.childNodes).forEach((child, index) => visit(child, `${key}-${index}`));
    }
  };
  Array.from(parsed.body.childNodes).forEach((node, index) => visit(node, String(index)));
  return [...new Set(blocks)];
}

export function ExamStimulus({
  html,
  assets = EMPTY_ASSETS,
  renderGap,
  blockPrefix = 'stimulus',
  version = '',
  status,
}: {
  html: string;
  assets?: ExamAsset[];
  renderGap?: (number: number) => ReactNode;
  blockPrefix?: string;
  version?: string;
  status?: ExamCatalogStatus;
}) {
  const retryRef = useRef(status?.onRetry);
  retryRef.current = status?.onRetry;
  const hasStatus = Boolean(status);
  const statusLoading = Boolean(status?.loading);
  const statusError = status?.error || '';
  const hasGapRenderer = Boolean(renderGap);
  const nodes = useMemo(() => {
    const document = stimulusDocument(html);
    const noteParagraph = (node: Element) =>
      node.tagName.toLowerCase() === 'p' &&
      !node.closest('td,th') &&
      /(?:^|[\n\r])\s*[·•●]/.test((node.innerHTML || '').replace(/<br\s*\/?\s*>/gi, '\n').replace(/<[^>]+>/g, ''));
    const hasNotes = Array.from(document.body.children).some(noteParagraph);
    const allowed = new Set([
      'p', 'div', 'span', 'strong', 'b', 'em', 'i', 'u', 'br', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'ul', 'ol', 'li', 'h3', 'h4', 'h5', 'blockquote', 'sup', 'sub',
    ]);
    const convert = (node: Node, key: string, hiddenPrefixLength = 0): ReactNode => {
      if (node.nodeType === Node.TEXT_NODE) {
        // Returning null keeps every sibling's child index (and so its saved block ID).
        if (isImageSpacer(node)) return null;
        const text = node.textContent || '';
        const result: ReactNode[] = [];
        let offset = 0;
        for (const match of examGapMatches(text)) {
          if (match.index! > offset)
            result.push(
              <AnnotatedText
                key={`${key}:${offset}`}
                blockId={`${blockPrefix}:${key}:${offset}`}
                text={text.slice(offset, match.index)}
                version={version}
                hiddenPrefixLength={Math.max(0, hiddenPrefixLength - offset)}
              />,
            );
          const gapNum = examGapNumber(match);
          const fallback = match[2] ? match[0] : `[${gapNum}]`;
          result.push(
            hasGapRenderer ? (
              <InlineGapSlot key={`${key}:gap:${match.index}`} number={gapNum} fallback={fallback} />
            ) : (
              <span key={`${key}:gap:${match.index}`} className="exam-inline-gap" data-exam-gap={gapNum} tabIndex={-1}>
                {fallback}
              </span>
            ),
          );
          offset = match.index! + match[0].length;
        }
        if (offset < text.length)
          result.push(
            <AnnotatedText
              key={`${key}:${offset}`}
              blockId={`${blockPrefix}:${key}:${offset}`}
              text={text.slice(offset)}
              version={version}
              hiddenPrefixLength={Math.max(0, hiddenPrefixLength - offset)}
            />,
          );
        return result;
      }
      if (!(node instanceof Element)) return null;
      const tag = node.tagName.toLowerCase();
      if (tag !== 'img' && isImageSpacer(node)) return null;
      const tableLine = tag === 'p' && ['td', 'th'].includes(node.parentElement?.tagName.toLowerCase() || '');
      if (['p', 'div'].includes(tag) && !node.textContent?.trim() && !node.querySelector('img'))
        return tableLine ? (
          <span key={key} className="exam-table-break" aria-hidden="true">
            {' '}
          </span>
        ) : null;
      if (tag === 'img') {
        if (repeatsPreviousImage(node)) return null;
        const source = node.getAttribute('src') || '';
        const asset = source.startsWith('exam-asset:')
          ? assets.find(row => row.id === source.slice('exam-asset:'.length) && row.kind === 'image')
          : undefined;
        return asset ? (
          <ExamImage inline key={key} asset={asset} label={node.getAttribute('alt') || 'Source diagram'} />
        ) : (
          <MissingSourceImage
            key={key}
            inline
            status={hasStatus ? { loading: statusLoading, error: statusError, onRetry: () => retryRef.current?.() } : undefined}
          />
        );
      }
      if (['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'].includes(tag)) return null;
      if (tag === 'table') {
        const bank = stimulusChoiceBank(node, key);
        if (bank)
          return (
            <ul key={key} className="exam-choice-bank" aria-label="Answer choices">
              {bank.map(choice => (
                <li key={choice.code.key}>
                  <span className="exam-choice-bank-code">
                    <AnnotatedText blockId={`${blockPrefix}:${choice.code.key}:0`} text={choice.code.text} version={version} trimWhitespace />
                  </span>{' '}
                  <span>
                    {choice.description.map((fragment, index) => (
                      <Fragment key={fragment.key}>
                        <AnnotatedText blockId={`${blockPrefix}:${fragment.key}:0`} text={fragment.text} version={version} trimWhitespace />
                        {index < choice.description.length - 1 &&
                        (/\s$/.test(fragment.text) || /^\s/.test(choice.description[index + 1].text))
                          ? ' '
                          : null}
                      </Fragment>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          );
      }
      if (noteParagraph(node)) {
        // Wrap printed note lines while keeping their original child-index keys:
        // saved annotations still point to exactly the same source text blocks.
        const lines: { nodes: { node: Node; key: string }[]; text: string }[] = [{ nodes: [], text: '' }];
        Array.from(node.childNodes).forEach((child, index) => {
          if (child instanceof Element && child.tagName.toLowerCase() === 'br') lines.push({ nodes: [], text: '' });
          else {
            const line = lines[lines.length - 1];
            line.nodes.push({ node: child, key: `${key}-${index}` });
            line.text += child.textContent || '';
          }
        });
        const regions: ReactNode[] = [];
        let items: { key: number; content: ReactNode[]; nested: ReactNode[] }[] = [];
        const flush = () => {
          if (items.length)
            regions.push(
              <ul key={`list-${items[0].key}`} className="exam-note-list">
                {items.map(item => (
                  <li key={item.key} className="exam-note-item">
                    {item.content}
                    {item.nested.length > 0 && <ul className="exam-note-sublist">{item.nested}</ul>}
                  </li>
                ))}
              </ul>,
            );
          items = [];
        };
        lines.forEach((line, index) => {
          if (!line.text.trim()) return;
          const marker = /^\s*([·•●]|-(?=\s|\p{L}))\s*/u.exec(line.text);
          // Hide only the printed marker. Its original characters remain in the
          // source block DOM/registry, preserving saved annotation range offsets.
          let prefix = marker?.[0].length || 0;
          const content = line.nodes.map(child => {
            const hidden = prefix;
            prefix = Math.max(0, prefix - (child.node.textContent?.length || 0));
            return convert(child.node, child.key, hidden);
          });
          if (marker?.[1] === '-' && items.length) items[items.length - 1].nested.push(<li key={index}>{content}</li>);
          else if (marker) items.push({ key: index, content, nested: [] });
          else {
            flush();
            regions.push(
              <span key={`title-${index}`} className="exam-note-section-title">
                {content}
              </span>,
            );
          }
        });
        flush();
        return (
          <div key={key} className="exam-note-lines">
            {regions}
          </div>
        );
      }
      let prefix = hiddenPrefixLength;
      const children = Array.from(node.childNodes).map((child, index) => {
        const hidden = prefix;
        prefix = Math.max(0, prefix - (child.textContent?.length || 0));
        return convert(child, `${key}-${index}`, hidden);
      });
      if (!allowed.has(tag)) return children;
      const props: Record<string, unknown> = {};
      if (tag === 'td' || tag === 'th') {
        const span = Number(node.getAttribute('colspan'));
        if (span > 0 && span < 20) props.colSpan = span;
        const row = Number(node.getAttribute('rowspan'));
        if (row > 0 && row < 20) props.rowSpan = row;
      }
      if (tag === 'span' && node.textContent?.trim() === 'NB' && node.parentElement?.tagName === 'P')
        props.className = 'exam-instruction-label';
      if (hasNotes && node.parentElement === document.body && tag === 'div' && !node.querySelector('p,div,table,img,br') && node.textContent!.trim().length < 100)
        props.className = 'exam-note-title';
      if (tag === 'table') {
        const columns = Math.max(
          1,
          ...Array.from(node.querySelectorAll('tr')).map(row =>
            Array.from(row.children).reduce((count, cell) => count + Math.max(1, Math.min(20, Number(cell.getAttribute('colspan')) || 1)), 0),
          ),
        );
        props.style = { '--exam-table-columns': columns };
      }
      if (tableLine) {
        props.className = 'exam-table-line';
        children.push(' ');
      }
      return (
        <SourceTag key={key} tag={tag} props={props}>
          {children}
        </SourceTag>
      );
    };
    return Array.from(document.body.childNodes).map((node, index) => convert(node, String(index)));
  }, [html, assets, hasGapRenderer, blockPrefix, version, hasStatus, statusLoading, statusError]);
  return (
    <GapRendererContext.Provider value={renderGap}>
      <div className="exam-stimulus">{nodes}</div>
    </GapRendererContext.Provider>
  );
}

function SourceTag({ tag, props, children }: { tag: string; props: Record<string, unknown>; children: ReactNode }) {
  if (tag === 'br') return <br />;
  if (tag === 'table') return <ExamTable props={props}>{children}</ExamTable>;
  const Tag = tag as 'div';
  return <Tag {...props}>{children}</Tag>;
}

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
  return (
    <div className="exam-table-frame">
      {overflow && <p className="exam-table-hint">Scroll horizontally to see all columns.</p>}
      <div
        ref={scroll}
        className="exam-table-scroll"
        role={overflow ? 'region' : undefined}
        aria-label={overflow ? 'Question table' : undefined}
        tabIndex={overflow ? 0 : undefined}
      >
        <table {...props}>{children}</table>
      </div>
    </div>
  );
}
