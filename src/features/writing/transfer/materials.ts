import { reviseSkill } from './secondEdition';
import type { Skill } from './types';
import { discussion } from './discussion';
import { essays } from './essays';
import { reports } from './reports';

const line: Skill = {
  title: 'Compare shares accurately',
  reason: 'An overview gives the main pattern. Use a precise comparison to show the evidence behind it.',
  demonstration: 'Rental homes went from 40% to 50% of all homes. Subtract the shares for a gap of 10 percentage points. Divide that gap by the starting 40 for a relative rise of 25%.',
  practice: {
    id: 'bus-share',
    source: 'In Millport, buses accounted for 20% of city trips in 2012 and 35% in 2022.',
    goal: 'Write one sentence comparing the bus shares. Make clear what changed and over which period.',
    hint: 'Try giving the starting and final shares, or state the difference in points.',
    decision: {
      question: 'How did the share of bus trips change?',
      options: ['It rose by 15%.', 'It rose by 15 percentage points.', 'It rose by 15 passengers.'],
      correct: 1,
      why: '35 − 20 gives a gap of 15 points. Relative to the original 20%, the increase is 75%.',
      retry: 'The gap is 15, but check the unit. A 15% relative rise would take 20% to 23%. The chart gives no passenger count.',
    },
    followUp: {
      question: 'Which broad claim can your figures support?',
      options: ['Bus travel gained a larger share of trips.', 'Bus travel became the most popular option.'],
      correct: 0,
      why: 'The two values support a rise. You would need the other modes to establish a lead.',
      retry: 'Another mode might account for half of all trips. Which claim holds even then?',
    },
    example: 'The share of city trips made by bus rose by 15 percentage points between 2012 and 2022.',
    alternative: 'Buses accounted for 35% of trips in 2022, up from 20% a decade earlier.',
    check: 'Read the words after “by”. Do they name a relative rise or a gap in points? If you gave both endpoints instead, check each against its year.',
  },
  checks: [{
    id: 'orchard-sales',
    source: 'Share of orchard sales by outlet, 2014–2024. Each year totals 100%.',
    table: { headings: ['Year', 'Shops', 'Online', 'Market'], rows: [
      ['2014', '62%', '12%', '26%'], ['2019', '44%', '30%', '26%'], ['2024', '30%', '48%', '22%'],
    ] },
    goal: 'Group the related trends. Write an overview and a separate comparison to support it.',
    hint: 'Compare the leaders at the beginning and end. Which outlet changed least?',
    decision: {
      question: 'Which grouping explains the main change?',
      options: ['Shops and online sales exchanged the lead. The market changed little.', 'The market and shops both halved their shares.'],
      correct: 0,
      why: 'Online sales overtook shops. The market lost just four points, compared with 32 for shops.',
      retry: 'Read the first and last market values. Halving 26% would give 13%.',
    },
    followUp: {
      question: 'What was the change in the online share over the full period?',
      options: ['A rise of 36%', 'A rise of 36 percentage points'],
      correct: 1,
      why: '48% minus 12% gives 36 percentage points. The final share is four times the initial one.',
      retry: 'A rise of 36% relative to 12% would give just over 16%. Check which unit describes subtraction.',
    },
    example: 'Online orders replaced shops as the leading outlet, while the share sold at the market changed little. The online share climbed 36 percentage points to 48% in 2024.',
    alternative: 'The market was relatively stable compared with the reversal in the other two channels. Shops fell from 62% to 30% of sales as online orders rose from 12% to 48%.',
    check: 'Can the reader identify the change of leader from your overview and verify it with your comparison?',
  }, {
    id: 'reservoir-supply',
    source: 'Sources of water supplied to a district, as shares of its annual supply.',
    table: { headings: ['Year', 'River', 'Wells', 'Rain'], rows: [
      ['2008', '24%', '60%', '16%'], ['2013', '38%', '46%', '16%'], ['2018', '50%', '34%', '16%'],
    ] },
    goal: 'Write an overview and one supporting comparison. Decide which sources belong together.',
    hint: 'Follow each source across the three dates. Which pair moved in opposite directions?',
    decision: {
      question: 'Which overview is consistent with the data?',
      options: ['Rainwater volumes remained constant.', 'River water took the lead from wells while rain retained the same share.'],
      correct: 1,
      why: 'We know the shares. The amount supplied in each year could have changed.',
      retry: 'If total demand doubled, would 16% of the new total still be the same volume?',
    },
    followUp: {
      question: 'How far did the share from wells fall?',
      options: ['26 percentage points', '26% relative to 2008'],
      correct: 0,
      why: '60 minus 34 is 26. Relative to 60 the decline is about 43%.',
      retry: 'Divide 26 by the original 60 before using a relative percentage.',
    },
    example: 'The river displaced wells as the main source while rain kept a stable share. The share supplied by wells fell by 26 percentage points from 2008 to 2018.',
    alternative: 'Rain accounted for an unchanged proportion as the other two sources swapped ranks. The river supplied half the water in 2018, compared with just under a quarter in 2008.',
    check: 'Does your comparison support the shift in shares without assuming how much water was supplied?',
  }],
};

export const v1Skills: Record<string, Skill> = { line, ...reports, discussion, ...essays };

export const skills: Record<string, Skill> = Object.fromEntries(
  Object.entries(v1Skills).map(([lesson, skill]) => [lesson, reviseSkill(skill)]),
);
