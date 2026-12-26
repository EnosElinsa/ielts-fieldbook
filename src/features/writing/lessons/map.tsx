import { ArrowUp, CircleParking, Coffee, Flower2, LandPlot, Sprout, Trees, Utensils, Volleyball, Waves, type LucideIcon } from 'lucide-react';
import type { WritingCourse } from './course';
import '../../../styles/report-diagrams.css';

type Place = { name: string; icon: LucideIcon };
const lawn = { name: 'Lawn', icon: Sprout };
const pond = { name: 'Pond', icon: Waves };
const picnic = { name: 'Picnic area', icon: Utensils };
const maps = [
  {
    year: '2005',
    north: [{ name: 'Rose garden', icon: Flower2 }, lawn, pond],
    south: [{ name: 'Orchard', icon: Trees }, lawn, picnic],
  },
  {
    year: 'Today',
    north: [{ name: 'Playground', icon: Volleyball }, { name: 'Tennis courts', icon: LandPlot }, pond],
    south: [{ name: 'Car park', icon: CircleParking }, { name: 'Café', icon: Coffee }, picnic],
  },
];

function ParkRow({ places }: { places: Place[] }) {
  return (
    <div className="wl-park-row">
      {places.map(({ name, icon: Icon }) => (
        <div key={name}><Icon size={21} aria-hidden="true" />{name}</div>
      ))}
    </div>
  );
}

function ParkMaps() {
  return (
    <figure className="wl-graph wl-diagram">
      <figcaption>Hazel Park <span className="wl-north"><ArrowUp size={17} aria-hidden="true" />North</span></figcaption>
      {maps.map(({ year, north, south }) => (
        <div className="wl-park" key={year}>
          <strong>{year}</strong>
          <div role="img" aria-label={`${year}. North of the footpath from west to east, ${north.map(p => p.name).join(', ')}. South of the footpath from west to east, ${south.map(p => p.name).join(', ')}.`}>
            <ParkRow places={north} />
            <div className="wl-park-path">Footpath</div>
            <ParkRow places={south} />
          </div>
        </div>
      ))}
    </figure>
  );
}

