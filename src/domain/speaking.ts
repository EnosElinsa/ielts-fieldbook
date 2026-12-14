import { normalizeDraft, type Attempt, type Draft, type SpeakingTopic } from './state';
import { hashText, splitList } from './utils';
import { termOccurs } from './vocabulary';

export type SpeakingPrompt = {
  part: string;
  promptKey: string;
  promptText: string;
  promptIndex: number;
};

export type SpeakingCoverageStatus = 'unseen' | 'prepared' | 'practiced' | 'assessed';

export type SpeakingSessionInput = Partial<Attempt> & {
  vocabularyTargets?: { term: string; definition?: string }[];
};

export function speakingPrompts(topic?: Partial<SpeakingTopic> | null, part?: string | number): SpeakingPrompt[] {
  if (!topic) return [];
  const resolved = String(part || topic.part || '2');
  const texts = resolved === '1'
    ? (splitList(topic.questions).length ? splitList(topic.questions) : [topic.title])
    : resolved === '3'
      ? (splitList(topic.part3 || topic.questions).length ? splitList(topic.part3 || topic.questions) : ['Take the long turn a step further.'])
      : [[topic.cueCard || topic.title, ...splitList(topic.bullets)].filter(Boolean).join('\n')];
  const seen = new Map<string, number>();
  return texts.filter((value): value is string => Boolean(value)).map((promptText, promptIndex) => {
    const identity = String(promptText).trim();
    const occurrence = seen.get(identity) || 0;
    seen.set(identity, occurrence + 1);
    return { part: resolved, promptKey: `${resolved}:${hashText(identity)}:${occurrence}`, promptText: identity, promptIndex };
  });
}

export function speakingResponseDraft(raw: unknown, promptKey?: string): Draft {
  const topicDraft = normalizeDraft(raw);
  return promptKey ? normalizeDraft(topicDraft.responses?.[promptKey]) : topicDraft;
}

export function updateSpeakingResponse(raw: unknown, patch?: Partial<Draft> | null): Draft {
  const topicDraft = normalizeDraft(raw);
  if (!patch?.promptKey) return normalizeDraft({ ...topicDraft, ...patch });
  const current = speakingResponseDraft(topicDraft, patch.promptKey);
  const response = normalizeDraft({ ...current, ...patch, text: '' });
  return normalizeDraft({ ...topicDraft, responses: { ...topicDraft.responses, [patch.promptKey]: response } });
}

export function numberedList(items: unknown): string {
  return splitList(items).map((item, index) => `${index + 1}. ${item}`).join('\n');
}

export function bulletList(items: unknown): string {
  return splitList(items).map(item => `- ${item}`).join('\n');
}

export function speakingTopicPrompt(topic?: Partial<SpeakingTopic> | null, part?: string | number): string {
  const card: Partial<SpeakingTopic> = topic && typeof topic === 'object' ? topic : {};
  const resolved = String(part || card.part || '');
  const blocks: string[] = [];
  if (card.title) blocks.push(String(card.title).trim());
  if (resolved === '1') {
    const questions = numberedList(card.questions);
    if (questions) blocks.push(questions);
  } else if (resolved === '3') {
    if (card.cueCard) blocks.push(String(card.cueCard).trim());
    const follow = numberedList(card.part3 || card.questions);
    if (follow) blocks.push(follow);
  } else {
    if (card.cueCard) blocks.push(String(card.cueCard).trim());
    const bullets = bulletList(card.bullets);
    if (bullets) blocks.push(bullets);
    const follow = numberedList(card.part3);
    if (follow) blocks.push(`Part 3\n\n${follow}`);
    if (!card.cueCard && !bullets) {
      const questions = numberedList(card.questions);
      if (questions) blocks.push(questions);
    }
  }
  return blocks.filter(Boolean).join('\n\n');
}

