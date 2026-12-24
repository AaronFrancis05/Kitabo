import type { ReactNode } from "react";

export type IconSize = 16 | 20 | 24;
export type IconProps = { size?: IconSize; className?: string };

/**
 * Each size has its own drawing (D4 simplified the 16 px ones), so `size` picks one and doesn't
 * scale it. The icon takes the text colour around it. It is hidden from screen readers: the control
 * or the words beside it carry the name (design/review/a11y-spec.md).
 */
export function icon(name: string, drawings: Record<IconSize, ReactNode>) {
  function Icon({ size = 24, className }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className={className}
      >
        {drawings[size]}
      </svg>
    );
  }
  Icon.displayName = name;
  return Icon;
}
