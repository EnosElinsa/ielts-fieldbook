export function changedSpan(text: string, other: string) {
  const words = text.split(/(\s+)/);
  const comparison = other.split(/(\s+)/);
  let start = 0;
  while (start < words.length && words[start] === comparison[start]) start++;
  let end = words.length;
  let otherEnd = comparison.length;
  while (end > start && otherEnd > start && words[end - 1] === comparison[otherEnd - 1]) {
    end--;
    otherEnd--;
  }
  return <>{words.slice(0, start).join('')}{end > start && <mark>{words.slice(start, end).join('')}</mark>}{words.slice(end).join('')}</>;
}
