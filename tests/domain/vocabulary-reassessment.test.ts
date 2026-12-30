import { afterEach, beforeEach, expect, test } from 'vitest';
import { VOCABULARY_CATALOG } from '../../src/domain/vocabulary/catalog';
import { learningTask, vocabularyInflectedPattern } from '../../src/domain/vocabulary/content';
import { resolveVocabularyLearningContext } from '../../src/domain/vocabulary/context';
import { currentGroupLearningRef, previewLearningMeaningUpdate } from '../../src/domain/vocabulary/learningMeaningUpdate';
import { getVocabularyPronunciation } from '../../src/domain/vocabulary/sensePronunciation';
import { getVocabularyCatalogData, getVocabularyCatalogEntryByTerm, toVocabularyEntry } from '../helpers/vocabDataCache';

const initial = { ...VOCABULARY_CATALOG };
const { entries, books, units, memberships } = getVocabularyCatalogData();
const lookup = (word: string) => toVocabularyEntry(getVocabularyCatalogEntryByTerm(word)!);
const group = (code: string) => ({
  bookId: 'ielts-vocabulary',
  unitId: `ielts-vocabulary-chapter-${code.slice(0, 2)}-group-${code.slice(3)}`,
});

beforeEach(() => { Object.assign(VOCABULARY_CATALOG, { entries, books, units, memberships }); });
afterEach(() => { Object.assign(VOCABULARY_CATALOG, initial); });

test('currency form illustrates forms of money while keeping the original learning identity', () => {
  const entry = lookup('currency form');
  const { sense } = resolveVocabularyLearningContext(entry, {});
  expect(sense).toMatchObject({
    id: 'sense-f26b512e',
    pos: 'noun',
    example: 'The museum displays shells and metal coins that once served as forms of currency.',
  });
  expect(sense?.usage).toContain('form of currency is clearer');
  const groupLesson = resolveVocabularyLearningContext(entry, {
    bookId: 'ielts-listening-vocabulary',
    unitId: 'ielts-listening-vocabulary-chapter-03-group-03',
    senseId: sense!.id,
  });
  expect(groupLesson.sense).toEqual(sense);
});

test.each([
  ['dust', 'ielts-listening-vocabulary-chapter-01-group-03', 'building site'],
  ['fire a gun', 'ielts-listening-essentials-chapter-03-group-03', 'pull the trigger'],
  ['half term', 'ielts-listening-vocabulary-chapter-03-group-05', 'school closes'],
  ['seasonal', 'ielts-listening-vocabulary-chapter-02-group-03', 'end of summer'],
  ['desolate', 'ielts-vocabulary-chapter-01-group-04', 'last family moved away'],
  ['give up', 'ielts-listening-vocabulary-chapter-03-group-05', 'he gave himself up'],
  ['illegal', 'ielts-listening-vocabulary-chapter-02-group-02', 'fire exit'],
  ['million', 'ielts-vocabulary-chapter-22-group-01', 'The number 1,000,000.'],
  ['million', 'ielts-listening-vocabulary-chapter-03-group-12', 'The number 1,000,000.'],
  ['operation', '', 'diagram of its valves'],
  ['vegetarian', 'ielts-listening-practice-21-chapter-02-group-03', 'lentil stew'],
])('the %s lesson at %s illustrates its selected meaning', (term, unitId, clue) => {
  const request = unitId ? { bookId: unitId.split('-chapter-')[0], unitId } : {};
  const entry = lookup(term);
  const { sense } = resolveVocabularyLearningContext(entry, request);
  expect([sense?.definition, sense?.example].join(' ')).toContain(clue);
  const explicit = resolveVocabularyLearningContext(entry, { ...request, senseId: sense!.id }).sense;
  if (unitId) expect(explicit).toEqual(sense);
  else {
    // With no lesson scope, an explicit dictionary lookup keeps its original example.
    expect(explicit).toMatchObject({ id: sense!.id, definition: sense!.definition,
      example: 'It is dangerous to look at the beam of a laser while it is in operation.' });
  }
});

