import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { StandaloneErrorBoundary } from './StandaloneErrorBoundary';

function Boom({ error }: { error: Error }): never {
  throw error;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

test('standalone non-download error keeps Reload page enabled even when offline', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  render(
    <MemoryRouter>
      <StandaloneErrorBoundary standalone>
        <Boom error={new TypeError('Cannot read properties of undefined')} />
      </StandaloneErrorBoundary>
    </MemoryRouter>,
  );

  const reloadBtn = screen.getByRole('button', { name: 'Reload page' });
  expect(reloadBtn).toBeEnabled();
});

test('chunk download failure disables Reload page while offline', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  render(
    <MemoryRouter>
      <StandaloneErrorBoundary standalone>
        <Boom error={new Error('Failed to fetch dynamically imported module /assets/Progress-123.js')} />
      </StandaloneErrorBoundary>
    </MemoryRouter>,
  );

  const reloadBtn = screen.getByRole('button', { name: 'Reload page' });
  expect(reloadBtn).toBeDisabled();
});
