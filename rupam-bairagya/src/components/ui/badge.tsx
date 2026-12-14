import React from "react";

export type BadgeVariant = "default" | "success" | "info" | "warning" | "outline";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const badgeVariants: Record<BadgeVariant, string> = {
  default: "bg-secondary text-secondary-foreground border-border",
  success:
    "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800",
  info:
    "bg-blue-100/90 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border-blue-300/80 dark:border-blue-700/50",
  warning:
    "bg-amber-50/70 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60",
  outline: "bg-transparent text-muted-foreground border-border",
};

export const Badge: React.FC<BadgeProps> = ({
  className = "",
  variant = "default",
  ...props
}) => (
  <span
    className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${badgeVariants[variant]} ${className}`.trim()}
    {...props}
  />
);
