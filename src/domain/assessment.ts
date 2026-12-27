import { focusedWriting, linkedFeedback, matchesWritingExcerpt, normalizedScript, supportedWritingVersion, usableCorrection, writingBindingError } from './writingFeedback';
import { parseVocabularySuggestions, syncProductionVocabularyEvidence } from './vocabulary';
import {
  PRACTICE_MODES,
  type AssessmentCriterion,
  type AssessmentEditRow,
  type AssessmentRecord,
  type AssessmentVocabularyEvidenceRow,
  type AssessmentVocabularySuggestion,
  type Attempt,
  type ErrorItem,
  type PracticeMode,
  type SpeakingTopic,
  type StudyState,
  type WritingQuestion,
} from './state';
import { recommendationFromAssessment, syncNearestPendingPlan } from './plans';
import { wordCount, hashText, dateKey, makeId, nowIso } from './utils';

export type CriterionKey = 'TA' | 'TR' | 'CC' | 'LR' | 'GRA' | 'FC' | 'PR';

type ParsedAssessment = {
  filename: string;
  rawText: string;
  contentHash: string;
  sessionId: string;
  questionId: string;
  skill: 'writing' | 'speaking';
  part: string;
  task: string;
  practiceMode: PracticeMode;
  targetErrorIds: string[];
  reviewContractVersion: string;
  audioAssessed: boolean;
  inventedPronunciation: boolean;
  overall: string;
  candidateResponse: string;
  criteria: AssessmentCriterion[];
  summary: string;
  priorities: string;
  editNotes: string;
  rewrittenResponse: string;
  rewriteWordCount: number;
  rewriteTooShort: boolean;
  editRows: AssessmentEditRow[];
  vocabularySuggestions: string;
  vocabularySuggestionsList: AssessmentVocabularySuggestion[];
  vocabularyEvidenceRows: AssessmentVocabularyEvidenceRow[];
  rewriteExample: string;
  nextExercise: string;
};

function headingSection(text: unknown, heading: unknown): string {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const wanted = String(heading).trim().toLowerCase();
  const start = lines.findIndex(line => line.replace(/^##\s*/, '').trim().toLowerCase() === wanted && /^##\s/.test(line));
  if (start < 0) return '';
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s/.test(lines[index])) { end = index; break; }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

export function metadata(text: unknown, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = String(text || '').match(new RegExp(`^${escaped}:[ \\t]*(.*)$`, 'im'));
  return match ? match[1].trim() : '';
}

export function isBandScore(value: unknown): boolean {
  const text = String(value || '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) return false;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0 || number > 9) return false;
  return Math.abs(number * 2 - Math.round(number * 2)) < 1e-9;
}

export function isUnscoredPronunciation(name: unknown, score: unknown): boolean {
  return /pronunciation/i.test(String(name || '')) && /unscored|not scored|transcript only|no audio|not applicable|n\/a/i.test(String(score || ''));
}

function parseCriteria(text: unknown, focused?: boolean): AssessmentCriterion[] {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim())).filter(cells => {
    return cells.length >= 3 && !/^(项目|criterion)$/i.test(cells[0]) && !/^[-:]+$/.test(cells[0]) && (focused ? Boolean(cells[1]) : isBandScore(cells[1]) || isUnscoredPronunciation(cells[0], cells[1]));
  }).map(cells => ({
    name: cells[0],
    score: isUnscoredPronunciation(cells[0], cells[1]) ? 'unscored (transcript only)' : cells[1],
    evidence: cells.slice(2).join(' | '),
  }));
}

function parseEditRows(text: unknown): AssessmentEditRow[] {
  const rows = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith('|'));
  return rows.map(line => line.split('|').slice(1, -1).map(cell => cell.trim())).filter(cells => {
    return cells.length >= 4 && cells[0] && !/^[-:]+$/.test(cells[0]) && !/^(原文问题|original issue)$/i.test(cells[0]);
  }).map(cells => ({ original: cells[0], revised: cells[1], reason: cells[2], tag: cells[3] }));
}

export function scoredCriteria(assessment?: { criteria?: readonly AssessmentCriterion[]; inventedPronunciation?: boolean } | null): AssessmentCriterion[] {
  const criteria = Array.isArray(assessment?.criteria) ? assessment.criteria : [];
  return criteria.filter(item => {
    if (!isBandScore(item.score)) return false;
    if (/pronunciation/i.test(item.name) && assessment?.inventedPronunciation) return false;
    return true;
  });
}

