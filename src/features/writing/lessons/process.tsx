import { ArrowDown, Blend, Boxes, Container, ListFilter, Newspaper, Scissors, Truck, Wind } from 'lucide-react';
import type { WritingCourse } from './course';
import '../../../styles/report-diagrams.css';

const stages = [
  { icon: Newspaper, name: 'Collection', detail: 'Waste paper from offices' },
  { icon: ListFilter, name: 'Sorting', detail: 'Removal of plastic and metal' },
  { icon: Scissors, name: 'Shredding', detail: 'Paper cut into narrow strips' },
  { icon: Blend, name: 'Pulping', detail: 'Strips mixed with water in a tank' },
  { icon: Container, name: 'Shaping', detail: 'Wet pulp pressed into tray moulds' },
  { icon: Wind, name: 'Drying', detail: 'Hot air at 110°C for 20 minutes' },
  { icon: Boxes, name: 'Packing', detail: 'Stacks of 50 trays tied together' },
  { icon: Truck, name: 'Delivery', detail: 'Bundles taken to egg farms by lorry' },
];

function TrayProduction() {
  return (
    <figure className="wl-graph wl-diagram">
      <figcaption>Egg tray production</figcaption>
      <ol className="wl-production" role="list">
        {stages.map(({ icon: Icon, name, detail }, i) => (
          <li key={name}>
            <span>{i + 1}{i < stages.length - 1 && <ArrowDown size={16} aria-hidden="true" />}</span>
            <Icon size={22} aria-hidden="true" />
            <div><strong>{name}</strong> {detail}</div>
          </li>
        ))}
      </ol>
    </figure>
  );
}

export const process: WritingCourse = {
  id: 'process',
  name: 'Process',
  skill: 'Sequence factory stages using the passive voice.',
  bodyLabels: ['Stages 1–4', 'Stages 5–8'],
  Visual: TrayProduction,
  task: '1',
  title: 'Describe a manufacturing process',
  prompt: 'The diagram shows how a factory makes egg trays from waste paper. Summarise the main features and make relevant comparisons.',
  notes: [
    { label: 'Preparing the pulp', cue: 'What is removed? What is added?' },
    { label: 'Making the trays', cue: 'How are trays dried and packed?' },
  ],
  lessons: [
    {
      kind: 'choice',
      title: 'Follow the material',
      guide: 'Find the raw material, follow the arrows and identify the product. A process can use recycled material even when the diagram shows a single journey from start to finish.',
      question: 'What happens at the last stage shown?',
      choices: [
        {
          text: 'Waste paper goes back to the offices.',
          feedback: 'Offices supply the paper in stage 1. Look for the delivery destination in stage 8.',
        },
        {
          text: 'Bundles of trays go to egg farms.',
          feedback: 'The last arrow leads to delivery. The diagram ends at the farms, so you can describe this as a linear process.',
        },
        {
          text: 'Eggs are packed into the trays.',
          feedback: 'The packing stage groups the trays into stacks. What the farms do with the trays is outside the diagram.',
        },
      ],
      correct: 1,
    },
    {
      kind: 'choice',
      title: 'Find a place to divide the stages',
      guide: 'Count the stages and ask what the material looks like halfway through. A change in its form can help you decide where the second detail paragraph should begin.',
      question: 'Which plan follows every stage in order?',
      choices: [
        {
          text: 'Collect and sort the paper, then pack and deliver the trays.',
          feedback: 'Look at stages 3 to 6. Your reader still needs to know how loose paper becomes a tray.',
        },
        {
          text: 'Prepare and dry the pulp, then shape and pack the trays.',
          feedback: 'The moulds take wet pulp. Check which comes first, shaping or drying.',
        },
        {
          text: 'Turn waste paper into pulp, then make and distribute the trays.',
          feedback: 'Stage 4 produces pulp and stage 5 uses it. You can use the word “pulp” to connect the two paragraphs.',
        },
      ],
      correct: 2,
    },
    {
      kind: 'write',
      title: 'Introduce the product',
      guide: 'Name the finished item and its source. To put the product first, change “a factory makes egg trays” to “egg trays are made”. This is the present simple passive.',
      question: 'Introduce the process in one sentence.',
      suggestedWords: 20,
      revise: 'Have you named the product and said where the paper comes from?',
      hint: 'Try “The diagram illustrates how … are manufactured from …”.',
      model: 'The diagram illustrates how trays for eggs are manufactured in a factory using waste paper collected from offices.',
      why: 'The plural subject “trays” takes “are manufactured”. The phrase beginning with “using” introduces the raw material.',
      check: 'I named both the product and its source.',
    },
    {
      kind: 'write',
      title: 'Summarise the whole process',
      guide: 'Give the number of stages and the direction of the process. Identify its starting point and destination, then mention the central change. Leave the drying conditions for later.',
      question: 'Write an overview of the route from offices to farms.',
      suggestedWords: 35,
      revise: 'What intermediate material connects the paper at the start with the trays at the end?',
      hint: 'Try “Overall, there are … stages, beginning with … and ending with …”.',
      model: 'Overall, this linear process consists of eight stages, beginning with the collection of paper and ending with the delivery of trays to farms. The paper is first turned into pulp, which is then shaped and dried.',
      why: 'The stage count gives the reader a sense of scale. The second sentence explains the main transformation without listing every operation.',
      check: 'I gave the stage count, the two endpoints and the main change.',
    },
    {
      kind: 'write',
      title: 'Turn paper into pulp',
      guide: 'Follow the paper through the first four stages. Make the material the subject of each action. Watch the verb change as you move from “paper” to “strips”.',
      question: 'Describe collection, sorting, shredding and pulping.',
      suggestedWords: 50,
      revise: 'Check the sorting stage. Which two materials leave the process before the paper is cut?',
      hint: 'Use “is collected” for paper and “are mixed” for strips. Link two steps with “once” or “after”.',
      model: 'First, used paper is collected from offices and sorted. Any pieces of plastic or metal are removed at this stage. Once the paper has been separated from these materials, it is cut into narrow strips. The strips are then mixed with water in a tank to form a wet pulp.',
      why: '“Once” makes it clear that sorting is complete before shredding begins. “The strips” picks up the result of shredding and leads into the next step.',
      check: 'I followed the first four stages and matched each verb to its subject.',
    },
    {
      kind: 'write',
      title: 'Follow the trays to the farms',
      guide: 'Start with the pulp you just described. Read each number with its unit. One gives a temperature, one gives a duration and one tells you how many trays are in a bundle.',
      question: 'Explain how the trays are shaped, dried, packed and delivered.',
      suggestedWords: 55,
      revise: 'Include the temperature, the drying time and the number of trays in each stack.',
      hint: 'Use “at” for temperature and “for” for duration. Finish with the destination and means of transport.',
      model: 'In the next stage, the wet pulp is pressed into moulds to give the trays their shape. The trays are then dried in hot air at 110°C for 20 minutes. Once dry, they are arranged in stacks of 50 trays each. Each stack is tied together to form a bundle. Finally, the bundles are transported by lorry to egg farms.',
      why: 'Repeating “the wet pulp” links the paragraphs. The three measurements sit beside the actions they describe, and the last sentence takes the reader to the destination.',
      check: 'I included all three measurements and ended at the egg farms.',
    },
  ],
  checks: [
    'My overview gives the start, finish and main transformation.',
    'I checked the sequence and measurements against all eight stages.',
    'I wrote at least 150 words and checked my passive verbs.',
  ],
  timing: 'Try 5 minutes to trace the stages, 12 to write and 3 to check the sequence and units.',
};
