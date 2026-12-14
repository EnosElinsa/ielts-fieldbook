import { test } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('a recording stays on the account', () => {
  const desk = readFileSync('src/features/speaking/SpeakingDeskPage.tsx', 'utf8');
  assert.match(desk, /Recording saved to your account\./);
  assert.match(desk, /Recording upload failed\. Your recording is still available here\./);
  assert.match(desk, /Continue with transcript only/);
  assert.match(desk, /Download recording/);
  assert.equal(desk.includes('in this browser'), false);
});

test('audioFileExtension derives browser-accurate file extensions from MIME types', async () => {
  const audioExtensionModule = '../../src/lib/audioExtension';
  const { audioFileExtension } = await import(/* @vite-ignore */ audioExtensionModule);
  assert.equal(audioFileExtension('audio/mp4'), '.m4a');
  assert.equal(audioFileExtension('audio/x-m4a'), '.m4a');
  assert.equal(audioFileExtension('audio/aac'), '.m4a');
  assert.equal(audioFileExtension('audio/ogg;codecs=opus'), '.ogg');
  assert.equal(audioFileExtension('audio/wav'), '.wav');
  assert.equal(audioFileExtension('audio/webm;codecs=opus'), '.webm');
  assert.equal(audioFileExtension(''), '.webm');
  assert.equal(audioFileExtension(undefined), '.webm');
});
