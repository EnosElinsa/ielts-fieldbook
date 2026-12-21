import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,beforeEach,expect,test,vi} from 'vitest';
import '@testing-library/jest-dom/vitest';
import {VocabularyPage} from './VocabularyPages';
import {addVocabularyItem,getVocabularyReviewQueue} from '../../domain/vocabulary';
import {buildVocabularySessionCommit,createVocabularySession,updateVocabularySessionAnswer} from '../../domain/vocabulary/session';
import type {VocabularyDimension,VocabularyMode,VocabularyState,VocabularyStore} from '../../domain/vocabulary/types';
import {VOCABULARY_CATALOG} from '../../domain/vocabulary/catalog';
import {loadReleasedVocabularyTeaching} from '../../storage/vocabularyCatalog';

type TestHomeFb = {
  state: VocabularyStore & { settings?: Record<string, unknown> };
  vocabularyCatalogRevision: number;
  persistNow: ReturnType<typeof vi.fn>;
  openModal: ReturnType<typeof vi.fn>;
  loadVocabularyCatalog?: ReturnType<typeof vi.fn>;
};

const mocks=vi.hoisted(()=>({fb:null as unknown as TestHomeFb,owner:'home-a',draft:null as Record<string,unknown>|null}));
vi.mock('../../context/FieldbookContext',()=>({useFieldbook:()=>mocks.fb}));
vi.mock('../../storage/remote',()=>({accountId:()=>mocks.owner}));
vi.mock('../../storage/vocabularyDrafts',()=>({readVocabularyDraft:()=>mocks.draft}));
vi.mock('./useVocabularyLocalDrafts',()=>({useVocabularyLocalDrafts:()=>({drafts:mocks.draft?[{session:mocks.draft}]:[],ready:true,error:''})}));
vi.mock('../../storage/vocabularyCatalog',()=>({loadReleasedVocabularyTeaching:vi.fn(async()=>({}))}));
vi.mock('../../domain/vocabulary/catalog',()=>({VOCABULARY_CATALOG:{entries:[],books:[],units:[],memberships:[]}}));

beforeEach(()=>{
 mocks.owner='home-a';mocks.draft=null;
 mocks.fb={state:{} as unknown as TestHomeFb['state'],vocabularyCatalogRevision:0,persistNow:vi.fn(),openModal:vi.fn()};
 Object.assign(VOCABULARY_CATALOG,{entries:[],books:[],units:[],memberships:[]});
 vi.mocked(loadReleasedVocabularyTeaching).mockReset().mockResolvedValue({} as Awaited<ReturnType<typeof loadReleasedVocabularyTeaching>>);
});
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
function saved(id='personal-compass'){
 const {item}=addVocabularyItem(mocks.fb.state,{id,term:'compass',senses:[{id:'saved-direction',pos:'noun',definition:'An instrument that shows direction.',example:'A compass shows north.',source:'Personal note'}]});
 return {entry:item!,learning:mocks.fb.state.vocabularyStates.find((row)=>row.entryId===id)!};
}
function show(){return render(<MemoryRouter initialEntries={['/vocabulary']}><VocabularyPage/></MemoryRouter>);}
function panel(){return screen.getByRole('region',{name:'Next vocabulary task'});}
function successes(entryId:string,at=new Date().toISOString(),days=1,production=false){
 for(let day=0;day<days;day++)for(const dimension of ['meaning','listening','spelling','usage'] as VocabularyDimension[])
 mocks.fb.state.vocabularyEvidence.push({id:`${entryId}:${day}:${dimension}`,entryId,senseId:'saved-direction',dimension,mode:production&&dimension==='usage'?'production':dimension==='usage'?'cloze':dimension==='meaning'?'definition':'dictation',verification:production?'assessed':'objective',result:'success',occurredAt:new Date(Date.parse(at)+day*86400000).toISOString(),sourceType:'personal',sourceId:'lesson'});
}
function due(learning:VocabularyState,mode:VocabularyMode,offset=-1000){learning.cards[mode]={due:new Date(Date.now()+offset)} as VocabularyState['cards'][VocabularyMode];}

