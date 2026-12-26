import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { WritingQuestion } from '../../domain/state';
import { formatLabel } from '../../lib/format';

type Step = [title: string, instruction: string];

function reportPlan(format?: string): Step[] {
  const chart = formatLabel(format).toLowerCase();
  const intro: Step = ['Introduce the visual', 'Use one sentence to say what is shown, where and when. Keep the original units and use the dates to choose your tense.'];
  if (chart.includes('map')) return [
    ['Orient yourself', 'Check the dates and compass. Find one feature that stays in the same place and use it as a reference point.'],
    intro,
    ['Summarise the transformation', 'What has the area become? Identify the biggest changes in land use and one feature that remains.'],
    ['Compare by area', 'Divide the site along a road or river. Give each area a paragraph. Say what replaced what and where, using the same reference point.'],
  ];
  if (chart.includes('process')) return [
    ['Trace the arrows', 'Locate the first input and final output. Does the last stage feed back into the first? Count the main stages.'],
    intro,
    ['Describe the whole process', 'Identify the starting point, outcome and whether the sequence repeats. Mention the main phases before describing individual steps.'],
    ['Follow the sequence', 'Split the stages where the material changes form. For manufacturing, try “is heated”. For a natural process, name what grows or moves.'],
  ];
  const focus = chart.includes('pie') ? 'Check what each whole represents. Compare the largest and smallest shares across the charts.'
    : chart.includes('bar') ? 'Compare bar heights within each group and across groups. Does the same category lead each time?'
    : chart.includes('table') ? 'Read the row and column headings. Find the extremes in each column and look for an exception to the pattern.'
    : chart.includes('mix') || chart.includes('two') ? 'Check each visual’s units separately. Find one headline for each and a link between them.'
    : chart.includes('line') ? 'Trace each line from start to finish. Which ones cross, level off or change direction?'
    : 'Check the units, categories and dates. Decide whether you are comparing groups or describing changes over time.';
  return [
    ['Read the chart', focus],
    intro,
    ['Pick the key features', 'Try two overview sentences. Name the biggest pattern and a contrast or exception. Save exact figures for the details.'],
    ['Group the evidence', 'Give related features a paragraph each. Support each comparison with values and units. A rise from 20% to 30% is ten percentage points.'],
  ];
}

function essayPlan(prompt = ''): Step[] {
  const focus = /discuss both/i.test(prompt) ? 'Write down each view separately. If the question asks for your opinion, make it clear which view you favour and why.'
    : /outweigh/i.test(prompt) ? 'Identify a benefit and a drawback. Decide which matters more and choose a reason for that judgement.'
    : /agree or disagree/i.test(prompt) ? 'Restate the claim precisely. Decide how far you agree. What is the strongest reason for that position?'
    : 'Turn each instruction into a short question. Write a one-line answer to each, including your judgement whenever it is requested.';
  return [
    ['Identify every task', focus],
    ['Choose ideas you can explain', 'Plan one point per paragraph. Can you picture a person or a place affected by each point? Choose examples you know well.'],
    ['Develop one point', 'State your point, explain how it works, then show it in a specific case. For instance, who benefits from the change and what can they now do?'],
    ['Check the thread', 'Read the opening and conclusion together. Do they answer the same question consistently? Cut any sentence that takes a paragraph away from its point.'],
  ];
}

export function WritingPracticeGuide({ question, mode }: { question: WritingQuestion; mode: string }) {
  const [index, setIndex] = useState(0);
  const report = String(question.type) === '1';
  const plan = report ? reportPlan(question.format) : essayPlan(question.prompt);
  const steps = mode === 'outline' ? (report ? [plan[0], plan[2], plan[3]] : plan.slice(0, 2))
    : mode === 'overview' ? plan.slice(0, 3)
    : mode === 'compare' ? [plan[0], plan[3]]
    : mode === 'body' ? plan.slice(1, 3) : plan;
  const [title, instruction] = steps[index];
  return (
    <details className="writing-plan">
      <summary>Plan this response</summary>
      <div aria-live="polite">
        <strong>{index + 1} of {steps.length} · {title}</strong>
        <p>{instruction}</p>
      </div>
      <div className="writing-plan-actions">
        <button type="button" className="btn line" disabled={!index} onClick={() => setIndex(index - 1)}>
          <ChevronLeft size={15} aria-hidden="true" /> Previous tip
        </button>
        <button type="button" className="btn line" disabled={index === steps.length - 1} onClick={() => setIndex(index + 1)}>
          Next tip <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </details>
  );
}
