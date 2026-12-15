import { expect, it } from "vitest";

import { extractReferences } from "@/utils/bibleUtils";
import { bookNameToId, getBookId } from "@/utils/bookMappings";
import { parseReference } from "@/utils/parseReference";

it.each([
  ["Read Psalm 23:4.", ["Psalm 23:4"]],
  ["See John 3:16,", ["John 3:16"]],
  ["Read 1 Peter 3:15 and Song of Songs 2:1", ["1 Peter 3:15", "Song of Songs 2:1"]],
  ["(Song of Solomon 1:1; 2 Cor 5:17)", ["Song of Solomon 1:1", "2 Cor 5:17"]],
  ["Compare 1 Jn 4:7–9,11 with 1 Tim 2:3-4.", ["1 Jn 4:7–9,11", "1 Tim 2:3-4"]],
  ["John 3:16, 1 Peter 3:15,2 John 1:2", ["John 3:16", "1 Peter 3:15", "2 John 1:2"]],
  ["Read John 3:16–4:2 and Romans 8:39 - 9:1.", []],
  ["John 3:16,18–4:2 and John 3:16–18,20–4:2.", []],
  ["John 3:16, 17–18, 20 - 4:2,5,1 Peter 3:15, Luke 1:1.", ["1 Peter 3:15", "Luke 1:1"]],
  ["John 3:16,4:2,6 and John 3:16–18,20,1 Peter 3:15.", ["John 3:16–18,20", "1 Peter 3:15"]],
  ["Read John 3:16: a promise. See Romans 8:1–2: a reminder.", ["John 3:16", "Romans 8:1–2"]],
  ["Read psalm 23:1 or PSALMS 23:2.", ["psalm 23:1", "PSALMS 23:2"]],
  ["«Éxodo 1:1» (Cantar de los Cantares 2:1)", ["Éxodo 1:1", "Cantar de los Cantares 2:1"]],
  ["Meeting 12:30, Morning Prayer 10:15, Read 2:10", []],
  ["NotJohn 3:16; élPsalm 23:4; John 3:16é; John 3:16a", []],
])("extracts only the references in %s", (text, expected) => {
  expect(extractReferences(text)).toEqual(expected);
});

it("recognizes every mapped book name and alias without changing the lookup", () => {
  for (const [book, id] of Object.entries(bookNameToId)) {
    const reference = `${book} 1:1`;
    expect(extractReferences(`Read ${reference}.`)).toEqual([reference]);
    expect(getBookId(parseReference(reference)!.book)).toBe(id);
  }
});