export function reconstructAssessmentMarkdown(assessment?: Partial<AssessmentRecord> | null): string {
  const item: Partial<AssessmentRecord> = assessment || {};
  const rows = (Array.isArray(item.criteria) ? item.criteria : []).map(row => `| ${row.name || ''} | ${row.score || ''} | ${row.evidence || ''} |`).join('\n');
  const blocks = [
    item.reviewContractVersion ? `review_contract_version: ${item.reviewContractVersion}` : '',
    item.sessionId ? `session_id: ${item.sessionId}` : '',
    item.questionId ? `question_id: ${item.questionId}` : '',
    item.skill ? `skill: ${item.skill}` : '',
    item.part ? `part: ${item.part}` : '',
    item.task ? `task: ${item.task}` : '',
    item.practiceMode ? `practice_mode: ${item.practiceMode}` : '',
    item.targetErrorIds && item.targetErrorIds.length ? `target_error_ids: ${item.targetErrorIds.join(', ')}` : '',
    item.overall ? `overall: ${item.overall}` : '',
    '',
    '## Candidate response',
    '',
    item.candidateResponse || '',
    '',
    '## Criteria',
    '',
    '| Criterion | Score / Feedback | Evidence |',
    '|---|---:|---|',
    rows,
    '',
    '## Summary',
    '',
    item.summary || '',
  ];
  if (item.priorities) blocks.push('', '## Priorities', '', item.priorities);
  if (item.editNotes) blocks.push('', '## Edits', '', item.editNotes);
  if (item.rewrittenResponse) blocks.push('', '## Full rewrite', '', item.rewrittenResponse);
  if (item.vocabularySuggestions) blocks.push('', '## Vocabulary suggestions', '', item.vocabularySuggestions);
  if (item.nextExercise) blocks.push('', '## Next practice', '', item.nextExercise);
  return blocks.filter((line, index) => line !== '' || blocks[index - 1] !== '').join('\n').trim() + '\n';
}

export function parseAssessmentFile(text: unknown, filename?: string): ParsedAssessment {
  const rawText = String(text || '');
  const candidateResponse = headingSection(rawText, 'Candidate response');
  const nextExercise = headingSection(rawText, 'Next practice') || headingSection(rawText, '下一次 30 分钟练习') || metadata(rawText, 'next step');
  const rewrittenResponse = headingSection(rawText, 'Full rewrite') || headingSection(rawText, '完整改写稿') || headingSection(rawText, '完整修改稿');
  const incomingMode = metadata(rawText, 'practice_mode') || metadata(rawText, 'practiceMode');
  const practiceMode: PracticeMode = (PRACTICE_MODES as readonly string[]).includes(incomingMode) ? incomingMode as PracticeMode : 'unknown';
  const reviewContractVersion = metadata(rawText, 'review_contract_version');
  const focused = focusedWriting(practiceMode, reviewContractVersion);
  const targetErrorIds = metadata(rawText, 'target_error_ids').split(/[,;]/).map(value => value.trim()).filter(Boolean);
  const task = metadata(rawText, 'task');
  const skill = metadata(rawText, 'skill').toLowerCase() === 'speaking' ? 'speaking' : 'writing';
  const part = metadata(rawText, 'part');
  const rewriteMinimum = focused || skill === 'speaking' ? 0 : (task === 'Task 2' ? 250 : 150);
  const vocabularySuggestions = headingSection(rawText, 'Vocabulary suggestions') || headingSection(rawText, '语言积累建议');
  const vocabularySuggestionsList = parseVocabularySuggestions(vocabularySuggestions.replace(/^\|\s*type\s*\|/gim, '| Category |'));
  const vocabularyEvidenceRows = headingSection(rawText, 'Vocabulary evidence').split(/\r?\n/).filter(line => line.trim().startsWith('|')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim())).filter(cells => cells.length >= 3 && ['success', 'partial', 'failure'].includes(cells[1])).map(cells => ({ term: cells[0], result: cells[1], evidence: cells[2] }));
  const criteria = parseCriteria(headingSection(rawText, 'Criteria') || headingSection(rawText, '四项评分') || rawText, focused);
  const editNotes = headingSection(rawText, 'Edits') || headingSection(rawText, '原文问题与修改说明') || headingSection(rawText, '修改说明');
  const audioAssessed = /^speaking-3$/i.test(reviewContractVersion) && /^true$/i.test(metadata(rawText, 'audio_assessed'));
  const hasNumericPronunciation = criteria.some(item => /pronunciation/i.test(item.name) && isBandScore(item.score));
  const inventedPronunciation = hasNumericPronunciation && !audioAssessed;
  return {
    filename: filename || 'score.md',
    rawText,
    contentHash: hashText(rawText),
    sessionId: metadata(rawText, 'session_id'),
    questionId: metadata(rawText, 'question_id'),
    skill,
    part,
    task,
    practiceMode,
    targetErrorIds,
    reviewContractVersion,
    audioAssessed,
    inventedPronunciation,
    overall: metadata(rawText, 'overall') || metadata(rawText, 'estimated_task_band'),
    candidateResponse,
    criteria,
    summary: headingSection(rawText, 'Summary') || headingSection(rawText, '总体判断'),
    priorities: headingSection(rawText, 'Priorities') || headingSection(rawText, '最高优先级修改'),
    editNotes,
    rewrittenResponse,
    rewriteWordCount: wordCount(rewrittenResponse),
    rewriteTooShort: Boolean(rewrittenResponse) && wordCount(rewrittenResponse) < rewriteMinimum,
    editRows: parseEditRows(editNotes),
    vocabularySuggestions,
    vocabularySuggestionsList,
    vocabularyEvidenceRows,
    // Keep the old field for imported assessments written against the
    // previous contract. New requests use the Full rewrite section.
    rewriteExample: headingSection(rawText, '改写示例'),
    nextExercise,
  };
}

