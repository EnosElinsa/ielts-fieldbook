import type { VocabularySense } from "./types";

/** Learner-facing English word-class labels for every abbreviation found in the dictionary and curriculum data. */
const partOfSpeechLabels: Record<string, string> = {
  adj: 'adjective', adv: 'adverb', name: 'proper name', prep: 'preposition', conj: 'conjunction',
  prep_phrase: 'prepositional phrase', det: 'determiner', num: 'numeral', pron: 'pronoun', intj: 'interjection',
  n: 'noun', v: 'verb', phrase: 'phrase', symbol: 'symbol', particle: 'particle', contraction: 'contraction',
};

/**
 * The one formatter for a sense's word class. Abbreviated, hyphenated or underscored source values
 * and their spelt-out forms ("adj" and "adjective") produce the same lower-case label; unknown
 * classes are shown tidied rather than hidden, and placeholders such as "word" give an empty string.
 */
export function vocabularyPartOfSpeech(pos?: string): string {
  const value = pos?.trim().toLowerCase().replace(/[\s-]+/g, '_') || '';
  return partOfSpeechLabels[value]
    || (['word', 'other', 'unknown'].includes(value) ? '' : value.replace(/_/g, ' '));
}

/** Sentence-case word class for headings, pills and filters (for example "Prepositional phrase"). */
export function vocabularyPartOfSpeechLabel(pos?: string, fallback = ''): string {
  const label = vocabularyPartOfSpeech(pos) || fallback;
  return label.replace(/^./, char => char.toUpperCase());
}

/** Display-only cleanup: source material and learner notes are never rewritten. */
export function dictionaryDisplayText(value: string | undefined): string {
  return (value || "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(
      /\{\{(?:lb|label|context)\|en\|([^}]+)\}\}/gi,
      (_, labels: string) => labels.replace(/\|/g, ", "),
    )
    .replace(/\{\{[^}]*\}\}/g, "")
    // Strip only recognised markup. Comparisons, <=> and keyboard labels
    // such as <Ctrl> are literal text in dictionary examples.
    .replace(/<\/?(?:b|i|u|em|strong|span|small|div|p|sup|sub|ref|code|a)(?:\s[^<>]*?)?\s*\/?>/gi, "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\u00ad/g, "")
    .replace(/'{2,}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// These are import codes in source dictionaries. Preserve personal prose and
// format only complete comma-separated tags, never words inside explanations.
const importLabels = new Map<string, string>([
  ['error-lua-exec', ''], ['alt-of', 'alternative form'], ['form-of', 'word form'],
  ['not-comparable', 'not normally used in comparative or superlative forms'], ['in-plural', 'used in the plural'],
  ['plural-normally', 'usually plural'], ['plural-only', 'plural only'],
  ['with-definite-article', 'used with the definite article'], ['in-compounds', 'used in compounds'],
  ['pronunciation-spelling', 'spelling based on pronunciation'], ['noun-from-verb', 'noun derived from a verb'],
  ['no-comparative', 'no comparative'], ['singular-only', 'singular only'], ['no-plural', 'no plural'],
  ['no-past-participle', 'no past participle'], ['no-present-participle', 'no present participle'],
]);

function dictionaryLabels(sense: VocabularySense, text: string) {
  if (!sense.source?.startsWith('English Wiktionary') || !text.includes('-')) return text;
  const labels = text.split(', ').map(label => {
    if (importLabels.has(label)) return importLabels.get(label)!;
    return /^(?:with-(?:of|up|to|on|down|infinitive)|[A-Z][A-Za-z]+(?:-[A-Z][A-Za-z]+)+)$/.test(label)
      ? label.replaceAll('-', ' ') : label;
  }).filter(Boolean);
  return [...new Set(labels)].join(', ');
}

const referenceOnly = /^(?:for quotations using this term,?\s+)?(?:see(?: also)?\s+)?(?:Citations|Thesaurus|Wikisaurus|Appendix|Category)\s*:/i;
const relationLabel = /^(Meronyms?|Holonyms?|Hypernyms?|Hyponyms?|Near[- ]synonyms?|Synonyms?|Antonyms?|Coordinate terms?|Related terms?|Derived terms?)\s*:\s*(.+)$/i;

/** Use the same exclusions for displayed examples, audio and newly generated exercises. */
export function dictionaryExampleText(value: string | undefined) {
  const cleaned = dictionaryDisplayText(value);
  return referenceOnly.test(cleaned) || relationLabel.test(cleaned) ? '' : cleaned;
}

export function isDictionaryExcerpt(sense: VocabularySense) {
  if (!sense.source?.startsWith('English Wiktionary')) return false;
  // Historic spellings and omitted stretches of a quotation are useful reading
  // material. They can make an isolated gap or a spoken model misleading.
  return /\[\s*(?:…|\.{3})\s*\]|\{\{\.\.\.\}\}|ſ|\b(?:thou|thee|thy|thine|hath|doth)\b/i.test(sense.example);
}

export function vocabularySensePresentation(sense: VocabularySense, previousExample?: string): {
  definition: string;
  example: string;
  usage: string;
  register: string;
  relations: { label: string; values: string[] }[];
} {
  const relations: { label: string; values: string[] }[] = [];
  const extract = (value: string | undefined) => {
    const cleaned = dictionaryDisplayText(value);
    if (referenceOnly.test(cleaned)) return "";
    const relation = cleaned.match(relationLabel);
    if (!relation) return cleaned;
    const values = relation[2]
      .split(/[,;·]/)
      .map((part) => part.trim())
      .filter((part) => part && !referenceOnly.test(part));
    if (values.length) {
      relations.push({
        label: relation[1].replace(/^./, (c) => c.toUpperCase()),
        values: [...new Set(values)],
      });
    }
    return "";
  };
  const example = extract(sense.example);
  if (example && previousExample && relationLabel.test(dictionaryDisplayText(previousExample))) {
    extract(previousExample);
  }
  const usage = dictionaryLabels(sense, extract(sense.usage));
  const selectionMetadata = sense.source !== 'Personal note' && sense.editorial && /^(?:Recommended learning meaning selected from the chapter topic;|Common learner sense selected in place of |Selected the .+ rather than )/.test(usage);
  return {
    definition: dictionaryDisplayText(sense.definition),
    example,
    usage:
      selectionMetadata || /^(usually|often|sometimes|chiefly|especially|typically)[.,;:]?$/i.test(
        usage,
      )
        ? ""
        : usage,
    register: dictionaryLabels(sense, dictionaryDisplayText(sense.register)),
    relations,
  };
}
