export type WordLcsStep =
  | { kind: 'match'; left: string; right: string }
  | { kind: 'left'; left: string }
  | { kind: 'right'; right: string };

export type WordLcsTieBreak = 'left' | 'right';

export function splitLcsWords(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/**
 * Compute word-level Longest Common Subsequence alignment between `left` and `right`
 * token sequences, normalizing tokens with `normalize` and breaking equal-score DP ties
 * toward consuming `left` (`>=`) or `right` (`>`).
 */
export function alignWordLcs(
  left: readonly string[],
  right: readonly string[],
  normalize: (word: string) => string,
  tieBreak: WordLcsTieBreak = 'left',
): WordLcsStep[] {
  const leftNorm = left.map(normalize);
  const rightNorm = right.map(normalize);
  const rows = left.length;
  const cols = right.length;
  const table = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));

  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] = leftNorm[i] === rightNorm[j]
        ? table[i + 1][j + 1] + 1
        : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }

  const steps: WordLcsStep[] = [];
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && leftNorm[i] === rightNorm[j]) {
      steps.push({ kind: 'match', left: left[i], right: right[j] });
      i += 1;
      j += 1;
    } else if (
      i < rows
      && (
        j === cols
        || (tieBreak === 'left' ? table[i + 1][j] >= table[i][j + 1] : table[i + 1][j] > table[i][j + 1])
      )
    ) {
      steps.push({ kind: 'left', left: left[i] });
      i += 1;
    } else {
      steps.push({ kind: 'right', right: right[j] });
      j += 1;
    }
  }

  return steps;
}
