export type Area = 'reading' | 'listening' | 'speaking' | 'vocabulary';
export type Item = {
  id: string;
  prompt: string; // precise question or speaking task
  source?: string; // passage or scenario, hidden until response for listening
  visual?: string[][]; // table with header row, for prompts requiring layout
  hint: string;
  options?: string[]; // SINGLE choice, correct index below. Otherwise typed response.
  correct?: number;
  accepted?: string[]; // exact normalized alternatives, omit for open production
  explain: string; // why, cite a specific source detail or example, revealed only after response
  retry: string; // feedback on wrong choice, no answer giveaway
  example?: string; // one possible response, required for open speaking/vocabulary
  check: string; // what to verify in own response, e.g. exact evidence
  follow?: string; // speaking follow-up answered separately before model if provided
};
export type Lesson = {
  id: string; // short stable route slug, prefix r- l- s- v-
  group: string; // for example Part 1
  title: string;
  goal: string;
  steps: [string, string, string]; // how to do this in an exam
  demo: string; // worked reasoning on a DIFFERENT prompt
  trap: string; // typical error
  minutes: number;
  target: string; // existing bank e.g. /reading?type=gap
  targetLabel: string;
  items: [Item, Item, Item]; // supported practice, two distinct checks
};
