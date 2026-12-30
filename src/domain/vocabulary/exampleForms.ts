import { regularWordForms } from './wordForms';
import { regionalSpellingForms } from './spelling';

// Display only. Do not expand accepted answers or create new gap exercises.
const verbs = new Map([
  ['be', 'am is are was were been being'], ['begin', 'began begun'], ['break', 'broke broken'],
  ['bring', 'brought'], ['buy', 'bought'], ['catch', 'caught'], ['choose', 'chose chosen'],
  ['come', 'came'], ['creep', 'crept'], ['do', 'does did done doing'], ['draw', 'drew drawn'],
  ['drink', 'drank drunk'], ['drive', 'drove driven'], ['eat', 'ate eaten'], ['fall', 'fell fallen'],
  ['feel', 'felt'], ['fight', 'fought'], ['find', 'found'], ['fly', 'flew flown'],
  ['freeze', 'froze frozen'], ['get', 'got gotten'], ['give', 'gave given'],
  ['go', 'goes went gone going'], ['grow', 'grew grown'], ['have', 'has had'], ['hear', 'heard'],
  ['hold', 'held'], ['keep', 'kept'], ['know', 'knew known'], ['lead', 'led'],
  ['leap', 'leapt'], ['leave', 'left'], ['lose', 'lost'], ['make', 'made'], ['meet', 'met'],
  ['mislead', 'misled'], ['mistake', 'mistook mistaken'], ['pay', 'paid'], ['rise', 'rose risen'],
  ['run', 'ran'], ['say', 'said'], ['see', 'saw seen'], ['sell', 'sold'], ['send', 'sent'],
  ['shoot', 'shot'], ['show', 'shown'], ['sing', 'sang sung'], ['sit', 'sat'], ['speak', 'spoke spoken'],
  ['spend', 'spent'], ['spring', 'sprang sprung'], ['stand', 'stood'], ['stride', 'strode stridden'],
  ['strike', 'struck stricken'], ['swear', 'swore sworn'], ['swim', 'swam swum'], ['take', 'took taken'],
  ['teach', 'taught'], ['tell', 'told'], ['think', 'thought'], ['throw', 'threw thrown'],
  ['undertake', 'undertook undertaken'], ['wake', 'woke woken'], ['wear', 'wore worn'],
  ['win', 'won'], ['write', 'wrote written'],
]);
const nouns = new Map([
  ['antenna', 'antennae'], ['child', 'children'], ['criterion', 'criteria'], ['foot', 'feet'],
  ['goose', 'geese'], ['leaf', 'leaves'], ['life', 'lives'], ['man', 'men'], ['mouse', 'mice'],
  ['person', 'people'], ['phenomenon', 'phenomena'], ['tooth', 'teeth'], ['woman', 'women'],
]);

// The source list retains its original spacing and wording. Highlight only
// reviewed equivalents in running text, never arbitrary intervening words.
const writtenForms = new Map([
  ['express way', 'expressway'], ['work place', 'workplace'], ['horse hair', 'horsehair'],
  ['master card', 'mastercard'], ['ei nino', 'el niño'], ['kungfu film', 'kung fu film'],
  ['manmade dam', 'man-made dam'], ['high-heel shoes', 'high-heeled shoes'],
  ['on small scale', 'on a small scale'], ['out circulation', 'out of circulation'],
  ['in chemistry lab', 'in the chemistry lab'], ['a sharp turn', 'the sharp turn'],
  ['a fork on the road', 'fork in the road'], ['make model', 'make and model'],
  ['first come first serve', 'first-come, first-served'],
]);
const verbFrames = new Map([
  ['confirm a reservation', "confirm one's reservation"], ['take blood pressure', "take one's blood pressure"],
  ['lose temper', "lose one's temper"], ['fire a gun', 'fire the gun'], ['wear tie', 'wear a tie'],
  ['take photograph', 'take a photograph'], ['pay for loss', 'pay for the loss'],
  ['do painting', 'do some painting'], ['be in dark', 'be in the dark'],
  ["widen one's horizon", "widen one's horizons"], ["broaden one's horizon", "broaden one's horizons"],
]);
const objectPronouns = ['it', 'me', 'us', 'you', 'him', 'her', 'them'];

export function vocabularyExamplePattern(term: string, pos = '', reviewed?: string) {
  const word = term.trim().toLowerCase().replace(/[‘’]/g, "'").replace(/[‐‑]/g, '-');
  const verb = /^(?:v\.?|verb|verb phrase|phrasal verb)$/i.test(pos);
  const noun = /^(?:n\.?|noun|noun phrase|proper noun)$/i.test(pos);
  const forms = new Set([word, ...regularWordForms(word, verb ? 'verb' : noun ? 'noun' : pos)]);
  const written = writtenForms.get(word);
  if (written) forms.add(written);
  if (/^(?:aim of lecture|history of school|map of cave|movement of muscle|size of population|size of sample|theme of project|title of essay|grain pattern of timber|photocop(?:y of article|ies of articles))$/.test(word)) {
    forms.add(word.replace(' of ', ' of the '));
  }
  const [first] = word.split(' ');
  if (verb || (pos === 'expression' && word.includes(' ')) || word === 'be nearby') {
    const frame = verbFrames.get(word);
    for (const head of [first, ...regularWordForms(first, 'verb'), ...(verbs.get(first)?.split(' ') || [])]) {
      const phrase = head + word.slice(first.length);
      forms.add(phrase);
      if (frame) forms.add(head + frame.slice(first.length));
      // Only remove a final slot from reviewed frames with a distinctive core.
      if (/^(?:be allergic to sth|be used to sth\.?|have words with sb\.|take pity on sb\.|get hold of sb\.|be expected to do|wait ages to do|manage to do|have difficulty doing|be frightened about doing)$/.test(word)) {
        forms.add(phrase.slice(0, phrase.lastIndexOf(' ')));
      }
      if (word === 'give up') forms.add(head + ' oneself up');
      if (/^(?:hand in|fix up|set back|pick sb\. up|sign up|carry out|check out|throw up|blow up)$/.test(word)) {
        for (const pronoun of objectPronouns) forms.add(`${head} ${pronoun} ${word.split(' ').at(-1)}`);
      }
      if (word === 'be up to sb.' || word === 'give a prescription' || /^give the money in (fives|tens)$/.test(word)) {
        for (const pronoun of objectPronouns) {
          if (pronoun !== 'it') forms.add(word === 'be up to sb.' ? head + ' up to ' + pronoun : head + ' ' + pronoun + word.slice(first.length));
        }
      }
    }
  }
  if (noun) {
    const last = word.split(/[ -]/).at(-1)!;
    const plural = nouns.get(last);
    if (plural) forms.add(word.slice(0, -last.length) + plural);
    if (word.includes('-') && last) {
      for (const form of regularWordForms(last, 'noun')) forms.add(word.slice(0, -last.length) + form);
    }
  }
  for (const form of [...forms]) {
    for (const alternate of regionalSpellingForms(form, { pos })) forms.add(alternate);
  }
  if (reviewed?.trim()) forms.add(reviewed.trim());
  const alternatives = [...forms].sort((a, b) => b.length - a.length).map(form =>
    form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\b(?:one|sb)'s\b/g, "(?:$&|my|your|his|her|its|our|their)")
      .replace(/\boneself\b/g, '(?:oneself|myself|yourself|himself|herself|itself|ourselves|yourselves|themselves)')
      .replace(/['‘’]/g, "['‘’]").replace(/\s+|[-‐‑]/g, '(?:\\s+|[-‐‑])'));
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${alternatives.join('|')})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu');
}
