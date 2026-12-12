import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";

import { cn } from "../lib/cn";

export interface TableProps extends HTMLAttributes<HTMLTableElement> {
  children: ReactNode;
}

export function Table({ className, children, ...rest }: TableProps) {
  return (
    <div className="w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-left", className)} {...rest}>
        {children}
      </table>
    </div>
  );
}

export function TableHead({ children }: { children: ReactNode }) {
  return <thead className="border-b border-border bg-subtle">{children}</thead>;
}

export function TableBody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-border">{children}</tbody>;
}

export interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {
  selected?: boolean;
  interactive?: boolean;
  children: ReactNode;
}

export function TableRow({
  selected = false,
  interactive = false,
  className,
  children,
  ...rest
}: TableRowProps) {
  return (
    <tr
      className={cn(
        "h-11 transition-colors",
        interactive && "cursor-pointer hover:bg-subtle",
        selected && "bg-subtle",
        className,
      )}
      {...rest}
    >
      {children}
    </tr>
  );
}

export interface TableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  children: ReactNode;
}

export function TableHeaderCell({ className, children, ...rest }: TableHeaderCellProps) {
  return (
    <th
      className={cn("h-9 px-4 text-sm font-medium text-fg-muted whitespace-nowrap", className)}
      {...rest}
    >
      {children}
    </th>
  );
}

export interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  children: ReactNode;
}

export function TableCell({ className, children, ...rest }: TableCellProps) {
  return (
    <td className={cn("px-4 py-2.5 text-base text-fg align-middle", className)} {...rest}>
      {children}
    </td>
  );
}
