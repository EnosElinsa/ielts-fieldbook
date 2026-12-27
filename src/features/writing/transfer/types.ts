export type Decision = {
  question: string;
  options: [string, string] | [string, string, string];
  correct: number;
  why: string;
  retry: string;
};

export type Material = {
  id: string;
  source: string;
  table?: { headings: string[]; rows: string[][] };
  goal: string;
  hint: string;
  decision: Decision;
  // An optional second decision checks a different prerequisite on the same material.
  followUp?: Decision;
  example: string;
  alternative: string;
  check: string;
};

export type Skill = {
  title: string;
  reason: string;
  demonstration: string;
  practice: Material;
  checks: [Material, Material];
};
