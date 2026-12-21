import { readdirSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const unitVocabTests = [
  'tests/domain/vocabulary-content-variants.test.ts',
  'tests/domain/vocabulary-learning-priority.test.ts',
  'tests/domain/vocabulary-mastery-index.test.ts',
  'tests/domain/vocabulary-migration.test.ts',
  'tests/domain/vocabulary-planning.test.ts',
  'tests/domain/vocabulary-readiness-group-scope.test.ts',
  'tests/domain/vocabulary-runtime-data.test.ts',
];

const uiVocabTests = [
  'tests/domain/vocabulary-context.test.ts',
  'tests/domain/vocabulary-identities.test.ts',
  'tests/domain/vocabulary-learning-batch.test.ts',
  'tests/domain/vocabulary-planned-review.test.ts',
  'tests/domain/vocabulary-pronunciation.test.ts',
  'tests/domain/vocabulary-selection.test.ts',
];

const uiNonVocabDomTests = [
  'src/auth/signOut.test.ts',
  'src/context/ThemeContext.test.ts',
  'src/domain/vocabulary/content.test.ts',
  'src/features/exam/sourceLocation.test.ts',
  'src/features/exam/vocabularyCapture.test.ts',
  'src/features/vocabulary/deviceVoices.test.ts',
  'src/features/vocabulary/diagramPackLoader.test.ts',
  'src/features/vocabulary/playback.test.ts',
  'src/features/vocabulary/vocabularyLearningSync.test.ts',
  'src/storage/examRecovery.test.ts',
  'src/storage/pendingAudio.test.ts',
  'src/storage/recovery.test.ts',
  'tests/diagnosticsClient.test.ts',
  'tests/features/phase1d-concurrency-and-review.test.ts',
  'tests/planning/setup-settings-planning.test.ts',
  'tests/shell-account-mark.test.ts',
  'tests/storage/recovery.test.ts',
  'tests/storage/sync.test.ts',
  'tests/storage/vocabulary-drafts.test.ts',
  'tests/storage/vocabulary-session-drafts.test.ts',
  'tests/theme-prepaint-and-css.test.ts',
  'tests/vocabulary/practice-and-preload.test.ts',
];

const vocabContentTests = readdirSync(path.resolve(__dirname, 'tests/domain'))
  .filter(name => /^vocabulary-.*\.test\.ts$/.test(name))
  .map(name => `tests/domain/${name}`)
  .filter(file => !unitVocabTests.includes(file) && !uiVocabTests.includes(file));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { 'virtual:vocabulary-manifest': path.resolve(__dirname, 'tests/vocabularyManifestUrl.ts') } },
  test: {
    maxWorkers: process.env.CI ? 2 : 4,
    globals: false,
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          isolate: true,
          setupFiles: [],
          include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
          exclude: [...uiNonVocabDomTests, ...uiVocabTests, ...vocabContentTests],
        },
      },
      {
        extends: true,
        test: {
          name: 'ui',
          environment: 'jsdom',
          isolate: true,
          setupFiles: ['tests/domSetup.ts'],
          include: ['src/**/*.{test,spec}.tsx', 'tests/**/*.test.tsx', ...uiNonVocabDomTests, ...uiVocabTests],
        },
      },
      {
        extends: true,
        test: {
          name: 'vocab-content',
          environment: 'node',
          isolate: false,
          setupFiles: ['tests/vocabularyTeachingSetup.ts'],
          include: vocabContentTests,
        },
      },
    ],
  },
});
