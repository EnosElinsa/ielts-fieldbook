import { ArrowRight } from 'lucide-react';
import type { WritingCourse } from './course';
import '../../../styles/report-diagrams.css';

const stages = [
  {
    name: 'Egg',
    time: 'About 4 days',
    detail: 'On the underside of a milkweed leaf',
    drawing: (
      <>
        <path d="M4 20Q16 -3 48 11Q31 32 4 20ZM4 20L48 11M24 16L16 11M31 14L35 20" />
        <ellipse cx="27" cy="28" rx="4" ry="5" fill="var(--sheet)" />
      </>
    ),
  },
  {
    name: 'Caterpillar',
    time: 'About 14 days',
    detail: 'Hatches, eats leaves and sheds its skin five times',
    drawing: (
      <>
        <path d="M40 12L39 5M45 12L49 6M10 28V31M16 28V31M32 28V31M38 28V31" />
        <path d="M5 24C12 30 18 14 25 21S41 25 42 16" strokeWidth="10" strokeDasharray="3 3" />
        <circle cx="42" cy="15" r="5" /><circle cx="44" cy="14" r="1" fill="currentColor" />
      </>
    ),
  },
  {
    name: 'Pupa',
    time: 'About 10 days',
    detail: 'Green chrysalis hanging from a stem',
    drawing: (
      <>
        <path d="M8 7Q27 2 45 6M26 5V10M26 10C13 10 17 26 26 33C35 26 39 10 26 10Z" />
        <path d="M18 16Q26 20 34 16M20 23L31 29M32 23L26 26" />
      </>
    ),
  },
  {
    name: 'Adult butterfly',
    detail: 'Emerges and spreads its wings. Females lay eggs.',
    drawing: (
      <>
        <path d="M26 29V12L21 5M26 12L31 5" />
        <path d="M26 18C7 -5 -2 6 12 21C5 34 19 39 26 22C33 39 47 34 40 21C54 6 45 -5 26 18Z" />
        <path d="M12 21L26 19L40 21M15 31L26 20L37 31M8 10L26 19L44 10" />
      </>
    ),
  },
];

function ButterflyCycle() {
  return (
    <figure className="wl-graph wl-diagram">
      <figcaption>Monarch butterfly life cycle</figcaption>
      <ol className="wl-cycle" role="list">
        {stages.map(({ name, time, detail, drawing }) => (
          <li key={name}>
            <svg width="52" height="36" viewBox="0 0 52 36" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{drawing}</svg>
            <strong>{name}</strong>
            {time && <span>{time}</span>}
            {detail}
            <ArrowRight size={20} aria-hidden="true" />
          </li>
        ))}
      </ol>
      <span className="sr-only">The arrow from the adult butterfly leads back to the egg.</span>
    </figure>
  );
}

