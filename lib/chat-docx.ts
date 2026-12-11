import { Document, HeadingLevel, Packer, Paragraph, type Table } from "docx";
import { htmlToContent } from "docx/html";
import remarkHtml from "remark-html";

import { chatMarkdownParser } from "./chat-markdown";
import type { ChatTurn } from "./chat-turns";

// Only Markdown can supply formatting. Ignore raw HTML, keep image descriptions
// as text and preserve the fragment targets that connect GFM footnotes.
const markdown = chatMarkdownParser().use(remarkHtml, {
  sanitize: { clobberPrefix: "" },
  handlers: {
    image: (_state, node) => ({ type: "text", value: node.alt ?? "" }),
    imageReference: (_state, node) => ({ type: "text", value: node.alt ?? "" }),
  },
});

const documentText = { user: "You", assistant: "Parrot", title: "Conversation" };

const wordStyles = `
  h1, h2, h3, h4, h5, h6, a { color: black; }
  h1, h2, h3, h4, h5, h6 { font-weight: bold; }
  pre, code { font-family: "Courier New", monospace; }
  th, td { border: 1px solid #d9d9d9; padding: 5px; }
  th { background-color: #eeeeee; }
`;

function xmlText(value: string) {
  // XML 1.0 cannot represent these characters even as escaped references.
  return value.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "");
}

export async function conversationDocx(turns: readonly ChatTurn[], title: string, baseUrl: string) {
  const documentTitle = xmlText(title).trim() || documentText.title;
  const children: (Paragraph | Table)[] = [
    new Paragraph({ text: documentTitle, heading: HeadingLevel.TITLE }),
  ];
  for (const turn of turns) {
    for (const message of [turn.user, turn.assistant]) {
      if (!message || !["user", "parrot", "calvin"].includes(message.sender)) continue;
      children.push(new Paragraph({
        style: "Speaker",
        text: message.sender === "user" ? documentText.user : documentText.assistant,
      }));
      const html = String(markdown.processSync(xmlText(message.content)));
      const blocks = htmlToContent(html, {
        baseUrl,
        styleMap: { "blockquote p": "Quote", pre: "CodeBlock" },
        stylesheet: wordStyles,
      });
      for (const block of blocks) children.push(block);
    }
  }

  const file = new Document({
    title: documentTitle,
    creator: "Calvinist Parrot",
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: 22, color: "000000" },
          paragraph: { spacing: { after: 120 } },
        },
        title: { run: { size: 40, bold: true }, paragraph: { keepNext: true } },
        hyperlink: { run: { color: "000000", underline: {} } },
      },
      paragraphStyles: [
        {
          id: "Speaker", name: "Speaker", basedOn: "Normal",
          run: { bold: true, size: 24 },
          paragraph: { spacing: { before: 240, after: 80 }, keepNext: true },
        },
        {
          id: "Quote", name: "Quote", basedOn: "Normal",
          paragraph: { indent: { left: 480 } }, run: { italics: true },
        },
        {
          id: "CodeBlock", name: "Source Code", basedOn: "Normal",
          paragraph: { spacing: { before: 120, after: 120 } },
        },
      ],
    },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 } } },
      children,
    }],
  });
  return Packer.toBlob(file);
}
