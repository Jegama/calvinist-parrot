// utils/bibleUtils.ts

import { bookNameToId, getBookId } from '@/utils/bookMappings';
import { VerseContent } from '@/types/bible';

type CommentaryCacheKey = string;
const commentaryCache = new Map<CommentaryCacheKey, string>();
const commentaryInflight = new Map<CommentaryCacheKey, Promise<string>>();

export async function getBibleCommentary(
    commentaryId: string,
    book: string,
    chapter: number,
    verses?: number | number[]
  ): Promise<string> {
    try {
        const bookId = getBookId(book);
    if (!bookId) {
      return 'Unknown book';
        }

    const key: CommentaryCacheKey = `${commentaryId}:${bookId}:${chapter}:${JSON.stringify(verses ?? null)}`;
    const cached = commentaryCache.get(key);
    if (cached) {
      return cached;
    }

    let inflight = commentaryInflight.get(key);
    if (!inflight) {
      inflight = fetch(`https://bible.helloao.org/api/c/${commentaryId}/${bookId}/${chapter}.json`)
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(`Error fetching commentary: ${response.statusText}`);
          }
          return response.json();
        })
        .then((data) => {
          let commentaryText = '';

          if (data.chapter.introduction) {
            commentaryText += data.chapter.introduction + '\n\n';
          }

          const content = data.chapter.content;

          interface CommentaryVerseContent {
            type: 'verse';
            number: number;
            content: VerseContent[];
          }

          content.forEach((item: CommentaryVerseContent) => {
            if (item.type === 'verse') {
              const verseContent: string = item.content.map(extractText).join(' ');
              commentaryText += `${item.number}: ${verseContent}\n`;
            }
          });

          commentaryCache.set(key, commentaryText);
          commentaryInflight.delete(key);
          return commentaryText;
        })
        .catch((error) => {
          commentaryInflight.delete(key);
          throw error;
        });
      commentaryInflight.set(key, inflight);
    }

    return await inflight;
    } catch (error) {
        console.error('Error in getBibleCommentary:', error);
        return 'Error loading commentary';
    }
}

export function extractText(contentItem: VerseContent | string): string {
  if (typeof contentItem === 'string') {
    return contentItem;
  } else if ('text' in contentItem && contentItem.text) {
    return contentItem.text;
  } else if ('heading' in contentItem && contentItem.heading) {
    return contentItem.heading;
  } else if ('lineBreak' in contentItem && contentItem.lineBreak) {
    return '\n';
  } else {
    return '';
  }
}

const UNICODE_DASH_CLASS = '\\-\\u2010\\u2011\\u2012\\u2013\\u2014\\u2015\\u2212\\uFE58\\uFE63\\uFF0D';

const books = Object.keys(bookNameToId)
  .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+'))
  .join('|');
const number = '[1-9]\\d{0,2}';
// Check the whole selection before matching. The one-chapter reader must not
// open just John 3:16 when the text says John 3:16,18–4:2.
const crossChapter = `${number}(?:\\s*[,${UNICODE_DASH_CLASS}]\\s*${number})+:\\d`;
const verse = `${number}(?:[${UNICODE_DASH_CLASS}]${number})?`;
// A comma may introduce another verse or a numbered book (“John 3:16,1 Peter 3:15”).
const moreVerses = `(?:,(?![1-3]\\s+\\p{L}+\\s+\\d+:)${verse})*`;
const word = '[\\p{L}\\p{M}\\p{N}_]';

export const bibleVerseRegex = new RegExp(
  `(?<!${word})(?:${books})\\s+${number}:(?!${crossChapter})${verse}${moreVerses}(?!${word})`,
  'giu'
);

export function extractReferences(text: string): string[] {
  return text.match(bibleVerseRegex) ?? [];
}
