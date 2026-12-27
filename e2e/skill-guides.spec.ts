import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixture';

test('Reading keeps a first miss, restores the retry and offers a different check a day later', async ({ page }) => {
  await page.goto('/reading/learn');
  const panel = page.locator('.skill-guides');
  await expect(panel.getByRole('heading', { name: 'True, False or Not Given?' })).toBeVisible();
  await panel.getByText('Start guided practice').click();
  await panel.getByRole('radio', { name: 'True' }).check();
  await panel.getByText('Check answer').click();
  await expect(panel.getByText(/Try again/)).toBeVisible();
  await page.reload();
  await panel.getByText('Resume guided practice').click();
  await panel.getByRole('radio', { name: 'False' }).check();
  await panel.getByText('Check answer').click();
  await expect(panel.getByText('Correct on the second try')).toBeVisible();
  await panel.getByRole('textbox').fill('Only research staff can enter.');
  await panel.getByText('Finish self-check').click();
  await page.clock.setFixedTime(new Date('2026-11-18T20:00:00Z'));
  await page.reload();
  await panel.getByText('Take a delayed check').click();
  await expect(panel.getByText(/After a day or more/)).toBeVisible();
  await expect(panel.getByText(/reservoirs used/)).toBeVisible();
  await expect(panel.getByText('Worked example')).toHaveCount(0);
  await expect(panel.getByText(/No construction dates/)).toHaveCount(0);
  const axe = await new AxeBuilder({ page }).include('.skill-guides').analyze();
  expect(axe.violations).toEqual([]);
  await panel.getByText('Show hint').click();
  await panel.getByRole('radio', { name: 'Not Given' }).check();
  await panel.getByText('Check answer').click();
  await expect(panel.getByText(/First try with support · hint/)).toBeVisible();
  await panel.getByText('Find factual statements').click();
  await expect(page).toHaveURL(/reading\?type=true-false/);
});

test('Listening hides transcripts, counts a replay and supports the transcript path on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/listening/learn?lesson=l-map');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Try a new prompt').click();
  await expect(panel.getByRole('table')).toBeVisible();
  await expect(panel.getByText(/From the tower/)).toHaveCount(0);
  await panel.getByRole('radio', { name: 'A', exact: true }).check();
  await expect(panel.getByText('Check answer')).toBeDisabled();
  await panel.getByText('Play audio').click();
  await expect(panel.getByText('Stop audio')).toBeVisible();
  await panel.getByText('Stop audio').click();
  await panel.getByText('Replay audio').click();
  await panel.getByText('Show transcript with help').click();
  await expect(panel.getByText(/From the tower/)).toBeVisible();
  await panel.getByText('Check answer').click();
  await expect(panel.getByText(/First try with support · replay, transcript/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('Speaking keeps a follow-up private until the first response, and a revision separate', async ({ page }) => {
  await page.goto('/speak/learn?lesson=s-reason');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Try a new prompt').click();
  await expect(panel.getByText(/frequent, free bus/)).toHaveCount(0);
  await panel.getByRole('textbox').fill('Some people have too much to carry.');
  await panel.getByText('Get follow-up').click();
  await expect(panel.getByText(/frequent, free bus/)).toBeVisible();
  await expect(panel.getByText('One possible response')).toHaveCount(0);
  await panel.getByRole('textbox').fill('A bus helps with heavy bags.');
  await panel.getByText('Compare response').click();
  await expect(panel.getByText(/Self-review only/)).toBeVisible();
  await panel.getByText('Start from my response').click();
  await panel.getByRole('textbox').fill('A bus would only help if the stop were close.');
  await panel.getByText('Still unsure').click();
  await panel.getByText('Revise a copy').click();
  await expect(panel.getByRole('textbox')).toHaveValue(/stop were close/);
  await expect(panel.getByText('Some people have too much to carry.')).toBeVisible();
});

test('Vocabulary guides do not invoke formal retrieval or persist an account transaction', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && /commit|upsert|save_|record_/.test(request.url())) writes.push(request.url());
  });
  await page.goto('/vocabulary/learn?lesson=v-forms');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Start guided practice').click();
  await panel.getByRole('textbox').fill(' Difference ');
  await panel.getByText('Check answer').click();
  await expect(panel.getByText('Correct on the first try')).toBeVisible();
  await panel.getByRole('textbox').fill('A singular subject is needed here.');
  await panel.getByText('Finish self-check').click();
  await panel.getByText('Try a new prompt').click();
  await expect(panel.getByText(/intermediary/)).toBeVisible();
  expect(writes).toEqual([]);
});

