import type { Lesson } from './types';

export const listening: Lesson[] = [
  {
    id: "l-choice",
    group: "Follow a change",
    title: "Hear the final choice",
    goal: "Separate a proposal from the decision the speaker makes.",
    steps: [
      "Read the options and name the difference between them.",
      "Listen for a change of mind or a condition.",
      "Check which option still works at the end."
    ],
    demo: "“Let’s meet at the pier. Actually, the ferry queue blocks it. Wait at the kiosk.” The pier is the first proposal. The kiosk is the agreed meeting point.",
    trap: "A familiar word can be a rejected option. Listen through the whole turn.",
    minutes: 5,
    target: "/listening?type=single",
    targetLabel: "Find single-choice questions",
    items: [
      {
        id: "l-choice-a",
        source: "I thought we could hold the class in the hall. The library offered us a room too, but it closes at five. I have booked the studio for six.",
        prompt: "Where will the evening class take place?",
        options: ["Hall", "Studio", "Library"],
        correct: 1,
        hint: "Listen for a booking.",
        explain: "The hall was an idea and the library closes too early. The booking is for the studio.",
        retry: "Which space has a confirmed reservation?",
        check: "Which verb marks a commitment?"
      },
      {
        id: "l-choice-b",
        source: "We usually send a paper map with your ticket. This year you can download one, or ask at the gate. We will send only the ticket by post.",
        prompt: "What will arrive by post this year?",
        options: ["A map and a ticket", "Only a ticket", "Only a map"],
        correct: 1,
        hint: "Listen for what changes this year.",
        explain: "The map is online or at the gate. The last sentence limits the mailing to the ticket.",
        retry: "Separate the usual arrangement from this year’s.",
        check: "How will people get a map this time?"
      },
      {
        id: "l-choice-c",
        source: "The driver offered to take us to the station, but the line is closed for repairs. We could walk if we had more time. I have called a taxi instead.",
        prompt: "How will the group travel?",
        options: ["By taxi", "By train", "On foot"],
        correct: 0,
        hint: "Which possibility depends on a condition?",
        explain: "They lack time to walk and the rail line is closed. The caller has ordered a taxi.",
        retry: "Listen for what the speaker has already done.",
        check: "What makes walking unrealistic?"
      }
    ]
  },
  {
    id: "l-multiple",
    group: "Follow a change",
    title: "Check both choices",
    goal: "Identify two items that meet the same requirement.",
    steps: [
      "Check how many answers the question asks for.",
      "Test each item separately against the condition.",
      "Compare your two decisions with the pairs shown here."
    ],
    demo: "“The helmet is included and we lend you a lock. Lights cost extra.” The included pair is helmet and lock. In the exam select the required letters separately.",
    trap: "A pair fails if even one member belongs to a different category.",
    minutes: 5,
    target: "/listening?type=multiple",
    targetLabel: "Find multiple-answer questions",
    items: [
      {
        id: "l-multiple-a",
        source: "Your fee covers lunch and the boat ride. The museum is free for children only. Adults must buy their own museum tickets.",
        prompt: "Which two things does an adult’s fee cover?",
        options: ["Lunch and boat ride", "Museum and boat ride", "Lunch and museum"],
        correct: 0,
        hint: "Focus on adults.",
        explain: "Lunch and the boat ride are covered. Only children enter the museum free.",
        retry: "Which offer depends on age?",
        check: "Who needs a separate ticket?"
      },
      {
        id: "l-multiple-b",
        source: "Please take a pencil and some water. We provide notebooks in the classroom, so you can leave yours at home.",
        prompt: "Which two things should learners bring?",
        options: ["Notebook and water", "Pencil and notebook", "Pencil and water"],
        correct: 2,
        hint: "Check who supplies each item.",
        explain: "The instruction to take a pencil and water is followed by an offer of notebooks.",
        retry: "Leave out what the classroom supplies.",
        check: "Which verb shifts responsibility to the organisers?"
      },
      {
        id: "l-multiple-c",
        source: "Our kitchen and reading room now open on Sundays. We had hoped to open the workshop as well, but the safety inspection is still pending.",
        prompt: "Which two spaces are open on Sunday?",
        options: ["Kitchen and workshop", "Reading room and kitchen", "Workshop and reading room"],
        correct: 1,
        hint: "Listen for a plan that has been delayed.",
        explain: "The kitchen and reading room now open. The workshop must wait for inspection.",
        retry: "Separate a hope from a current opening.",
        check: "Which condition remains unmet?"
      }
    ]
  },
  {
    id: "l-match",
    group: "Follow a change",
    title: "Match a role to a name",
    goal: "Track who actually carries out a task when several people are mentioned.",
    steps: [
      "Read the tasks and predict another way to express each one.",
      "Anchor on the requested name and follow any pronouns.",
      "Check who finally does the work. Reuse options only if allowed."
    ],
    demo: "“Noor drew the poster. Ben put copies in shop windows.” Ben handled distribution, even though both worked with posters.",
    trap: "The person who suggests a job may hand it to someone else.",
    minutes: 5,
    target: "/listening?type=matching",
    targetLabel: "Find matching questions",
    items: [
      {
        id: "l-match-a",
        source: "Anna ordered the chairs. She asked Tom to arrange them, but he was busy checking tickets. In the end Anna set them out herself.",
        prompt: "What did Tom do?",
        options: ["Checked tickets", "Ordered furniture", "Arranged seats"],
        correct: 0,
        hint: "Follow the reason Tom was unavailable.",
        explain: "Tom was occupied with tickets, so Anna arranged the seats.",
        retry: "A request does not tell you who did the work.",
        check: "Who does “herself” refer to?"
      },
      {
        id: "l-match-b",
        source: "Lee will show visitors around the garden. His sister will explain how the tools work. Sam has agreed to note down any questions for later.",
        prompt: "Which role goes to Sam?",
        options: ["Leading a tour", "Demonstrating tools", "Keeping a record"],
        correct: 2,
        hint: "Listen for a verb that means record.",
        explain: "Sam will note down questions. Lee and his sister handle the two spoken roles.",
        retry: "Find the purpose of the notes.",
        check: "Which spoken phrase matched the option?"
      },
      {
        id: "l-match-c",
        source: "Maya used to lead the walks. This month she will check the trail for damage before Alex takes the group out. Ravi will handle bookings.",
        prompt: "What is Maya’s task this month?",
        options: ["Inspect the route", "Guide a group", "Take reservations"],
        correct: 0,
        hint: "Watch the change of time.",
        explain: "Checking a trail for damage means inspecting the route. Guiding was Maya’s earlier role.",
        retry: "Which task happens before the walk?",
        check: "Which words ruled out her previous job?"
      }
    ]
  },
  {
    id: "l-summary",
    group: "Complete a gap",
    title: "Complete a summary",
    goal: "Predict the missing idea even when the notes use different wording.",
    steps: [
      "Read the whole summary and mark the word limit.",
      "Predict the grammatical role and possible meaning.",
      "Hear the equivalent idea and copy the required word."
    ],
    demo: "“Shade slowed evaporation.” A summary reads “Water loss fell because of ___.” One noun from the clip fits the cause, “shade”.",
    trap: "Paraphrase to locate the idea. For a gap from the audio, enter the spoken form.",
    minutes: 5,
    target: "/listening?type=summary",
    targetLabel: "Find summary questions",
    items: [
      {
        id: "l-summary-a",
        source: "The eggs were safe from birds under the wire. What surprised us was how many were lost to flooding during the spring.",
        prompt: "Use ONE WORD. In spring, the unexpected threat to the eggs was ___.",
        accepted: ["flooding"],
        hint: "The blank needs the cause of a loss.",
        explain: "“Lost to flooding” gives the unexpected threat. Wire protected the eggs from birds.",
        retry: "Listen beyond the protection measure.",
        check: "What introduced the surprise?"
      },
      {
        id: "l-summary-b",
        source: "For years, boats brought the island its food. Once the bridge opened, deliveries switched to trucks, cutting travel time in half.",
        prompt: "Use ONE WORD. Today, food reaches the island in ___.",
        accepted: ["trucks"],
        hint: "The gap is a means of transport.",
        explain: "“Deliveries switched to trucks” describes the current method. The bridge enabled the change.",
        retry: "Identify the vehicle after the switch.",
        check: "Why is the bridge the wrong type of answer?"
      },
      {
        id: "l-summary-c",
        source: "The training did little to increase the speed of the staff. Its clearest effect was a fall in the number of complaints.",
        prompt: "Use ONE WORD. After training, the number of ___ fell.",
        accepted: ["complaints"],
        hint: "Think of a plural noun that can follow “the number of”.",
        explain: "A fall in complaints becomes a drop in the number of complaints. The speed change was small.",
        retry: "Listen for the measured effect.",
        check: "Which expression in the clip signalled a decrease?"
      }
    ]
  },
  {
    id: "l-table",
    group: "Complete a gap",
    title: "Track the row and column",
    goal: "Keep adjacent details in their own cells.",
    steps: [
      "Read the headers and find the row with the gap.",
      "Predict the unit or word type from a filled cell.",
      "Listen for the row label, then the matching detail."
    ],
    demo: "If a row says Tuesday and the missing column is equipment, “Tuesday at nine, bring gloves” supplies gloves. The hour goes elsewhere.",
    trap: "Two answers may follow close together. Re-anchor to the row when the speaker changes topic.",
    minutes: 5,
    target: "/listening?type=gap",
    targetLabel: "Find completion questions",
    items: [
      {
        id: "l-table-a",
        source: "On Monday we work with clay in the studio. On Tuesday we meet in the garden and use bamboo to build frames.",
        prompt: "Use ONE WORD. Fill the missing material.",
        accepted: ["bamboo"],
        hint: "Track Tuesday, then the object after “use”.",
        explain: "Bamboo is used to build frames on Tuesday. The garden is the location.",
        retry: "Check the column heading before listening again.",
        check: "Which Tuesday word belongs under Place?",
        visual: [
          [
            "Day",
            "Place",
            "Material"
          ],
          [
            "Mon",
            "Studio",
            "Clay"
          ],
          [
            "Tue",
            "Garden",
            "___"
          ]
        ]
      },
      {
        id: "l-table-b",
        source: "The beginner class costs twelve pounds for eight weeks. The advanced course runs for six weeks and costs twenty pounds.",
        prompt: "Write ONE NUMBER in digits. Complete the duration.",
        accepted: ["6"],
        hint: "Identify the relevant row before the numbers start.",
        explain: "The advanced class runs for six weeks. Twenty is its price.",
        retry: "Listen for the number with a time unit.",
        check: "How many weeks does the beginner class last?",
        visual: [
          [
            "Class",
            "Weeks",
            "Cost (£)"
          ],
          [
            "Beginner",
            "8",
            "12"
          ],
          [
            "Advanced",
            "___",
            "20"
          ]
        ]
      },
      {
        id: "l-table-c",
        source: "The valley walk begins at the fountain and ends at the mill. For the ridge walk, start at the chapel and finish at the tower.",
        prompt: "Use ONE WORD. Where does the ridge walk begin?",
        accepted: ["chapel"],
        hint: "Follow the second route from its starting point.",
        explain: "“Start at the chapel” supplies the first landmark on the ridge route.",
        retry: "Distinguish the beginning from the finish.",
        check: "Which word restated “begins”?",
        visual: [
          [
            "Walk",
            "Start",
            "End"
          ],
          [
            "Valley",
            "Fountain",
            "Mill"
          ],
          [
            "Ridge",
            "___",
            "Tower"
          ]
        ]
      }
    ]
  },
  {
    id: "l-sentence",
    group: "Complete a gap",
    title: "Finish the sentence",
    goal: "Preserve the spoken form and make the completed sentence grammatical.",
    steps: [
      "Read the words on both sides of the gap.",
      "Predict a noun, verb or modifier, including number.",
      "Check the exact limit and read the completed sentence."
    ],
    demo: "“The steps get slippery after rain.” In “Wet steps can be ___”, the adjective is slippery. Adding “get” breaks the sentence.",
    trap: "A correct idea in the wrong grammatical form can still miss the answer.",
    minutes: 5,
    target: "/listening?type=gap",
    targetLabel: "Find sentence gaps",
    items: [
      {
        id: "l-sentence-a",
        source: "Please bring two towels to each lesson. The pool supplies lockers, but you will need a small coin to use one.",
        prompt: "Use ONE WORD. Each swimmer needs to bring two ___.",
        accepted: ["towels"],
        hint: "The word after two should be plural.",
        explain: "The speaker requests two towels. The pool supplies lockers.",
        retry: "Listen for a plural ending on the requested item.",
        check: "How does “two” constrain the form?"
      },
      {
        id: "l-sentence-b",
        source: "Some paths are steep but quite safe. The bridge is different. It becomes unstable in strong winds.",
        prompt: "Use ONE WORD. High winds can make the bridge ___.",
        accepted: ["unstable"],
        hint: "Listen for the condition of the bridge.",
        explain: "“Unstable” describes the bridge in strong winds. “Steep” refers to paths.",
        retry: "Keep each description with its own subject.",
        check: "Which weather phrase was paraphrased?"
      },
      {
        id: "l-sentence-c",
        source: "We scan the photographs before we return them. We also label each digital copy so that families can search the collection.",
        prompt: "Use ONE WORD. Staff must ___ the photographs before returning them.",
        accepted: ["scan"],
        hint: "A base verb follows “must”.",
        explain: "Staff scan the original photographs and label the copies.",
        retry: "Check which object receives the action.",
        check: "What is labelled instead?"
      }
    ]
  },
  {
    id: "l-map",
    group: "Follow directions",
    title: "Trace a route",
    goal: "Find a destination after a turn or a change of direction.",
    steps: [
      "Find the starting point. North is up on these plans.",
      "Trace each move in order, keeping track of which way you face.",
      "Check the final landmark before selecting its letter."
    ],
    demo: "From the south gate, walk north to the pond and turn right. Your next stop is east of the pond. Right would mean west if you faced south.",
    trap: "Passing a building does not make it the destination.",
    minutes: 5,
    target: "/listening?type=map",
    targetLabel: "Find map questions",
    items: [
      {
        id: "l-map-a",
        source: "Start at the gate and walk north to the pond. Turn right at the pond. The first building you reach is the bakery.",
        prompt: "Where is the bakery? North is up.",
        options: ["A", "B", "C"],
        correct: 1,
        hint: "Face north when you reach the pond.",
        explain: "A right turn from north takes you east of the pond to B.",
        retry: "Check which direction is right when facing north.",
        check: "Which landmark sets the turn?",
        visual: [
          [
            "West",
            "Centre",
            "East"
          ],
          [
            "Trees",
            "C",
            "Trees"
          ],
          [
            "A",
            "Pond",
            "B"
          ],
          [
            "Lawn",
            "Gate",
            "Lawn"
          ]
        ]
      },
      {
        id: "l-map-b",
        source: "From the tower, head south to the clock. Turn right there. The first building on that route is the ticket office.",
        prompt: "Where is the ticket office? North is up.",
        options: ["A", "B", "C"],
        correct: 0,
        hint: "Turn from the traveller’s point of view.",
        explain: "Facing south, your right is west. A is immediately west of the clock.",
        retry: "Trace the route from the top of the plan.",
        check: "Why would a turn to the east be wrong?",
        visual: [
          [
            "West",
            "Centre",
            "East"
          ],
          [
            "Lawn",
            "Tower",
            "Trees"
          ],
          [
            "A",
            "Clock",
            "C"
          ],
          [
            "Pond",
            "B",
            "Path"
          ]
        ]
      },
      {
        id: "l-map-c",
        source: "Enter at the west gate. Walk east past the cafe to the well. Turn left at the well and the next building is the theatre.",
        prompt: "Where is the theatre? North is up.",
        options: ["A", "B", "C"],
        correct: 2,
        hint: "Keep going beyond the cafe.",
        explain: "A left turn when heading east takes you north. C is north of the well.",
        retry: "Use the last landmark before the turn.",
        check: "Which landmark should you pass without turning?",
        visual: [
          [
            "West",
            "Centre",
            "East"
          ],
          [
            "Trees",
            "A",
            "C"
          ],
          [
            "Gate",
            "Cafe",
            "Well"
          ],
          [
            "Lawn",
            "Path",
            "B"
          ]
        ]
      }
    ]
  },
  {
    id: "l-short",
    group: "Complete a gap",
    title: "Answer only what was asked",
    goal: "Choose the shortest complete answer within the stated limit.",
    steps: [
      "Identify the question word.",
      "Predict the kind of information it requests.",
      "Listen for the requested detail and omit surrounding instructions."
    ],
    demo: "“Store your coat in the upstairs locker before lunch.” Asked where, with two words allowed, enter “upstairs locker”.",
    trap: "A time, place and object can occur together. The question determines which one to keep.",
    minutes: 5,
    target: "/listening?type=gap",
    targetLabel: "Find short gaps",
    items: [
      {
        id: "l-short-a",
        source: "To protect the floor, wear soft shoes. On the way out, please collect a visitor badge from the desk.",
        prompt: "What type of shoes must visitors wear? Use TWO WORDS.",
        accepted: ["soft shoes"],
        hint: "Include the description and the object.",
        explain: "Soft shoes protect the floor. The badge is collected later.",
        retry: "Which item is worn for a specific reason?",
        check: "Would one word satisfy the instruction?"
      },
      {
        id: "l-short-b",
        source: "Bring the parcel on Thursday. We normally use the front entrance, but deliveries must go through the courtyard this week.",
        prompt: "Which area must deliveries go through this week? Use ONE WORD.",
        accepted: ["courtyard"],
        hint: "Locate the exception.",
        explain: "The route this week is through the courtyard. Thursday answers a different question.",
        retry: "Identify a place after the change of rule.",
        check: "What limits the instruction in time?"
      },
      {
        id: "l-short-c",
        source: "The project began in June with a survey. We planted the first trees in August and took measurements in October.",
        prompt: "In which month did planting begin? Use ONE WORD.",
        accepted: ["August"],
        hint: "Listen for the action linked to each month.",
        explain: "The first trees were planted in August. June was for the survey.",
        retry: "Distinguish the start of the project from the start of planting.",
        check: "What happened in October?"
      }
    ]
  },
  {
    id: "l-form",
    group: "Complete a gap",
    title: "Capture a booking detail",
    goal: "Use the field label and check a correction before entering a detail.",
    steps: [
      "Identify the field and format.",
      "Hold the first value lightly until the speaker confirms it.",
      "Copy only the final value and check each character."
    ],
    demo: "“We need room twelve, sorry, room twenty.” When the form already says “Room”, record 20.",
    trap: "A repeated number could be an old record. Check which one belongs on the new form.",
    minutes: 5,
    target: "/listening?type=gap",
    targetLabel: "Find form and note gaps",
    items: [
      {
        id: "l-form-a",
        source: "The old workshop was at number eighteen. We have moved along the same street to number eighty. Please send the kit there.",
        prompt: "New delivery address · ___ Oak Road. Write ONE NUMBER in digits.",
        accepted: ["80"],
        hint: "Compare the old address with the new one.",
        explain: "Eighteen was the old workshop. Eighty is the new number.",
        retry: "Listen for the difference between the endings of the two numbers.",
        check: "What made the earlier number irrelevant?"
      },
      {
        id: "l-form-b",
        source: "My surname is Woods, with an S at the end. That is W, O, O, D, S.",
        prompt: "Customer surname · ___. Use ONE WORD.",
        accepted: ["Woods"],
        hint: "Count the letters as you hear them.",
        explain: "The final S changes Wood to Woods.",
        retry: "Listen to the spelling after the first pronunciation.",
        check: "Which final letter changes the spelling?"
      },
      {
        id: "l-form-c",
        source: "The deposit is thirty pounds. The remaining balance of thirteen pounds must be paid on arrival.",
        prompt: "Amount due on arrival · £___. Write ONE NUMBER in digits.",
        accepted: ["13"],
        hint: "Decide which amount is still unpaid.",
        explain: "The remaining balance is thirteen. Thirty was the deposit.",
        retry: "Listen for the ending of the second amount.",
        check: "What wording tells you which payment is due?"
      }
    ]
  },
  {
    id: "l-sound",
    group: "Listen closely",
    title: "Hear the small words",
    goal: "Recover a short phrase inside connected speech.",
    steps: [
      "Listen for the stressed words around the gap.",
      "Recall the whole phrase before writing it.",
      "After committing, replay with the transcript and say it aloud at normal speed."
    ],
    demo: "“We’ll meet at the top.” Between meet and top you may barely hear “at the”. Say the phrase continuously and compare it to the recording.",
    trap: "A weak syllable can still be an essential part of the phrase. Try this with different speakers in the bank.",
    minutes: 5,
    target: "/listening",
    targetLabel: "Choose a part for intensive listening",
    items: [
      {
        id: "l-sound-a",
        source: "The spare keys are on the shelf next to the printer. Take one before you leave.",
        prompt: "Copy TWO WORDS. The spare keys are ___ shelf.",
        accepted: ["on the"],
        hint: "Recover a preposition and an article.",
        explain: "“On the” links the keys to the shelf. The article may be less prominent than “shelf”.",
        retry: "Say the sentence from “are” to “shelf” without pausing.",
        check: "Which word carried the strongest beat?"
      },
      {
        id: "l-sound-b",
        source: "We had to wait for a bus after the concert. The last train had already left.",
        prompt: "Copy TWO WORDS. We had to wait ___ bus.",
        accepted: ["for a"],
        hint: "Listen to the join after “wait”.",
        explain: "“For a” joins wait to the singular noun bus.",
        retry: "Check for a short word immediately before “bus”.",
        check: "How did the two words sound together?"
      },
      {
        id: "l-sound-c",
        source: "I left a copy of the timetable in your bag. The new route starts tomorrow.",
        prompt: "Copy TWO WORDS. I left a copy ___ timetable.",
        accepted: ["of the"],
        hint: "Listen between “copy” and “timetable”.",
        explain: "“Of the” identifies which document the speaker copied.",
        retry: "Read the full phrase aloud and check both words.",
        check: "How would you say this phrase to someone else?"
      }
    ]
  },
  {
    id: "l-signposts",
    group: "Listen closely",
    title: "Recover after a missed detail",
    goal: "Use a signpost to rejoin a talk and recognise what comes next.",
    steps: [
      "Predict the purpose of the next section.",
      "Let go of the missing word and listen for a change in direction.",
      "Identify the function of the new information before choosing a detail."
    ],
    demo: "“So much for costs. Let’s look at the benefits.” If you missed a price, move to the positive effects when you hear that turn.",
    trap: "An example illustrates a claim. A correction changes it.",
    minutes: 5,
    target: "/listening?part=4",
    targetLabel: "Find lecture practice",
    items: [
      {
        id: "l-signposts-a",
        source: "We have seen how drought affects the valley. Now let us turn to what farmers can do about it. One option is to collect rainwater in winter.",
        prompt: "What does the speaker introduce after describing the effects?",
        options: ["An earlier drought", "Another consequence", "A practical response"],
        correct: 2,
        hint: "Listen for the new question after the turn.",
        explain: "Collecting rainwater is a response. The earlier discussion covered effects.",
        retry: "What is the purpose of the winter example?",
        check: "Which phrase marked a fresh section?"
      },
      {
        id: "l-signposts-b",
        source: "A thick roof usually keeps a house cool. There is one exception, though. If the nights stay warm, heat can build up indoors.",
        prompt: "How does the last point relate to the first?",
        options: ["It limits the claim.", "It repeats the rule.", "It explains how to build the roof."],
        correct: 0,
        hint: "Listen for a qualification.",
        explain: "Warm nights are an exception to the cooling claim.",
        retry: "Does the speaker say the roof always works?",
        check: "What condition changes the result?"
      },
      {
        id: "l-signposts-c",
        source: "A wetland can slow the flow of water. To see what I mean, imagine a sponge soaking up a spill on a table.",
        prompt: "Why does the speaker mention a sponge?",
        options: ["To suggest a cleaning method", "To illustrate a process", "To question an earlier result"],
        correct: 1,
        hint: "What job does the comparison do?",
        explain: "The sponge absorbing a spill illustrates the slowing effect.",
        retry: "Relate the object to the previous sentence.",
        check: "What two things are compared?"
      }
    ]
  },
  {
    id: 'l-flow', group: 'Listen closely', title: 'Follow the stages of a process', minutes: 5,
    target: '/listening?type=flow', targetLabel: 'Find flow charts',
    goal: 'Identify a missing operation between two known steps.',
    steps: [
      'Trace the arrows and read the stage before and after the blank.',
      'Predict whether you need an action, material or result.',
      'Listen for the order of events, even if the speaker mentions the outcome first.',
    ],
    demo: '“Before we store the seeds, we dry them.” In a chart ending in storage, drying comes first despite the order of mention.',
    trap: 'A step can be mentioned as a precaution or an alternative. Check that the speaker actually uses it.',
    items: [
      {
        id: 'l-flow-a', source: 'We wash the fruit first. Then we slice it as thinly as possible before we dry it in the sun.',
        prompt: 'Complete the middle action with ONE WORD.', visual: [['Start', '→ Next', '→ End'], ['Wash', '___', 'Dry']],
        accepted: ['slice'], hint: 'Listen for the action that changes the thickness.',
        explain: 'The fruit is sliced after washing and before drying. The chart uses the base verb slice.',
        retry: 'Match the verb form in the neighbouring cells.', check: 'Which word introduced the final step?',
      },
      {
        id: 'l-flow-b', source: 'Before we bottle the oil, we filter it through cloth. That removes any bits left over when we press the seeds.',
        prompt: 'Fill the missing step with ONE WORD.', visual: [['Start', '→ Next', '→ End'], ['Press', '___', 'Bottle']],
        accepted: ['filter'], hint: 'The final step is mentioned at the beginning.',
        explain: 'Pressing leaves small pieces. The oil goes through a filter before bottling.',
        retry: 'Find the verb that describes the use of cloth.', check: 'Why does the first verb you heard belong at the end?',
      },
      {
        id: 'l-flow-c', source: 'Once we heat the mixture, we cool it gradually. We used to stir it at this point, but now we just pour it into trays.',
        prompt: 'Use ONE WORD for the current process.', visual: [['Start', '→ Next', '→ End'], ['Heat', '___', 'Pour']],
        accepted: ['cool'], hint: 'Listen for a stage that is no longer used.',
        explain: 'Cooling follows heating. Stirring belonged to an earlier method.',
        retry: 'Trace the current change in temperature.', check: 'Which phrase identifies the old method?',
      },
    ],
  },
];

export const v1Listening = listening;