export const cycle: WritingCourse = {
  id: 'cycle',
  name: 'Natural cycle',
  skill: 'Explain how a life cycle repeats and compare durations.',
  bodyLabels: ['Early stages', 'Later stages'],
  Visual: ButterflyCycle,
  task: '1',
  title: 'Explain a natural cycle',
  prompt: 'The diagram shows the life cycle of a monarch butterfly. Summarise the main features and make relevant comparisons.',
  notes: [
    { label: 'Egg and caterpillar', cue: 'Where is the egg? When does it hatch?' },
    { label: 'Pupa and adult', cue: 'What emerges? How does the cycle repeat?' },
  ],
  lessons: [
    {
      kind: 'choice',
      title: 'Trace the return arrow',
      guide: 'Pick a starting point and follow the arrows until you reach it again. Look closely at the action that connects the last stage to the first.',
      question: 'Which sentence explains the return to the egg stage?',
      choices: [
        {
          text: 'An adult female lays eggs on milkweed leaves.',
          feedback: 'The female produces the next generation. “Lays” gives the butterfly an active role and connects the two stages.',
        },
        {
          text: 'The same butterfly gradually turns back into an egg.',
          feedback: 'The arrow crosses from one generation to the next. Check what the adult female does.',
        },
        {
          text: 'A caterpillar emerges from the green chrysalis.',
          feedback: 'Follow the arrow leaving the pupa. The caterpillar appears earlier, when the egg hatches.',
        },
      ],
      correct: 0,
    },
    {
      kind: 'choice',
      title: 'Read the time labels',
      guide: 'Separate the time spent in one stage from the age of the butterfly. The three time labels give approximate durations. The adult stage has no time label.',
      question: 'Which comparison can you support with the diagram?',
      choices: [
        {
          text: 'The butterfly lives for exactly 28 days in total.',
          feedback: 'Adding the three figures takes you only as far as the appearance of the adult. Each figure is also an estimate.',
        },
        {
          text: 'The caterpillar stage lasts about four days longer than the pupal stage.',
          feedback: 'The difference between about 14 days and about 10 days is roughly four days. You can use this comparison in the details.',
        },
        {
          text: 'The adult stage lasts longer than all the other stages.',
          feedback: 'There is no duration for the adult. Compare only the stages with time labels.',
        },
      ],
      correct: 1,
    },
    {
      kind: 'write',
      title: 'Name the species',
      guide: 'Introduce the whole cycle. A phrase such as “the development of” lets you paraphrase the question. Use the present simple for a process that repeats.',
      question: 'Introduce the monarch butterfly and the scope of the diagram.',
      suggestedWords: 20,
      revise: 'Could the reader tell which species is shown and which stages your report covers?',
      hint: 'Start with “The diagram traces …” and use “from … to …”.',
      model: 'The diagram traces the development of the monarch butterfly from an egg to an adult capable of producing the next generation.',
      why: 'The sentence names the species and makes the link between generations clear before giving any timings.',
      check: 'I identified the species and introduced its development.',
    },
    {
      kind: 'write',
      title: 'Give the reader the whole cycle',
      guide: 'Count the stages and name the main changes in form. Include the event that starts the next generation so the reader can see why the arrows form a loop.',
      question: 'Describe the overall pattern in two sentences.',
      suggestedWords: 35,
      revise: 'Can a reader trace the route back to the first stage from your overview?',
      hint: 'Use “passes through” to name the stages and “the cycle begins again” to connect generations.',
      model: 'Overall, the monarch passes through four stages, starting as an egg and developing into a caterpillar and then a pupa before emerging as an adult. The cycle begins again when a female lays eggs.',
      why: 'The first sentence follows one individual through all four stages. The second explains how the process repeats.',
      check: 'I covered the four stages and explained how the cycle repeats.',
    },
    {
      kind: 'write',
      title: 'Describe hatching and feeding',
      guide: 'Give the location of the egg and explain what hatches. Use active verbs for the caterpillar’s actions. Keep the four days before hatching separate from the time spent feeding.',
      question: 'Write a paragraph about the egg and caterpillar.',
      suggestedWords: 50,
      revise: 'Check the side of the leaf, both durations and how often the caterpillar sheds its skin.',
      hint: 'Use “after about … days” for the moment of hatching and “for roughly … days” for the length of a stage.',
      model: 'A female monarch lays an egg on the underside of a milkweed leaf. After about four days, a caterpillar hatches from the egg and begins to feed on leaves. It remains a caterpillar for approximately two weeks, during which time it sheds its skin five times.',
      why: '“Hatches”, “feed” and “sheds” describe the animal’s actions. “During which time” places all five changes of skin within the same two weeks.',
      check: 'I distinguished the time before hatching from the duration of the caterpillar stage.',
    },
    {
      kind: 'write',
      title: 'Compare the stages and close the cycle',
      guide: 'Describe the chrysalis and where it hangs. Compare the two longer time labels, then follow the arrows through adulthood and back to the egg.',
      question: 'Finish with the pupa, the adult and the next generation.',
      suggestedWords: 55,
      revise: 'Which two stages differ by about four days? End by showing how a new generation begins.',
      hint: 'Try “roughly … days shorter than …”. Use “emerges” for the appearance of the butterfly.',
      model: 'Next, the caterpillar forms a green chrysalis that hangs from a stem. This pupal stage lasts around ten days, roughly four days less than the caterpillar stage. An adult butterfly then emerges from the chrysalis and spreads its wings. By this point, about four weeks have passed since the egg was laid. Adult females in turn lay eggs on milkweed leaves, starting the process again.',
      why: 'Adding 4, 14 and 10 days gives about four weeks from egg to adult. The final sentence follows the return arrow without making a claim about how long the adult lives.',
      check: 'I compared known durations and returned to the egg stage.',
    },
  ],
  checks: [
    'I described all four stages and the link between generations.',
    'I kept the timings approximate and checked which stage each duration belongs to.',
    'I wrote at least 150 words and checked my present simple verbs.',
  ],
  timing: 'Try 5 minutes to trace the cycle, 12 to write and 3 to check timing and sequence.',
};
