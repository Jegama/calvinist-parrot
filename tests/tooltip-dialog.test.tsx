// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

it("dismisses a tooltip before its enclosing dialog on Escape", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const root = createRoot(document.createElement("div"));
  const trigger = createRef<HTMLButtonElement>();
  const escape = () => act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });

  try {
    await act(async () => root.render(
      <Dialog defaultOpen>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Church details</DialogTitle>
          <TooltipProvider delayDuration={0}>
            <Tooltip>
              <TooltipTrigger ref={trigger}>Badge</TooltipTrigger>
              <TooltipContent>Badge description</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </DialogContent>
      </Dialog>
    ));
    await act(async () => { trigger.current!.blur(); trigger.current!.focus(); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Badge description");

    await escape();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await escape();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
