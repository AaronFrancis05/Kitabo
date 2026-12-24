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

/** Milliseconds, for code that must wait for a CSS animation. */
export const durations = {
  "press": 120,
  "state": 200,
  "open": 320,
  "close": 220,
  "spin": 900
} as const;
