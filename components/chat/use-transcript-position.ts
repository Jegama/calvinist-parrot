"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatTurn } from "@/lib/chat-turns";

// Range geometry includes text clipped by a scrollable code block.
function intersects(rect: DOMRect | undefined, top: number, height: number, block?: HTMLElement | null) {
  if (!rect) return false;
  const clip = block?.getBoundingClientRect();
  return Math.min(rect.bottom, top + height, clip?.bottom ?? Infinity)
    > Math.max(rect.top, top, clip?.top ?? -Infinity);
}

function visibleSelection(container: HTMLElement) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer)) return null;
  const top = container.getBoundingClientRect().top;
  const block = range.startContainer.parentElement?.closest("pre");
  const clip = block?.contains(range.endContainer) ? block : null;
  return intersects(range.getBoundingClientRect?.(), top, container.clientHeight, clip) ? range : null;
}

// A single paragraph can span several screens. Keep the character at the
// start of the first visible line, or the reader's selection when visible.
function passageAt(turn: HTMLElement, line: number) {
  const walker = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  if (!range.getBoundingClientRect) return null;
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.textContent?.trim()) continue;
    range.selectNodeContents(text);
    if (range.getBoundingClientRect().bottom <= line) continue;
    const clip = text.parentElement?.closest("pre")?.getBoundingClientRect();
    if (clip && clip.bottom <= line) continue;
    const visibleLine = Math.max(line, clip?.top ?? line);

    // Find the first character on this line without measuring every word.
    let low = 0;
    let high = text.textContent.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      range.setStart(text, mid);
      range.setEnd(text, mid + 1);
      if (range.getBoundingClientRect().bottom <= visibleLine) low = mid + 1;
      else high = mid;
    }
    range.setStart(text, low);
    range.setEnd(text, low + 1);
    if (clip && range.getBoundingClientRect().top >= clip.bottom) continue;
    return range;
  }
  return null;
}

// Store the offset in the rendered message. A token can turn plain text
// into Markdown emphasis, replacing the original node and invalidating a
// live Range. Keep source panels and other messages outside this count.
function textAnchor(range: Range, turn: HTMLElement, top: number) {
  const body = range.startContainer.parentElement?.closest("[data-message-text]") ?? turn;
  const block = range.startContainer.parentElement?.closest("pre");
  const prefix = document.createRange();
  prefix.selectNodeContents(body);
  prefix.setEnd(range.startContainer, range.startOffset);
  return {
    body,
    code: block && { block, offset: block.getBoundingClientRect().top - top, scrollTop: block.scrollTop },
    character: prefix.toString().length,
    offset: range.getBoundingClientRect().top - top,
  };
}

function capture(container: HTMLElement, selection = visibleSelection(container)) {
  const top = container.getBoundingClientRect().top;
  const turns = container.firstElementChild?.children;
  if (!turns?.length) return null;
  // A selection may span several screens. If its beginning is out of view,
  // preserve the first visible character without changing the selection.
  const block = selection?.startContainer.parentElement?.closest("pre");
  const start = intersects(selection?.getClientRects()[0], top, container.clientHeight, block) ? selection : null;
  const line = selection ? top : top + 12;
  let low = 0;
  let high = turns.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (turns[mid].getBoundingClientRect().bottom <= line) low = mid + 1;
    else high = mid;
  }
  const turn = start?.startContainer.parentElement?.closest("article") ?? turns[low] as HTMLElement;
  const range = start ?? passageAt(turn, line);
  return {
    turn,
    turnOffset: turn.getBoundingClientRect().top - top,
    selected: Boolean(selection),
    line: range && textAnchor(range, turn, top),
  };
}

type Anchor = ReturnType<typeof capture>;

function restore(container: HTMLElement, anchor: Anchor) {
  if (!anchor || !container.contains(anchor.turn)) return;
  const { line, turn, turnOffset } = anchor;
  const top = container.getBoundingClientRect().top;
  // Scrolling code changes its visible rows independently of the transcript.
  // Keep the block in place unless a selection still identifies a visible row.
  const code = line?.code;
  if (code && container.contains(code.block) && (!anchor.selected || code.block.scrollTop !== code.scrollTop)) {
    container.scrollTop += code.block.getBoundingClientRect().top - top - code.offset;
    return;
  }
  if (line && container.contains(line.body)) {
    let character = line.character;
    const walker = document.createTreeWalker(line.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const length = node.textContent?.length ?? 0;
      if (character < length) {
        const range = document.createRange();
        range.setStart(node, character);
        range.setEnd(node, character + 1);
        const rect = range.getClientRects()[0];
        if (!rect) break;
        let offset = line.offset;
        if (anchor.selected) {
          // A wrapped selection can collapse to one line, or rotation can
          // move it below the viewport. Keep that line above the controls.
          const controls = container.nextElementSibling;
          const bottom = controls ? controls.getBoundingClientRect().top - top : container.clientHeight;
          offset = offset + rect.height <= 0 ? 0 : Math.min(offset, Math.max(0, bottom - rect.height));
        }
        container.scrollTop += rect.top - top - offset;
        return;
      }
      character -= length;
    }
  }
  container.scrollTop += turn.getBoundingClientRect().top - top - turnOffset;
}

function atEnd(container: HTMLElement) {
  return container.scrollHeight - container.clientHeight - container.scrollTop <= 1;
}

