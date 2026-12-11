import { describe, expect, it, vi } from "vitest";
import { snapshotTranscript } from "./shared-transcript";

describe("shared transcript projection", () => {
  it("keeps visible turns, web citations and code, and discards hidden fields and resources", () => {
    const rows = [
      { sender: "user", content: "How should I read John 3?" },
      { sender: "system", content: "PRIVATE_SYSTEM" },
      { sender: "tool_summary", content: '{"content":"PRIVATE_SUMMARY","raw":"PRIVATE_TOOL"}' },
      { sender: "calvin", content: "PRIVATE_FEEDBACK" },
      { sender: "unrecognized", content: "PRIVATE_FUTURE_TYPE" },
      { sender: "parrot", content: "PRIVATE_DUPLICATE" },
      { sender: "parrot", content: [
        "John 3:16. Read [this article][public], [a local item](/journal/PRIVATE_ID) and [a label](data:text/plain,PRIVATE_DATA).",
        "![Readable caption][pixel]",
        "<!-- PRIVATE_COMMENT -->",
        "[public]: https://www.example.org/article \"PRIVATE_TITLE\"",
        "[unused]: https://private.test/PRIVATE_UNUSED",
        "[pixel]: https://private.test/PRIVATE_PIXEL",
        "[^unused]: PRIVATE_FOOTNOTE See [^hidden].",
        "[^hidden]: PRIVATE_INDIRECT",
        "Visible note[^PRIVATE_ID_ABSTRACT].",
        "[^PRIVATE_ID_ABSTRACT]: visible source",
        "~~~PRIVATE_LANG hidden-customer-marker=PRIVATE_FENCE_META\nvalue\n~~~",
        "```html\n<img>\n```",
      ].join("\n\n") },
    ].map((row, index) => ({ ...row, id: String(index), requestId: "private-request" }));
    const projected = snapshotTranscript(rows);
    expect(projected.map(row => row.sender)).toEqual(["user", "parrot"]);
    expect(projected[0]).toEqual({ sender: "user", content: "How should I read John 3?" });
    expect(projected[1].content).toContain("[this article](https://www.example.org/article)");
    expect(projected[1].content).toContain("Readable caption");
    expect(projected[1].content).toContain("<img>");
    expect(JSON.stringify(projected)).not.toMatch(/PRIVATE|hidden-customer|private-request|data:text|!\[/);
  });

  it("removes application links, including auto-linked secrets and links to a configured deployment", () => {
    vi.stubEnv("APP_URL", "https://preview.example.com");
    try {
      const [row] = snapshotTranscript([{ id: "1", sender: "user", content: [
        "See [my entry](https://www.calvinistparrot.com/journal/PRIVATE_ENTRY).",
        "https://calvinistparrot.com/share/conversation#PRIVATE_SHARED",
        "<https://preview.example.com/reset-password?secret=PRIVATE_PASSWORD>",
        "An [external citation](https://research.example.org/book#section).",
      ].join("\n\n") }]);
      expect(row.content).toContain("my entry");
      expect(row.content).toContain("https://research.example.org/book#section");
      expect(row.content).not.toMatch(/PRIVATE|calvinistparrot|preview\.example/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("includes an unambiguous legacy Calvin answer and omits Calvin feedback before or after a Parrot answer", () => {
    const rows = [
      ["user", "First question"], ["calvin", "First answer"],
      ["user", "Second question"], ["calvin", "PRIVATE feedback"], ["parrot", "Second answer"],
      ["user", "Third question"], ["parrot", "Third answer"], ["calvin", "PRIVATE review"],
      ["user", "Fourth question"], ["calvin", "PRIVATE possible draft"], ["calvin", "PRIVATE possible review"],
    ].map(([sender, content], n) => ({ id: String(n), sender, content }));
    expect(snapshotTranscript(rows).map(row => [row.sender, row.content])).toEqual([
      ["user", "First question"], ["parrot", "First answer"],
      ["user", "Second question"], ["parrot", "Second answer"],
      ["user", "Third question"], ["parrot", "Third answer"], ["user", "Fourth question"],
    ]);
  });

  it("preserves order and citations in legacy rows and drops rows containing only private material", () => {
    const projected = snapshotTranscript([
      { id: "1", sender: "user", content: "Fir\x01st" },
      { id: "2", sender: "parrot", content: "Answer[^1]\n\n[^1]: John 3:16." },
      { id: "3", sender: "user", content: "<!-- private -->" },
      { id: "4", sender: "user", content: "Second" },
    ]);
    expect(projected).toEqual([
      { sender: "user", content: "First" }, { sender: "parrot", content: "Answer[^1]\n\n[^1]: John 3:16." },
      { sender: "user", content: "Second" },
    ]);
  });
});