type FocusedPracticeMode = 'overview' | 'outline' | 'compare' | 'body' | 'unknown';

export function buildAssessmentRequest(
  session: Partial<Attempt> & { vocabularyTargets?: { term: string; definition?: string }[] },
  question?: Partial<WritingQuestion> | null,
): string {
  const task = String(question && question.type) === '1' ? 'Task 1' : 'Task 2';
  const mode = session.practiceMode && (PRACTICE_MODES as readonly string[]).includes(session.practiceMode) ? session.practiceMode : 'full';
  const focused = focusedWriting(mode, 'writing3');
  const targetErrors = (session.targetErrorIds || []).join(', ');
  const image = String(question && question.image || '');
  const visual = image ? `visual_file: ${image}\nvisual_attachment_required: true\nvisual_filename: ${image.split('/').pop() || ''}\n` : '';
  const scope: Record<FocusedPracticeMode, string> = {
    overview: 'Review the introduction and overview: accurate paraphrase, key trends, and a clear overview.',
    outline: task === 'Task 1'
      ? 'Review the chart outline: the main trends, two useful groups or comparisons, and relevant figures.'
      : 'Review the position and two supporting ideas: coverage of the question, a clear position, and distinct support.',
    compare: 'Review this comparison paragraph: accurate figures, meaningful comparisons, grouping, and cohesion.',
    body: 'Review this body paragraph: a clear main idea, explanation, a relevant example, and cohesion.',
    unknown: 'Review the submitted practice only; its original practice scope is unknown.',
  };
  const instructions = focused
    ? `${scope[mode as FocusedPracticeMode]} Do not assign an overall IELTS band or numeric criterion bands. Do not penalize missing sections of an entire essay or apply an entire-essay word minimum. Give focused feedback and revise only the submitted practice. Full rewrite is optional and, if supplied, must stay within this practice scope.`
    : 'Assess all four writing criteria using the official IELTS Writing Band Descriptors. For Task 2, check every part of the question, a clear position, developed ideas, and a conclusion. Produce a complete rewritten answer based on the Candidate response. Do not return only an Overview, one paragraph, an outline, a list of replacement sentences, or an unrelated model answer. The rewrite must be ready to submit in an IELTS exam: at least 150 words for Task 1 and at least 250 words for Task 2.';
  return `# IELTS Writing assessment request

review_contract_version: writing3
session_id: ${session.id}
question_id: ${question?.id ?? ''}
skill: writing
task: ${task}
practice_mode: ${mode}
target_error_ids: ${targetErrors}
word_count: ${session.words}
${visual}
## Task prompt

${question?.prompt ?? ''}

## Candidate response

${session.essay}

## Review instructions

Preserve session_id, question_id, task, practice_mode, target_error_ids, and the Candidate response exactly.
${instructions}
Quote evidence from the Candidate response for important deductions. In Edits, copy each Original issue verbatim from this script. Discuss omissions in Priorities instead. Check the targeted errors when target_error_ids are provided.
For Task 1, verify every trend, comparison, year, unit, and number against the attached visual. Never invent a number that is not shown. If the visual is unavailable, say so explicitly and do not guess Task 1 data.

Return only Markdown with the exact structure below.

review_contract_version: writing3
session_id: <same session_id>
question_id: <same question_id>
skill: writing
task: <same task>
practice_mode: <same practice_mode>
target_error_ids: <same target_error_ids>
overall: ${focused ? 'unscored (focused practice)' : '<band>'}

## Candidate response

<full response verbatim>

## Criteria

| Criterion | ${focused ? 'Feedback' : 'Score'} | Evidence |
|---|---|---|
| Task Achievement / Task Response | | |
| Coherence and Cohesion | | |
| Lexical Resource | | |
| Grammatical Range and Accuracy | | |

## Summary

Explain the main issues and cite evidence from the Candidate response.

## Priorities

List the 3-8 highest-priority changes.

## Edits

| Original issue | Revised | Reason | Error tag |
|---|---|---|---|
| | | | TA-DATA / TA-OVERVIEW / CC-ORG / LR-COL / GRA-PREP |

## Full rewrite

${focused ? 'Optional: revise only the submitted practice, with no entire-essay minimum.' : 'Write the complete revised answer from beginning to end, based on the Candidate response.'}

## Vocabulary suggestions

Select 3-8 reusable words, phrases, or sentence patterns from the corrections. Do not invent expressions unrelated to this response.
Use English only for definitions, usage explanations, examples, and tags.

| Category | Expression | Meaning / Usage | Example | Tags |
|---|---|---|---|---|
| word / phrase / sentence | | | | |

## Next practice

Give one focused practice task based on this feedback.

Official criteria: https://ielts.org/cdn/ielts-guides/ielts-writing-key-assessment-criteria.pdf
`;
}

