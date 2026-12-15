const minWords = 15;
const maxWords = 2000;

export const journalWordRange = `${minWords}–${maxWords.toLocaleString("en-US")} words`;

// Personal entries and Heritage logs count only the main text. Punctuation
// and hyphens inside a word don't split it, but any whitespace does.
export function journalWordError(entryText: string) {
  const count = entryText.trim().split(/\s+/).filter(Boolean).length;
  if (count < minWords) {
    const missing = minWords - count;
    return `Add ${missing} more ${missing === 1 ? "word" : "words"}`;
  }
  if (count > maxWords) {
    const over = count - maxWords;
    return `Remove ${over} ${over === 1 ? "word" : "words"}`;
  }
  return null;
}