test.each([
  ['heaven', '01-04', 'noun', 'kaikki:a4d66f679ddf38ebab', 'kaikki:f23ad8a75848c2c8b8'],
  ['fruit', '02-01', 'verb', 'kaikki:5b5445826ca530797e', 'kaikki:00bcd1d9fd758d0560'],
  ['vertebrate', '03-01', 'noun', 'kaikki:19e751df4c33e9b2f6', 'kaikki:61332d771683412e82'],
  ['elite', '05-01', 'noun', 'kaikki:2540d2c5e7cb54f865', 'kaikki:d274b238961e9b73ea'],
  ['esteem', '05-02', 'verb', 'kaikki:420b4b7a8028c101b0', 'kaikki:3ce3a7f102cdb5941b'],
  ['permit', '05-02', 'noun', 'kaikki:9526dd71537cd2600c', 'kaikki:398ea99dfb8f16be81'],
  ['double', '05-04', 'adj', 'kaikki:c1f15ee9e13e43e0ce', 'kaikki:6d03112bc12a615c09'],
  ['manifest', '05-08', 'verb', 'kaikki:0a82b468e31721880d', 'kaikki:7d0c048a5047cfd4fd'],
  ['assemble', '06-01', 'verb', 'kaikki:29f8cb29a569fa29d2', 'kaikki:bd7608748882ce9f8b'],
  ['high-definition', '06-02', 'adj', 'editorial:curriculum:technology-and-invention:ve-1c50453:adj', 'kaikki:4c68d74ab3a8176cdc'],
  ['ritual', '07-01', 'noun', 'kaikki:10b7f934e65bbaa8b3', 'kaikki:1d5dade746526fe3ef'],
  ['inflection', '08-01', 'noun', 'kaikki:03eb15305f4f56306a', 'kaikki:9321e10e58479ee1a4'],
  ['hop', '09-03', 'verb', 'kaikki:68a4a94781aa0a9267', 'kaikki:6a385a1be5d196f28b'],
  ['knock', '09-03', 'verb', 'kaikki:511a82c9c3559a8041', 'kaikki:52ad48a491b6fd0782'],
  ['jog', '09-03', 'verb', 'kaikki:34f511d2d9ce2c545e', 'kaikki:9448476b89a1ca5333'],
  ['motion', '09-03', 'verb', 'kaikki:95d519e72da8c75e11', 'kaikki:a0a51b788acc6f49a5'],
  ['toss', '09-03', 'verb', 'kaikki:44c2dbe0acbff1111b', 'kaikki:e98f92e06dc4123b1a'],
  ['tumble', '09-03', 'verb', 'kaikki:5b1358192f1600ef93', 'kaikki:5720e626b8cc99f081'],
  ['duplicate', '10-02', 'verb', 'kaikki:f73706edf2c117ae03', 'kaikki:26ff75394f2de1f19b'],
  ['dress', '11-01', 'noun', 'kaikki:7552a62c13a790ef45', 'kaikki:541c47e24229693725'],
  ['wrap', '11-02', 'noun', 'kaikki:c51fb0eb21a8a0fa1c', 'kaikki:6b0af6bcdb152e9089'],
  ['takeaway', '12-01', 'noun', 'kaikki:1aedbbe87fad5e6591', 'kaikki:7910cd7a90a1af29e7'],
  ['malfunction', '13-02', 'verb', 'kaikki:ce5ae5e043fe68aa81', 'kaikki:c3ed4893d861b57bdb'],
  ['compromise', '18-04', 'verb', 'kaikki:0051e9c01c8c0337aa', 'kaikki:0f4b4ce9503cb2cbad'],
  ['urge', '20-01', 'verb', 'kaikki:fae0d2e83693ab3612', 'kaikki:0692bb45efdc9db619'],
  ['peel', '20-02', 'verb', 'kaikki:9ec39bfbdb4109733e', 'kaikki:da496b67dad14f5a59'],
  ['shuffle', '20-02', 'verb', 'kaikki:f828f18e32fa8c466f', 'kaikki:b2e8b7fdbb05eeadf2'],
  ['sway', '20-02', 'verb', 'kaikki:dd2c55bc9f86a2605f', 'kaikki:0859e1c3437f9cb942'],
  ['allure', '20-03', 'verb', 'kaikki:8ecbb02ff4fb4b19b6', 'kaikki:fee8fe3cb3f9a7d2d2'],
  ['upset', '20-03', 'verb', 'kaikki:2adb5bdb20e546ae55', 'kaikki:f17c99f54e99b8979a'],
  ['exploit', '20-04', 'verb', 'kaikki:15ed9fa5381ea2f252', 'kaikki:4a2aeed70f747bd282'],
  ['update', '20-04', 'verb', 'kaikki:d40cacd47fd3be591d', 'kaikki:e70c623be13f881fba'],
  ['sideways', '20-05', 'adv', 'kaikki:fe5503b33d4c609fd8', 'kaikki:d16727d7286a75e773'],
  ['nap', '21-02', 'noun', 'kaikki:fe984636880c973651', 'kaikki:5af9070d61b9b04256'],
  ['view', '21-02', 'noun', 'kaikki:03b6631dccd4b72872', 'kaikki:0f8d5cfce26d208886'],
  ['broken', '21-03', 'adj', 'kaikki:cf27c619284e573835', 'kaikki:ad7b0c9de51b41fca4'],
  ['cheer', '21-05', 'verb', 'kaikki:f1810d662782792924', 'kaikki:9b5cd44e4fbb239522'],
  ['physician', '21-04', 'noun', 'kaikki:d1a9415758c68a7ce9', 'kaikki:818f1ed301c0a788f4'],
  ['practical', '21-01-03', 'adj', 'kaikki:5545af606970e9d7a3', 'kaikki:56ce9fe1b5cbf58f7d'],
  ['assessment', '20-02-01', 'noun', 'kaikki:fd8977e2fe9295a30b', 'general'],
  ['budget', '20-02-03', 'verb', 'kaikki:c34cba64324fbaead4', 'kaikki:4b5d55fbe9da7fe5b2'],
  ['charge', '21-02-01', 'noun', 'kaikki:0753afdde8cf8be72d', 'kaikki:0ca8269d19272bde96'],
  ['extensive', '21-01-03', 'adj', 'kaikki:05e8f8ebbbd141bc9e', 'kaikki:5243a562d5586b1a82'],
  ['manufacture', '21-03-03', 'noun', 'kaikki:b9d97780c5700399d8', 'kaikki:ee841329608f1c323e'],
  ['refund', '20-03-03', 'noun', 'kaikki:fd87fd74ee3ca86bd6', 'kaikki:0c16cb87c30c3de5da'],
  ['refund', '21-03-01', 'noun', 'kaikki:fd87fd74ee3ca86bd6', 'kaikki:0c16cb87c30c3de5da'],
  ['trend', '20-02-04', 'noun', 'kaikki:cf87b552badf461a92', 'kaikki:e04ec05b5161e45a81'],
  ['venue', '21-03-02', 'noun', 'kaikki:9fb511d0b88968ca27', 'kaikki:977307796a11188607'],
  ['waste', '21-01-02', 'verb', 'kaikki:d3761acd1645d5e7e3', 'kaikki:828af156da61b69db3'],
  ['access', '21-02-02', 'verb', 'kaikki:753f059c4bbb66e03d', 'kaikki:bd3db7714248d0d058'],
  ['barbecue', 'essentials-02-12', 'noun', 'kaikki:efcefe2e42a30880e9', 'kaikki:8a9bfcf8895d0681fd'],
  ['basic', '21-01-01', 'adj', 'kaikki:d618e4ca3b55971f7f', 'kaikki:25280adc6ebfe98495'],
  ['border', '20-03-02', 'noun', 'kaikki:5d31f1d8f911c9fc3a', 'kaikki:efb691d596db0b9d4e'],
  ['circular', '21-02-02', 'adj', 'kaikki:7271cb51d1fb9e4ebc', 'kaikki:595f33929777b8db70'],
  ['decline', 'dictation-01-03', 'noun', 'kaikki:970f1bd7cc87004a57', 'general'],
  ['desire', 'dictation-01-03', 'noun', 'kaikki:a806f575e4b804319a', 'kaikki:27db5bce15c3adb82d'],
  ['directly', '21-02-02', 'adv', 'kaikki:e223163a136cc9d0d0', 'kaikki:1ffd7601cb68a1d1a9'],
  ['ethical', '07-01', 'adj', 'kaikki:7a67c5d803965ab8e2', 'kaikki:3705b845454beb6aa3'],
  ['feel', '21-01', 'verb', 'kaikki:5d9b2762c58e1479e6', 'wiktionary:restored:4b42c0d8e3e2315811'],
  ['fraud', '21-02-03', 'noun', 'kaikki:6664c3c57ba6ecd3d5', 'kaikki:f7e478dd10698a05b1'],
  ['charge', 'dictation-01-02', 'noun', 'kaikki:0753afdde8cf8be72d', 'kaikki:0ca8269d19272bde96'],
  ['cost', 'dictation-01-02', 'noun', 'kaikki:9b3bbe9cd66c999372', 'kaikki:c599e1195c651c6ec2'],
  ['manufacture', 'dictation-01-05', 'noun', 'kaikki:b9d97780c5700399d8', 'kaikki:ee841329608f1c323e'],
  ['objective', 'dictation-01-06', 'noun', 'kaikki:773ee3be3fac2ba9d8', 'kaikki:4d784dcfc8deb8f791'],
  ['travel', 'dictation-01-09', 'noun', 'kaikki:0c8f4bf8f04909a923', 'kaikki:e1f50b0cda2b57ce6b'],
  ['hit', 'dictation-01-04', 'noun', 'kaikki:f7659b422acbde5517', 'wiktionary:restored:a1b29e051613207adc'],
  ['hunt', 'dictation-01-05', 'noun', 'kaikki:4a9b293672de2c12e6', 'kaikki:a04b4419d24e1b221b'],
  ['immune', 'dictation-02-02', 'adj', 'kaikki:ef6ec478ff1571083e', 'kaikki:8c34a29344895faca2'],
  ['immune', 'dictation-03-12', 'adj', 'kaikki:ef6ec478ff1571083e', 'kaikki:8c34a29344895faca2'],
  ['individual', 'dictation-02-02', 'adj', 'kaikki:6a83fd6112855fee72', 'kaikki:3919d9b7134bdd5494'],
  ['indulge', '05-01', 'verb', 'kaikki:71b4893a5c60a53fce', 'kaikki:4be760891a87027016'],
  ['intensive', '21-03-03', 'adj', 'kaikki:81b201ad47dc931b32', 'kaikki:191551c59a63ec8392'],
  ['involve', '20-03', 'verb', 'kaikki:5abf9b51494507e6ab', 'kaikki:1a59df232aed713641'],
  ['judge', 'dictation-01-05', 'noun', 'kaikki:4e0865707d7bb74f98', 'kaikki:2312b54dabe764e67b'],
  ['order', 'dictation-01-06', 'noun', 'kaikki:dfc65b99e33c759d59', 'kaikki:14055df8f9ff9265dc'],
  ['password', 'essentials-02-07', 'noun', 'kaikki:d366053e024d72bf51', 'kaikki:985f210cae8f2cc68f'],
  ['physical', 'dictation-02-02', 'adj', 'kaikki:df8b0c3f0311b455b7', 'kaikki:7956160fbcb2c64822'],
  ['potential', 'dictation-02-03', 'adj', 'kaikki:f1b1de4e435cb6f8b9', 'kaikki:7feb707da17d3a10ef'],
  ['power', 'dictation-01-07', 'noun', 'kaikki:765a4be44b969ba75b', 'kaikki:e6085d2f5d25276c5b'],
  ['register', 'essentials-02-12', 'verb', 'kaikki:941b43b67c131007f8', 'kaikki:65aac915b6c92275d4'],
  ['reproduce', 'dictation-01-07', 'verb', 'kaikki:f11f630124d068f776', 'kaikki:c7de6230951545d4ca'],
  ['revenue', '20-04-04', 'noun', 'kaikki:f4ab4bf4a026df14a1', 'general'],
  ['southwest', '21-02-02', 'adj', 'kaikki:a99eb1dcda760924e3', 'kaikki:aad7b05d9849379427'],
  ['strike', 'dictation-01-08', 'noun', 'kaikki:ccfafa2da8c8c941ab', 'kaikki:9d9e4492596991c7d8'],
  ['surrounding', 'dictation-03-12', 'adjective', 'editorial:curriculum:natural-geography:ve-d7f79793:adjective', 'kaikki:f1c434d73b285f22c3'],
  ['tape', '20-04-02', 'noun', 'kaikki:eede00a382be306e37', 'kaikki:d6a5a21b3e36a163a2'],
  ['tape', 'dictation-01-08', 'noun', 'kaikki:db294952cdcab372f4', 'kaikki:d6a5a21b3e36a163a2'],
  ['update', '21-02-04', 'verb', 'kaikki:d40cacd47fd3be591d', 'kaikki:e70c623be13f881fba'],
  ['vegan', '21-02-03', 'noun', 'kaikki:67763f944c20d8db5d', 'kaikki:577fdec6cc2744ef15'],
  ['vegetarian', '20-04-01', 'adj', 'kaikki:a92996e77bc8480ca4', 'editorial:source-curriculum:vegetarian:adj'],
  ['view', 'dictation-01-09', 'noun', 'wiktionary:restored:e879402d9e6ec46e72', 'kaikki:0f8d5cfce26d208886'],
  ['time priority', 'dictation-03-11', 'noun phrase', 'editorial:time-priority:chronological-precedence', 'sense-d91fe918'],
] as const)('%s uses the lesson meaning across cards, explicit links and exercises', (word, code, pos, senseId, oldId) => {
  const raw = lookup(word);
  const [book, chapter, unit] = code.split('-');
  const bookId = book === 'essentials' ? 'ielts-listening-essentials'
    : book === 'dictation' ? 'ielts-listening-vocabulary' : `ielts-listening-practice-${book}`;
  const scope = unit ? { bookId, unitId: `${bookId}-chapter-${chapter}-group-${unit}` } : group(code);
  const live = resolveVocabularyLearningContext(raw, scope);
  expect(live.sense).toMatchObject({ id: senseId, pos });
  expect(live.curriculumCurrent).toBe(true);
  expect(resolveVocabularyLearningContext(raw, { ...scope, senseId }).sense).toEqual(live.sense);
  const gap = learningTask(live.entry, live.sense!, 'cloze');
  expect(gap).toBeDefined();
  expect(gap!.prompt).not.toMatch(vocabularyInflectedPattern(word, pos));
  expect(gap!.prompt.replace('_____', gap!.acceptedAnswers[0]).toLowerCase()).toBe(live.sense!.example.toLowerCase());

  const card = { entryId: raw.id, senseId: oldId };
  const old = resolveVocabularyLearningContext(raw, { ...scope, senseId: oldId });
  expect(old.sense?.id).toBe(oldId);
  expect(old.curriculumCurrent).toBe(false);
  expect(currentGroupLearningRef({ vocabulary: [raw] }, scope, card).senseId).toBe(senseId);

  const edited = { ...raw, senses: [{ ...old.sense!, example: 'My own example.' }] };
  expect(currentGroupLearningRef({ vocabulary: [edited] }, scope, card)).toEqual(card);
  expect(resolveVocabularyLearningContext(edited, scope).sense?.example).toBe('My own example.');
});