export function buildAssessmentRequestWithVocabulary(
  session: Partial<Attempt> & { vocabularyTargets?: { term: string; definition?: string }[] },
  question?: Partial<WritingQuestion> | null,
): string {
  const request = buildAssessmentRequest(session, question);
  if (!session.vocabularyTargets?.length) return request;
  return request + `\n## Vocabulary practice targets\n\n${session.vocabularyTargets.map(target => `${target.term}: ${target.definition}`).join('\n')}\n\nAssess only these tracked expressions as used in the Candidate response. Include a Vocabulary evidence section in the returned score file. Quote an exact, unmodified substring of the response that contains the expression. Use success, partial, or failure; do not infer correct usage merely from its presence. All explanations must be English.\n\n| Expression | Result | Evidence |\n|---|---|---|\n`;
}

export function resolveAssessmentEssay(
  state: { sessions: Attempt[]; questions?: Partial<WritingQuestion>[]; speakingTopics?: Partial<SpeakingTopic>[] },
  parsed: Partial<ParsedAssessment>,
  deps?: { id?: () => string; now?: () => string },
): { session: Attempt | null; created: boolean; reason: string } {
  const services = Object.assign({ id: () => makeId('session'), now: nowIso }, deps || {});
  if (parsed.skill !== 'speaking' && !supportedWritingVersion(parsed.reviewContractVersion)) {
    return { session: null, created: false, reason: 'unsupported_version' };
  }
  if (parsed.sessionId) {
    const exact = state.sessions.find(item => item.id === parsed.sessionId);
    if (exact) {
      const mismatch = parsed.skill === 'speaking'
        ? exact.skill !== 'speaking'
        : writingBindingError(parsed, exact);
      if (mismatch) return { session: null, created: false, reason: 'source_mismatch' };
      return { session: exact, created: false, reason: 'session_id' };
    }
  }
  // Only older contracts can recover a lost copy. Never infer the source of a current export.
  if (String(parsed.reviewContractVersion).toLowerCase() === 'writing3') return { session: null, created: false, reason: 'missing_essay' };
  const candidate = normalizedScript(parsed.candidateResponse);
  if (parsed.questionId && candidate) {
    const matches = state.sessions.filter(item => (
      String(item.questionId) === String(parsed.questionId)
      && (item.skill === 'speaking') === (parsed.skill === 'speaking')
      && normalizedScript(item.essay) === candidate
    ));
    if (matches.length > 1) return { session: null, created: false, reason: 'ambiguous_source' };
    if (matches[0]) {
      if (parsed.skill !== 'speaking' && writingBindingError(parsed, matches[0])) return { session: null, created: false, reason: 'source_mismatch' };
      return { session: matches[0], created: false, reason: 'content_hash' };
    }
  }
  if (candidate && (parsed.questionId || parsed.skill === 'speaking')) {
    const writingQuestion: Partial<WritingQuestion> = (state.questions || []).find(item => String(item.id) === String(parsed.questionId)) || {};
    const speakingTopic: Partial<SpeakingTopic> = (state.speakingTopics || []).find(item => String(item.id) === String(parsed.questionId)) || {};
    const isSpeaking = parsed.skill === 'speaking';
    if (!isSpeaking && writingQuestion.type && parsed.task && parsed.task !== `Task ${writingQuestion.type}`) {
      return { session: null, created: false, reason: 'source_mismatch' };
    }
    const speakingPart = isSpeaking && ['1', '2', '3'].includes(String(parsed.part || speakingTopic.part || ''))
      ? String(parsed.part || speakingTopic.part)
      : '';
    const name = isSpeaking
      ? String(speakingTopic.name || speakingTopic.title || `Question ${parsed.questionId || ''}`.trim())
      : String(writingQuestion.name || writingQuestion.title || `Question ${parsed.questionId || ''}`.trim());
    const questionId = String(parsed.questionId || (isSpeaking ? speakingTopic.id : writingQuestion.id) || '');
    const session: Attempt = {
      id: parsed.sessionId || services.id(),
      date: services.now(),
      planDate: dateKey(services.now()),
      questionId,
      name,
      type: isSpeaking ? (speakingPart || '2') : String(writingQuestion.type || (parsed.task === 'Task 2' ? '2' : '1')),
      skill: isSpeaking ? 'speaking' : 'writing',
      part: speakingPart,
      notes: '',
      words: wordCount(parsed.candidateResponse),
      essay: String(parsed.candidateResponse || ''),
      focus: '',
      next: parsed.nextExercise || '',
      attemptKind: 'original',
      parentSessionId: null,
      assessmentId: null,
      practiceMode: isSpeaking ? parsed.practiceMode || 'unknown' : 'unknown',
      targetErrorIds: isSpeaking ? (parsed.targetErrorIds || []).slice() : [],
    };
    state.sessions.push(session);
    return { session, created: true, reason: 'candidate_response' };
  }
  return { session: null, created: false, reason: 'missing_essay' };
}

