import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

// Only delay the indicator. Never delay the read, its result or an error.
export function DelayedProgress({ label, className, edge }: { label: string; className?: string; edge?: boolean }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 220);
    return () => clearTimeout(timer);
  }, []);
  if (!visible) return null;
  const transition =
    "pointer-events-none motion-safe:transition-opacity motion-safe:duration-200 motion-safe:starting:opacity-0";
  if (edge) {
    return (
      <div
        role="progressbar"
        aria-label={label}
        data-preview-progress
        className={cn(transition, "absolute inset-x-0 top-0 z-10")}
      >
        <div className="bg-primary/70 h-0.5 motion-safe:animate-pulse" />
      </div>
    );
  }
  return (
    <span
      role="status"
      data-preview-progress
      className={cn(transition, "text-muted-foreground inline-flex items-center gap-2 text-xs", className)}
    >
      <LoaderCircle className="size-3.5 motion-safe:animate-spin" />
      {label}
    </span>
  );
}