export function buildSpeakingAssessmentRequest(
  session?: SpeakingSessionInput | null,
  topic?: Partial<SpeakingTopic> | null,
  options?: { audioAssessed?: boolean },
): string {
  const source: SpeakingSessionInput = session && typeof session === 'object' ? session : {};
  const card: Partial<SpeakingTopic> = topic && typeof topic === 'object' ? topic : {};
  const part = ['1', '2', '3'].includes(String(source.part ?? card.part ?? '')) ? String(source.part ?? card.part) : String(source.part || card.part || '');
  const questionId = source.questionId != null && String(source.questionId) !== '' ? source.questionId : (card.id || '');
  const mode = source.practiceMode || 'full';
  const prompt = source.promptText || speakingTopicPrompt(card, part);
  const audioPresent = Boolean(source.audioId);
  const audioAssessed = Boolean(options?.audioAssessed);
  const contractVersion = audioAssessed ? 'speaking-3' : 'speaking-2';
  const pronunciationRule = audioAssessed
    ? '3. Score Pronunciation using the attached candidate audio recording alongside the transcript. If audio is missing or unreadable, mark Pronunciation as "unscored (transcript only)" instead of guessing.'
    : '3. Pronunciation MUST be recorded as "unscored (transcript only)" because audio is not attached to this Markdown request. Do not invent a Pronunciation band.';
  const overallRule = audioAssessed
    ? '4. Compute overall across all four criteria (Fluency and Coherence, Lexical Resource, Grammatical Range and Accuracy, and Pronunciation). Attach or upload the audio file together with this Markdown request.'
    : '4. Estimate overall from Fluency and Coherence, Lexical Resource, and Grammatical Range and Accuracy only, and say explicitly that overall is estimated because Pronunciation is unscored (transcript only).';
  const pronunciationRow = audioAssessed
    ? '| Pronunciation | | |'
    : '| Pronunciation | unscored (transcript only) | No audio attached to this request; transcript only. |';
  const summaryInstruction = audioAssessed
    ? 'Explain the main score-limiting issues across all four criteria and cite evidence from the Candidate response and audio.'
    : 'Explain the main score-limiting issues, cite evidence from the Candidate response, and state that overall is estimated from the three scored criteria because Pronunciation is unscored (transcript only).';
  return `# IELTS Speaking assessment request

review_contract_version: ${contractVersion}
skill: speaking
part: ${part}
session_id: ${source.id}
question_id: ${questionId}
${source.promptKey ? `prompt_key: ${source.promptKey}\nprompt_index: ${source.promptIndex}\n` : ''}practice_mode: ${mode}
target_error_ids: ${(source.targetErrorIds || []).join(', ')}
audio_present: ${audioPresent ? 'true' : 'false'}
${audioAssessed ? 'audio_assessed: true\n' : ''}
## Topic prompt

${prompt}

## Notes

${source.notes || ''}

## Candidate response

${source.essay || ''}

## Review instructions

Follow these steps in order:
1. Preserve session_id, question_id, skill, part, practice_mode, target_error_ids, audio_present${audioAssessed ? ', audio_assessed' : ''}, and the Candidate response exactly.
2. Score Fluency and Coherence, Lexical Resource, and Grammatical Range and Accuracy, and record Pronunciation, using the official IELTS Speaking Band Descriptors: https://ielts.org/cdn/ielts-guides/ielts-speaking-band-descriptors.pdf
${pronunciationRule}
${overallRule}
5. Quote or identify evidence from the Candidate response for important deductions. Check the targeted errors when target_error_ids are provided.
6. Produce a complete spoken rewrite the candidate could say aloud. Do not return only an outline, a list of replacement sentences, or an unrelated model answer.
7. Suggested error tags: FC-HES, FC-DEV, LR-COL, GRA-TENSE.

Return only Markdown with the exact structure below.

review_contract_version: ${contractVersion}
session_id: <same session_id>
question_id: <same question_id>
skill: speaking
part: <same part>
practice_mode: <same practice_mode>
target_error_ids: <same target_error_ids>
${audioAssessed ? 'audio_assessed: true\n' : ''}overall: ${audioAssessed ? '<band across all four scored criteria>' : '<estimated band from the three scored criteria; Pronunciation is unscored (transcript only)>'}

## Candidate response

<full transcript verbatim>

## Criteria

| Criterion | Score | Evidence |
|---|---:|---|
| Fluency and Coherence | | |
| Lexical Resource | | |
| Grammatical Range and Accuracy | | |
${pronunciationRow}

## Summary

${summaryInstruction}

## Priorities

List the 3-8 highest-priority changes.

## Edits

| Original issue | Revised | Reason | Error tag |
|---|---|---|---|
| | | | FC-HES / FC-DEV / LR-COL / GRA-TENSE |

## Full rewrite

Write the complete spoken rewrite from beginning to end, based on the Candidate response. It must be something the candidate could say aloud.

## Vocabulary suggestions

Use English only for definitions, usage explanations, examples, and tags.

Select 3-8 reusable words, phrases, or sentence patterns from the corrections and spoken rewrite. Do not invent expressions unrelated to this response.

| Category | Expression | Meaning / Usage | Example | Tags |
|---|---|---|---|---|
| word / phrase / sentence | | | | |

## Next practice

Give one 30-minute speaking practice task for this part.

Official criteria: https://ielts.org/cdn/ielts-guides/ielts-speaking-band-descriptors.pdf
${source.vocabularyTargets?.length ? `\n## Vocabulary practice targets\n\n${source.vocabularyTargets.map(target => `${target.term}: ${target.definition}`).join('\n')}\n\nReturn a Vocabulary evidence section for these tracked expressions. Quote an exact substring of the Candidate response containing each expression. Use success, partial or failure only when the use is supported by that evidence.\n\n| Expression | Result | Evidence |\n|---|---|---|\n` : ''}
`;
}

const SPEAKING_FILLERS = [
  'you know',
  'sort of',
  'kind of',
  'i mean',
  'actually',
  'basically',
  'um',
  'uh',
  'er',
  'ah',
  'like',
];

export function calculateSpeakingWpm(transcript: unknown, durationSec: number): number | null {
  if (!Number.isFinite(durationSec) || durationSec < 5) return null;
  const words = String(transcript || '').trim().split(/\s+/).filter(Boolean).length;
  if (words <= 0) return null;
  return Math.round((words / durationSec) * 60);
}

export function analyzeSpeakingFillers(transcript: unknown): { total: number; counts: Record<string, number> } {
  const text = String(transcript || '').toLowerCase();
  const counts: Record<string, number> = {};
  let total = 0;
  if (!text.trim()) return { total, counts };
  for (const filler of SPEAKING_FILLERS) {
    const pattern = new RegExp(`\\b${filler.replace(/\s+/g, '\\s+')}\\b`, 'gi');
    const matches = text.match(pattern);
    if (matches && matches.length) {
      counts[filler] = matches.length;
      total += matches.length;
    }
  }
  return { total, counts };
}

export function findSavedVocabularyInTranscript<T extends { term?: string; tags?: string[]; senses?: { pos?: string }[] }>(
  transcript: unknown,
  entries?: readonly T[] | null,
): T[] {
  const text = String(transcript || '');
  if (!text.trim() || !Array.isArray(entries) || !entries.length) return [];
  return entries.filter(entry => entry && entry.term && !entry.tags?.includes('archived') && termOccurs(text, entry.term, entry.senses?.[0]?.pos));
}

export function draftIsPrepared(value: unknown): boolean {
  const draft = normalizeDraft(value);
  return Boolean(String(draft.text || '').trim() || String(draft.transcript || '').trim() || String(draft.notes || '').trim() || Object.values(draft.responses || {}).some(draftIsPrepared));
}

export function speakingCoverage(
  state: {
    stories?: { topicIds?: unknown }[];
    sessions?: { skill?: string; questionId?: unknown; assessmentId?: unknown }[];
    drafts?: Record<string, unknown>;
  } | null | undefined,
  topicId: string | number,
): SpeakingCoverageStatus {
  const id = String(topicId ?? '');
  const source = state && typeof state === 'object' ? state : {};
  const stories = Array.isArray(source.stories) ? source.stories : [];
  const sessions = Array.isArray(source.sessions) ? source.sessions : [];
  const draft = normalizeDraft(source.drafts && source.drafts[id]);
  const prepared = stories.some(story => splitList(story && story.topicIds).includes(id))
    || draftIsPrepared(draft);
  const speakingSessions = sessions.filter(session => session && session.skill === 'speaking' && String(session.questionId) === id);
  if (speakingSessions.some(session => session.assessmentId)) return 'assessed';
  if (speakingSessions.length) return 'practiced';
  if (prepared) return 'prepared';
  return 'unseen';
}

export function speakingCoverageCounts(
  state: Parameters<typeof speakingCoverage>[0],
  topics?: readonly { id: string | number }[] | null,
): Record<SpeakingCoverageStatus, number> {
  const counts: Record<SpeakingCoverageStatus, number> = { unseen: 0, prepared: 0, practiced: 0, assessed: 0 };
  (topics || []).forEach(topic => {
    const status = speakingCoverage(state, topic.id);
    if (counts[status] != null) counts[status] += 1;
  });
  return counts;
}
