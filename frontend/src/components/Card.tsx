import type { HTMLAttributes, ReactNode } from "react";

import { cn } from "../lib/cn";

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
}

export function Card({ className, children, ...rest }: CardProps) {
  return (
    <div
      className={cn("rounded-lg border border-border bg-panel", className)}
      {...rest}
    >
      {children}
    </div>
  );
}