test('a failed save preserves the response and withholds new help and feedback until retry', async ({ page }) => {
  const panel = page.locator('.skill-guides');
  await page.goto('/reading/learn?lesson=r-facts');
  await panel.getByText('Try a new prompt').click();
  const failNextWrite = () => page.evaluate(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (!key.includes(':guides:v1:')) return write.call(this, key, value);
      Storage.prototype.setItem = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
  await failNextWrite();
  await panel.getByText('Show hint').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(panel.getByText(/What comparison does/)).toHaveCount(0);
  await panel.getByText('Retry save').click();
  await expect(panel.getByText(/What comparison does/)).toBeVisible();
  const answer = panel.getByRole('radio', { name: 'Not Given' });
  await answer.check();
  await failNextWrite();
  await panel.getByText('Check answer').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(answer).toBeChecked();
  await expect(panel.locator('.sg-feedback')).toHaveCount(0);
  await panel.getByText('Retry save').click();
  await expect(panel.getByText('First try with support · hint')).toBeVisible();
  await page.reload();
  await panel.getByText('Resume check 1').click();
  await expect(panel.getByText('Correct on the first try')).toBeVisible();
  await expect(panel.getByText('First try with support · hint')).toBeVisible();
});

test('marked work stays available next to a due prompt without changing the first response', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/reading/learn?lesson=r-facts');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Start guided practice').click();
  await panel.getByRole('radio', { name: 'False' }).check();
  await panel.getByText('Check answer').click();
  await panel.getByRole('textbox').fill('Confirm the restriction.');
  await panel.getByText('Still unsure').click();
  await page.clock.setFixedTime(new Date('2026-11-19T19:00:00Z'));
  await page.goto('/reading/learn');
  await expect(panel.getByText('Take a delayed check')).toBeVisible();
  await panel.getByText('Review marked guided practice').click();
  await expect(panel.getByText('Confirm the restriction.')).toBeVisible();
  await panel.getByText('Revise a copy').click();
  await panel.getByRole('textbox').fill('Only research staff.');
  await panel.getByText('Finish self-check').click();
  await panel.getByText('Back to lesson').click();
  await expect(panel.getByText(/Review marked/)).toHaveCount(0);
  await expect(panel.getByText('Take a delayed check')).toBeVisible();
  await expect(panel.getByText('Your work (1)')).toBeVisible();
});

test('leaving a recorded prompt gives time to save the take locally', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Virtual audio input for MediaRecorder in Chromium');
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const audio = new AudioContext();
      const output = audio.createMediaStreamDestination();
      const tone = audio.createOscillator();
      tone.connect(output);
      tone.start();
      await audio.resume();
      const tracks = (window as Window & {testTracks?:MediaStreamTrack[]}).testTracks ??= [];
      tracks.push(...output.stream.getTracks());
      return output.stream;
    } });
  });
  await page.goto('/speak/learn?lesson=s-story');
  const panel = page.locator('.skill-guides');
  await panel.getByText('Try a new prompt').click();
  await panel.getByText('Record voice').click();
  await expect(panel.getByText('Stop recording')).toBeVisible();
  // Allow a chunk to be captured before simulating a navigation attempt.
  await page.waitForTimeout(650);
  await panel.getByText('Back to lesson').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(panel.getByText('Download take 1')).toBeVisible();
  await panel.getByText('Record another take').click();
  await expect(panel.getByText('Stop recording')).toBeVisible();
  await page.waitForTimeout(650);
  await panel.getByText('Stop recording').click();
  await expect(panel.getByText('Download take 2')).toBeVisible();
  expect(await page.evaluate(() => (window as Window & {testTracks?:MediaStreamTrack[]}).testTracks?.map(t => t.readyState))).toEqual(['ended','ended']);
  const played = await panel.locator('audio').first().evaluate(async (node: HTMLAudioElement) => {
    const end = new Promise<void>(resolve => node.addEventListener('ended', () => resolve(), {once:true}));
    await node.play();
    await end;
    return node.currentTime;
  });
  expect(played).toBeGreaterThan(0);
  await panel.getByText('Back to lesson').click();
  await dialog.getByRole('button', { name: 'Leave anyway' }).click();
  await expect(panel.getByText('Resume check 1')).toBeVisible();
  await expect(panel.getByText('Download take 1')).toHaveCount(0);
});
