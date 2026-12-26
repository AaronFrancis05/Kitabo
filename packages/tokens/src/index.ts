// Generated from packages/tokens/figma.json by `pnpm --filter @kitabo/tokens build`. Do not edit.

/** A state is never shown by colour alone: it has a word, an icon and a border (DESIGN.md). */
export const signals = {
  "review": {
    "label": "Needs your help",
    "icon": "review",
    "border": "1.5px dashed"
  },
  "error": {
    "label": "Problem",
    "icon": "warning-circle",
    "border": "2px solid"
  },
  "offline": {
    "label": "Offline",
    "icon": "wifi-slash",
    "border": "none"
  },
  "match": {
    "label": "Balances match",
    "icon": "balances-match",
    "border": "1.5px solid"
  },
  "waiting": {
    "label": "Waiting for the owner"
  }
} as const;

/** For SVG attributes, where a class can't reach: <rect fill={colors["chart/main"]} />. */
export const colors = {
  "bg/page": "var(--color-bg-page)",
  "bg/landing": "var(--color-bg-landing)",
  "bg/field": "var(--color-bg-field)",
  "bg/tile": "var(--color-bg-tile)",
  "bg/inverse": "var(--color-bg-inverse)",
  "text/primary": "var(--color-text-primary)",
  "text/secondary": "var(--color-text-secondary)",
  "text/on-inverse": "var(--color-text-on-inverse)",
  "action/primary": "var(--color-action-primary)",
  "action/on-primary": "var(--color-action-on-primary)",
  "border/strong": "var(--color-border-strong)",
  "border/subtle": "var(--color-border-subtle)",
  "focus/ring": "var(--color-focus-ring)",
  "state/review/fg": "var(--color-state-review-fg)",
  "state/review/bg": "var(--color-state-review-bg)",
  "state/error/fg": "var(--color-state-error-fg)",
  "state/error/bg": "var(--color-state-error-bg)",
  "state/offline/fg": "var(--color-state-offline-fg)",
  "state/offline/bg": "var(--color-state-offline-bg)",
  "state/match/fg": "var(--color-state-match-fg)",
  "state/match/bg": "var(--color-state-match-bg)",
  "shadow/1": "var(--color-shadow-1)",
  "shadow/2": "var(--color-shadow-2)",
  "shadow/3": "var(--color-shadow-3)",
  "bg/card": "var(--color-bg-card)",
  "action/primary-hover": "var(--color-action-primary-hover)",
  "action/primary-pressed": "var(--color-action-primary-pressed)",
  "action/disabled-bg": "var(--color-action-disabled-bg)",
  "action/disabled-fg": "var(--color-action-disabled-fg)",
  "chart/main": "var(--color-chart-main)",
  "chart/comparison": "var(--color-chart-comparison)",
  "chart/grid": "var(--color-chart-grid)",
  "bg/row-hover": "var(--color-bg-row-hover)",
  "overlay/scrim": "var(--color-overlay-scrim)"
} as const;

/** Figma text style → class in tokens.css. */
export const typeClasses = {
  "Display/XL": "type-display-xl",
  "Display/L": "type-display-l",
  "Heading/L": "type-heading-l",
  "Heading/M": "type-heading-m",
  "Heading/S": "type-heading-s",
  "Body/L": "type-body-l",
  "Body/M": "type-body-m",
  "Body/S": "type-body-s",
  "Label/M": "type-label-m",
  "Caption": "type-caption",
  "Money/XL": "type-money-xl",
  "Money/L": "type-money-l",
  "Money/M": "type-money-m",
  "Money/S": "type-money-s"
} as const;

/** Milliseconds, for code that must wait for a CSS animation. */
export const durations = {
  "press": 120,
  "state": 200,
  "open": 320,
  "close": 220,
  "spin": 900
} as const;
