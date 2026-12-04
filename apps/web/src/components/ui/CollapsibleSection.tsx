"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

interface CollapsibleSectionProps {
  /** What is always visible: a title and a short summary. It is the whole click target. */
  header: ReactNode;
  /** A control that sits beside the toggle (for example "Write a review"), outside the button. */
  action?: ReactNode;
  children: ReactNode;
  /** Closed unless told otherwise. */
  defaultOpen?: boolean;
  /** Pass `open` and `onOpenChange` together to control it from outside. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  headerClassName?: string;
  contentClassName?: string;
}

/**
 * A section that opens and closes, closed by default. The header is a real button (keyboard and
 * screen-reader friendly: `aria-expanded`, `aria-controls`) and the content stays out of the tab
 * order and the accessibility tree while closed.
 */
export function CollapsibleSection({
  header,
  action,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
  className = "",
  headerClassName = "",
  contentClassName = "",
}: CollapsibleSectionProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isOpen = open ?? innerOpen;
  const contentId = useId();

  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div className={className}>
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${headerClassName}`}>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          aria-controls={contentId}
          className="group flex min-w-0 flex-1 basis-56 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="min-w-0 flex-1">{header}</div>
          <ChevronDown
            aria-hidden="true"
            className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-foreground ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </button>
        {action}
      </div>
      <div id={contentId} hidden={!isOpen} className={contentClassName}>
        {children}
      </div>
    </div>
  );
}
