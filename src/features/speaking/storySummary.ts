export function storySummary(story: {
  people?: string | null;
  place?: string | null;
  time?: string | null;
  feeling?: string | null;
}): string {
  return [
    story.people && `People: ${story.people}`,
    story.place && `Place: ${story.place}`,
    story.time && `When: ${story.time}`,
    story.feeling && `Felt: ${story.feeling}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
