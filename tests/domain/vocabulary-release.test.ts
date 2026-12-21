import { expect, test } from 'vitest';
import { getDictionaryEntryData, getDictionaryIndexData, getVocabularyCatalogData } from '../helpers/vocabDataCache';

test('release catalogue contains full source membership without personal history',()=>{
  const catalogue=getVocabularyCatalogData();
  expect(catalogue.books.map((book: {title: string}) => book.title)).toEqual(['IELTS Vocabulary', 'IELTS Reading Keywords', 'IELTS Listening Vocabulary', 'IELTS Listening Essentials', 'IELTS Listening Practice 21', 'IELTS Listening Practice 20']);
  expect(catalogue.books.map((book:{importedEntryCount:number})=>book.importedEntryCount)).toEqual([3632,376,3051,1399,361,386]);
  expect(catalogue.memberships).toHaveLength(9205);
  expect(catalogue.entries).toHaveLength(7021);
  expect(new Set(catalogue.entries.map((entry:{id:string})=>entry.id)).size).toBe(7021);
  for(const entry of catalogue.entries){
    expect(entry).not.toHaveProperty('records');expect(entry).not.toHaveProperty('history');expect(entry).not.toHaveProperty('wrongCount');
  }
  expect(JSON.stringify(catalogue)).not.toMatch(/[\u3400-\u9fff]/u);
});

test('released dictionary files preserve licensed English sense attribution',()=>{
  const index=getDictionaryIndexData();
  expect(Object.keys(index)).toHaveLength(5853);
  const sample=getDictionaryEntryData('accommodation');
  expect(sample.senses.length).toBeGreaterThan(1);
  for(const sense of sample.senses){expect(sense.sourceUrl).toMatch(/^https:\/\/en.wiktionary.org/);expect(sense.license).toBe('CC-BY-SA-4.0');expect(sense.attribution).toBeTruthy();}
});
