import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ChurchListResponse } from "@/types/church";

export type ChurchPaginationProps = Pick<ChurchListResponse, "page" | "pageSize" | "total"> & {
  loading?: boolean;
  onPageChange: (page: number) => void;
};

export function ChurchPagination({ page, pageSize, total, loading, onPageChange }: ChurchPaginationProps) {
  const last = Math.max(1, Math.ceil(total / pageSize));
  const controls = [
    { label: "Go to first page", icon: ChevronFirst, target: 1, disabled: page <= 1 },
    { label: "Go to previous page", icon: ChevronLeft, target: page - 1, disabled: page <= 1 },
    { label: "Go to next page", icon: ChevronRight, target: page + 1, disabled: page >= last },
    { label: "Go to last page", icon: ChevronLast, target: last, disabled: page >= last },
  ];

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-2 py-1 text-xs text-foreground/80">
      <span className="flex flex-wrap gap-x-3">
        <span>{Math.min((page - 1) * pageSize + 1, total)}–{Math.min(page * pageSize, total)} of {total}</span>
        <span>Page {page} / {last}</span>
      </span>
      <div className="flex max-w-full flex-wrap gap-1.5">
        {controls.map(({ label, icon: Icon, target, disabled }) => (
          <Button
            key={label} type="button" variant="outline" size="icon" className="size-11"
            disabled={disabled || loading} onClick={() => onPageChange(target)} aria-label={label}
          >
            <Icon aria-hidden="true" />
          </Button>
        ))}
      </div>
    </div>
  );
}
