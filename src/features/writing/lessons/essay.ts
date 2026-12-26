import type { WritingCourse } from './course';

export const essay: WritingCourse = {
  task: '2',
  title: 'Build an argument',
  prompt: 'Some people think public libraries should spend extra money on longer opening hours. Others think they should buy more e-books. Discuss both views and give your own opinion.',
  notes: [
    { label: 'More e-books', cue: 'Who needs a book they cannot get to?' },
    { label: 'Longer hours', cue: 'Who needs a place to study after closing time?' },
  ],
  lessons: [
    {
      kind: 'choice',
      title: 'Unpack the question',
      guide: 'Read the final sentence first. Turn each instruction into a job for your essay. Then read the two views again to see exactly what decision the library faces.',
      question: 'Which plan answers the whole question?',
      choices: [
        {
          text: 'Compare printed books with e-books and say which you prefer.',
          feedback: 'The choice is how to spend extra money. A comparison of book formats leaves out opening hours.',
        },
        {
          text: 'Explain the case for each use of the money and say what you would fund.',
          feedback: 'That covers both views and your judgement. A reader should be able to name the option you support and explain why.',
        },
        {
          text: 'Explain who benefits from longer hours and who benefits from more e-books.',
          feedback: 'This covers both views. The final instruction also asks what you think the library should do.',
        },
      ],
      correct: 1,
    },
    {
      kind: 'choice',
      title: 'Pick one clear idea',
      guide: 'Picture someone you know who uses a library. A good starting point is a problem they face and a change that could solve it. Try explaining the link aloud.',
      question: 'Which idea about evening hours already has a clear example behind it?',
      choices: [
        {
          text: 'Longer hours improve education, bring neighbours together and help the local economy.',
          feedback: 'These are three separate claims. Choose one and show what changes for a particular reader.',
        },
        {
          text: 'A student can download a textbook from home after a late shift.',
          feedback: 'The example is specific, but the library can be closed while the student downloads a book. Save it for the e-book argument.',
        },
        {
          text: 'A shop assistant who shares a noisy flat could study at the library after work.',
          feedback: 'We know who needs the service, what gets in the way and how staying open later would help. That is enough to develop a paragraph.',
        },
      ],
      correct: 2,
    },
    {
      kind: 'write',
      title: 'State your position',
      suggestedWords: 40,
      revise: 'Try adding a reason for your choice. Whose needs would your decision meet first?',
      guide: 'Introduce the spending decision in your own words. Take either side and give your main reason. Imagine a reader who will only see these first two sentences.',
      question: 'Write an introduction that makes your choice clear.',
      hint: 'Try “A library with extra funding could … or …” Then finish “I would prioritise … because …”',
      model: 'A public library with extra funding could stay open later or expand its collection of e-books. I would give priority to keeping branches open in the evening because many people who work during the day have nowhere quiet to study at home.',
      why: 'The first sentence names the two options. The second makes a decision and gives the reader a reason to look for in the body.',
      check: 'A reader can identify both options and the one I favour.',
    },
    {
      kind: 'write',
      title: 'Make the e-book case',
      suggestedWords: 90,
      revise: 'Make your example more concrete. What does the reader need, what stops them getting it, and how does a digital copy help?',
      guide: 'Make the strongest case you can for buying more e-books, even if you prefer longer hours. Explain how a wider selection helps a particular reader. Stay with that person for your example.',
      question: 'Write one paragraph showing who would benefit from more e-books and why.',
      hint: 'Think of a reader who lives far from a branch. What book do they need? What happens if the only copy is on a library shelf?',
      model: 'The strongest argument for buying more e-books is that readers who live far from a library would have a wider choice of titles at home. For example, a father in a rural village might find that the next book in a series his daughter loves is only available in print. Collecting it could mean taking two buses into town and waiting an hour for a return bus. If the library bought a digital copy, the family could borrow it online and continue the story that same evening.',
      why: 'The family needs a particular title. That detail explains why adding books to the collection matters even when the library already offers online loans.',
      check: 'My example shows how a larger digital collection helps someone.',
    },
    {
      kind: 'write',
      title: 'Argue for longer hours',
      suggestedWords: 95,
      revise: 'Follow your example through a whole evening. What becomes possible if the doors stay open for two more hours?',
      guide: 'Now make the case for longer hours. Explain the problem, give a concrete example and weigh the two options. Cut any sentence that takes the reader away from your main point.',
      question: 'Write a paragraph about longer hours and explain how the two benefits compare.',
      hint: 'Picture the shop assistant from the earlier exercise. When does the shift end? What could they do in a reading room that they struggle to do at home?',
      model: 'However, for people studying after work, a quiet desk can be more valuable than a wider choice of books. Consider a shop assistant who finishes work at six, just as the local library closes. She is preparing for an accounting exam and already owns the textbook, but she shares a small flat with three other people. If the library stayed open until eight, she could spend an hour working through practice questions without interruption. For her, access to a reading room would make regular study possible, whereas another textbook would make little difference.',
      why: 'The closing time explains the obstacle. The fact that she owns the book makes the comparison fair and keeps the focus on study space.',
      check: 'Every sentence supports one point about longer hours.',
    },
    {
      kind: 'write',
      title: 'Finish the argument',
      suggestedWords: 35,
      revise: 'Acknowledge what the other option offers before explaining why you still favour your choice.',
      guide: 'Read your introduction again. Restate your decision in light of both examples. If a new reason comes to mind, save it for another essay or develop it earlier.',
      question: 'Write a short conclusion that weighs both views and confirms your choice.',
      hint: 'Acknowledge one benefit of the other option with “Although …” Then say which need you would meet first and why.',
      model: 'Although a larger digital collection would save some families a long journey, I would spend the extra money on keeping libraries open later. A quiet place to work is particularly hard to replace for people living in crowded homes.',
      why: 'The conclusion recognises the travel benefit and explains why the writer gives study space priority. Both reasons come from the body paragraphs.',
      check: 'My conclusion matches my opening position and uses reasons I have explained.',
    },
  ],
  checks: [
    'I discussed both views and made my own opinion clear.',
    'Each body paragraph develops one idea with a specific example.',
    'I checked sentence endings, verb forms and spelling.',
  ],
  timing: 'For a timed essay, try 5 minutes to plan, 30 to write and 5 to check.',
};
