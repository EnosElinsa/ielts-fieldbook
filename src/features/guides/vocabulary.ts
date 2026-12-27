import { reviseItems } from './reviseItems';
import type { Lesson } from './types';

export const v1Vocabulary: Lesson[] = [
  {
    id: "v-context",
    group: "Find the meaning",
    title: "Infer a sense from context",
    goal: "Use a local clue to choose the right meaning of a familiar word.",
    steps: [
      "Identify the word’s role in the sentence.",
      "Look for a contrast, example or consequence nearby.",
      "Substitute the likely sense, then verify it in a dictionary before saving."
    ],
    demo: "“The channel is too shallow for a ferry.” A ferry needs water, so channel means a waterway here. A television station would not fit.",
    trap: "The first dictionary entry may belong to another setting.",
    minutes: 5,
    target: "/vocabulary/words",
    targetLabel: "Open My words",
    items: [
      {
        id: "v-context-a",
        source: "The shelter had room for forty families. By sunset it was at capacity and new arrivals were directed elsewhere.",
        prompt: "Which sense of “capacity” fits?",
        options: ["A person’s ability", "The maximum it could hold", "A professional role"],
        correct: 1,
        hint: "What changed for people arriving after sunset?",
        explain: "Turning people away at forty gives evidence of a physical limit.",
        retry: "Check the number and what happened next.",
        check: "Which surrounding words would you save with the meaning?"
      },
      {
        id: "v-context-b",
        source: "The road was open again by noon. Crews had cleared the last fallen branches from the bend.",
        prompt: "What did the crews do when they “cleared” the branches?",
        options: ["Approved them", "Saw them clearly", "Removed them"],
        correct: 2,
        hint: "Use the change in the road’s condition.",
        explain: "The branches no longer blocked the bend, so traffic could pass.",
        retry: "Try each verb with “fallen branches”.",
        check: "Which consequence confirms the meaning?"
      },
      {
        id: "v-context-c",
        source: "Several families objected to the proposed building. Their chief concern was the loss of sunlight in the courtyard.",
        prompt: "What does “chief” mean here?",
        options: ["Main", "Official", "Earliest"],
        correct: 0,
        hint: "Which noun does the adjective describe?",
        explain: "Chief ranks one concern above others. Nothing tells us when it arose.",
        retry: "Look for importance, position or timing.",
        check: "How could you paraphrase the whole noun phrase?"
      }
    ]
  },
  {
    id: "v-scope",
    group: "Find the meaning",
    title: "Protect the scope of a paraphrase",
    goal: "Keep the same people, degree and certainty when you rephrase.",
    steps: [
      "Mark who or what the claim covers.",
      "Circle the quantity, time or level of certainty.",
      "Test the replacement against a case that might fall outside it."
    ],
    demo: "“Visitors under sixteen” excludes a seventeen-year-old. “Teenagers” includes that visitor and excludes young children. Keep the original age limit.",
    trap: "A related word can broaden or narrow the claim. Repeating a precise term is fine.",
    minutes: 5,
    target: "/write/learn",
    targetLabel: "Practise in a writing lesson",
    items: [
      {
        id: "v-scope-a",
        source: "The city surveyed tenants in council flats.",
        prompt: "Which phrase preserves the group?",
        options: ["All city residents", "Owners of public housing", "People renting council flats"],
        correct: 2,
        hint: "Consider who pays rent and where.",
        explain: "Tenants rent their homes. The survey was limited to council flats.",
        retry: "Would the phrase include homeowners?",
        check: "Which two restrictions must survive?"
      },
      {
        id: "v-scope-b",
        source: "The extra bus may reduce waiting times during rush hour.",
        prompt: "Which version keeps the prediction intact?",
        options: ["Peak-time waits could fall with the added bus.", "The new bus will cut delays all day.", "Commuters already spend less time waiting."],
        correct: 0,
        hint: "Track both time and certainty.",
        explain: "“Could” preserves possibility and “peak-time” keeps the time limit.",
        retry: "Check for a guarantee or a reported result.",
        check: "Which verb keeps the claim tentative?"
      },
      {
        id: "v-scope-c",
        source: "Free places are available, but the hall has no step-free entrance.",
        prompt: "What can the organiser safely say?",
        options: ["Every visitor can enter the hall easily.", "There are places at no charge.", "All seats are reserved."],
        correct: 1,
        hint: "Separate availability from physical access.",
        explain: "Free places concern cost and availability. Access without steps is a different question.",
        retry: "Which claim needs extra evidence about the building?",
        check: "When would “accessible” need an explanation?"
      }
    ]
  },
  {
    id: "v-capture",
    group: "Build a phrase",
    title: "Save a useful phrase",
    goal: "Make one note you could use to recall a meaning later.",
    steps: [
      "Choose a phrase worth using again.",
      "Save the word partners and a short meaning in this context.",
      "Add a new example that makes the sense clear."
    ],
    demo: "For “the train was held up by fog”, save “hold up a train” with “delay”. A cue might be “A signal fault held us up for an hour.”",
    trap: "A bare translation loses the partners and the situation that made the phrase useful.",
    minutes: 5,
    target: "/vocabulary/words",
    targetLabel: "Add a phrase in My words",
    items: [
      {
        id: "v-capture-a",
        source: "The archive waived the fee for local schools.",
        prompt: "Write a short note for “waive”. Include its partner, its meaning here and a different example.",
        example: "Waive a fee — agree that someone need not pay it. The club waived the joining fee for volunteers.",
        hint: "What did the schools no longer have to pay?",
        explain: "“Waive a fee” removes the obligation. A discount might still require a payment.",
        retry: "Keep the object with the verb.",
        check: "Could you tell a waiver from a reduction using only your note?"
      },
      {
        id: "v-capture-b",
        source: "The twins took turns reading the map.",
        prompt: "Save the expression for sharing a job, explain it and invent another situation.",
        example: "Take turns doing something — alternate. My flatmate and I take turns cooking on weekdays.",
        hint: "Notice the verb form after “turns”.",
        explain: "The two people alternate. A useful note includes the following activity in the -ing form.",
        retry: "Try it with another shared task.",
        check: "Does your new example make alternation clear?"
      },
      {
        id: "v-capture-c",
        source: "The council put off the vote until Friday.",
        prompt: "Make a note for “put off”. Include the meaning here and a new sentence in the same sense.",
        example: "Put off a decision — delay it. We put off the trip until the storm passed.",
        hint: "What happens to the timing?",
        explain: "Here the event moves later. In “the smell put me off”, the sense changes to discouragement.",
        retry: "Compare the object and the time phrase.",
        check: "Would your cue rule out the other sense?"
      }
    ]
  },
  {
    id: "v-partners",
    group: "Build a phrase",
    title: "Choose natural word partners",
    goal: "Check the whole phrase before replacing a verb.",
    steps: [
      "Find the noun that carries the idea.",
      "Recall a verb often used with that noun.",
      "Read the full clause aloud, including any preposition."
    ],
    demo: "We “reach an agreement” and “make a promise”. Substituting “reach” in both sentences would make the second one awkward.",
    trap: "Changing a single word may force a change elsewhere in the clause.",
    minutes: 5,
    target: "/vocabulary/wordbooks",
    targetLabel: "Browse wordbook examples",
    items: [
      {
        id: "v-partners-a",
        source: "The report ___ attention to unsafe crossings near schools.",
        prompt: "Which verb fits this phrase?",
        options: ["draws", "builds", "performs"],
        correct: 0,
        hint: "The report makes readers notice something.",
        explain: "“Draw attention to” introduces an issue worth noticing. Keep the preposition with the phrase.",
        retry: "Read each verb through to “to”.",
        check: "Could you use this pattern for another risk?"
      },
      {
        id: "v-partners-b",
        source: "Holiday traffic can ___ pressure on local water supplies.",
        prompt: "Choose the natural verb.",
        options: ["do", "carry", "put"],
        correct: 2,
        hint: "Think of the entire expression ending in “on”.",
        explain: "“Put pressure on” connects a source of strain to what experiences it.",
        retry: "Say the three possible combinations aloud.",
        check: "Which noun follows “on” in this case?"
      },
      {
        id: "v-partners-c",
        source: "The school hopes to ___ the gap between the two groups.",
        prompt: "Select the verb that means make the difference smaller.",
        options: ["lower", "narrow", "shrink from"],
        correct: 1,
        hint: "Picture the distance between two results.",
        explain: "“Narrow the gap” describes a smaller difference. “Shrink from” means avoid.",
        retry: "Check the meaning of the entire verb phrase.",
        check: "What might narrow a gap in reading performance?"
      }
    ]
  },
  {
    id: "v-forms",
    group: "Build a phrase",
    title: "Repair the word form",
    goal: "Choose the form required by the grammar around a gap.",
    steps: [
      "Locate the subject and main verb.",
      "Decide which part of speech or number is missing.",
      "Rebuild the word and check the ending in the complete sentence."
    ],
    demo: "“We need a reliable bus.” After “a” and before “bus”, use the adjective reliable. “Reliability” can be a subject on its own.",
    trap: "Related forms share a root but perform different jobs.",
    minutes: 5,
    target: "/vocabulary/review",
    targetLabel: "Review saved meanings",
    items: [
      {
        id: "v-forms-a",
        source: "The two routes differ in length. Their main ___ is the cost.",
        prompt: "Use the singular noun from “differ”.",
        accepted: ["difference"],
        hint: "The sentence needs a subject before “is”.",
        explain: "“Difference” is the singular noun that fits “their main” and “is”.",
        retry: "Check the ending of the noun, including the final letter.",
        check: "Which words rule out a plural noun?"
      },
      {
        id: "v-forms-b",
        source: "Several local shops closed. The closures affected families ___.",
        prompt: "Change “direct” to the adverb meaning without an intermediary.",
        accepted: ["directly"],
        hint: "You are modifying “affected”.",
        explain: "“Directly” tells us how the families were affected.",
        retry: "Add the usual adverb ending.",
        check: "What verb does your form describe?"
      },
      {
        id: "v-forms-c",
        source: "The centre employs one adviser. Next year it will employ three ___.",
        prompt: "Use the plural of the job title, keeping the spelling in the first sentence.",
        accepted: ["advisers"],
        hint: "Count the people after “three”.",
        explain: "The role is adviser. More than one gives advisers, keeping the spelling supplied.",
        retry: "Copy the base spelling before adding the ending.",
        check: "How would the sentence change with only one person?"
      }
    ]
  },
  {
    id: "v-function",
    group: "Use it again",
    title: "Choose a link by meaning",
    goal: "Decide whether to explain, contrast or give an example.",
    steps: [
      "Read the two ideas without the linking expression.",
      "State the relationship in plain language.",
      "Add a link only if it makes the relationship easier to follow."
    ],
    demo: "“It rained. The match continued.” The second event is unexpected. “Even so” fits. “As a result” would invent a cause.",
    trap: "A formal connector cannot rescue a missing logical connection.",
    minutes: 5,
    target: "/write/learn",
    targetLabel: "Try a paragraph in Writing",
    items: [
      {
        id: "v-function-a",
        source: "The town needs places for teenagers to meet. ___, the old depot could become a games room.",
        prompt: "Which link introduces an illustration?",
        options: ["Nevertheless", "For example", "In contrast"],
        correct: 1,
        hint: "Is the depot a case of the first idea?",
        explain: "The games room is a possible meeting place, so the second statement illustrates the first.",
        retry: "Look for a specific instance of a general need.",
        check: "Could another venue illustrate the same need?"
      },
      {
        id: "v-function-b",
        source: "The path was shorter. ___, it took longer because of the mud.",
        prompt: "Which link marks an unexpected result?",
        options: ["Even so", "For instance", "Similarly"],
        correct: 0,
        hint: "What would a shorter route normally imply?",
        explain: "The extra time goes against the expectation that a shorter route is quicker.",
        retry: "Compare distance with travel time.",
        check: "What explains the unexpected result?"
      },
      {
        id: "v-function-c",
        source: "A leak forced the kitchen to close. ___, the school ordered packed lunches.",
        prompt: "Which link presents the decision as a consequence?",
        options: ["In comparison", "For instance", "As a result"],
        correct: 2,
        hint: "Which event prompted the other?",
        explain: "Ordering lunches solved a problem caused by the closure.",
        retry: "Read the events in reverse. Which one is the reason?",
        check: "Could you express this in one sentence using “because”?"
      }
    ]
  },
  {
    id: "v-register",
    group: "Use it again",
    title: "Switch between speech and writing",
    goal: "Keep the idea while changing the wording for a listener or a reader.",
    steps: [
      "Identify the audience and your purpose.",
      "Keep the essential claim and its limits.",
      "Say or write the new version and remove unnecessary set phrases."
    ],
    demo: "To a friend, “I get there before the rush.” In a report, “I arrive before the busiest period.” The timing stays the same.",
    trap: "A formal phrase can sound rehearsed in conversation. A casual judgement may need a precise description in a report.",
    minutes: 5,
    target: "/speak/questions?part=1",
    targetLabel: "Try familiar speaking topics",
    items: [
      {
        id: "v-register-a",
        source: "Survey note — Ten of the twelve respondents found the booking procedure excessively complicated.",
        prompt: "Tell a friend what the survey found. Keep the numbers.",
        example: "Ten out of twelve people said it was too hard to book.",
        hint: "Imagine saying it on the phone.",
        explain: "A short verb replaces an abstract noun while the exact result remains.",
        retry: "Try using “book” as a verb.",
        check: "Did you keep the participants’ view separate from your own?"
      },
      {
        id: "v-register-b",
        source: "In a chat — The Friday train was packed, but the Monday one had loads of empty seats.",
        prompt: "Write a neutral comparison for an observation log without inventing numbers.",
        example: "The Friday train was crowded, whereas many seats were vacant on Monday.",
        hint: "Retain the contrast and both days.",
        explain: "“Crowded” and “many seats” describe the observation without claiming a measured proportion.",
        retry: "Check that you have not quantified a vague observation.",
        check: "Would a reader know which train was busier?"
      },
      {
        id: "v-register-c",
        source: "Formal note — I favour outdoor exercise provided that weather conditions permit it.",
        prompt: "Answer a friend asking where you prefer to exercise. Keep the condition.",
        example: "I like exercising outside if the weather’s good.",
        hint: "Use an everyday verb of preference.",
        explain: "The answer keeps both the preference and the weather condition.",
        retry: "Read it aloud and remove any stock introduction.",
        check: "What could change your choice?"
      }
    ]
  },
  {
    id: "v-recall",
    group: "Use it again",
    title: "Retrieve before checking",
    goal: "Recall a familiar phrase from meaning, then use it with a new subject.",
    steps: [
      "Cover your notes and try to recall the phrase.",
      "Use it in a new sentence before checking the example.",
      "If recall fails, compare, repair one detail and try a different context on another day."
    ],
    demo: "Cue — pay attention to an issue. Recall “draw attention to”. Transfer — “A local nurse drew attention to the shortage of beds.”",
    trap: "Recognising an answer after a hint is useful practice. Try again later without looking first.",
    minutes: 5,
    target: "/vocabulary/review",
    targetLabel: "Open scheduled review",
    items: [
      {
        id: "v-recall-a",
        source: "A bridge repair delayed a delivery.",
        prompt: "Write a sentence with a two-word verb beginning with “hold” to express the delay.",
        example: "Repairs to the bridge held up the delivery.",
        hint: "The second word is the opposite of down.",
        explain: "“Held up” uses the past form of hold. “Held the delivery up” also works.",
        retry: "Try putting the object between the two parts.",
        check: "Could you change “the delivery” to “it” and place it correctly?"
      },
      {
        id: "v-recall-b",
        source: "Two volunteers alternate at the reception desk.",
        prompt: "Describe this arrangement using a phrase with “turns”. Include what they do.",
        example: "The volunteers take turns greeting visitors at reception.",
        hint: "Follow the phrase with a verb ending in -ing.",
        explain: "A concrete activity after “take turns” shows what the volunteers share.",
        retry: "Name one task at reception.",
        check: "Does the reader know who alternates and what they do?"
      },
      {
        id: "v-recall-c",
        source: "The gym agreed that students did not have to pay its registration charge.",
        prompt: "Use a verb beginning with “w” and a natural partner to retell the decision.",
        example: "The gym waived the registration fee for students.",
        hint: "The verb sounds like “wave”.",
        explain: "“Waived the registration fee” removes the charge for the specified group.",
        retry: "Distinguish removing a charge from lowering it.",
        check: "Did you keep the restriction to students?"
      }
    ]
  }
];

