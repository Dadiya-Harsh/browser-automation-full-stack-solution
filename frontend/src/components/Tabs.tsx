import { cn } from "../lib/cn";

export type TabItem<T extends string = string> = {
  id: T;
  label: string;
  count?: number;
};

export type TabsProps<T extends string = string> = {
  items: TabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  className?: string;
};

export function Tabs<T extends string = string>({
  items,
  activeId,
  onChange,
  className,
}: TabsProps<T>) {
  return (
    <div
      role="tablist"
      className={cn("flex items-center gap-6 border-b border-border", className)}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={cn(
              "-mb-px inline-flex items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium transition-colors",
              "focus-visible:outline-none focus-visible:text-fg",
              isActive
                ? "border-accent text-fg"
                : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined ? (
              <span className="rounded-full bg-subtle px-1.5 py-0.5 text-xs text-fg-muted">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
