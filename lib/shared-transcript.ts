import type { Definition, FootnoteDefinition, Root, RootContent } from "mdast";
import remarkStringify from "remark-stringify";
import { visit } from "unist-util-visit";
import { z } from "zod";

import { chatMarkdownParser } from "@/lib/chat-markdown";
import { getDeploymentOrigin } from "@/lib/deployment-origin";
import { stripChatControlCharacters } from "@/lib/chat-text";
import { groupChatMessagesIntoTurns, type ChatMessageRecord } from "@/lib/chat-turns";

export const sharedMessagesSchema = z.array(z.strictObject({
  sender: z.enum(["user", "parrot"]),
  content: z.string(),
}));
export type SharedMessage = z.infer<typeof sharedMessagesSchema>[number];

const markdown = chatMarkdownParser().use(remarkStringify);

function citationUrl(destination: string) {
  try {
    const url = new URL(destination);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) return null;
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    const deployment = getDeploymentOrigin(host);
    const appHosts = [process.env.APP_URL, deployment].flatMap(origin =>
      origin && URL.canParse(origin) ? [new URL(origin).hostname.toLowerCase()] : []
    );
    if (appHosts.includes(host) || ["localhost", "127.0.0.1", "[::1]"].includes(host) ||
        host === "calvinistparrot.com" || host.endsWith(".calvinistparrot.com")) return null;
    return url.href;
  } catch {
    // Relative/private application links have no public destination in the snapshot.
    return null;
  }
}

// Keep visible Markdown and explicit web citations. Normalize reference links in place
// so unused definitions, hidden titles, image requests and raw HTML never travel in the JSON.
function shareableMarkdown(content: string) {
  const tree = markdown.parse(stripChatControlCharacters(content));
  const definitions = new Map<string, Definition>();
  const footnotes = new Map<string, FootnoteDefinition>();
  const citationNumbers = new Map<string, string>();
  visit(tree, "definition", node => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
  });
  visit(tree, "footnoteDefinition", node => {
    if (!footnotes.has(node.identifier)) footnotes.set(node.identifier, node);
  });

  function project(node: RootContent): RootContent[] {
    if (node.type === "html" || node.type === "definition" || node.type === "footnoteDefinition") return [];
    if (node.type === "code") return [{ type: "code", value: node.value }];
    if (node.type === "footnoteReference") {
      if (!footnotes.has(node.identifier)) return [];
      const number = citationNumbers.get(node.identifier) ?? String(citationNumbers.size + 1);
      citationNumbers.set(node.identifier, number);
      return [{ type: "footnoteReference", identifier: number, label: number }];
    }
    if (node.type === "image" || node.type === "imageReference") {
      return node.alt ? [{ type: "text", value: node.alt }] : [];
    }
    if (node.type === "link" || node.type === "linkReference") {
      const destination = node.type === "link" ? node.url : definitions.get(node.identifier)?.url;
      const url = destination && citationUrl(destination);
      // Links contain inline nodes only. Keep the label when the URL is unsuitable.
      const children = node.children.flatMap(project) as typeof node.children;
      if (!url && children.length === 1 && children[0].type === "text" &&
          /^(?:[a-z][a-z0-9+.-]*:|www\.|\/)/i.test(children[0].value)) return [];
      return url ? [{ type: "link", url, children }] : children;
    }
    if ("children" in node) {
      // The projection only removes nodes or replaces inline nodes with inline children.
      node.children = node.children.flatMap(project) as typeof node.children;
    }
    if (node.type === "paragraph") {
      const last = node.children.at(-1);
      if (last?.type === "text") last.value = last.value.trimEnd();
    }
    return [node];
  }

  const visible: Root = { type: "root", children: tree.children.flatMap(project) };
  // Follow only definitions reachable from displayed references. Projecting a used
  // footnote may discover another one; the map also prevents cycles and duplicates.
  for (const [identifier, number] of citationNumbers) {
    const definition = footnotes.get(identifier)!;
    visible.children.push({
      type: "footnoteDefinition", identifier: number, label: number,
      children: definition.children.flatMap(project) as FootnoteDefinition["children"],
    });
  }
  return markdown.stringify(visible).trim();
}

// A Calvin row in older chats can be either the answer or private review feedback.
// Only recognize it as an answer when it is the sole reply to a user question.
function visibleRows(rows: ChatMessageRecord[]) {
  const groups = new Map<string, ChatMessageRecord[]>();
  let legacyGroup = "";
  for (const row of rows) {
    if (row.requestId) legacyGroup = "";
    else if (row.sender === "user" || !legacyGroup) legacyGroup = row.id;
    const key = row.requestId ? `request:${row.requestId}` : `legacy:${legacyGroup}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].flatMap(group => {
    const answers = group.filter(row => row.sender === "calvin" || row.sender === "parrot");
    const onlyAnswer = answers.length === 1 && group.some(row => row.sender === "user") ? answers[0] : null;
    return group.flatMap(row => {
      if (row.sender === "user" || row.sender === "parrot") return [row];
      return row === onlyAnswer ? [{ ...row, sender: "parrot" }] : [];
    });
  });
}

export function snapshotTranscript(rows: ChatMessageRecord[]): SharedMessage[] {
  return groupChatMessagesIntoTurns(visibleRows(rows)).flatMap(turn =>
    [turn.user, turn.assistant].flatMap(row => {
      if (row?.sender !== "user" && row?.sender !== "parrot") return [];
      const content = shareableMarkdown(row.content);
      return content ? [{ sender: row.sender, content }] : [];
    })
  );
}