export const vocabulary = reviseItems(v1Vocabulary, {
  'v-scope-c': {
    source: 'Some tickets are still available for £0. There are steps at the only entrance to the hall.',
    options: ['The hall has a level entrance.', 'There are places at no charge.', 'Tickets cost less at the door.'],
    explain: 'The £0 price establishes that some places are free. A comparison with another price or a claim of step-free access needs different evidence.',
    retry: 'Separate the cost of a ticket from the route into the building. Is a second price given?',
  },
  'v-partners-c': {
    source: 'The school hopes to ___ the gap in reading scores between the two groups.',
    options: ['measure', 'narrow', 'widen'],
    explain: '“Narrow the gap” means reduce the difference. Measuring it gives its size. Widening it makes the difference greater.',
    retry: 'Imagine the difference falling from eight points to three. Which verb describes that movement?',
  },
  'v-forms-b': {
    prompt: 'Form an adverb ending in -ly from “direct”. It should mean without an intermediary here.',
    explain: '“Directly” modifies “affected”. The families experienced the impact themselves. In a different context, the same word can mean immediately.',
  },
  'v-forms-c': {
    explain: '“Advisers” follows the supplied spelling. “Advisors” is also standard when the singular is “advisor”. This exercise asks you to retain the original form.',
  },
  'v-function-a': {
    prompt: 'Which link explains how the old depot could meet this need?',
    retry: 'Does the games room work against the proposal, or show one way to carry it out?',
  },
  'v-function-b': {
    prompt: 'Which link fits the two observations about this journey?',
    retry: 'What would you normally expect a shorter route to do to the journey time?',
  },
  'v-function-c': {
    prompt: 'Which link fits the school’s decision?',
    retry: 'Did the closure give the school a reason to change the lunch arrangements?',
  },
});