export function syncAssessmentErrors(
  state: { errors: ErrorItem[] },
  assessment: Partial<AssessmentRecord> & { id: string },
  linkedSession?: Attempt | null,
): ErrorItem[] {
  const rows = Array.isArray(assessment?.editRows) ? assessment.editRows : [];
  const sessionId = linkedSession && linkedSession.id || assessment && assessment.sessionId || null;
  rows.forEach((row, index) => {
    if (assessment.skill !== 'speaking' && (!usableCorrection(row) || !matchesWritingExcerpt(assessment, linkedSession, row.original))) return;
    const tagMatch = String(row.tag || '').match(/[A-Z]+(?:-[A-Z]+)?/);
    const code = tagMatch ? tagMatch[0] : 'REVIEW';
    const text = `${row.original || 'original'} → ${row.revised || 'revision'}${row.reason ? `: ${row.reason}` : ''}`;
    const duplicate = state.errors.find(error => error.id === `${assessment.id}-error-${index}` || (error.sourceAssessmentId === assessment.id && error.code === code && error.text === text));
    if (duplicate) return;
    state.errors.push({
      id: `${assessment.id}-error-${index}`,
      date: assessment.date || nowIso(),
      code,
      text,
      next: row.revised || '',
      sourceSessionId: sessionId,
      sourceAssessmentId: assessment.id,
      reviewCount: 0,
      lastReviewedAt: null,
      nextReviewAt: assessment.date || nowIso(),
      resolved: false,
    });
  });
  return state.errors;
}

/** Keep qualitative exercises out of scores even if the marker ignored the request. */
export function applyFeedbackScope(assessment: AssessmentRecord, session: Attempt) {
  assessment.skill = session.skill === 'speaking' ? 'speaking' : 'writing';
  if (assessment.skill === 'speaking') assessment.part = session.part || assessment.part;
  assessment.practiceMode = session.practiceMode || 'unknown';
  assessment.targetErrorIds = (session.targetErrorIds || []).slice();
  if (assessment.skill === 'writing' && focusedWriting(assessment.practiceMode, assessment.reviewContractVersion)) {
    assessment.rewriteTooShort = false;
    assessment.overall = 'unscored (focused practice)';
    assessment.criteria = (assessment.criteria || []).map(row => isBandScore(row.score) ? { ...row, score: 'Focused feedback' } : row);
  }
}

