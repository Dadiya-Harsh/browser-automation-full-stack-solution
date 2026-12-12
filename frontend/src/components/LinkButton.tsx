import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-router-dom";

import { buttonVariants, type ButtonSize, type ButtonVariant } from "./buttonVariants";

export interface LinkButtonProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
}

export function LinkButton({
  variant = "secondary",
  size = "md",
  leftIcon,
  className,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <Link className={buttonVariants({ variant, size, className })} {...rest}>
      {leftIcon ? <span className="inline-flex shrink-0 items-center">{leftIcon}</span> : null}
      <span>{children}</span>
    </Link>
  );
}
