import { expect, test } from 'vitest';
import { choosePractice, countChecks, recentCause } from './practiceAdvice';
import { begin, DAY, respond, type Book } from './journal';
import { reading } from './reading';

const done = { id:'r-facts-a',phase:'done',opened:1,finished:10,updated:10 };
const book = { lesson:'r-facts', entries:[done] };
test('a draft, unfinished work, uncertainty, explicit cause and due context win in order', () => {
  const unfinished = {...book,lesson:'s-reason',entries:[{...done,phase:'follow'}]};
  const unsure = {...book,lesson:'v-forms',entries:[{...done,reflection:'unsure'}]};
  const all = [book,unfinished,unsure];
  expect(choosePractice(all,DAY+10,true)?.kind).toBe('protect');
  expect(choosePractice(all,DAY+10)?.lesson).toBe('s-reason');
  expect(choosePractice([book,unsure],DAY+10)?.lesson).toBe('v-forms');
  expect(choosePractice([book],DAY+10,false,'l-choice')?.lesson).toBe('l-choice');
  expect(choosePractice([book],DAY+10)?.kind).toBe('due');
  expect(choosePractice([book],9)).toBeUndefined();
  expect(choosePractice([{...book,entries:[done,{...done,id:'b'},{...done,id:'c'}]}],DAY+10)?.kind).toBe('compare');
});

test('count first responses separately from support, missing records and late submission', () => {
  const lesson = reading[0];
  const [,b,c] = lesson.items;
  const a = {...begin(lesson,lesson.items[0],1),finished:10};
  const first = respond({...begin(lesson,b,12),draft:'Not Given'},b,DAY+100);
  const second = begin(lesson,c,DAY+12);
  const book: Book = {edition:2, entries:[a,first,second],current:c.id};
  expect(countChecks(lesson,book,DAY+200,new Set([b.id]))).toMatchObject({independent:0,unknown:1});
  expect(countChecks(lesson,book,DAY+200)).toMatchObject({independent:1,correct:1,delayed:0,unanswered:1});
  expect(countChecks(lesson,{...book,entries:[{...first,imported:true},second]},5)).toMatchObject({independent:0,unknown:1});
});

test('use only a recorded error on an exact submitted item for a related lesson', () => {
  const row = {skill:'reading',status:'completed',id:'attempt',questionSnapshot:[{skill:'reading',id:'q',number:1,answer:'yes',type:'gap'}],
    results:{q:false},errorReasons:{q:'Not Given confused with False'}} as unknown as import('../../domain/exam/types').ExamAttempt;
  expect(recentCause([row],'reading')).toEqual({lesson:'r-facts',path:'/reading/review/attempt#exam-review-q'});
  expect(recentCause([{...row,pendingQuestionIds:['q']}],'reading')).toBeUndefined();
  expect(recentCause([{...row,results:{q:true}}],'reading')).toBeUndefined();
  const prior = {...row,questionSnapshot:row.questionSnapshot?.map(q => ({...q,answer:'two words',instructions:'ONE WORD ONLY'}))};
  expect(recentCause([prior],'reading')).toBeUndefined();
  expect(recentCause([{...prior,id:'a'},row],'reading')).toEqual({lesson:'r-facts',path:'/reading/review/attempt#exam-review-q'});
});

test('delayed first openings need a full elapsed day, with support and interruptions counted separately', () => {
  const lesson = reading[0];
  const [a,b,c] = lesson.items;
  const ended = Date.parse('2026-03-08T00:30:00-05:00');
  const guide = {...begin(lesson,a,ended-1),finished:ended};
  const first = respond({...begin(lesson,b,ended+DAY),draft:'Not Given'},b,ended+DAY+1);
  const supported = respond({...begin(lesson,c,ended+DAY+2),draft:'True',interruptedAt:ended+DAY+2,
    support:['hint']},c,ended+DAY+3);
  const book:Book = {entries:[guide,first,supported],edition:2,current:c.id};
  expect(countChecks(lesson,book,ended+DAY+5)).toMatchObject({correct:1,independent:1,delayed:1,assistedCorrect:1,interrupted:1});
  expect(countChecks(lesson,book,ended)).toMatchObject({independent:0,unknown:2});
  expect(countChecks(lesson,{...book,edition:1},ended+DAY+5)).toMatchObject({independent:0,unknown:2});
});
