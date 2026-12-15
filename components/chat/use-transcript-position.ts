"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { ChatTurn } from "@/lib/chat-turns";

// Keep a character, not just a paragraph, in view. A single answer can span
// several screens and wrap very differently when the History column opens.
function passageAt(container: HTMLElement, turn: HTMLElement) {
  const top = container.getBoundingClientRect().top;
  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.rangeCount) {
    const range = selection.getRangeAt(0).cloneRange();
    if (container.contains(range.startContainer)) {
      range.collapse(true);
      const y = range.getBoundingClientRect?.().top;
      if (y >= top && y < top + container.clientHeight) return range;
    }
  }

  const walker = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  if (!range.getBoundingClientRect) return null;
  const line = top + 12;
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.textContent?.trim()) continue;
    range.selectNodeContents(text);
    if (range.getBoundingClientRect().bottom <= line) continue;

    // Find the first character on this line without measuring every word.
    let low = 0;
    let high = text.textContent.length - 1;
    while (low < high) {
      const mid = (low + high) >>> 1;
      range.setStart(text, mid);
      range.setEnd(text, mid + 1);
      if (range.getBoundingClientRect().bottom <= line) low = mid + 1;
      else high = mid;
    }
    range.setStart(text, low);
    range.setEnd(text, low + 1);
    return range;
  }
  return null;
}

function capture(container: HTMLElement) {
  const top = container.getBoundingClientRect().top;
  const turns = container.firstElementChild?.children;
  if (!turns?.length) return null;
  let low = 0;
  let high = turns.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (turns[mid].getBoundingClientRect().bottom <= top + 12) low = mid + 1;
    else high = mid;
  }
  const turn = turns[low] as HTMLElement;
  const range = passageAt(container, turn);
  return {
    turn,
    turnOffset: turn.getBoundingClientRect().top - top,
    // A live Range can reset to the first character when React appends
    // a streaming token by replacing a text node's value.
    line: range && {
      node: range.startContainer,
      character: range.startOffset,
      offset: range.getBoundingClientRect().top - top,
    },
  };
}

type Anchor = ReturnType<typeof capture>;

function restore(container: HTMLElement, anchor: Anchor) {
  if (!anchor || !container.contains(anchor.turn)) return;
  const { line, turn, turnOffset } = anchor;
  const top = container.getBoundingClientRect().top;
  if (line && line.node instanceof Text && container.contains(line.node) && line.character < line.node.length) {
    const range = document.createRange();
    range.setStart(line.node, line.character);
    range.setEnd(line.node, line.character + 1);
    const rect = range.getClientRects()[0];
    if (rect) {
      container.scrollTop += rect.top - top - line.offset;
      return;
    }
  }
  container.scrollTop += turn.getBoundingClientRect().top - top - turnOffset;
}

export function useTranscriptPosition(ref: RefObject<HTMLDivElement | null>, turns: ChatTurn[], showingChat: boolean) {
  const [currentTurn, setCurrentTurn] = useState<string>();
  const [away, setAway] = useState(false);
  const position = useRef<Anchor>(null);
  const [saved, setSaved] = useState<{ anchor: Anchor; focus: HTMLElement } | null>(null);
  const hasTurns = showingChat && turns.length > 0;
  if (!hasTurns && saved) setSaved(null);

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !hasTurns) return;

    let width = container.clientWidth;
    let height = container.clientHeight;
    let restoredTop: number | undefined;

    function update() {
      if (!container) return;
      const pinned = container.scrollHeight - container.clientHeight - container.scrollTop <= 1;
      position.current = pinned ? null : capture(container);
      setAway(!pinned);
      setCurrentTurn(position.current?.turn.dataset.turnKey);
    }

    function onScroll() {
      if (!container || container.scrollTop === restoredTop) return;
      // Layout can clamp scrollTop before ResizeObserver runs. Don't replace
      // the saved passage with a measurement from the new width.
      if (container.clientWidth !== width || container.clientHeight !== height) return;
      restoredTop = undefined;
      update();
    }

    function reflow() {
      if (!container) return;
      width = container.clientWidth;
      height = container.clientHeight;
      if (position.current) restore(container, position.current);
      else container.scrollTop = container.scrollHeight;
      restoredTop = container.scrollTop;
    }

    container.scrollTop = container.scrollHeight;
    update();
    container.addEventListener("scroll", onScroll, { passive: true });
    function onSelection() {
      const selection = window.getSelection();
      if (selection && !selection.isCollapsed && container?.contains(selection.anchorNode) &&
          container.clientWidth === width && container.clientHeight === height) update();
    }
    document.addEventListener("selectionchange", onSelection);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reflow) : null;
    observer?.observe(container);
    return () => {
      observer?.disconnect();
      container.removeEventListener("scroll", onScroll);
      document.removeEventListener("selectionchange", onSelection);
      position.current = null;
    };
  }, [ref, hasTurns]);

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !turns.length || position.current) return;
    container.scrollTop = container.scrollHeight;
  }, [ref, turns]);

  function latest() {
    const container = ref.current;
    if (!container) return;
    position.current = null;
    container.scrollTop = container.scrollHeight;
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
    setSaved(null);
  }

  // The saved reply replaces its temporary stream ID in the same turn.
  const current = away && currentTurn ? turns.find(turn => turn.key === currentTurn)?.assistant : null;
  return {
    current: current?.id ?? turns.findLast(turn => turn.assistant)?.assistant?.id,
    away, latest, save, back, canReturn: Boolean(saved),
  };
}
