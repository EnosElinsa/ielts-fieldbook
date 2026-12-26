import type { Skill } from './types';

export const discussion: Skill = {
  title: 'Develop a reason without drifting',
  reason: 'A reader needs to see how a change helps someone. A list of benefits leaves that link unexplained.',
  demonstration: '“Add a Sunday bus because it helps the town” leaves the effect unclear. “A nurse starting at seven could take the new six o’clock bus and reach the ward before handover.” The shift explains why that particular bus matters.',
  practice: {
    id: 'library-hours',
    source: 'Should a public library stay open later? Consider this draft. “Longer hours help education, the economy and the community. A trainee finishes work at six, when the library closes. The library also sells postcards. At home she shares the kitchen table with three other people.”',
    goal: 'Replace the list with a clear claim. Cut the detail that distracts from study space. Write a short paragraph showing what changes and why it matters. You may argue either side.',
    hint: 'Follow the trainee from work to a desk. If you oppose later hours, who would lose study time if another shift had to close?',
    decision: {
      question: 'Which reason already connects later opening to a specific need?',
      options: ['It benefits education, business and community life.', 'A trainee without a quiet desk could study after her shift.'],
      correct: 1,
      why: 'The shift and the missing desk explain why the opening time matters.',
      retry: 'The list names three benefits. Which person could now do something that was impossible before?',
    },
    followUp: {
      question: 'Which sentence should go from an argument about after-work study space?',
      options: ['The library also sells postcards.', 'At home she shares the kitchen table with three other people.'],
      correct: 0,
      why: 'Postcards tell us nothing about access to a quiet desk. Sharing the table explains why home may be unsuitable.',
      retry: 'Imagine moving the closing time. Which detail does nothing to explain how a learner could use that extra time?',
    },
    example: 'I would keep the library open until eight. A trainee who finishes at six has to study at a busy kitchen table. With two extra hours of opening, she could work through a practice paper at a quiet desk after her shift.',
    alternative: 'I would keep the current hours if the only way to staff evenings were to close in the morning. A parent who can study only while a child is at nursery would lose access to a quiet desk each day.',
    check: 'Which sentence links the opening time to a change in study conditions? Cut a detail that does not explain that change.',
  },
  checks: [
    {
      id: 'market-delivery',
      source: 'Some people want a town market to spend spare funds on home delivery. Others want more stalls. Discuss both views and give your opinion.',
      goal: 'Write one body paragraph developing a reason for either option. Explain why it matters in a specific case.',
      hint: 'Who finds it difficult to get food, or to find enough choice? Follow a purchase from start to finish.',
      decision: {
        question: 'Consider a separate argument for delivery. Which detail helps explain how it would improve access for shoppers with limited mobility?',
        options: ['A customer can order vegetables without carrying bags up a steep hill.', 'Many stalls display produce in wooden crates.'],
        correct: 0,
        why: 'Delivery removes the need to carry heavy shopping home. The display says nothing about getting the food home.',
        retry: 'Look for an obstacle between buying something and reaching home.',
      },
      example: 'Delivery would make the market usable for residents who struggle with heavy bags. A man recovering from knee surgery could have a week’s vegetables brought up the hill to his door. An extra stall would still leave him with the same difficult journey.',
      alternative: 'More stalls could give residents a reason to shop locally. If the market has no baker, a parent who needs bread must still visit another shop. A new bread stall would let that parent finish the shopping in one place.',
      check: 'Trace your example back to the chosen use of funds. Would the last sentence still make sense if the market made no change?',
    },
    {
      id: 'swimming-lessons',
      source: 'A sports centre can pay for more swimming instructors or cheaper entry tickets. Discuss both views and give your opinion.',
      goal: 'Develop one side in a short paragraph. Show why a particular swimmer would benefit and how this affects your judgement.',
      hint: 'What prevents someone from using the pool safely or regularly? Which option removes that barrier?',
      decision: {
        question: 'Which example supports the case for more instructors?',
        options: ['A family can afford to swim twice a week with a discount.', 'A beginner on a waiting list can join a new class and learn to float safely.'],
        correct: 1,
        why: 'Teaching capacity limits the number of beginner places. A discount changes the price of admission.',
        retry: 'Ask what has to change before another class can run.',
      },
      example: 'I would fund another instructor. A child who is afraid of deep water may spend months on a waiting list for a beginner class. A second teacher could run an extra group, giving the child supervised practice that cheaper tickets alone cannot provide.',
      alternative: 'I favour a lower entry price. A teenager who already swims confidently may have to skip training when the family budget is tight. Cheaper entry could let her attend every week, while an extra teacher would leave that cost unchanged.',
      check: 'Does your example explain the benefit of the option you defend? Keep the swimmer and the barrier clear from one sentence to the next.',
    },
  ],
};
