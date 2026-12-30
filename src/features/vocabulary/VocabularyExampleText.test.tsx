import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { VocabularyExampleText } from './VocabularyExampleText';
afterEach(cleanup);

const marks = (text: string, term: string, pos?: string, form?: string) => {
  const { container } = render(<p><VocabularyExampleText text={text} term={term} pos={pos} form={form} /></p>);
  expect(container.textContent).toBe(text);
  return [...container.querySelectorAll('mark')].map(node => node.textContent);
};

test.each([
  ['It occurred twice. Such occurrences rarely occur.', 'occur', 'verb', ['occurred', 'occur']],
  ['They drew it, then redrew it. We have drawn two maps.', 'draw', 'verb', ['drew', 'drawn']],
  ['The geese chased a goose.', 'goose', 'noun', ['geese', 'goose']],
  ['They ran out of time, then ran home.', 'run out of time', 'verb phrase', ['ran out of time']],
  ['She had words with her tutor.', 'have words with sb.', 'expression', ['had words with']],
  ['He is allergic to pollen.', 'be allergic to sth', 'verb', ['is allergic to']],
  ['The plan was up to date.', 'be up to sb.', 'expression', []],
  ['She spoiled herself.', 'spoil oneself', 'verb', ['spoiled herself']],
  ['They are expected to attend.', 'be expected to do', 'verb', ['are expected to']],
  ['We managed to finish early.', 'manage to do', 'verb', ['managed to']],
  ['She has difficulty understanding fast speech.', 'have difficulty doing', 'verb phrase', ['has difficulty']],
  ['Please confirm your reservation by email.', 'confirm a reservation', 'verb', ['confirm your reservation']],
  ['The nurse took his blood pressure.', 'take blood pressure', 'verb', ['took his blood pressure']],
  ['The doctor gave me a prescription.', 'give a prescription', 'verb', ['gave me a prescription']],
  ['They widened their horizons.', "widen one's horizon", 'verb', ['widened their horizons']],
  ['It was up to us. The map was up to date.', 'be up to sb.', 'verb phrase', ['was up to us']],
  ['The expressway and the workplace.', 'express way', 'noun', ['expressway']],
  ['El Niño can alter rainfall patterns.', 'EI Nino', 'proper noun', ['El Niño']],
  ['She signed them up, but he signed the contract.', 'sign up', 'verb', ['signed them up']],
  ['We made a decision on a small scale.', 'on small scale', 'expression', ['on a small scale']],
  ['Are we still in the dark?', 'be in dark', 'verb', []],
  ['They were in the dark about the move.', 'be in dark', 'verb', ['were in the dark']],
  ['The reported loss was small.', 'pay for loss', 'verb', []],
  ['She picked it up, and I handed it in.', 'hand in', 'verb', ['handed it in']],
  ['He gave himself up.', 'give up', 'verb', ['gave himself up']],
  ['I will pick you up.', 'pick sb. up', 'verb', ['pick you up']],
  ['We were taken aback.', 'be taken aback', 'verb', ['were taken aback']],
  ['Colours and color, discolored and colourful.', 'colour', 'noun', ['Colours', 'color']],
  ['She organized the event for two organizations.', 'organise', 'verb', ['organized']],
  ['They practise after practice.', 'practice', 'noun', ['practice']],
  ['The athlete threw it.', 'throw', 'noun', []],
  ['The storeys in the story.', 'story', 'noun', ['story']],
  ['X‑rays, X-rays and x-ray detectors.', 'X-ray', 'noun', ['X‑rays', 'X-rays', 'x-ray']],
  ['A first-year student and two first‑year students.', 'first year student', 'noun phrase', ['first-year student','first‑year students']],
  ['The student’s union, not a student.', "student's union", 'noun', ['student’s union']],
  ['We reached our destination.', "reach one's destination", 'verb', ['reached our destination']],
  ['They carry it and she carries it; he carried it, carrying on.', 'carry', 'verb', ['carry', 'carries', 'carried', 'carrying']],
  ['He stopped, stops and is stopping.', 'stop', 'verb', ['stopped', 'stops', 'stopping']],
  ['She used it; the use and using of it.', 'use', 'verb', ['used', 'use', 'using']],
  ['They tied it and keep tying it.', 'tie', 'verb', ['tied', 'tying']],
  ['The heroes honoured one hero.', 'hero', 'noun', ['heroes', 'hero']],
  ['Two potatoes and a potato.', 'potato', 'noun', ['potatoes', 'potato']],
  ['Studies show she studied and is studying.', 'study', 'verb', ['Studies', 'studied', 'studying']],
  ['A fox, two foxes and a box.', 'fox', 'noun', ['fox', 'foxes']],
])('highlights regular inflections in %s', (text, term, pos, expected) => {
  expect(marks(text, term, pos)).toEqual(expected);
});

test('highlighting does not over-match longer words, other classes or pattern characters', () => {
  expect(marks('A bat fought a battle; batsmen batter.', 'bat', 'noun')).toEqual(['bat']);
  expect(marks('The planet moved; he plans it.', 'plan', 'verb')).toEqual(['plans']);
  expect(marks('Quickly and quicker.', 'quick', 'adj')).toEqual([]);
  expect(marks('A cats and dogs day.', 'cat', 'verb', undefined)).toEqual(['cats']);
  expect(marks('Use (a|b) not ab.', '(a|b)', 'verb')).toEqual(['(a|b)']);
  expect(marks('Café cafés cafeteria.', 'café', 'noun')).toEqual(['Café']);
});

test('reviewed irregular forms still highlight alongside regular ones, and a missing class falls back to every regular form', () => {
  expect(marks('He ran and runs; she is running.', 'run', 'verb', 'ran')).toEqual(['ran', 'runs', 'running']);
  expect(marks('He asks and asked.', 'ask')).toEqual(['asks', 'asked']);
  expect(marks('Nothing to find here.', 'plan', 'verb')).toEqual([]);
});
