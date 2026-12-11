import { strFromU8, unzipSync } from "fflate";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { conversationDocx } from "./chat-docx";
import { groupChatMessagesIntoTurns } from "./chat-turns";

describe("full conversation Word download", () => {
  it("writes an independent OOXML document with native rich content and only visible messages", async () => {
    const turns = groupChatMessagesIntoTurns([
      { id: "1", sender: "user", content: "First question" },
      { id: "2", sender: "tool_summary", content: "private tool data" },
      { id: "3", sender: "parrot", content: [
        "## Grace", "",
        "Read [the guide](/about) and Romans 3:24.[^source]", "",
        "> A quotation.", "",
        "1. Consider this.", "   - A **nested** item.", "",
        "| Passage | Topic |", "| --- | --- |", "| Romans 3:24 | Grace |", "",
        "~~~text", "first line", "  second line", "~~~", "",
        "<!-- hidden comment -->", "",
        "[^source]: [Study Bible](https://example.org/notes)",
      ].join("\n") },
      { id: "4", sender: "user", content: "Follow-up 😀 中文" },
      { id: "5", sender: "system_error", content: "internal failure" },
      { id: "6", sender: "unknown", content: "private new event" },
    ]);
    const file = await conversationDocx(turns, "Faith\u0001", "https://example.org");
    expect(file.type).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const xml = (path: string) => strFromU8(zip[path]);
    const body = new JSDOM(xml("word/document.xml"), { contentType: "application/xml" }).window.document;
    const nodes = (tag: string) => Array.from(body.getElementsByTagName(`w:${tag}`));
    const paragraphs = nodes("p").map((node) => node.textContent);

    expect(paragraphs.slice(0, 5)).toEqual(["Faith", "You", "First question", "Parrot", "Grace"]);
    expect(paragraphs.slice(-2)).toEqual(["You", "Follow-up 😀 中文"]);
    expect(body.documentElement.textContent).not.toMatch(/private|internal|hidden comment/);
    expect(nodes("pStyle").map((node) => node.getAttribute("w:val"))).toEqual(
      expect.arrayContaining(["Heading2", "Quote", "CodeBlock"]),
    );
    expect(nodes("numPr")).toHaveLength(2);
    expect(nodes("ilvl")[1].getAttribute("w:val")).toBe("1");
    expect(nodes("tbl")).toHaveLength(1);
    expect(nodes("tc").map((node) => node.textContent)).toEqual(["Passage", "Topic", "Romans 3:24", "Grace"]);
    expect(nodes("t").map((node) => node.textContent)).toContain("  second line");
    expect(nodes("br")).toHaveLength(1);
    expect(nodes("hyperlink")[0].textContent).toBe("the guide");
    expect(xml("word/_rels/document.xml.rels")).toContain('Target="https://example.org/about"');
    expect(nodes("footnoteReference")).toHaveLength(1);
    expect(xml("word/footnotes.xml")).toContain("Study Bible");
    expect(xml("word/_rels/footnotes.xml.rels")).toContain('Target="https://example.org/notes"');
    expect(nodes("color").every((node) => node.getAttribute("w:val") === "000000")).toBe(true);
  });
});
