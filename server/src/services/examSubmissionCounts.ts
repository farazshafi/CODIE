type SubmissionVersion = { index: number; revision: number; codeHash: string; isRetry?: boolean };

export function countSolutionSubmissions(history: SubmissionVersion[]) {
  const counts = new Map<number, number>(), previous = new Map<number, string>();
  for (const item of history.slice().sort((a, b) => a.index - b.index || a.revision - b.revision)) {
    // Older records lack a retry flag; repeated evaluations of the same snapshot are retries.
    const retry = item.isRetry === true || item.isRetry === undefined && previous.get(item.index) === item.codeHash;
    if (!retry) counts.set(item.index, (counts.get(item.index) || 0) + 1);
    previous.set(item.index, item.codeHash);
  }
  return counts;
}
