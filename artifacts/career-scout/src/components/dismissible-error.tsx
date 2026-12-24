import { useState } from "react";
import { X } from "lucide-react";

const read = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

/** A saved failure message that stays closed until a different occurrence replaces it. */
export function DismissibleError({ storageKey, occurrence, message, className, testId }: {
  storageKey: string; occurrence: string; message: string; className?: string; testId: string;
}) {
  const [closed, setClosed] = useState<string | null>(null);
  if (closed === `${storageKey}|${occurrence}` || read(storageKey) === occurrence) return null;
  return (
    <div role="alert" data-testid={testId} className={`flex items-start gap-2 text-xs text-destructive ${className ?? ""}`}>
      <p className="min-w-0 flex-1 break-words">{message}</p>
      <button
        type="button"
        aria-label="Dismiss error message"
        data-testid={`${testId}-dismiss`}
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          try { localStorage.setItem(storageKey, occurrence); } catch { /* closed for this visit only */ }
          setClosed(`${storageKey}|${occurrence}`);
        }}
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