test('home offers useful practice for a saved meaning before choosing another wordbook and remains read-only',()=>{
 saved();const before=structuredClone(mocks.fb.state);show();
 expect(screen.getByRole('heading',{name:'Vocabulary',level:1})).toBeInTheDocument();
 expect(within(panel()).getByRole('heading',{name:'compass',level:2})).toBeInTheDocument();
 expect(within(panel()).getByRole('heading',{name:'Next practice',level:3})).toBeInTheDocument();
 expect(within(panel()).getByText('An instrument that shows direction.')).toBeInTheDocument();
 expect(within(panel()).getByText(/No verified meaning retrieval/)).toBeInTheDocument();
 const url=new URL(within(panel()).getByRole('link',{name:/Practise Meaning recall/}).getAttribute('href')!,'https://example.test');
 expect(Object.fromEntries(url.searchParams)).toMatchObject({entryId:'personal-compass',senseId:'saved-direction',mode:'definition',returnTo:'/vocabulary'});
 expect(mocks.fb.state).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('eligible recovery takes priority over a batch due in another saved mode',()=>{
 const {learning}=saved();due(learning,'definition',-10000);due(learning,'dictation');
 learning.wrong.active=true;learning.wrong.modes.dictation={active:true,successesSinceFailure:0};
 mocks.fb.state.settings={vocabulary:{mode:'definition'}};show();
 expect(within(panel()).getByText(/Review an active mistake/)).toBeInTheDocument();
 expect(within(panel()).getByRole('link',{name:/Practise Dictation/})).toHaveAttribute('href',expect.stringContaining('mode=dictation'));
});

test('home shows confirmed-error guidance even when a different exercise has a due batch',()=>{
 const {entry}=saved(),store=mocks.fb.state;
 const card=getVocabularyReviewQueue(store,{entryId:entry.id,senseId:'saved-direction',mode:'dictation',dueOnly:false})[0];
 const session=updateVocabularySessionAnswer(createVocabularySession([card],'dictation',{}),card.id,'compas');session.submittedAt='2026-10-01T09:00:00Z';
 Object.assign(store,buildVocabularySessionCommit(store,session,[card]).state);
 due(store.vocabularyStates[0],'definition',-10000);mocks.fb.state.settings={vocabulary:{mode:'definition'}};
 const before=structuredClone(store);show();
 expect(within(panel()).getByText(/Your written answer did not match/)).toBeInTheDocument();
 expect(within(panel()).getByRole('link',{name:'Practise Dictation'})).toHaveAttribute('href',expect.stringContaining('senseId=saved-direction'));
 expect(store).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('one reason stays visible while the error details sit in a closed Why this practice? disclosure',()=>{
 const {entry}=saved(),store=mocks.fb.state;
 const card=getVocabularyReviewQueue(store,{entryId:entry.id,senseId:'saved-direction',mode:'dictation',dueOnly:false})[0];
 const session=updateVocabularySessionAnswer(createVocabularySession([card],'dictation',{}),card.id,'compas');session.submittedAt='2026-10-01T09:00:00Z';
 Object.assign(store,buildVocabularySessionCommit(store,session,[card]).state);
 show();
 expect(within(panel()).getByText(/Your written answer did not match/).closest('details')).toBeNull();
 const why=within(panel()).getByText('Why this practice?').closest('details')!;
 expect(why).not.toHaveAttribute('open');
 expect(within(why).getByText(/Last error:/)).toBeInTheDocument();
 expect(within(why).getByText(/Recovery needs 3 correct retries in the failed mode/)).toBeInTheDocument();
 expect(within(why).getByText(/Audio is word-level/)).toBeInTheDocument();
});

test('the existing due batch keeps the preferred supported mode',()=>{
 const {entry,learning}=saved();successes(entry.id,new Date(Date.now()-2*86400000).toISOString());due(learning,'definition');due(learning,'dictation');
 mocks.fb.state.settings={vocabulary:{mode:'dictation'}};show();
 expect(within(panel()).getByRole('link',{name:/Review due words/})).toHaveAttribute('href','/vocabulary/review?mode=dictation&dueOnly=true&scheduledOnly=true');
 expect(screen.getByRole('link',{name:'Dictation 1'})).toHaveAttribute('href','/vocabulary/review?mode=dictation&dueOnly=true&scheduledOnly=true');
 expect(screen.getByRole('link',{name:'Meaning recall 1'})).toHaveAttribute('href','/vocabulary/review?mode=definition&dueOnly=true&scheduledOnly=true');
});

test('the retry count opens unresolved mistakes in an active mode even before they are due',()=>{
 const {learning}=saved();
 due(learning,'dictation',86400000);
 learning.wrong.active=true;
 learning.wrong.modes.dictation={active:true,successesSinceFailure:0};
 mocks.fb.state.settings={vocabulary:{mode:'definition'}};
 show();
 expect(within(screen.getByRole('group',{name:'Words to retry'})).getByRole('link',{name:'Dictation 1'})).toHaveAttribute('href','/vocabulary/review?mode=dictation&wrongOnly=true&dueOnly=false');
});

test('a saved session takes priority even while teaching metadata fails',async()=>{
 const {learning}=saved();learning.wrong.active=true;learning.wrong.modes.dictation={active:true,successesSinceFailure:0};
 mocks.draft={id:'home-session',mode:'cloze',cardIds:[{id:'frozen'}],planId:'plan-home'};
 mocks.fb.loadVocabularyCatalog=vi.fn(async()=>false);show();await act(async()=>{});
 expect(within(panel()).getByRole('link',{name:'Continue practice'})).toHaveAttribute('href','/vocabulary/review?resume=true&mode=cloze&resumeSessionId=home-session&planId=plan-home');
 expect(within(panel()).getByText('1 word · Sentence gaps')).toBeInTheDocument();
 expect(within(panel()).queryByText(/No verified/)).not.toBeInTheDocument();
});

test('home waits for teaching readiness and exposes a retry on failure without practice suggestions',async()=>{
 saved();let finish:(result:boolean)=>void=()=>{};
 mocks.fb.loadVocabularyCatalog=vi.fn(()=>new Promise<boolean>(resolve=>{finish=resolve;}));show();
 expect(within(panel()).queryByRole('link',{name:/Practise/})).not.toBeInTheDocument();
 await act(async()=>finish(false));
 expect(within(panel()).getByText('Vocabulary recommendations could not be loaded.')).toBeInTheDocument();
 expect(within(panel()).queryByRole('link',{name:/Practise/})).not.toBeInTheDocument();
 mocks.fb.loadVocabularyCatalog.mockResolvedValue(true);fireEvent.click(within(panel()).getByRole('button',{name:/Retry/}));await act(async()=>{});
 expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
});

test('a future recovery mode stays scheduled while another saved meaning remains useful',()=>{
 const {learning}=saved();due(learning,'dictation',86400000);learning.wrong.active=true;learning.wrong.modes.dictation={active:true,successesSinceFailure:0};show();
 expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
 expect(within(panel()).queryByText(/Review an active mistake/)).not.toBeInTheDocument();
 expect(within(panel()).queryByRole('link',{name:'Dictation'})).not.toBeInTheDocument();
});

test('future schedules show their date and retain wordbook access',()=>{
 const {learning}=saved();for(const mode of ['definition','dictation','production','cloze'] as VocabularyMode[])due(learning,mode,86400000);show();
 expect(within(panel()).getByText(/Your next review is scheduled for/)).toBeInTheDocument();
 expect(within(panel()).queryByRole('link',{name:/Practise/})).not.toBeInTheDocument();
 expect(within(panel()).getByRole('link',{name:/Study wordbooks/})).toHaveAttribute('href','/vocabulary/wordbooks');
});

test('a spacing boundary updates the recommendation while the home remains open',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-18T10:00:00Z'));
 const {entry}=saved();successes(entry.id,'2026-10-17T10:00:01Z');show();
 expect(within(panel()).getByText(/Your next spaced practice is available from/)).toBeInTheDocument();
 await act(async()=>vi.advanceTimersByTime(1100));
 expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
 expect(within(panel()).getByText(/another spaced success towards Familiar/)).toBeInTheDocument();
});

test('foreground return refreshes eligibility and changing account cancels the old timer',async()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-18T10:00:00Z'));
 const {entry}=saved();successes(entry.id,'2026-10-17T10:01:00Z');const view=show();
 vi.setSystemTime(new Date('2026-10-18T10:01:00Z'));fireEvent.focus(window);
 expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
 mocks.owner='home-b';mocks.fb.state={vocabulary:[],vocabularyStates:[],vocabularyEvidence:[],wordbookEnrollments:[]} as unknown as TestHomeFb['state'];
 view.rerender(<MemoryRouter><VocabularyPage/></MemoryRouter>);
 const gettingStarted=within(screen.getByRole('region',{name:'Get started with vocabulary'}));
 expect(gettingStarted.getByRole('heading',{name:'Build your vocabulary'})).toBeInTheDocument();
 expect(gettingStarted.getByRole('link',{name:'Choose a wordbook'})).toHaveAttribute('href','/vocabulary/wordbooks');
 expect(screen.queryByText('compass')).not.toBeInTheDocument();
 await act(async()=>vi.advanceTimersByTime(86400000));
 expect(screen.queryByText('compass')).not.toBeInTheDocument();
});

test('unassessed production does not prevent foundation mastery or demand a production task',()=>{
 const {entry}=saved();successes(entry.id,new Date(Date.now()-7*86400000).toISOString(),5);
 mocks.fb.state.vocabularyEvidence.push({entryId:entry.id,senseId:'saved-direction',dimension:'usage',mode:'production',verification:'pending',result:'pending',occurredAt:new Date(Date.now()-86400000).toISOString(),sourceType:'personal',sourceId:'pending'});
 // No saved due cards: this is skill guidance, not an overdue batch.
 const before=structuredClone(mocks.fb.state);show();
 expect(within(panel()).queryByRole('link',{name:/Practise Use in context/})).not.toBeInTheDocument();
 expect(within(panel()).getByRole('heading',{name:'Choose a wordbook'})).toBeInTheDocument();
 expect(mocks.fb.state).toEqual(before);expect(mocks.fb.persistNow).not.toHaveBeenCalled();
});

test('saved meaning guidance precedes an enrolled wordbook while a waiting meaning leaves its group available',()=>{
 const {learning}=saved();
 mocks.fb.state.settings={dailyMinutes:30,days:[1,2,3,4,5,6,7],skills:[],planning:{newWordsPerDay:10}};
 Object.assign(VOCABULARY_CATALOG,{books:[{id:'book',title:'My course'}],units:[{id:'group',bookId:'book',title:'First group',kind:'group',entryIds:['public-word']}],memberships:[{bookId:'book',unitId:'group',entryId:'public-word',order:0}],entries:[{id:'public-word',term:'public word',tags:[],sources:[{type:'wordbook',id:'book:group',bookId:'book',unitId:'group'}],senses:[{id:'public-sense',definition:'An ordinary word.',example:'Use this public word.',pos:'noun'}]}]});
 mocks.fb.state.wordbookEnrollments=[{bookId:'book'}] as unknown as VocabularyStore['wordbookEnrollments'];const view=show();
 expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
 for(const mode of ['definition','dictation','production','cloze'] as VocabularyMode[])due(learning,mode,86400000);
 mocks.fb.state={...mocks.fb.state};view.rerender(<MemoryRouter><VocabularyPage/></MemoryRouter>);
 expect(within(panel()).getByRole('link',{name:/Start learning/}).getAttribute('href')).toMatch(/^\/vocabulary\/wordbooks\/book\/groups\/group\/learn\?/);
 expect(within(panel()).getByText(/Next saved-meaning practice:/)).toBeInTheDocument();
});

test('an unavailable contextual task keeps the foundation next step and optional production separate',()=>{
 const {entry}=saved();entry.senses[0].example='A reading explanation without the target word.';
 for(const dimension of ['meaning','listening','spelling'] as VocabularyDimension[])mocks.fb.state.vocabularyEvidence.push({entryId:entry.id,senseId:'saved-direction',dimension,mode:dimension==='meaning'?'definition':'dictation',verification:'objective',result:'success',occurredAt:new Date(Date.now()-86400000).toISOString(),sourceType:'personal',sourceId:'lesson'});
 show();expect(within(panel()).getByRole('link',{name:/Practise Meaning recall/})).toBeInTheDocument();
 expect(within(panel()).getByRole('link',{name:'Use in context'})).toBeInTheDocument();
 expect(within(panel()).queryByRole('link',{name:'Sentence gap'})).not.toBeInTheDocument();
});

test('failure of a saved teaching pack cannot be mistaken for successful metadata readiness',async()=>{
 saved();mocks.fb.loadVocabularyCatalog=vi.fn(async()=>true);
 vi.mocked(loadReleasedVocabularyTeaching).mockRejectedValueOnce(new Error('teaching unavailable'));
 show();await act(async()=>{});
 expect(loadReleasedVocabularyTeaching).toHaveBeenCalledWith({entryIds:['personal-compass'],allowMissingEntryIds:true,force:false});
 expect(within(panel()).getByText('Vocabulary recommendations could not be loaded.')).toBeInTheDocument();
 expect(within(panel()).queryByRole('link',{name:/Practise/})).not.toBeInTheDocument();
});

test('late teaching completion from another account cannot expose its previous saved meaning',async()=>{
 saved();let finish:()=>void=()=>{};
 mocks.fb.loadVocabularyCatalog=vi.fn(()=>new Promise<void>(resolve=>{finish=resolve;}));
 const view=show();const finishOld=finish;
 mocks.owner='home-b';mocks.fb.state={vocabulary:[],vocabularyStates:[],vocabularyEvidence:[],wordbookEnrollments:[]} as unknown as TestHomeFb['state'];
 view.rerender(<MemoryRouter><VocabularyPage/></MemoryRouter>);
 await act(async()=>finishOld());
 expect(within(panel()).getByText('Preparing your vocabulary recommendations...')).toBeInTheDocument();
 expect(within(panel()).queryByText('compass')).not.toBeInTheDocument();
 await act(async()=>finish());
 const gettingStarted=within(screen.getByRole('region',{name:'Get started with vocabulary'}));
 expect(gettingStarted.getByRole('heading',{name:'Build your vocabulary'})).toBeInTheDocument();
 expect(gettingStarted.getByRole('link',{name:'Choose a wordbook'})).toHaveAttribute('href','/vocabulary/wordbooks');
 expect(screen.queryByText('compass')).not.toBeInTheDocument();
});

test('unmount removes the recommendation boundary timer and foreground listeners',()=>{
 vi.useFakeTimers();vi.setSystemTime(new Date('2026-10-18T10:00:00Z'));
 const {entry}=saved();successes(entry.id,'2026-10-17T10:01:00Z');
 const removeWindow=vi.spyOn(window,'removeEventListener'),removeDocument=vi.spyOn(document,'removeEventListener');
 const view=show();expect(vi.getTimerCount()).toBeGreaterThan(0);view.unmount();
 expect(vi.getTimerCount()).toBe(0);
 expect(removeWindow).toHaveBeenCalledWith('focus',expect.any(Function));
 expect(removeDocument).toHaveBeenCalledWith('visibilitychange',expect.any(Function));
});
