import type { WritingCourse } from './course';

export const report: WritingCourse = {
  task: '1',
  title: 'Write a line graph report',
  prompt: 'The line graph shows how people in Brookfield travelled to work between 2010 and 2022. Summarise the main features and make relevant comparisons.',
  notes: [
    { label: 'Cars and buses', cue: 'When did the lead change?' },
    { label: 'Walking and cycling', cue: 'Which line stayed flat? Add a figure.' },
  ],
  lessons: [
    {
      title: 'Read the graph',
      kind: 'choice',
      guide: 'Read the axes before following the lines. Check who the percentages refer to and when the period ends. The dates help you choose a tense for the changes.',
      question: 'Which note gets both the units and the tense right?',
      choices: [
        {
          text: 'Share of commuters by travel method, past simple',
          feedback: 'The vertical axis gives each group as a percentage of commuters. The period ended in 2022, so you can use verbs such as “rose” and “fell”.',
        },
        {
          text: 'Number of commuters by travel method, past simple',
          feedback: 'The dates are in the past. Check the vertical axis again. Can you tell how many people commuted in total?',
        },
        {
          text: 'Share of commuters by travel method, future tense',
          feedback: 'The unit is right. The last year shown is 2022, so the graph describes a period that has already ended.',
        },
      ],
      correct: 0,
    },
    {
      title: 'Find the main changes',
      kind: 'choice',
      guide: 'Trace each line from left to right. Look for a change in the leading method, then compare the lines near the bottom. Aim for two to four key features.',
      question: 'Which summary captures the main patterns?',
      choices: [
        {
          text: 'Cars led at first. More people walked than cycled in 2010.',
          feedback: 'Both observations are accurate, but they describe just the starting point. Compare the order of the lines in 2022.',
        },
        {
          text: 'Buses overtook cars. Walking was stable and cycling rose slightly.',
          feedback: 'The two leading lines cross, while the lower lines change little. These two pairs will give you a natural way to group the details.',
        },
        {
          text: 'Cheaper fares attracted car users to buses. Walking stayed level.',
          feedback: 'The graph gives no information about fares or why commuters chose a bus. Describe the change you can see.',
        },
      ],
      correct: 1,
    },
    {
      title: 'Introduce the graph',
      suggestedWords: 25,
      revise: 'Check that a reader can tell whose journeys are shown, where they live and how the journeys are measured.',
      kind: 'write',
      guide: 'Give the reader the subject, place and dates. Try “commuters” for people who travel to work. Use “proportion” or “percentage” to make the unit clear.',
      question: 'Introduce the graph in one sentence.',
      hint: 'Start with “The line graph compares the proportions of…” and finish with the time period.',
      model: 'The line graph compares the proportions of commuters in Brookfield who travelled to work by car, by bus, on foot or by bicycle from 2010 to 2022.',
      why: '“Compares” tells the reader what the graph does. “Travelled” puts the journeys in the past. The four methods, place and dates set the scope.',
      check: 'I named the measure, place and dates in my own words.',
    },
    {
      title: 'Write the overview',
      suggestedWords: 30,
      revise: 'Trace the two lower lines as well. What stayed the same and what changed slightly?',
      kind: 'write',
      guide: 'Imagine the numbers have faded from the graph. Describe what still stands out. Save the percentages for the detail paragraphs so the reader can see the pattern first.',
      question: 'Write two sentences covering both pairs of lines.',
      hint: 'Try “Overall, …” for the change in the leading method. Then compare walking and cycling.',
      model: 'Overall, the proportion of car users fell considerably, and buses became the most popular way to get to work. The share of people who walked remained stable, while cycling grew modestly.',
      why: 'The first sentence identifies the change in the leading method. The second covers the smaller trends. Both describe what happened without speculating about causes.',
      check: 'I summarised the main trends without listing figures.',
    },
    {
      title: 'Compare cars and buses',
      suggestedWords: 55,
      revise: 'Compare the gap between the two lines in 2010 and 2016. What happened to the lead after that?',
      kind: 'write',
      guide: 'Choose figures that show how the lead changed hands. Compare the starting shares, narrow the crossing down to an interval, then show the size of the final gap.',
      question: 'Write a paragraph comparing the two leading methods.',
      hint: 'Compare 2010, 2016 and 2022. Use “between … and …” for the crossover and “whereas” to link contrasting figures.',
      model: 'In 2010, 55% of commuters travelled by car, compared with only 20% by bus. By 2016, the gap had narrowed to five percentage points, with cars at 40% and buses at 35%. Bus use overtook car use between 2016 and 2019. By 2022, 45% took the bus, whereas just a quarter travelled by car.',
      why: 'Subtracting 35% from 40% gives a gap of five percentage points. The interval places the crossover without inventing an exact date.',
      check: 'I used figures to show when the lead changed.',
    },
    {
      title: 'Compare the lower lines',
      suggestedWords: 50,
      revise: 'Which years had the same cycling share? Compare its final value with the share of people who walked.',
      kind: 'write',
      guide: 'A flat line needs only one figure and a time span. Use the rest of this paragraph to show when the other line changed and how close the two came.',
      question: 'Finish the report with a paragraph on walking and cycling.',
      hint: 'Try “remained at …” for walking. For cycling, distinguish “rose by” (the change) from “rose to” (the new value).',
      model: 'The proportion of commuters who walked to work remained at 18% throughout the period. Cycling accounted for 7% of commuters in each of the first three years shown. Its share then rose to 12% in 2019 and stayed there in 2022, six percentage points below the figure for walking.',
      why: 'One sentence covers the flat line. The next two describe the rise and compare the final shares. The overview already gives the big picture, so the report can end here.',
      check: 'I supported both smaller trends with accurate figures.',
    },
  ],
  checks: [
    'My four paragraphs include an overview and two groups of details.',
    'I checked the figures, units and dates against the graph.',
    'I wrote at least 150 words and checked my tenses and spelling.',
  ],
  timing: 'For a 20-minute report, try 5 minutes to plan, 12 to write and 3 to check.',
};
