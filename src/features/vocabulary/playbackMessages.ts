import type { VocabularyPlaybackResult } from './playback';

export function playbackMessage(result: VocabularyPlaybackResult): string {
  const match =
    result.senseMatch === 'matched'
      ? ' · matches this meaning'
      : result.senseMatch === 'unverified'
        ? ' · reading unverified'
        : result.senseMatch === 'legacy'
          ? ' · meaning match not saved'
          : '';
  if (result.ok) {
    return (
      (result.source === 'speech'
        ? `${result.accent?.toUpperCase() || 'English'} synthetic voice · ${result.voice || 'name unavailable'}`
        : `${result.accent === 'other' ? 'Other accent' : result.accent === 'unknown' ? 'Unverified accent' : result.accent?.toUpperCase()} recording`) +
      match
    );
  }
  if (result.reason === 'cancelled') return 'Stopped.';
  if (result.reason === 'sense-recording-unavailable')
    return `No verified ${result.accent?.toUpperCase()} recording for this meaning. Choose a matching recording below or use device voice with an unverified reading.`;
  if (result.reason === 'sense-recording-failed')
    return `The matching ${result.accent?.toUpperCase()} recording could not play. Retry, or use device voice with an unverified reading.`;
  if (result.fallbackReason?.startsWith('recording-'))
    return `${result.accent?.toUpperCase() || 'Word'} pronunciation could not play. Try again or choose another accent.`;
  if (result.reason === 'target-voice-unavailable')
    return `No ${result.accent?.toUpperCase()} voice is available on this device. Choose a matching voice in device settings or explicitly play another recording.`;
  if (result.reason === 'device-voice-unsupported')
    return 'Device voice is unavailable in this browser. Try a recording or another browser.';
  if (result.reason === 'device-voice-failed')
    return `The ${result.accent?.toUpperCase() || 'English'} device voice could not play. Try again or choose another accent.`;
  if (result.reason === 'recording-failed')
    return 'This recording could not play. Try it again or choose another pronunciation.';
  if (result.reason === 'blocked') return 'Playback was blocked. Press Play again to retry.';
  return 'Playback unavailable. Press Play to retry.';
}
