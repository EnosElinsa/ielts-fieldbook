import type { Decision, Material, Skill } from './types';

// Each row changes a particular inference. Preserve the table, draft prompt,
// examples and any unchanged feedback from the original edition.
type Change = Pick<Decision, 'options' | 'correct'> & Partial<Omit<Decision, 'options' | 'correct'>>;
const changes: Record<string, { first?: Change; follow?: Change }> = {
  'bus-share': {
    first: {
      options: ['It rose by 15% relative to 2012.', 'It rose by 15 percentage points.', 'It rose to 15% of city trips.'],
      correct: 1,
      retry: 'A relative rise of 15% from 20% would give 23%. Check whether the number you chose is the final share or the gap.',
    },
  },
  'orchard-sales': {
    first: {
      options: ['Shops lost the lead to online sales. The market share slipped.', 'Shops lost the lead to online sales. The market share halved.'],
      correct: 0,
    },
    follow: {
      options: ['A 36% rise on its 2014 share', 'A rise of 36 percentage points'],
      correct: 1,
    },
  },
  'reservoir-supply': {
    first: {
      options: ['River water took the lead as the volume of rainwater held steady.', 'River water took the lead as the share from rain held steady.'],
      correct: 1,
    },
    follow: {
      options: ['26 percentage points', '26% of its 2008 share'],
      correct: 0,
    },
  },
  'bar-clubs-v1': {
    follow: {
      options: ['Coding ended up six registrations behind chess.', 'Coding was six registrations ahead of chess.'],
      correct: 0,
    },
  },
  'bar-venues-v1': {
    first: {
      options: ['Concerts at the arena increased year by year.', 'The arena went from last place to first.'],
      correct: 1,
    },
  },
  'bar-shops-v1': {
    first: {
      options: ['Park had overtaken Bay for the lead.', 'Park had caught up with Bay at the top.'],
      correct: 1,
    },
  },
  'pie-fuel-v1': {
    first: {
      options: ['The volume of gas used is expected to halve.', 'The share supplied by gas is expected to halve.'],
      correct: 1,
    },
    follow: {
      options: ['A gain of 25% on the 2020 share', 'A rise of 25 percentage points'],
      correct: 1,
    },
  },
  'pie-readers-v1': {
    first: {
      options: ['Its share will draw level with print.', 'Its share will move ahead of print.'],
      correct: 0,
    },
  },
  'pie-land-v1': {
    first: {
      options: ['Homes are forecast to take the largest share.', 'Parks are forecast to cover a smaller area.'],
      correct: 0,
    },
  },
  'table-stations-v1': {
    first: {
      options: ['48,000 trips and a maximum wait of six minutes', '48 trips and an average wait of six minutes', '48,000 trips and a mean wait of six minutes'],
      correct: 2,
    },
  },
  'table-parks-v1': {
    first: {
      options: ['At the lake, with a mean of 95 minutes', 'At the garden, averaging 90 minutes'],
      correct: 1,
    },
  },
  'mixed-requests-v1': {
    follow: {
      options: ['Requests rose each month and ended above April.', 'Requests fell, then climbed past the April total.'],
      correct: 1,
    },
  },
  'mixed-textiles-v1': {
    first: {
      options: ['Cotton made up most output in the peak year.', 'Cotton made up most output in the final year.'],
      correct: 0,
    },
  },
  'mixed-rentals-v1': {
    first: {
      options: ['They led the fourth quarter with less than half of rentals.', 'They led the third quarter with less than half of rentals.', 'They made up a majority of rentals in the fourth quarter.'],
      correct: 0,
    },
  },
  'process-tiles-v1': {
    follow: {
      options: ['Dry for six hours and fire at 950°C', 'Dry at 950°C and fire for six hours'],
      correct: 0,
    },
  },
  'process-bowls-v1': {
    first: {
      options: ['Apply paint and fire', 'Apply glaze and fire'],
      correct: 1,
    },
  },
  'process-baskets-v1': {
    first: {
      options: ['The rinse lasts two minutes before weaving.', 'The rinse lasts two hours before weaving.', 'The rinse lasts two minutes after weaving.'],
      correct: 0,
    },
  },
  'cycle-beetle-v1': {
    follow: {
      options: ['About 20 days for the entire lifespan', 'About 20 days from egg to adult emergence'],
      correct: 1,
    },
  },
  'cycle-meadow-v1': {
    first: {
      options: ['Seeds released in autumn germinate in spring.', 'Seeds germinate in autumn and flower in spring.'],
      correct: 0,
    },
  },
  'cycle-lake-v1': {
    first: {
      question: 'Now use a different starting point from your paragraph. Which order takes water from the lake into the air and back?',
      options: ['First condensation, then evaporation and rainfall', 'First evaporation, then condensation and rainfall'],
      correct: 1,
    },
  },
  'map-square-v1': {
    first: {
      options: ['On the eastern side of the fountain', 'On the western side of the fountain'],
      correct: 1,
    },
    follow: {
      options: ['Trees first appeared after 2008.', 'Trees were present at both dates.'],
      correct: 1,
    },
  },
  'map-library-v1': {
    first: {
      options: ['A reading room is proposed north of the corridor.', 'A reading room has opened south of the corridor.', 'A reading room is proposed south of the corridor.'],
      correct: 2,
    },
  },
  'library-hours': {
    first: {
      options: ['Local firms, schools and families would benefit.', 'With a quiet desk after work, the trainee could study there.'],
      correct: 1,
    },
    follow: {
      question: 'Which detail should go from an argument about after-work study space?',
      options: ['The library also sells postcards.', 'Her shift ends at closing time.'],
      correct: 0,
      why: 'The closing time explains why the trainee lacks a study space. Postcard sales add no evidence about access to a desk.',
    },
  },
  'market-delivery': {
    first: {
      options: ['A shopper could avoid carrying heavy bags uphill.', 'A shopper could choose from more varieties of fruit.'],
      correct: 0,
      why: 'A courier takes over the uphill journey. A wider selection would change what a shopper can buy, leaving the climb unchanged.',
    },
  },
  'swimming-lessons': {
    first: {
      options: ['A family can swim twice a week after a price cut.', 'A child on the waiting list can join an extra class.'],
      correct: 1,
    },
  },
  'opinion-school-garden-v1': {
    first: {
      options: ['I would offer gardening at every school and let pupils opt in.', 'I favour gardens in schools because pupils learn to grow food.'],
      correct: 0,
      why: 'Leaving attendance to pupils rejects a weekly obligation. Describing a benefit alone leaves that question unanswered.',
    },
    follow: {
      options: ['Let pupils decide whether to join the weekly session.', 'Let pupils choose which weekly session they must attend.'],
      correct: 0,
      why: 'Choosing a time slot still implies attendance. Choosing whether to join makes the activity optional.',
    },
  },
  'opinion-museum-sundays-v1': {
    first: {
      options: ['Waive the fee on the first Sunday of each month.', 'Waive the fee on two Sundays each month.'],
      correct: 0,
      why: 'The first Sunday gives one free day per month. Adding a second Sunday doubles that commitment.',
    },
  },
  'opinion-office-rotation-v1': {
    first: {
      options: ['A month with each team would suit most recruits.', 'A week in each department should be enough for most recruits.', 'A month with a mentor in their own team would suit new recruits.'],
      correct: 1,
      why: 'A week in each department shortens the visits. Keeping a month leaves the duration intact, while a single mentor in the home team removes rotation.',
    },
  },
  'tradeoffs-student-pass-v1': {
    first: {
      options: ['Compare the pass price with returns for a typical week.', 'Compare the pass price with returns for the same month.'],
      correct: 1,
      retry: 'Use a calendar to mark the journeys each total covers. Are the periods the same?',
    },
    follow: {
      question: 'A student makes one return trip on each of 12 days. A monthly pass costs £40 and a return costs £3. Which claim is accurate?',
      options: ['The pass costs £4 less.', 'The pass costs £4 more.'],
      correct: 1,
    },
  },
  'tradeoffs-farm-shop-v1': {
    first: {
      options: ['Extra sales income against the cost of delivering those orders.', 'Extra sales income against the savings on shoppers’ grocery bills.'],
      correct: 0,
    },
  },
  'tradeoffs-compressed-week-v1': {
    first: {
      options: [
        'One lapse through fatigue could injure a worker. That risk matters more than a weekly fare saving.',
        'One fewer journey saves money. Workers may also feel tired after a long shift at the factory.',
      ],
      correct: 0,
      why: 'A possible injury could have lasting consequences. The fare saving is small by comparison. Stating both effects leaves their relative importance open.',
      retry: 'Which argument explains what could happen because of fatigue and weighs that consequence against the saving?',
    },
  },
  'solutions-food-waste-v1': {
    follow: {
      options: ['Use separate bins to sort leftovers for composting after lunch.', 'Take lunch reservations and cook according to the count.'],
      correct: 1,
      retry: 'Find the point when the kitchen decides how much to cook. Which measure supplies information by then?',
    },
  },
  'solutions-storm-drains-v1': {
    first: {
      options: ['Put warning signs beside the blocked drains before heavy rain.', 'Clear plastic from the drain covers before heavy rain.'],
      correct: 1,
      why: 'Removing the obstruction lets water enter the drains. A warning sign alerts pedestrians while leaving the blockage in place.',
    },
  },
  'solutions-parcel-doorway-v1': {
    first: {
      options: ['Couriers may have too little time to wait at the door.', 'Residents in wheelchairs may struggle to get past the boxes.'],
      correct: 1,
    },
  },
  'questions-repair-videos-v1': {
    first: {
      options: ['Explain why people watch and decide when to seek professional help.', 'Explain how the videos reduce costs and save time on minor repairs.'],
      correct: 0,
    },
    follow: {
      options: ['A gas leak can put neighbours at risk if a repair goes wrong.', 'A loose handle can be secured at home by tightening the screws.'],
      correct: 0,
    },
  },
  'questions-park-events-v1': {
    first: {
      options: ['Families enjoy weekend concerts because tickets cost nothing.', 'I favour a monthly concert to preserve some quiet weekends.'],
      correct: 1,
    },
  },
  'questions-meal-kits-v1': {
    first: {
      options: ['A family buying dinner kits still needs to shop for breakfast.', 'A family buying dinner kits can prepare a meal faster after work.'],
      correct: 0,
    },
  },
};

function revise(item: Material): Material {
  const change = changes[item.id];
  if (!change) return item;
  return {
    ...item,
    decision: change.first ? { ...item.decision, ...change.first } : item.decision,
    ...(change.follow && item.followUp && { followUp: { ...item.followUp, ...change.follow } }),
  };
}

export function reviseSkill(skill: Skill): Skill {
  return { ...skill, practice: revise(skill.practice), checks: [revise(skill.checks[0]), revise(skill.checks[1])] };
}
