export const QUESTION_MAX_LENGTH = 20_000;

export function stripChatControlCharacters(text: string) {
  return text.replace(/[\x00-\x08\x0B-\x0C\x0E-\x1F]/g, "");
}