test('only the passage about a relative uses the adjective for a person’s diet', () => {
  const entry = lookup('vegetarian');
  const lesson = (book: string, unit: string) => {
    const bookId = 'ielts-listening-practice-' + book;
    return resolveVocabularyLearningContext(entry, { bookId, unitId: bookId + '-chapter-' + unit });
  };
  const person = lesson('20', '04-group-01');
  expect(person.status).toBe('reviewed');
  expect(person.curriculum?.basis).toBe('source');
  expect(person.sense?.example).toContain('My brother is vegetarian');
  for (const food of [lesson('20', '01-group-01'), lesson('21', '03-group-02')]) {
    expect(food.sense).toMatchObject({ id: 'editorial:source-curriculum:vegetarian:adj', example: 'The cafe offers a vegetarian lunch.' });
  }
});

test('time priority means earlier requests take precedence while the saved lesson retains its original wording', () => {
  const entry = lookup('time priority');
  const scope = { bookId: 'ielts-listening-vocabulary', unitId: 'ielts-listening-vocabulary-chapter-03-group-11' };
  const live = resolveVocabularyLearningContext(entry, {});
  expect(live.sense).toMatchObject({
    id: 'editorial:time-priority:chronological-precedence',
    definition: 'Priority given to an earlier request over a later one when other conditions are equal.',
  });
  expect(resolveVocabularyLearningContext(entry, scope).sense).toEqual(live.sense);
  const original = resolveVocabularyLearningContext(entry, { ...scope, senseId: 'sense-d91fe918' });
  expect(original.sense?.example).toBe('She gives urgent assignments priority when planning her day.');
});

