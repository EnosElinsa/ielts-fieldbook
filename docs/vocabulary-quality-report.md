# Vocabulary quality and bulk work queue

Generated with `npm run vocabulary:quality` from checked-in public data and the actual learning-context and exercise resolvers. No account data or external services are read.

Source snapshot: `44ee13b3a09323841914800cb45c302e0c13ac1142d1d7933e53cfd6cf0582f5`.

## Coverage

| Measure | Count |
| --- | ---: |
| Catalogue words | 7021 |
| Source dictionary terms | 5853 |
| Source and restored dictionary senses | 52328 |
| Existing editorial reviews | 9551 |
| Dictionary senses still pending | 42777 |
| Antonym references in the source dictionary | 1 |
| Words with a resolved learning meaning | 7021 |
| Distinct learning-content variants | 11798 |
| Default/group learning contexts, including multiple-meaning lessons | 16296 |
| Learning variants with a displayed example or reading note | 11798 |
| Learning variants with collocations or reading cues | 6876 |
| Learning variants with distinction notes | 1806 |
| Learning variants supporting sentence gaps | 11412 |
| Learning variants supporting distinction questions | 409 |
| Learning variants with content-review signals | 0 |
| Learning variants without content-review signals | 11798 |
| Learning variants with enrichment opportunities | 11402 |
| Exact-content decisions retaining valid examples | 285 |
| Source groups sharing a normalised definition and POS within one word | 11 |

Learning variants preserve exact content and provenance. A word can have a default, topic-specific content and additional multiple-meaning lessons. Shared text is counted once per exact variant, with every default/group scope retained. Dictionary counts exclude separate teaching variants. Context-review-required does not reverse or add an editorial dictionary review.

## Issue queue

| Automatic signal | Work category | Pending learning variants | Raw learning signals | Pending dictionary variants |
| --- | --- | ---: | ---: | ---: |
| missing-definition | content-review | 0 | 0 | 0 |
| missing-pos | content-review | 0 | 0 | 0 |
| missing-example | content-review | 0 | 0 | 1359 |
| source-markup | content-review | 0 | 0 | 0 |
| relation-example | content-review | 0 | 0 | 3 |
| reference-example | content-review | 0 | 0 | 2 |
| truncated-example | content-review | 0 | 0 | 2036 |
| archaic-example | content-review | 0 | 0 | 1324 |
| example-fragment-signal | content-review | 0 | 1 | 3594 |
| missing-collocations | enrichment | 4918 | 4918 | 42567 |
| missing-distinctions | enrichment | 9986 | 9986 | 42743 |
| duplicate-gloss | content-review | 0 | 0 | 22 |
| no-cloze-task | enrichment | 377 | 377 | Not scanned |
| no-distinction-task | enrichment | 11380 | 11380 | Not scanned |

These signals are candidates for review, not proven linguistic defects. A phrase can be a valid example; an old quotation can be appropriate reading material; two glosses can belong to distinct source identities. Typed reading notes and reference records do not require sentence gaps. Exercise availability is scanned for learning variants only, not every reference meaning. The availability of a question is not proof of its semantic quality. No missing-diagram signal is generated.

Explicit retain-example decisions suppress only the sentence-fragment heuristic for an exact source and displayed-content fingerprint. Raw signals remain visible above and in each work item. Changed source data or teaching text makes an old decision fail validation; same-ID topic variants do not inherit it. These decisions neither approve other fields nor add dictionary editorial reviews.

Content-review signals precede enrichment opportunities in the visible work queue. Missing collocations, distinctions or a particular exercise are enrichment opportunities, not a claim that every meaning needs every field. Having no content-review signal is not semantic approval. The original per-signal counts and complete pending dictionary ledger are retained. Group reuse is a tie-breaker, not a word-frequency claim; it cannot put enrichment ahead of a content-review signal. Remaining dictionary work follows visible work, with explicitly authored specialist/historical/proper-name records last. Unclassified dictionary meanings remain in the complete queue.

## First visible work items

| Word | Sense | Signals | Default/group contexts |
| --- | --- | --- | ---: |
| accommodation | general | no-distinction-task | 6 |
| castle | kaikki:9b1faf9c08383fd9b6 | no-distinction-task | 6 |
| exhibition | kaikki:6b92dc693fb1b189fa | no-distinction-task | 6 |
| laptop | kaikki:168124cf624619cd5f | no-distinction-task | 6 |
| ancient | kaikki:3a4eff8c3f3e3233f9 | no-distinction-task | 5 |
| blanket | kaikki:53413b231d64bb2e87 | no-distinction-task | 5 |
| coffee | kaikki:89f2915edc21b0c662 | no-distinction-task | 5 |
| customer | kaikki:75baca29b1545f7a35 | no-distinction-task | 5 |
| depression | kaikki:9ef42cf9e4e4ef2611 | no-distinction-task | 5 |
| drought | general | no-distinction-task | 5 |
| drum | kaikki:49fa3250de7cd11e4f | no-cloze-task, no-distinction-task | 5 |
| faculty | kaikki:1a7888a33c08b8e60c | no-distinction-task | 5 |
| freeze | kaikki:d088feb15fadbd8685 | no-cloze-task, no-distinction-task | 5 |
| landmark | kaikki:8b7e69c5ac9428d1ec | no-distinction-task | 5 |
| modern | kaikki:d5a621bd3a5bf940d0 | no-distinction-task | 5 |
| natural | wiktionary:restored:7f60cc065473b00d13 | no-distinction-task | 5 |
| option | kaikki:46d10d8ff81b56ad67 | no-distinction-task | 5 |
| practical | kaikki:56ce9fe1b5cbf58f7d | no-distinction-task | 5 |
| resident | kaikki:1bdc472f26f5dcca29 | no-cloze-task, no-distinction-task | 5 |
| sustainable | general | missing-distinctions, no-distinction-task | 5 |

The complete fingerprinted queue is generated at `local/audits/vocabulary-quality.json`. It is an offline work artifact, not a published dictionary or an approval ledger. Export bounded packages by problem type using the workflow in [vocabulary-bulk-workflow.md](vocabulary-bulk-workflow.md).
