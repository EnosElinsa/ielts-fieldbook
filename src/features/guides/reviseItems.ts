import type { Item, Lesson } from './types';

// A new interpretation never changes the wording attached to an earlier answer.
export function reviseItems(lessons: Lesson[], edits: Readonly<Record<string, Partial<Omit<Item, 'id'>>>>): Lesson[] {
  const update = (item: Item) => edits[item.id] ? { ...item, ...edits[item.id] } : item;
  return lessons.map(lesson => {
    const [a, b, c] = lesson.items;
    return { ...lesson, items: [update(a), update(b), update(c)] };
  });
}
