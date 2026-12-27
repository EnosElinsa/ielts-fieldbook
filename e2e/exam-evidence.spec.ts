import { expect, test } from './fixture';

test('an unresolved key preserves the response and denominator without a mistake or a band', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const provenance = { sourceVersion:'fixture', contentHash:'synthetic', sourceUrl:'fixture', authorization:'Synthetic', fetchedAt:'2026-11-17' };
  const common = { sectionId:'reading-unit', paperId:'paper', type:'gap', skill:'reading', provenance };
  const tables: Record<string, {id:string}[]> = {
    exam_papers: [{ id:'paper', title:'Practice', book:8, test:1, provenance }],
    exam_sections: [{ id:'reading-unit', paperId:'paper', title:'Nature', skill:'reading', status:'ready', part:1, questionTypes:['gap'], questionCount:2, sentences:[], provenance }],
    exam_passages: [{id:'passage', sectionId:'reading-unit', title:'A garden', paragraphs:[{id:'A',text:'There are seven plots. Each has a white fence.'}], provenance}],
    exam_questions: [
      {...common,id:'one', number:1, instructions:'ONE NUMBER ONLY', prompt:'Number of plots', answer:'7'},
      {...common,id:'two', number:2, instructions:'ONE WORD ONLY', prompt:'Boundary', answer:'white fence'},
    ],
  } as Record<string, {id:string}[]>;
  await page.route('**/rest/v1/exam_*', async route => {
    const table = new URL(route.request().url()).pathname.split('/').at(-1)!;
    if (!tables[table]) return route.fallback();
    return route.fulfill({ json: tables[table].map(payload=>({ id:payload.id, payload })), headers:{'access-control-allow-origin':'*'} });
  });
  await page.goto('/reading/reading-unit');
  await page.getByRole('button', {name: 'Questions & answers'}).click();
  const number = page.getByRole('textbox', { name: 'Answer 1' });
  await number.fill('green');
  await expect(number).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('One number only',{exact:true})).toBeVisible();
  await number.fill('7');
  await expect(number).not.toHaveAttribute('aria-invalid','true');
  await page.getByRole('textbox',{name:'Answer 2'}).fill('white fence');
  await expect(page.getByText('Question 2 · word limit exceeded')).toBeVisible();
  await page.getByRole('button',{name:'Submit answers'}).click();
  await expect(page.getByLabel('Attempt score')).toHaveText('1 / 2');
  await expect(page.getByText('Confirmed marks only')).toBeVisible();
  const card = page.locator('#exam-review-two');
  await expect(card).toContainText('Source review pending');
  await expect(card).toContainText('white fence');
  await expect(card).toContainText('No verdict recorded');
  await expect(page.getByText('Retry wrong answers')).toHaveCount(0);
  await expect(page.getByText(/Band [0-9]/)).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
