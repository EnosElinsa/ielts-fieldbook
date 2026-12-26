import { useState } from 'react';
import type { WritingCourse } from './course';

type Drill = { task: string; example: string; why: string };

const drills: Record<string, Drill> = {
  line: {
    task: 'A bus route carried 30 passengers on Monday and 45 on Tuesday. Describe the change using both “by” and “to”.',
    example: 'The number of passengers rose by 15 to 45 on Tuesday.',
    why: '“By” introduces the difference. “To” introduces the final number. The change is in the number of passengers.',
  },
  bar: {
    task: 'The pottery class had 36 enrolments and the painting class had 18. Compare them using “twice as many”.',
    example: 'The pottery class had twice as many enrolments as the painting class, with 36 and 18 respectively.',
    why: 'The names and numbers come in the same order. “Many” fits things you can count.',
  },
  pie: {
    task: 'The share of homes with solar panels was 20% in 2020. The forecast for 2040 is 35%. State the expected change in percentage points.',
    example: 'The proportion of homes with solar panels is projected to rise by 15 percentage points to 35% in 2040.',
    why: 'The difference between the two shares is 15 percentage points. “Is projected to” makes the uncertainty clear.',
  },
  table: {
    task: 'One gallery recorded 20,000 visits averaging 40 minutes. Another had 10,000 visits averaging 80 minutes. Compare both measures in one sentence.',
    example: 'The first gallery recorded twice as many visits as the second, but the average visit lasted only half as long.',
    why: 'Keep the visit count and the time per visit separate. Each comparison has its own unit.',
  },
  mixed: {
    task: 'A chart gives a total of 20,000 tickets sold in May. A table shows that 30% were sold online that month. Link these facts in one sentence.',
    example: 'Of the 20,000 tickets sold in May, 30% were purchased online.',
    why: '“Of” tells readers exactly which group the percentage refers to. The two figures cover the same month.',
  },
  process: {
    task: 'A machine washes bottles. A second machine fills them. Combine the stages using “once” and make the bottles the subject.',
    example: 'Once the bottles have been washed, they are filled by a second machine.',
    why: 'Both passive verbs keep the focus on the bottles. The plural subject takes “have” and “are”.',
  },
  cycle: {
    task: 'A frog lays eggs in a pond. The eggs hatch into tadpoles, which become frogs. Write one sentence showing how the cycle repeats.',
    example: 'Once the tadpoles have developed into mature frogs, the females lay eggs in the pond and the cycle begins again.',
    why: 'Return to the starting stage. Use the present simple to show the sequence repeats.',
  },
  map: {
    task: 'In 1990 there was a shop east of a bridge. A clinic occupies that site today. Make the location and replacement clear in one sentence.',
    example: 'A clinic now stands where the shop used to be, just east of the bridge.',
    why: 'The bridge gives a fixed reference point. “Used to be” identifies the former use of the site.',
  },
  discussion: {
    task: '“An online service is convenient.” Show why with one specific person and a problem the service solves.',
    example: 'A nurse on a night shift could renew a library loan from home while the local branch is closed.',
    why: 'The shift creates a problem and the online service solves it. Every detail helps explain convenience.',
  },
  opinion: {
    task: '“Schools should teach cooking because it is useful.” Replace “useful” with one thing a pupil could do after a lesson.',
    example: 'Schools should teach cooking because pupils could learn to prepare a full meal on a limited budget.',
    why: 'The reader can picture the result of the lesson. You can now develop this point with a specific meal.',
  },
  tradeoffs: {
    task: 'A daily train journey takes 20 minutes longer than driving. The student uses an hour on the train to replace an hour of study at home. Show which effect is greater.',
    example: 'Even after allowing for 20 extra minutes of travel, the student would gain 40 minutes of free time each day.',
    why: 'Using the same unit for the cost and benefit lets you explain the judgement.',
  },
  solutions: {
    task: '“The council should improve safety.” Explain how one change would help people crossing a busy road after dark.',
    example: 'By installing lights at the crossing, the council could help drivers see pedestrians sooner.',
    why: 'This sentence names the organisation responsible, the action and the way it reduces the danger.',
  },
  questions: {
    task: '“Why do people order groceries online? Can delivery fully replace shops?” Answer only the first question, using a concrete example.',
    example: 'Someone living on the fourth floor might order groceries online to avoid carrying heavy bags upstairs.',
    why: 'One everyday difficulty explains the choice. Save the question of replacement for a separate paragraph.',
  },
};

export function SentencePractice({ course, value, change }: { course: WritingCourse; value: string; change: (value: string) => void }) {
  const [show, setShow] = useState(false);
  const drill = drills[course.id];
  return (
    <details className="wl-drill wl-write">
      <summary>Practise one sentence first</summary>
      <p>Try a separate example. This sentence stays outside your response.</p>
      <label htmlFor="wl-sentence">{drill.task}</label>
      <textarea id="wl-sentence" rows={2} value={value} onChange={event => change(event.target.value)} />
      {show && value.trim()
        ? <div className="wl-example"><p>{drill.example}</p><p>{drill.why}</p></div>
        : <button type="button" className="btn line" disabled={!value.trim()} onClick={() => setShow(true)}>Compare sentences</button>}
    </details>
  );
}