test('the banking group uses a bank cashier without changing the default lesson', () => {
  const entry = lookup('cashier');
  const scope = { bookId: 'ielts-listening-essentials', unitId: 'ielts-listening-essentials-chapter-02-group-07' };
  const live = resolveVocabularyLearningContext(entry, scope);
  expect(live.sense).toMatchObject({
    id: 'kaikki:85c64ad17f4f3f30ea',
    example: 'The bank cashier counted the notes and handed me a receipt.',
  });
  expect(resolveVocabularyLearningContext(entry, { ...scope, senseId: live.sense!.id }).sense).toEqual(live.sense);
  expect(resolveVocabularyLearningContext(entry, {}).sense?.definition).not.toEqual(live.sense!.definition);
  expect(learningTask(live.entry, live.sense!, 'cloze')?.acceptedAnswers).toEqual(['cashier']);
});

test('permit keeps its reading and meaning in each group, including a previous teaching snapshot', () => {
  const raw = lookup('permit');
  const school = group('05-02');
  const document = resolveVocabularyLearningContext(raw, school);
  const allow = resolveVocabularyLearningContext(raw, group('17-01'));
  expect(getVocabularyPronunciation(document.entry, document.sense).group?.id).toBe('permit-etym1-noun-denominal');
  expect(getVocabularyPronunciation(allow.entry, allow.sense).group?.id).toBe('permit-etym1-ordinary-verb');
  const oldCard = { entryId: raw.id, senseId: 'kaikki:398ea99dfb8f16be81' };
  const before = resolveVocabularyLearningContext(raw, { ...school, senseId: oldCard.senseId });
  expect(before.sense?.example).toBe('The rules permit parking in marked bays.');
  const selection = { kind: 'learning-batch' as const, ...school, batchIndex: 0, batchSize: 10, cards: [oldCard] };
  const preview = previewLearningMeaningUpdate({ vocabulary: [raw] }, selection, 'definition');
  expect(preview?.changes).toMatchObject([{ from: { pos: 'verb' }, to: { pos: 'noun' } }]);
  expect(selection.cards[0].senseId).toBe(before.sense?.id);
});

