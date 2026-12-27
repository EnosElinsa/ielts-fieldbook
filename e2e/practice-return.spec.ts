import type { Page } from '@playwright/test';
import { test, expect } from './fixture';

async function records(page:Page, table:string, rows:{id:string;[field:string]:unknown}[]) {
  await page.route('**/rest/v1/'+table+'?*',route => route.fulfill({
    headers:{'content-range':'0-'+(rows.length-1)+'/'+rows.length}, json:rows.map(payload=>({id:payload.id,payload})),
  }));
}
const date = '2026-11-10T12:00:00Z';
function trackWrites(page:Page) {
  const writes:string[] = [];
  page.on('request',request => {
    if (request.method() === 'POST' && /commit_workspace|upsert|save_|record_/.test(request.url())) writes.push('commit');
  });
  return writes;
}
for (const skill of ['reading','listening']) {
  test(skill + ' uses the tagged error, records the new check and returns to the exact question',async ({page})=>{
    const reading = skill === 'reading';
    const q = {id:'item',paperId:'paper',sectionId:'part',number:1,skill,type:'single',prompt:'Pick one.',answer:'A',
      options:['A','B'],provenance:{contentHash:'fixture',sourceVersion:'fixture'}};
    const reason = reading ? 'Not Given confused with False' : 'Self-correction distractor';
    await records(page,'exam_attempts',[{id:'original',skill,sectionIds:['part'],sourceId:'paper',mode:'practice',status:'completed',
      questionSnapshot:[q],responses:{item:'B'},results:{item:false},errorReasons:{item:reason},startedAt:date,completedAt:date,total:1,score:0}]);
    if (!reading) {
      const provenance = {sourceUrl:'fixture',authorization:'synthetic',contentHash:'part',sourceVersion:'fixture',fetchedAt:date};
      await records(page,'exam_papers',[{id:'paper',title:'Listening',book:8,test:1,provenance}]);
      await records(page,'exam_sections',[{id:'entire',paperId:'paper',skill:'listening',part:1,status:'ready',
        questionTypes:['single'],questionCount:10,title:'Part 1',assetId:'clip',sentences:[],provenance}]);
      await records(page,'exam_questions',Array.from({length:10},(_,n)=>({...q,sectionId:'entire',id:'new-'+n,number:n+1})));
      await records(page,'exam_assets',[{id:'clip',kind:'audio',sectionId:'entire',paperId:'paper',storagePath:'fixture/sound.mp3',duration:5,provenance}]);
      await page.route('**/exam-assets/fixture/*',route=>route.fulfill({status:204}));
    }
    await page.goto('/'+skill+'/review/original');
    const card = page.locator('#exam-review-item');
    await card.getByText('Practise a related skill').click();
    await expect(page).toHaveURL(reading ? /lesson=r-facts/ : /lesson=l-choice/);
    const writes = trackWrites(page);
    const panel = page.locator('.skill-guides');
    await panel.getByText('Try a new prompt').click();
    if (reading) {
      await panel.getByRole('radio',{name:'False'}).check();
      await panel.getByText('Check answer').click();
      await panel.getByRole('radio',{name:'Not Given'}).check();
    } else {
      await page.evaluate(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () {
          HTMLMediaElement.prototype.play = play;
          return Promise.reject(new DOMException('synthetic failure'));
        };
      });
      await panel.getByText('Play audio',{exact:true}).click();
      await expect(panel.getByText(/Audio unavailable/)).toBeVisible();
      await panel.getByText('Replay audio').click();
      await expect(panel.getByText(/start · failure · start/)).toBeVisible();
      await panel.getByText('Show transcript with help').click();
      await panel.getByRole('radio',{name:'Only a ticket'}).check();
    }
    await panel.getByText('Check answer').click();
    await expect(panel).toContainText(reading ? 'Correct on the second try' : 'First try with support · replay, transcript');
    const note = reading ? 'Sentence two describes use, not the age of the reservoirs.' : 'The mailing changed to a ticket alone.';
    await panel.getByRole('textbox').fill(note);
    await panel.getByText('Finish self-check').click();
    await panel.getByText('Try a new prompt').click();
    if (!reading) await panel.getByText('Show transcript with help').click();
    await panel.getByRole('radio',{name:reading ? 'True' : 'By taxi',exact:true}).check();
    await panel.getByText('Check answer').click();
    await panel.getByText(/Your work/).click();
    await expect(panel).toContainText(reading ? '1 of 2 independent' : '2 correct with help');
    await panel.getByText('Check 1 · Reviewed').click();
    await expect(panel).toContainText(note);
    await expect(panel).toContainText(reading ? 'First response' : 'replay, transcript');
    expect(writes).toEqual([]);
    await panel.getByText('Back to review').click();
    await expect(page).toHaveURL(/original#exam-review-item/);
    await expect(card).toBeFocused();
    if (!reading) {
      await card.getByText('Practise a related skill').click();
      await panel.getByText('Find single-choice questions').click();
      await page.getByRole('link',{name:'Practise part 1'}).click();
      await expect(page).toHaveURL(/listening\/entire/);
      await expect(page.getByRole('button',{name:'Submit answers'})).toBeVisible();
    }
  });
}