export const map: WritingCourse = {
  id: 'map',
  name: 'Maps',
  skill: 'Use a landmark to compare two areas across time.',
  bodyLabels: ['North', 'South'],
  Visual: ParkMaps,
  task: '1',
  title: 'Compare two maps',
  prompt: 'The maps show the layout of Hazel Park in 2005 and today. Summarise the main features and make relevant comparisons.',
  notes: [
    { label: 'North of the path', cue: 'What replaced the garden and lawn?' },
    { label: 'South of the path', cue: 'What stands on either side of the café?' },
  ],
  lessons: [
    {
      kind: 'choice',
      title: 'Find a fixed landmark',
      guide: 'Check which way is north. Find a feature in the same position on both maps and use it to divide the park. Compare the same part of the park across the two dates.',
      question: 'Which feature splits the park into northern and southern sections on both maps?',
      choices: [
        {
          text: 'The pond in the north-east',
          feedback: 'The pond stays in the same corner. Look for a feature that runs all the way across the park.',
        },
        {
          text: 'The lawn in the centre of the northern section',
          feedback: 'Find the same location today. Tennis courts now occupy this part of the park.',
        },
        {
          text: 'The footpath running from west to east',
          feedback: 'The path stays in place. You can compare the areas above it first, then do the same for the areas below it.',
        },
      ],
      correct: 2,
    },
    {
      kind: 'choice',
      title: 'Choose the main changes',
      guide: 'Read each row from west to east. Group the new facilities by their use, then check which parts of the park have stayed the same.',
      question: 'Which overview covers both sides of the path accurately?',
      choices: [
        {
          text: 'New play and sports facilities occupy the north, and a car park and café have opened in the south. The eastern end is unchanged.',
          feedback: 'The playground and courts form one group. The new facilities south of the path form another. The pond and picnic area have stayed in place.',
        },
        {
          text: 'The park has gained a pond in the north and a new picnic area in the south.',
          feedback: 'Find both features on the 2005 map. Are they new additions?',
        },
        {
          text: 'The café has attracted more visitors, so an orchard has been removed to create extra parking.',
          feedback: 'The maps show changes in land use. They give no visitor numbers or reasons for building the car park.',
        },
      ],
      correct: 0,
    },
    {
      kind: 'write',
      title: 'Introduce both maps',
      guide: 'State the place and the two points in time. You can use “compare … with …” to bring both maps into a single sentence.',
      question: 'Introduce the two layouts of Hazel Park.',
      suggestedWords: 20,
      revise: 'Check that the park name, the earlier year and the present day are all clear.',
      hint: 'Try “The two maps compare the layout of … in … with …”.',
      model: 'The two maps compare the layout of Hazel Park in 2005 with the arrangement of its facilities today.',
      why: '“Compare” agrees with the plural subject “maps”. The two time references tell the reader how far apart the views are.',
      check: 'I named the park and identified both time periods.',
    },
    {
      kind: 'write',
      title: 'Summarise the redevelopment',
      guide: 'Describe the general change in how the park is used. Point out one thing that has stayed the same. Keep the exact location of each replacement for the details.',
      question: 'Write two sentences about the new facilities and the unchanged areas.',
      suggestedWords: 35,
      revise: 'Check both sides of the footpath. Which end of the park looks the same on both maps?',
      hint: 'Use “has gained” for new facilities and “have remained” for features that are still there.',
      model: 'Overall, Hazel Park has gained facilities for sport and play in the north, while some green space in the south has given way to parking and a café. The central path and the eastern end of the park have remained unchanged.',
      why: '“While” links two different kinds of development. The second sentence identifies the parts of the layout a visitor would still recognise.',
      check: 'I summarised the changes in both areas and mentioned what stayed the same.',
    },
    {
      kind: 'write',
      title: 'Compare the northern section',
      guide: 'Start in the north-west and move east. Use the past simple for what occupied a site in 2005. Use the present perfect passive for a change visible today.',
      question: 'Compare the three sites north of the footpath.',
      suggestedWords: 50,
      revise: 'Which feature now lies between the playground and the pond? What was there in 2005?',
      hint: 'Try “There was … in 2005. It has since been replaced by …”. Locate the next site with “immediately to the east”.',
      model: 'In 2005, a footpath ran from west to east across the middle of the park. To the north of this path, the rose garden in the north-west corner has since been replaced by a playground. Immediately to the east, tennis courts have been built on the former lawn. The pond in the north-east corner is still in its original position.',
      why: 'Moving east makes the comparison easy to follow. “On the former lawn” tells the reader what was there before the courts were built.',
      check: 'I described both replacements and located the pond accurately.',
    },
    {
      kind: 'write',
      title: 'Compare the southern section',
      guide: 'Repeat the same west-to-east route below the path. Use a neighbouring feature to locate the café and check what was on that site in 2005.',
      question: 'Describe the southern changes and the feature that remains.',
      suggestedWords: 50,
      revise: 'Find the old orchard and southern lawn. Say what occupies each site today and where the picnic area is.',
      hint: 'Use “where … used to be” for a replacement and “between … and …” for the café.',
      model: 'South of the path, a car park now occupies the site of the orchard in the south-west. A café has been built where the second lawn used to be. It stands between the car park and the picnic area, which still occupies the south-east corner of the park.',
      why: '“Between” places the café in relation to its neighbours. The clause beginning with “which” describes the picnic area and confirms that it has stayed in place.',
      check: 'I located the new car park and café and compared both sites with 2005.',
    },
  ],
  checks: [
    'I included the main changes and at least one unchanged feature.',
    'I compared both dates in each section and checked directions against the north arrow.',
    'I wrote at least 150 words and checked my past and present perfect verbs.',
  ],
  timing: 'Try 5 minutes to compare the maps, 12 to write and 3 to check locations and tenses.',
};