export function useTranscriptPosition(ref: RefObject<HTMLDivElement | null>, turns: ChatTurn[], showingChat: boolean) {
  const [currentTurn, setCurrentTurn] = useState<string>();
  const [away, setAway] = useState(false);
  const position = useRef<Anchor>(null);
  const sourcesChanging = useRef(false);
  const trackedTop = useRef(0);
  const [saved, setSaved] = useState<{ anchor: Anchor; focus: HTMLElement } | null>(null);
  const hasTurns = showingChat && turns.length > 0;
  if (!hasTurns && saved) setSaved(null);

  const update = useCallback((container: HTMLElement, selected = visibleSelection(container)) => {
    const pinned = atEnd(container);
    trackedTop.current = container.scrollTop;
    position.current = pinned && !selected ? null : capture(container, selected);
    setAway(!pinned);
    setCurrentTurn(position.current?.turn.dataset.turnKey);
  }, []);

  // A viewport change can clamp scrollTop before compact styles settle.
  // Only preserve a known pin, never a pending scroll or a reading selection.
  const resizeThread = useCallback((resize: () => void) => {
    const container = ref.current;
    const tracked = container && container.scrollTop === trackedTop.current;
    const pinned = tracked && !position.current && atEnd(container) && !visibleSelection(container);
    resize();
    if (tracked) {
      if (pinned) container.scrollTop = container.scrollHeight;
      // Preserve the existing reading anchor for the observer to restore.
      trackedTop.current = container.scrollTop;
    }
  }, [ref]);

  // Opening sources is an intentional change to the page. Even at the end,
  // keep the passage above the disclosure in place as its contents appear.
  const onSourcesToggle = useCallback(() => {
    if (!ref.current) return;
    position.current = capture(ref.current, null);
    sourcesChanging.current = true;
  }, [ref]);

  // A token may render before the browser dispatches a scroll event.
  const showResponse = useCallback((heading: HTMLElement | null) => {
    const container = ref.current;
    if (!container || !heading || !container.contains(heading)) return false;
    container.scrollTop += heading.getBoundingClientRect().top - container.getBoundingClientRect().top - 16;
    heading.focus({ preventScroll: true });
    update(container, null);
    return true;
  }, [ref, update]);

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !hasTurns) return;

    let width = container.clientWidth;
    let height = container.clientHeight;

    function onScroll() {
      if (!container || container.scrollTop === trackedTop.current) return;
      // A new width can rewrap the text. A height change alone can clamp
      // scrollTop to the end, but can't explain movement away from it.
      if (container.clientWidth !== width || (container.clientHeight !== height && atEnd(container))) return;
      update(container);
    }

    function reflow() {
      if (!container) return;
      // A wheel or scrollbar move can precede its scroll event. Capture
      // that movement before restoring the previous passage.
      onScroll();
      width = container.clientWidth;
      height = container.clientHeight;
      if (position.current) restore(container, position.current);
      else container.scrollTop = container.scrollHeight;
      trackedTop.current = container.scrollTop;
      if (sourcesChanging.current) {
        // Collapsing the disclosure can put the reader back at the end.
        sourcesChanging.current = false;
        update(container);
      } else setAway(!atEnd(container));
    }

    container.scrollTop = container.scrollHeight;
    update(container);
    container.addEventListener("scroll", onScroll, { passive: true });
    function onSelection() {
      if (!container || container.clientWidth !== width || container.clientHeight !== height) return;
      const selected = visibleSelection(container);
      if (position.current?.selected || selected) update(container, selected);
    }
    document.addEventListener("selectionchange", onSelection);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reflow) : null;
    observer?.observe(container);
    // Images and tool summaries can move the passage without resizing the viewport.
    if (container.firstElementChild) observer?.observe(container.firstElementChild);
    return () => {
      observer?.disconnect();
      container.removeEventListener("scroll", onScroll);
      document.removeEventListener("selectionchange", onSelection);
      position.current = null;
      sourcesChanging.current = false;
    };
  }, [ref, hasTurns, update]);

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !turns.length || position.current) return;
    // Content growth alone leaves scrollTop unchanged. If it moved, let
    // the scroll/resize handlers account for the reader's new position.
    if (container.scrollTop !== trackedTop.current) return;
    container.scrollTop = container.scrollHeight;
    trackedTop.current = container.scrollTop;
  }, [ref, turns]);

  function latest() {
    const container = ref.current;
    if (!container) return;
    position.current = null;
    container.scrollTop = container.scrollHeight;
    trackedTop.current = container.scrollTop;
    setAway(false);
  }

  function save(focus: HTMLElement) {
    if (!ref.current || !hasTurns) return;
    setSaved({ anchor: capture(ref.current), focus });
  }

  function back() {
    const container = ref.current;
    if (!container || !saved) return;
    const { anchor, focus } = saved;
    restore(container, anchor);
    const target = focus.isConnected && !focus.matches(":disabled") ? focus : container;
    target.focus({ preventScroll: true });
    update(container);
    setSaved(null);
  }

  // The saved reply replaces its temporary stream ID in the same turn.
  const index = away && currentTurn ? turns.findIndex(turn => turn.key === currentTurn) : -1;
  const current = turns.findLast((turn, i) => turn.assistant && (index < 0 || i <= index))
    ?? turns.find(turn => turn.assistant);
  return {
    current: current?.assistant?.id,
    away, latest, save, back, showResponse, onSourcesToggle, resizeThread, canReturn: Boolean(saved),
  };
}
