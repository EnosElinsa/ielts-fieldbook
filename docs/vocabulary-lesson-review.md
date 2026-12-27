# Vocabulary lessons and dictionary review

This review covers the public material following [PR #52](https://github.com/EnosElinsa/ielts-fieldbook/pull/52). The unit of inspection is a meaning in the place a learner encounters it. A public default, a wordbook lesson and a dictionary lookup can use the same entry and sense ID with different text. Each needs its own evidence. No account records, student answers or private recordings supplied the material for this review.

## Coverage

The input snapshot was `f3fe44e95ddcec155c345711e3115bb8dd9c55b4dd6c686361ee9d6f9df6ba0a`. The [resolved report](vocabulary-quality-report.md) covers snapshot `353e84efac82e9fcbf6d68f238ebedd81ee60a6c38d4c7bd30891289e3046fc0`.

| Book | Teaching cards in source order |
| --- | ---: |
| IELTS Vocabulary | 3,632 |
| IELTS Listening Vocabulary | 3,051 |
| IELTS Reading Keywords | 376 |
| IELTS Listening Essentials | 1,470 |
| IELTS Listening Practice 20 | 386 |
| IELTS Listening Practice 21 | 361 |
| Total | 9,276 |

Six books contain 9,205 memberships in 165 groups. The two occurrences of *visa* in one group retain their positions. The dictation queue uses one card per distinct entry there. The multiple-meaning chapter contributes 71 additional readings. With 7,021 defaults, this gives 16,296 distinct combinations of lesson, entry and sense. They resolve to 10,588 distinct content variants, up from 10,070. Every variant has a definition, a word class and an example or a reading note.

The AI-assisted editorial pass examined every teaching row in chapter order and covered default-only text separately. Reviewers compared definitions and examples with word class, nearby terms, the chapter, other meanings of the same entry, grammar and register. A second pass examined 3,488 proposals, including proposed sense changes. Separate screening of related words and usage notes led to focused checks on 2,055 lesson and default combinations. Those auxiliary checks were selective. Counts of proposals include overlaps and subsequent revisions.

The [curriculum audit](vocabulary-curriculum-audit.md) distinguishes 99 memberships with released source context, 3,632 thematic choices, 5,402 common choices and 72 multiple-meaning memberships. No source-confirmed selection changed. A chapter supports a teaching recommendation. It cannot establish the precise intention of an absent recording or passage. The ten unresolved source bindings remain unresolved. Teaching examples are editorial unless specifically attributed.

## What changed

The [lesson revisions](../src/domain/vocabulary/lessonRevisions.json) cover 3,524 entries in 3,392 group selections and 3,186 defaults. Each record retains the previous sense, the original source and display fingerprints, its scope and a reason. Counts below compare the final lesson with its own previous text. A row may affect several fields.

| Change | Affected rows |
| --- | ---: |
| Definition | 3,275 |
| Example or reading explanation | 3,414 |
| Word class | 118 |
| Collocations | 1,335 |
| Chosen sense ID | 453 |

Of the 453 changes of sense, 252 apply to groups and 201 to defaults. The target is an existing dictionary meaning in 447 cases. Six group choices have separate editorial identities for a clothing *top*, *be in dark* followed by a clothing noun, a rental *bond*, literal *go south*, the Australian state of *Victoria* and a university *president*. Distinct IDs prevent an earlier answer from becoming evidence for a new meaning.

- In the accommodation group, a *unit* is a home with its own kitchen and bathroom. In directions, *go south* gives a route. The default example uses negotiations going badly.
- The measurement lesson illustrates *rate* in litres per minute. A learner who selects the currency reading in the dictionary retains that selection through practice and results. The sea-temperature example of *abnormal* stays in its own chapter.
- The legal example of *mute* uses a defendant who remains silent. The default uses the verb for switching off a microphone. The spelling alone cannot determine which question to ask.
- Uncertain wording such as *wide writing* and *insects haunting* carries a usage warning and a natural alternative. Avoid teaching the uncertain string as a model answer. Keep the original source identity for lookup.

Selected specialist checks used the JCGM vocabulary of metrology for [accuracy](https://jcgm.bipm.org/vim/en/2.13.html), [precision](https://jcgm.bipm.org/vim/en/2.15.html) and [measurement error](https://jcgm.bipm.org/vim/en/2.16.html). Repeated measurements can agree closely even when all of them are far from the true value. Other checks used [NOAA on ENSO](https://www.climate.gov/enso), [NASA on ultraviolet waves](https://science.nasa.gov/ems/10_ultravioletwaves/), [WHO on diabetes](https://www.who.int/news-room/fact-sheets/detail/diabetes) and [the NCDJ disability language guide](https://cronkite.asu.edu/ncdj/disability-language-style-guide). These checks address selected factual and register questions. They provide no blanket endorsement of the corpus.

## Exercise and history behaviour

The exercise must fit the sentence the learner sees. The form review inspected 493 candidates and selected 462 exact answers from those sentences. The final set of revisions includes 611 lesson or default rows with an explicit answer form and 78 with a context-specific substitution. A past-tense gap can require *bought* for *buy*. A substitution for *increased* can require *rose*. The original spelling, a cue left in the prompt and the wrong grammatical form must not accidentally earn credit. Across the active learning variants, 9,861 support sentence gaps and 364 support distinction questions. A reading explanation can be useful without supporting either exercise.

The [resolver](../src/domain/vocabulary/context.ts) keeps chosen dictionary meanings, lesson selections and earlier explicit IDs separate. A saved personal definition or deliberately cleared example takes precedence. Changing tags or enrolling in another book must preserve those edits. Submission checks identity and displayed content. Results, retries and confusion links preserve the requested lesson and the attempted meaning. Deliberately selected meanings can coexist. A retry that would collapse two different old questions reports the conflict. Existing session text, evidence and due dates remain attached to the recorded IDs.

No study-state migration or account backfill is required. The release process retains the earlier compact packs and older resource URLs. To withdraw the application changes, restore the preceding deployment, keep the published packs available to open tabs and preserve learner data. Before another release, verify both directions of compatibility on a preview, including reopening a session created with the newer content.

## Reference dictionary

The automatic screen covered all 52,152 senses, comprising 51,354 source records and 798 restored records across 5,853 terms. It inspected markup, damaged fragments, quotation and relation markers, example availability and usage labels. Focused editorial review examined an initial 190 candidates and 270 further register candidates. One additional markup repair and a check of 18 readings across 15 terms followed. The [403 dictionary-only corrections](../src/domain/vocabulary/dictionaryDisplayRevisions.json) cover 307 entries, with 262 definition changes, 313 reading notes and 90 examples. They supply text in 96 previously empty fields. All source identities remain available.

The display formatter preserves mathematical comparisons and key names, removes stray markup and translates known import labels. Relationship lists and citation pointers cannot act as example sentences. Recognised incomplete and archaic quotations are labelled as source excerpts and excluded from automatic speech and new gap questions. The original text remains available for reference.
A final screen checked incomplete endings in definitions across the source queue. Some are place-name directories, others represent a family of related readings. Treating all trailing colons as errors would change source structure. We inspected the complete Kaikki entries for 15 terms, comparing the imported part of speech, register, example and surrounding definitions with each reading. Where the source itself ends abruptly, the new wording is an editorial clarification. An earlier attempt to open Wiktionary timed out. The subsequent Kaikki lookup resolved the ambiguity in the transitive British university slang use of [shark](https://kaikki.org/dictionary/English/meaning/s/sh/shark.html), indexed as `en-shark-en-verb-rU~V6f~6`. The separate intransitive reading describes a different action.

- The original horse example identifies the four-inch unit under [hand](https://kaikki.org/dictionary/English/meaning/h/ha/hand.html). Under [run](https://kaikki.org/dictionary/English/meaning/r/ru/run.html), a basketball score and a bus route disambiguate two separate source headings. [Penalty](https://kaikki.org/dictionary/English/meaning/p/pe/penalty.html) needs the sport to interpret the sanction. [Knee](https://kaikki.org/dictionary/English/meaning/k/kn/knee.html) distinguishes the anatomical joint from colloquial descriptions of a bird’s ankle.
- [Turn to](https://kaikki.org/dictionary/English/meaning/t/tu/turn%20to.html) distinguishes the command to start work from a change of state. [Extract](https://kaikki.org/dictionary/English/meaning/e/ex/extract.html) uses a passage as its object. [Sign](https://kaikki.org/dictionary/English/meaning/s/si/sign.html) has a mathematical reading. A note on [democracy](https://kaikki.org/dictionary/English/meaning/d/de/democracy.html) explains direct and representative government. The original default and its explicit link retain the same earlier voting example.
- [Cream](https://kaikki.org/dictionary/English/meaning/c/cr/cream.html) and [hamburger](https://kaikki.org/dictionary/English/meaning/h/ha/hamburger.html) need food contexts. [Flame](https://kaikki.org/dictionary/English/meaning/f/fl/flame.html) and [volt](https://kaikki.org/dictionary/English/meaning/v/vo/volt.html) can name colours. [Tone](https://kaikki.org/dictionary/English/meaning/t/to/tone.html) describes a colour change. The bright sense of [glorious](https://kaikki.org/dictionary/English/meaning/g/gl/glorious.html) takes a new example about light.

The [full dictionary ledger](vocabulary-dictionary-audit.md) still records 9,551 completed reviews and 42,601 pending. The source queue has 15,149 missing-example signals. This review grants no new full-dictionary sign-offs. All active learning variants passed the automated content checks. That result cannot certify linguistic correctness, and there has been no independent human review of every meaning or example.

## Verification and remaining editorial work

1. Run `npm run vocabulary:quality` and compare the complete local work file with a frozen input snapshot. Applying only the declared changes to the earlier selections gave exactly 16,296 matches, zero missing or extra selections and zero differences in displayed senses.
2. Run the [readiness](vocabulary-readiness-audit.md) and curriculum scripts. The separate Python reconstruction passed all 165 group identity checks. Check the [dictionary ledger](vocabulary-dictionary-audit.md) and verify that the previous ledger counts remain intact. The dictionary-only probe also exercised 1,516 personal edits, 806 unrelated scopes and 717 learning contexts with no unintended changes.
3. Run the repository checks in [the integration record](workspace-refinements.md). The [browser cases](../e2e/vocabulary-lessons.spec.ts) exercise the handoff from the page to practice, grading, submission, reload, history and the learner's own notes. A scope comparison cannot replace those interactions.
4. For later dictionary work, first resolve uncertain source phrases against the actual passage or transcript. Then inspect high-use reference meanings with missing examples, truncated quotations and conflicting register labels. Require an exact source and display match, a suitable example or typed reading explanation, an independent semantic review and an isolated exercise check before granting review credit. Keep the [full queue](vocabulary-bulk-workflow.md) separate from the public summary.