test('the speaking report stays reachable when a microphone request fails',async ({page})=>{
  const shared = {questionId:'groceries',skill:'speaking',part:'3',date,practiceMode:'full'};
  const essay = 'Delivery helps.';
  await records(page,'sessions',[{...shared,id:'script',name:'Reasons',essay,assessmentId:'feedback'}]);
  await records(page,'assessments',[{...shared,id:'feedback',sessionId:'script',summary:'Give a reason.',candidateResponse:essay,
    inventedPronunciation:true,contentHash:'reason',criteria:[]}]);
  await page.addInitScript(() => Object.defineProperty(navigator,'mediaDevices',{value:{
    getUserMedia:async () => { throw new DOMException('Denied','NotAllowedError'); },
  }}));
  await page.goto('/review/feedback');
  await expect(page.getByText(/Pronunciation unscored/).first()).toBeVisible();
  await page.getByText('Practise giving a reason').click();
  await page.getByText('Try a new prompt').click();
  const panel = page.locator('.skill-guides');
  await panel.getByText('Record voice').click();
  await expect(panel.getByText(/Microphone unavailable/)).toBeVisible();
  await panel.getByRole('textbox').fill('Bags are heavy.');
  await panel.getByText('Get follow-up').click();
  await panel.getByRole('textbox').fill('The bus still leaves them carrying the bags.');
  await panel.getByText('Compare response').click();
  await expect(panel).toContainText('Self-review only');
  await expect(panel.getByText(/Find a card/)).toHaveAttribute('href','/speak/questions?part=2');
  await panel.getByText('Return to speaking feedback').click();
  await expect(page.getByText('Practise giving a reason')).toBeFocused();
  await page.getByText('Practise giving a reason').click();
  await page.getByText(/Find a card/).click();
  await expect(page).toHaveURL(/speak\/questions\?part=2/);
  await page.getByRole('button',{name:'Open',exact:true}).first().click();
  await page.getByRole('button',{name:'Practise Part 3'}).click();
  await expect(page).toHaveURL(/\/speak(?:\?|$)/);
});

test('a form check returns to one precise meaning with no review write',async ({page})=>{
  const senses = ['without an intermediary','immediately'].map((definition,i) => ({
    id:'direct-'+i,pos:'adverb',definition,example:i ? 'She left directly.' : 'Write to me directly.',source:'Personal note',
  }));
  await records(page,'vocabulary',[{id:'word',term:'directly',category:'word',senses,meaning:senses[0].definition,
    example:senses[0].example,sources:[{type:'personal',id:'manual'}],tags:[],createdAt:date,updatedAt:date}]);
  await page.goto('/vocabulary/entry/word?senseId=direct-1');
  await page.getByText('Practise word forms').click();
  const writes = trackWrites(page);
  await page.getByText('Try a new prompt').click();
  const panel = page.locator('.skill-guides');
  await panel.getByRole('textbox').fill('directly');
  await panel.getByText('Check answer').click();
  await expect(panel).toContainText('Correct on the first try');
  await panel.getByRole('textbox').fill('The adverb tells how it happened.');
  await panel.getByText('Still unsure').click();
  await panel.getByText('Return to this meaning').click();
  await expect(page).toHaveURL(/entry\/word\?senseId=direct-1/);
  await expect(page.getByText('Practise word forms')).toBeFocused();
  await expect(page.getByText('immediately',{exact:true}).first()).toBeVisible();
  expect(writes).toEqual([]);
  await page.goto('/today');
  await page.getByRole('link',{name:/Review · .*min/}).click();
  await expect(page).toHaveURL(/lesson=v-forms/);
  await page.getByText('Return to today').click();
  await expect(page).toHaveURL(/\/today/);
});

test('a scope edit leads to a new opinion check, a separate revision and a full task',async ({page})=>{
  const essay = 'Every local authority must fund art.';
  const shared = {date,questionId:'sample-t2-public-art',type:'2',skill:'writing',practiceMode:'full'};
  await records(page,'sessions',[{...shared,id:'source',essay,name:'Art',assessmentId:'advice'}]);
  await records(page,'assessments',[{...shared,id:'advice',task:'Task 2',sessionId:'source',candidateResponse:essay,
    criteria:[],summary:'Check the scope.',contentHash:'scope',editRows:[{original:essay,revised:'Some councils could fund art.',
      reason:'Limit the recommendation to the councils in your example.',tag:'TR-SCOPE'}]}]);
  await page.goto('/review/advice');
  await page.getByRole('link',{name:'Practise a related skill'}).click();
  await expect(page).toHaveURL(/lesson=opinion/);
  const writes = trackWrites(page);
  await page.getByText('Try a new prompt').click();
  const original = 'Every Sunday should be free.';
  await page.locator('#ws-text').fill(original);
  await page.getByText('Check my work').click();
  await page.getByText('Waive the fee on the first Sunday of each month.').click();
  await page.getByText('Review my writing').click();
  await page.getByText('Revise a copy').click();
  await page.locator('#ws-text').fill('Museums with sponsors could offer a free Sunday each month.');
  await page.getByText('Compare versions').click();
  await expect(page.locator('.ws-versions')).toContainText(original);
  await page.getByText('Try a new prompt').click();
  await expect(page.locator('#ws-text')).toHaveValue('');
  expect(writes).toEqual([]);
  await page.getByText('Back to feedback').click();
  await expect(page).toHaveURL(/advice#edit-0/);
  await expect(page.locator('#edit-0')).toContainText(essay);
  await page.getByRole('button',{name:'Rewrite',exact:true}).click();
  await expect(page.getByTestId('essay-input')).toHaveValue(essay);
});
