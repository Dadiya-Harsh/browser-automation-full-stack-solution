import { useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";

import { cn } from "../../lib/cn";

export type ArrayTagInputProps = {
  values: string[];
  onChange: (next: string[]) => void;
  label: string;
  isWarning?: boolean;
};

export function ArrayTagInput({
  values,
  onChange,
  label,
  isWarning = false,
}: ArrayTagInputProps) {
  const [draft, setDraft] = useState("");

  function handleAdd() {
    const trimmed = draft.trim();
    if (!trimmed) {
      return;
    }
    if (!values.includes(trimmed)) {
      onChange([...values, trimmed]);
    }
    setDraft("");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      handleAdd();
    }
  }

  function handleRemove(targetIndex: number) {
    onChange(values.filter((_, idx) => idx !== targetIndex));
  }

  const seenCounts = new Map<string, number>();
  const keyedItems = values.map((item, idx) => {
    const count = seenCounts.get(item) ?? 0;
    seenCounts.set(item, count + 1);
    const key = count === 0 ? item : `${item}#${count}`;
    return { item, idx, key };
  });

  return (
    <div
      className={cn(
        "rounded border p-2",
        isWarning ? "border-paused-border bg-paused-soft" : "border-border bg-panel",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {keyedItems.map(({ item, idx, key }) => (
          <span
            key={key}
            className="inline-flex items-center gap-1 rounded border border-border bg-subtle px-2 py-0.5 text-xs text-fg"
          >
            <span>{item}</span>
            <button
              type="button"
              onClick={() => handleRemove(idx)}
              aria-label={`Remove ${item} from ${label}`}
              className="rounded p-0.5 text-fg-subtle hover:bg-panel hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </span>
        ))}
        <div className="inline-flex items-center gap-1">
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Add item"
            aria-label={`Add item to ${label}`}
            className="h-6 w-28 rounded border border-border bg-panel px-2 text-xs text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex h-6 items-center gap-1 rounded border border-border bg-subtle px-2 text-xs font-medium text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>
    </div>
  );
}
