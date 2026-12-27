import type { Area } from './types';

export const learnRoutes = {
  reading: '/reading/learn', listening: '/listening/learn', speaking: '/speak/learn', vocabulary: '/vocabulary/learn',
} as const;
export const isGuideRoute = (path: string) => /^\/(reading|listening|speak|vocabulary)\/learn\/?$/.test(path);

const byType: Partial<Record<Area, Record<string, string>>> = {
  reading: { 'true-false': 'r-facts', 'yes-no': 'r-views', heading: 'r-headings', matching: 'r-information',
    single: 'r-choice', multiple: 'r-multiple', summary: 'r-summary', gap: 'r-sentence', flow: 'r-flow', map: 'r-diagram' },
  listening: { single: 'l-choice', multiple: 'l-multiple', matching: 'l-match', gap: 'l-form',
    map: 'l-map', flow: 'l-flow', summary: 'l-summary' },
};

const byReason: Record<'reading' | 'listening', Map<string, string>> = {
  reading: new Map([
    ['Not Given confused with False', 'r-facts'], ['Missed paraphrase', 'r-locate'],
    ['Word limit or spelling', 'r-sentence'],
  ]),
  listening: new Map([
    ['Connected speech / linking', 'l-sound'], ['Singular / plural', 'l-sentence'],
    ['Number / spelling', 'l-form'], ['Self-correction distractor', 'l-choice'],
    ['Missed paraphrase', 'l-summary'], ['Lost concentration', 'l-signposts'],
  ]),
};

export function reasonLesson(area: 'reading' | 'listening', reason: string) {
  return byReason[area]?.get(reason);
}

export function reviewLesson(area: 'reading' | 'listening', type: string, reason = '') {
  const lesson = reasonLesson(area,reason) ?? byType[area]?.[type];
  return learnRoutes[area] + (lesson ? '?lesson=' + lesson : '');
}
