import { useState } from 'react';
import { regionalSpellingForms } from '../../domain/vocabulary/spelling';
import type { VocabularyPracticeController } from './useVocabularyPracticeController';
export function CustomVocabularySelection({controller:c}:{controller:VocabularyPracticeController}){
 const [search,setSearch]=useState(''),[page,setPage]=useState(0);
 const query = search.trim().toLowerCase();
 const rows = !query ? c.availableQueue : c.availableQueue.filter(card => {
   const sense = card.entry.senses.find(item => item.id === card.senseId);
   return `${card.entry.term} ${sense?.definition || ''}`.toLowerCase().includes(query)
     || regionalSpellingForms(card.entry.term, sense).some(form => form.includes(query));
 });
 const selected=c.customCardIds===null?c.queue.map(card=>card.id):c.customCardIds;
 const pages=Math.max(1,Math.ceil(rows.length/20)),current=Math.min(page,pages-1);
 return <details className="practice-custom-selection"><summary>Choose words and meanings · {selected.length} questions selected</summary><label>Find a word or meaning<input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></label><div className="btn-row"><button type="button" className="btn line" onClick={()=>c.setCustomCardIds([...new Set([...selected,...rows.slice(current*20,(current+1)*20).map(card=>card.id)])])}>Select this page</button><button type="button" className="btn line" onClick={()=>c.setCustomCardIds([])}>Clear selected words</button></div><div className="practice-custom-words">{rows.slice(current*20,(current+1)*20).map(card=><label key={card.id}><input type="checkbox" checked={selected.includes(card.id)} onChange={event=>c.setCustomCardIds(event.target.checked?[...selected,card.id]:selected.filter(id=>id!==card.id))}/><span><strong>{card.entry.term}</strong><span>{card.entry.senses.find(sense=>sense.id===card.senseId)?.definition}</span></span></label>)}</div><div className="btn-row"><button type="button" className="btn line" disabled={!current} onClick={()=>setPage(current-1)}>Previous words</button><span>Page {current+1} of {pages} · {rows.length} questions</span><button type="button" className="btn line" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Next words</button></div></details>;
}
