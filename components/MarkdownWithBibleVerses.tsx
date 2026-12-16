// components/MarkdownWithBibleVerses.tsx

import React, { memo } from 'react';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ElementContent } from 'hast';
import type { Root, Text } from 'mdast';
import { SKIP, visit } from 'unist-util-visit';
import { BibleVerse, LoadVersesOnDemand } from './BibleVerse';
import { MarkdownLink, MarkdownScroller } from './documentation/MarkdownElements';
import { stripChatControlCharacters } from "@/lib/chat-text";
import { bibleVerseRegex } from '@/utils/bibleUtils';

interface MarkdownWithBibleVersesProps {
  content: string;
  sharedMessageIndex?: number;
}

function remarkRemoveHtmlComments() {
  return (tree: Root) => {
    visit(tree, 'html', (node, index, parent) => {
      if (
        index !== undefined &&
        parent &&
        /^\s*<!--[\s\S]*?-->\s*$/.test(node.value)
      ) {
        parent.children.splice(index, 1);
      }
    });
  };
}

// Work on prose before rendering. Link labels can themselves contain emphasis,
// and neither inline code nor fenced code is a Markdown text node.
function remarkBibleVerses() {
  return (tree: Root) => {
    visit(tree, (node, index, parent) => {
      if (node.type === 'link' || node.type === 'linkReference') return SKIP;
      if (node.type !== 'text' || !parent || index === undefined) return;

      const parts: Text[] = [];
      let end = 0;
      for (const match of node.value.matchAll(bibleVerseRegex)) {
        if (match.index > end) parts.push({ type: 'text', value: node.value.slice(end, match.index) });
        parts.push({ type: 'text', value: match[0], data: { hName: 'button' } });
        end = match.index + match[0].length;
      }
      if (!parts.length) return;
      if (end < node.value.length) parts.push({ type: 'text', value: node.value.slice(end) });
      parent.children.splice(index, 1, ...parts);
      return index + parts.length;
    });
  };
}

const headingStyle = "wrap-anywhere scroll-mt-[calc(var(--app-header-height)+0.5rem)]";

const MarkdownComponents: Components = {
  button: ({ children }) => <BibleVerse key={String(children)} reference={String(children)} />,
  h1: (props) => <h1 className={`text-3xl font-bold mt-6 mb-4 ${headingStyle}`} {...props} />,
  h2: (props) => <h2 className={`text-2xl font-semibold mt-4 mb-3 ${headingStyle}`} {...props} />,
  h3: (props) => <h3 className={`text-xl font-semibold mt-3 mb-2 ${headingStyle}`} {...props} />,
  h4: (props) => <h4 className={`text-lg font-semibold mt-2 mb-1 ${headingStyle}`} {...props} />,
  p: ({ children }) => <p className="mb-4 wrap-anywhere">{children}</p>,
  ul: (props) => <ul className="list-disc pl-6 mb-4" {...props} />,
  ol: (props) => <ol className="list-decimal pl-6 mb-4" {...props} />,
  li: (props) => <li className="mb-1 wrap-anywhere scroll-mt-[calc(var(--app-header-height)+0.5rem)]" {...props} />,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  table: ({ children, node }) => {
    const head = node?.children.find((child: ElementContent) => child.type === "element" && child.tagName === "thead");
    const headings: string[] = [];
    if (head) visit(head, "text", text => { if (text.value.trim()) headings.push(text.value.trim()); });
    return (
      <MarkdownScroller as="div" label={headings.length ? `Table with columns ${headings.join(", ")}` : "Data table"} className="my-6 w-full">
        <table className="w-full text-sm wrap-normal [&_code]:wrap-normal">{children}</table>
      </MarkdownScroller>
    );
  },
  thead: ({ ...props }) => <thead className="[&_tr]:border-b" {...props} />,
  tbody: ({ ...props }) => <tbody className="[&_tr:last-child]:border-0" {...props} />,
  tr: ({ ...props }) => <tr className="border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted" {...props} />,
  th: (props) => <th className="h-10 px-2 text-left align-middle font-medium has-[[role=checkbox]]:pr-0" {...props} />,
  td: (props) => <td className="p-2 align-middle has-[[role=checkbox]]:pr-0" {...props} />,
};

const customComponents: Components = {
  ...MarkdownComponents,
  a: MarkdownLink,
  pre: ({ children, node }) => {
    const code = node?.children[0];
    const language = code?.type === "element" && String(code.properties.className).match(/language-(\S+)/)?.[1];
    return (
      <MarkdownScroller as="pre" label={language ? `${language} code example` : "Code example"}
        className="mb-4 max-h-[500px] whitespace-pre rounded bg-secondary p-4 text-sm text-secondary-foreground [&>code]:block [&>code]:w-max [&>code]:p-0">
        {children}
      </MarkdownScroller>
    );
  },
  code: ({ className, children }) => (
    <code className={className || "wrap-anywhere rounded bg-secondary px-1.5 py-0.5 text-sm text-secondary-foreground"}>
      {children}
    </code>
  ),
};

const remarkPlugins = [remarkGfm, remarkRemoveHtmlComments, remarkBibleVerses];

function sharedComponents(prefix: string): Components {
  return {
    ...customComponents,
    // Preserve image descriptions without sending the reader's IP to an embedded URL.
    img: ({ alt }) => alt || null,
    h2: ({ id, children, className }) => <h2 id={id === "footnote-label" ? prefix + id : id}
      className={className || `text-2xl font-semibold mt-4 mb-3 ${headingStyle}`}>{children}</h2>,
    a: ({ href, id, children, "aria-label": label, "aria-describedby": description }) => {
      if (!href?.startsWith("#")) return <MarkdownLink href={href}>{children}</MarkdownLink>;
      if (!href.startsWith("#" + prefix)) return <>{children}</>;
      // The share secret already occupies the URL fragment. Move focus locally so following
      // a note or its backlink preserves the secret and its place in browser history.
      return <button type="button" id={id} aria-label={label}
        aria-describedby={description ? prefix + description : undefined}
        className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center align-middle leading-normal underline hover:decoration-2 focus-visible:outline-2 focus-visible:outline-current" onClick={() => {
          const target = document.getElementById(href.slice(1));
          if (target?.tagName === "LI") target.tabIndex = -1;
          target?.focus();
        }}>{children}</button>;
    },
  };
}

export const MarkdownWithBibleVerses = memo(function MarkdownWithBibleVerses({ content, sharedMessageIndex }: MarkdownWithBibleVersesProps) {
  const prefix = sharedMessageIndex === undefined ? undefined : `shared-message-${sharedMessageIndex}-`;
  const markdown = (
    <ReactMarkdown remarkPlugins={remarkPlugins} components={prefix ? sharedComponents(prefix) : customComponents}
      remarkRehypeOptions={prefix ? { clobberPrefix: prefix } : undefined}>
      {stripChatControlCharacters(content)}
    </ReactMarkdown>
  );
  return prefix ? <LoadVersesOnDemand.Provider value>{markdown}</LoadVersesOnDemand.Provider> : markdown;
});