test.each([
  ['fruit', '12-02', 'noun'],
  ['motion', '04-01', 'noun'],
  ['wrap', '20-02', 'verb'],
  ['peel', '12-02', 'noun'],
] as const)('the other %s group retains its own word class', (word, code, pos) => {
  expect(resolveVocabularyLearningContext(lookup(word), group(code)).sense?.pos).toBe(pos);
});

test('assembling people and assembling a structure keep independent verb identities', () => {
  const building = resolveVocabularyLearningContext(lookup('assemble'), group('13-02'));
  expect(building.sense).toMatchObject({ id: 'kaikki:bd7608748882ce9f8b', pos: 'verb' });
});

test.each([
  ['Atlantic', '01-02', 'kaikki:f84742b629e6536409'],
  ['hemisphere', '01-02', 'kaikki:6a11f921bb84e7571c'],
  ['Mediterranean', '01-02', 'kaikki:5ed31004f75eb8db7e'],
  ['zebra', '03-02', 'kaikki:74c439311dcc8b251f'],
  ['ounce', '05-05', 'kaikki:12b6adde589d8507f7'],
  ['semester', '05-06', 'kaikki:90be0a57b28335a8d7'],
  ['rubber', '10-02', 'kaikki:5fd0985ccaf5e26575'],
  ['fibre', '10-03', 'kaikki:37336d76a7a8e1e9d1'],
  ['leather', '10-03', 'kaikki:96ebcc64f7f0b3a9ca'],
  ['dairy', '12-02', 'kaikki:cbbe345027673f2faf'],
  ['papaya', '12-02', 'kaikki:cecc373fdd6ebf3da2'],
  ['pear', '12-02', 'kaikki:bc657e0ff855f678bc'],
  ['reap', '12-02', 'kaikki:d044386ec16ce563ac'],
  ['tomato', '12-02', 'kaikki:0247316c22cf7fa3b1'],
  ['bake', '12-03', 'kaikki:8124d8503bf6324641'],
  ['mustard', '12-03', 'kaikki:c457b87873d4400731'],
  ['pepper', '12-03', 'kaikki:c1a2b13b7b8e641f37'],
  ['lodge', '13-01', 'kaikki:9071a03720a8c31cbc'],
  ['drill', '13-02', 'kaikki:c9a546f8015e86c286'],
  ['pave', '14-01', 'kaikki:71dfab7bf406f1436b'],
  ['Latin', '15-02', 'kaikki:55f3cc054f4f8b7e12'],
  ['New Zealand', '15-02', 'kaikki:616afa0ea181f2c381'],
  ['soviet', '15-02', 'kaikki:1c42d5ba8f9ffd549e'],
  ['rival', '18-03', 'kaikki:a1b5665c92472c6d20'],
  ['chase', '19-01', 'kaikki:f5c49db377ce7ccd5b'],
] as const)('%s has a complete recall clue without revealing an inflected answer', (word, code, id) => {
  const raw = lookup(word);
  const scope = group(code);
  const { entry, sense } = resolveVocabularyLearningContext(raw, scope);
  expect(sense?.id).toBe(id);
  expect(sense!.definition).not.toMatch(vocabularyInflectedPattern(word, sense!.pos));
  expect(resolveVocabularyLearningContext(raw, { ...scope, senseId: id }).sense).toEqual(sense);
  expect(learningTask(entry, sense!, 'cloze')).toBeDefined();
});
