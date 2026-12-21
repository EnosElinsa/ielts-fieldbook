import { selectChoice } from '../../../tests/selectChoice';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { RecordingPlayer, SessionAudioPlayer } from '../../components/SessionAudioPlayer';
import { resetAccountIdentity, setAccountIdentity } from '../../storage/accountIdentity';

const { events, player, create, getAudio } = vi.hoisted(() => {
  const events: Record<string, (...args: unknown[]) => void> = {};
  const player = { on: vi.fn((name, callback) => { events[name] = callback; }), load: vi.fn().mockResolvedValue(undefined), destroy: vi.fn(), setTime: vi.fn(), setPlaybackRate: vi.fn(), playPause: vi.fn().mockResolvedValue(undefined) };
  return { events, player, create: vi.fn((_options: { url?: string; media?: HTMLMediaElement; [key: string]: unknown }) => player), getAudio: vi.fn() };
});
vi.mock('wavesurfer.js', () => ({ default: { create } }));
vi.mock('../../storage/audio', () => ({ getAudio }));
afterEach(() => { cleanup(); vi.clearAllMocks(); resetAccountIdentity(); });

test('waveform decodes the actual source and playback controls use decoded timing', async () => {
  const view = render(<RecordingPlayer src="blob:actual-recording" />);
  expect(create.mock.calls[0][0].url).toBe('blob:actual-recording');
  expect(create.mock.calls[0][0].media).toBe(view.container.querySelector('audio'));
  expect(create.mock.calls[0][0]).not.toHaveProperty('peaks');
  expect(screen.getByText('Loading audio waveform…')).toBeInTheDocument();
  act(() => { events.ready(120); events.timeupdate(30); });
  expect(view.container.querySelector('audio')).not.toHaveAttribute('controls');
  expect(view.container.querySelector('audio')).not.toBeVisible();
  expect(screen.getByText('0:30 / 2:00')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('slider', { name: 'Recording playback position' }), { target: { value: '60' } });
  expect(player.setTime).toHaveBeenCalledWith(60);
  await selectChoice(screen.getByRole('combobox', { name: 'Playback speed' }), '1.5x');
  expect(player.setPlaybackRate).toHaveBeenCalledWith(1.5, true);
  await userEvent.click(screen.getByRole('button', { name: 'Play recording' }));
  expect(player.playPause).toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute('href', 'blob:actual-recording');
  view.unmount();
  expect(player.destroy).toHaveBeenCalled();
});

test('a missing account recording offers a working retry', async () => {
  getAudio.mockResolvedValue(null);
  render(<SessionAudioPlayer audioId="attempt-1" />);
  expect(await screen.findByText('Recording unavailable on this account.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Retry recording' }));
  await waitFor(() => expect(getAudio).toHaveBeenCalledTimes(2));
});

test('SessionAudioPlayer passes accountId to getAudio and ignores stale blobs resolved after an account switch', async () => {
  setAccountIdentity('owner-a');
  let release!: (blob: Blob | null) => void;
  getAudio.mockImplementationOnce(() => new Promise<Blob | null>(resolve => { release = resolve; }));

  render(<SessionAudioPlayer audioId="attempt-1" />);
  expect(getAudio).toHaveBeenCalledWith('attempt-1', 'owner-a');

  setAccountIdentity('owner-b');
  await act(async () => {
    release(new Blob(['owner-a-audio'], { type: 'audio/webm' }));
  });

  expect(screen.queryByRole('link', { name: 'Download' })).not.toBeInTheDocument();
  expect(screen.getByText('Loading account recording…')).toBeInTheDocument();
});
test('only native fallback is visible while loading or after decode failure, and retry restores custom controls',async()=>{
  const playback=vi.fn();const {container}=render(<RecordingPlayer src="blob:playable-recording" onPlaybackChange={playback}/>);
  const audio=container.querySelector('audio');
  expect(audio).not.toBeNull();expect(audio).toHaveAttribute('controls');expect(audio).toHaveAttribute('src','blob:playable-recording');
  expect(create.mock.calls.at(-1)?.[0].media).toBe(audio);
  const seek=container.querySelector('input[type="range"]')!;expect(seek).toBeDisabled();expect(seek).not.toBeVisible();
  expect(screen.queryByRole('button',{name:'Play recording'})).not.toBeInTheDocument();
  expect(audio).toBeVisible();
  fireEvent.play(audio!);expect(playback).toHaveBeenLastCalledWith(true);
  act(()=>events.error(new Error('unsupported decode')));
  expect(screen.getByRole('alert')).toHaveTextContent('waveform could not load');
  expect(container.querySelector('audio')).toBe(audio);expect(audio).toHaveAttribute('controls');
  expect(seek).not.toBeVisible();
  expect(screen.getByRole('link',{name:'Download'})).toHaveAttribute('href','blob:playable-recording');
  await userEvent.click(screen.getByRole('button',{name:'Retry waveform'}));
  expect(container.querySelector('audio')).toBe(audio);
  act(()=>events.ready(60));expect(seek).toBeEnabled();
  expect(seek).toBeVisible();expect(audio).not.toBeVisible();expect(audio).not.toHaveAttribute('controls');
  expect(screen.getByRole('button',{name:'Pause recording'})).toBeEnabled();
  fireEvent.pause(audio!);expect(playback).toHaveBeenLastCalledWith(false);
});

test('RecordingPlayer exposes role="img" on waveform, type="button" on controls, and aria-hidden on decorative icons', () => {
  const { container } = render(<RecordingPlayer src="blob:playable-recording" />);
  const waveform = screen.getByRole('img', { name: 'Recording waveform' });
  expect(waveform).toHaveClass('waveform');
  act(() => events.ready(60));
  const toggleBtn = screen.getByRole('button', { name: 'Play recording' });
  expect(toggleBtn).toHaveAttribute('type', 'button');
  for (const svg of Array.from(container.querySelectorAll('svg'))) {
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  }
});
