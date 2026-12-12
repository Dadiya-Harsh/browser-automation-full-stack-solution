import type { ButtonHTMLAttributes, ReactNode } from "react";

import { buttonVariants, type ButtonSize, type ButtonVariant } from "./buttonVariants";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
  loading?: boolean;
}

export function Button({
  variant = "secondary",
  size = "md",
  leftIcon,
  loading = false,
  disabled,
  className,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={buttonVariants({ variant, size, className })}
      {...rest}
    >
      {leftIcon ? <span className="inline-flex shrink-0 items-center">{leftIcon}</span> : null}
      <span>{children}</span>
    </button>
  );
}