export function importAssessmentText(
  state: StudyState,
  text: unknown,
  filename?: string,
  deps?: { id?: () => string; now?: () => string },
) {
  const services = Object.assign({ id: () => makeId('assessment'), now: nowIso }, deps || {});
  const parsed = parseAssessmentFile(text, filename);
  if (/^##\s+Review instructions\s*$/im.test(parsed.rawText) || (!parsed.overall && !parsed.criteria.length && !parsed.summary && !parsed.nextExercise)) {
    return { assessment: null, session: null, duplicate: false, invalid: true as const, reason: 'This file has no overall score, criteria, or summary. It looks like a request, not a marked script.' };
  }
  const reject = (reason: string) => ({ assessment: null, session: null, duplicate: false, invalid: true as const, reason });
  const source = state.sessions.find(item => item.id === parsed.sessionId);
  const modern = parsed.reviewContractVersion.toLowerCase() === 'writing3';
  if (modern && (metadata(parsed.rawText, 'skill').toLowerCase() !== 'writing' || !parsed.questionId || !parsed.sessionId || !metadata(parsed.rawText, 'practice_mode'))) {
    return reject('Include the original writing skill, attempt, question and practice mode from the request.');
  }
  if (parsed.skill === 'writing') {
    if (!supportedWritingVersion(parsed.reviewContractVersion) || (!parsed.reviewContractVersion && /^review_contract_version:/im.test(parsed.rawText))) {
      return reject('Check the review version against the exported request.');
    }
    const headers = parsed.rawText.match(/^(?:session_id|question_id|task|skill|practice_mode|review_contract_version|target_error_ids):|^##\s+Candidate response\s*$/gim) || [];
    if (new Set(headers.map(key => key.trim().toLowerCase())).size !== headers.length) {
      return reject('This file contains repeated identifiers or responses. Import one report at a time.');
    }
  }
  if (parsed.skill === 'writing' && (source || modern)) {
    const mismatch = writingBindingError(parsed, source);
    if (mismatch) return reject(mismatch);
  }
  if (parsed.skill === 'speaking' && source && source.skill !== 'speaking') {
    return reject('This speaking report identifies a writing attempt. Check the exported request.');
  }
  const canonical = normalizedScript(parsed.rawText);
  const duplicate = state.assessments.find(item => item.contentHash === parsed.contentHash)
    || state.assessments.find(item => item.rawText && normalizedScript(item.rawText) === canonical);
  if (duplicate?.rawText && normalizedScript(duplicate.rawText) !== canonical) {
    return reject('This report conflicts with a different saved file. Check the original request.');
  }
  if (duplicate) {
    // Older imports could be stored without the essay/session link. Treat a
    // repeated import as a repair opportunity instead of returning a dead
    // rating record that can never appear beside the corresponding essay.
    const linked = duplicate.sessionId ? state.sessions.find(item => item.id === duplicate.sessionId) : null;
    if (linked) {
      if (parsed.skill === 'writing' && writingBindingError(parsed, linked)) return reject('This file is already linked to a different attempt.');
      return { assessment: duplicate, session: linked, duplicate: true, resolution: 'existing_link' };
    }
    const resolution = resolveAssessmentEssay(state, parsed, services);
    if (!resolution.session) return reject('Unable to identify one matching original attempt. Check the exported request.');
    duplicate.sessionId = resolution.session.id;
    duplicate.missingEssay = false;
    resolution.session.assessmentId ||= duplicate.id;
    const duplicateRecord = duplicate as Record<string, unknown>;
    const parsedRecord = parsed as unknown as Record<string, unknown>;
    Object.keys(parsed).forEach(key => {
      const current = duplicateRecord[key];
      if (current === undefined || current === null || current === '' || (Array.isArray(current) && !current.length)) {
        duplicateRecord[key] = parsedRecord[key];
      }
    });
    duplicate.rawText = duplicate.rawText || parsed.rawText;
    applyFeedbackScope(duplicate, resolution.session);
    syncAssessmentErrors(state, duplicate, resolution.session);
    syncProductionVocabularyEvidence(state, duplicate, resolution.session);
    return { assessment: duplicate, session: resolution.session, duplicate: true, resolution: resolution.reason };
  }
  const resolution = resolveAssessmentEssay(state, parsed, services);
  if (!resolution.session && parsed.skill === 'writing') return reject('Unable to identify one matching original attempt. Check the exported request.');
  const assessment: AssessmentRecord = Object.assign({}, parsed, {
    id: services.id(),
    date: services.now(),
    sessionId: resolution.session ? resolution.session.id : null,
    missingEssay: !resolution.session,
  });
  if (resolution.session) applyFeedbackScope(assessment, resolution.session);
  state.assessments.push(assessment);
  if (resolution.session) resolution.session.assessmentId = assessment.id;
  syncAssessmentErrors(state, assessment, resolution.session);
  if (resolution.session) syncProductionVocabularyEvidence(state, assessment, resolution.session);
  const recommendation = recommendationFromAssessment(state, assessment);
  if (recommendation) {
    recommendation.targetErrorIds = state.errors.filter(error => error.sourceAssessmentId === assessment.id && !error.resolved).map(error => error.id);
    recommendation.sourceAssessmentId = assessment.id;
  }
  const superseded = parsed.skill === 'writing' && (resolution.created || (resolution.session && state.sessions.some(item => item.parentSessionId === resolution.session?.id)));
  const updatedPlan = recommendation && !superseded ? syncNearestPendingPlan(state, recommendation, assessment.date) : null;
  return { assessment, session: resolution.session, duplicate: false, resolution: resolution.reason, ...(recommendation ? { recommendation, updatedPlan } : {}) };
}

export function assessmentSkill(
  state: { sessions?: readonly { id?: string; skill?: string }[] },
  assessment?: { skill?: string; sessionId?: string | null } | null,
): 'writing' | 'speaking' {
  if (assessment && assessment.skill === 'speaking') return 'speaking';
  const session = assessment && assessment.sessionId ? (state.sessions || []).find(item => item.id === assessment.sessionId) : null;
  return session && session.skill === 'speaking' ? 'speaking' : 'writing';
}

export function hasAudioPronunciationScore(assessment: Partial<AssessmentRecord>) {
  const rows = Array.isArray(assessment.criteria) ? assessment.criteria.filter(c =>
    typeof c?.name === 'string' && /pronunciation/i.test(c.name)) : [];
  return assessment.audioAssessed === true && !assessment.inventedPronunciation && rows.length === 1 &&
    /^pronunciation$/i.test(rows[0].name.trim()) && isBandScore(rows[0].score);
}

export function overallIsEstimated(
  assessment?: { inventedPronunciation?: boolean; criteria?: readonly { name?: string; score?: string }[] } | null,
): boolean {
  if (!assessment) return false;
  if (assessment.inventedPronunciation) return true;
  return Array.isArray(assessment.criteria) && assessment.criteria.some(item => /pronunciation/i.test(item?.name || '') && /unscored/i.test(String(item.score || '')));
}

export function assessmentPracticeMode(
  state: { sessions?: readonly { id?: string; practiceMode?: string }[] },
  assessment?: { sessionId?: string | null; practiceMode?: string } | null,
): PracticeMode {
  const session = assessment && assessment.sessionId ? (state.sessions || []).find(item => item.id === assessment.sessionId) : null;
  if (session) return session.practiceMode && (PRACTICE_MODES as readonly string[]).includes(session.practiceMode) ? session.practiceMode as PracticeMode : 'unknown';
  return assessment && assessment.practiceMode && (PRACTICE_MODES as readonly string[]).includes(assessment.practiceMode) ? assessment.practiceMode as PracticeMode : 'unknown';
}

export function assessmentIsComparable(
  state: { sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  assessment?: Partial<AssessmentRecord> | null,
): boolean {
  if (!assessment || !['full', 'timed'].includes(assessmentPracticeMode(state, assessment))) return false;
  if (assessment.skill === 'speaking') return true;
  const source = state.sessions?.find(item => item.id === assessment.sessionId);
  return linkedFeedback(assessment, source);
}

export function numericOveralls(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
  limit?: number,
) {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  return (state.assessments || []).filter(item => assessmentSkill(state, item) === wanted && assessmentIsComparable(state, item) && isBandScore(item.overall))
    .slice()
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')))
    .slice(-(limit || 8))
    .map(item => ({ overall: item.overall, estimated: overallIsEstimated(item), date: item.date, id: item.id }));
}

/** Per-assessment criterion scores for the progress chart. Skips non-numeric and transcript-only pronunciation. */
export function criterionSeries(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
  limit?: number,
) {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  const list = assessmentsForSkill(state, wanted, limit || 8, true);
  const hasAudioPronunciation = wanted === 'speaking' && list.some(assessment =>
    hasAudioPronunciationScore(assessment),
  );
  const order: CriterionKey[] = wanted === 'speaking'
    ? (hasAudioPronunciation ? ['FC', 'LR', 'GRA', 'PR'] : ['FC', 'LR', 'GRA'])
    : ['TA', 'TR', 'CC', 'LR', 'GRA'];
  return list.map((assessment) => {
    const scores: Partial<Record<CriterionKey, number | null>> = {};
    order.forEach((key) => {
      scores[key] = null;
    });
    const allowPronunciation = hasAudioPronunciationScore(assessment);
    (Array.isArray(assessment.criteria) ? assessment.criteria : []).forEach((criterion) => {
      if (!isBandScore(criterion?.score)) return;
      const key = criterionBucket(criterion.name, allowPronunciation);
      if (key && Object.prototype.hasOwnProperty.call(scores, key)) scores[key] = Number(criterion.score);
    });
    return {
      id: assessment.id,
      date: assessment.date,
      overall: assessment.overall,
      estimated: overallIsEstimated(assessment),
      scores,
    };
  });
}

export function latestCriteriaScores(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
): Partial<AssessmentRecord> | null {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  const last = (state.assessments || []).filter(item => assessmentSkill(state, item) === wanted && assessmentIsComparable(state, item))
    .slice()
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')))
    .slice(-1)[0];
  return last || null;
}

const CRITERION_LABELS: Record<CriterionKey, string> = {
  TA: 'Task achievement',
  TR: 'Task response',
  CC: 'Coherence',
  LR: 'Vocabulary',
  GRA: 'Grammar',
  FC: 'Fluency',
  PR: 'Pronunciation',
};

export function criterionLabel(key: string): string {
  return CRITERION_LABELS[key as CriterionKey] || String(key || '');
}

export function criterionBucket(name: unknown, allowPronunciation = false): CriterionKey | null {
  const text = String(name || '');
  if (/pronunciation/i.test(text) || /发音/.test(text)) return allowPronunciation ? 'PR' : null;
  if (/fluency/i.test(text) || /流利/.test(text)) return 'FC';
  if (/task achievement/i.test(text) || /任务完成/.test(text)) return 'TA';
  if (/task response/i.test(text) || /任务回应/.test(text)) return 'TR';
  if (/coheren/i.test(text) || /衔接/.test(text)) return 'CC';
  if (/lexical/i.test(text) || /词汇/.test(text)) return 'LR';
  if (/grammat/i.test(text) || /语法/.test(text)) return 'GRA';
  return null;
}

function assessmentsForSkill(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
  limit?: number,
  comparableOnly?: boolean,
): Partial<AssessmentRecord>[] {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  return (state.assessments || []).filter(item => assessmentSkill(state, item) === wanted && (!comparableOnly || assessmentIsComparable(state, item)))
    .slice()
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')))
    .slice(-(limit || 5));
}

export function criterionBands(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
  limit?: number,
): { skill: 'writing' | 'speaking'; count: number; bands: Partial<Record<CriterionKey, number>> } {
  const wanted = skill === 'speaking' ? 'speaking' : 'writing';
  const recent = assessmentsForSkill(state, wanted, limit || 5, true);
  const hasAudioPronunciation = wanted === 'speaking' && recent.some(assessment =>
    hasAudioPronunciationScore(assessment),
  );
  const order: CriterionKey[] = wanted === 'speaking'
    ? (hasAudioPronunciation ? ['FC', 'LR', 'GRA', 'PR'] : ['FC', 'LR', 'GRA'])
    : ['TA', 'TR', 'CC', 'LR', 'GRA'];
  const buckets: Partial<Record<CriterionKey, number[]>> = {};
  order.forEach(key => { buckets[key] = []; });
  recent.forEach(assessment => {
    const allowPronunciation = hasAudioPronunciationScore(assessment);
    (Array.isArray(assessment.criteria) ? assessment.criteria : []).forEach(criterion => {
      if (!isBandScore(criterion?.score)) return;
      const key = criterionBucket(criterion.name, allowPronunciation);
      if (key && buckets[key]) buckets[key]!.push(Number(criterion.score));
    });
  });
  const bands: Partial<Record<CriterionKey, number>> = {};
  order.forEach(key => {
    const values = buckets[key] || [];
    if (!values.length) return;
    bands[key] = Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100;
  });
  return { skill: wanted, count: recent.length, bands };
}

export function weakestCriterion(
  state: { assessments?: Partial<AssessmentRecord>[]; sessions?: readonly { id?: string; skill?: string; practiceMode?: string }[] },
  skill?: string,
): { key: CriterionKey; score: number; skill: 'writing' | 'speaking'; bands: Partial<Record<CriterionKey, number>> } | null {
  const report = criterionBands(state, skill, 5);
  const order: CriterionKey[] = report.skill === 'speaking' ? ['FC', 'LR', 'GRA', 'PR'] : ['TA', 'TR', 'CC', 'LR', 'GRA'];
  const entries = (Object.keys(report.bands) as CriterionKey[])
    .filter((key): key is CriterionKey => typeof report.bands[key] === 'number')
    .map(key => [key, report.bands[key] as number] as const);
  if (!entries.length) return null;
  entries.sort((left, right) => left[1] - right[1] || order.indexOf(left[0]) - order.indexOf(right[0]));
  return { key: entries[0][0], score: entries[0][1], skill: report.skill, bands: report.bands };
}
