// components/MarkdownWithBibleVerses.tsx

import React, { memo } from 'react';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Root, Text } from 'mdast';
import { SKIP, visit } from 'unist-util-visit';
import { BibleVerse, LoadVersesOnDemand } from './BibleVerse';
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

const MarkdownComponents: Components = {
  button: ({ children }) => <BibleVerse key={String(children)} reference={String(children)} />,
  h1: ({ ...props }) => <h1 className="text-3xl font-bold mt-6 mb-4" {...props} />,
  h2: ({ ...props }) => <h2 className="text-2xl font-semibold mt-4 mb-3" {...props} />,
  h3: ({ ...props }) => <h3 className="text-xl font-semibold mt-3 mb-2" {...props} />,
  h4: ({ ...props }) => <h4 className="text-lg font-semibold mt-2 mb-1" {...props} />,
  p: ({ children }) => <p className="mb-4">{children}</p>,
  ul: (props) => <ul className="list-disc pl-6 mb-4" {...props} />,
  ol: (props) => <ol className="list-decimal pl-6 mb-4" {...props} />,
  li: (props) => <li className="mb-1" {...props} />,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  table: ({ children, ...props }) => (
    <div className="my-6 w-full overflow-x-auto">
      <table className="w-full text-sm" {...props}>
        {children}
      </table>
    </div>
  ),
  thead: ({ ...props }) => <thead className="[&_tr]:border-b" {...props} />,
  tbody: ({ ...props }) => <tbody className="[&_tr:last-child]:border-0" {...props} />,
  tr: ({ ...props }) => <tr className="border-b transition-colors hover:bg-muted/50 data-[state=selected]:bg-muted" {...props} />,
  th: (props) => <th className="h-10 px-2 text-left align-middle font-medium text-muted-foreground has-[[role=checkbox]]:pr-0" {...props} />,
  td: (props) => <td className="p-2 align-middle has-[[role=checkbox]]:pr-0" {...props} />,
};

function MarkdownLink({ href, children }: React.ComponentProps<"a">) {
  return (
    <a href={href} className="underline hover:text-primary break-all" target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

const customComponents: Components = {
  ...MarkdownComponents,
  a: MarkdownLink,
  code: ({ className, children, ...props }) => {
    // Check if this is a code block:
    // 1. Has a language class (```language), OR
    // 2. Contains newlines (plain ``` block without language)
    const hasLanguageClass = /language-(\w+)/.test(className || '');
    const hasNewlines = typeof children === 'string' && children.includes('\n');
    const isCodeBlock = hasLanguageClass || hasNewlines;

    if (isCodeBlock) {
      // Block-level code (from ```language or plain ```)
      return (
        <pre className="overflow-x-auto max-h-[500px] bg-secondary text-secondary-foreground p-4 rounded text-sm mb-4 whitespace-pre">
          <code className={className} {...props}>
            {children}
          </code>
        </pre>
      );
    }

    // Inline code (from `code`)
    return (
      <code className="bg-secondary text-secondary-foreground px-1.5 py-0.5 rounded text-sm" {...props}>
        {children}
      </code>
    );
  },
};

const remarkPlugins = [remarkGfm, remarkRemoveHtmlComments, remarkBibleVerses];

function sharedComponents(prefix: string): Components {
  return {
    ...customComponents,
    // Preserve image descriptions without sending the reader's IP to an embedded URL.
    img: ({ alt }) => alt || null,
    h2: ({ id, children, className }) => <h2 id={id === "footnote-label" ? prefix + id : id}
      className={className || "text-2xl font-semibold mt-4 mb-3"}>{children}</h2>,
    a: ({ href, id, children, "aria-label": label, "aria-describedby": description }) => {
      if (!href?.startsWith("#" + prefix)) return <MarkdownLink href={href}>{children}</MarkdownLink>;
      // The share secret already occupies the URL fragment. Move focus locally so following
      // a note or its backlink preserves the secret and its place in browser history.
      return <button type="button" id={id} aria-label={label}
        aria-describedby={description ? prefix + description : undefined}
        className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center align-middle leading-normal underline hover:text-primary" onClick={() => {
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
