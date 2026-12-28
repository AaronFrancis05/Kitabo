// Import boundaries from ADR-0001's allowed-imports table, made machine-checked.
// Flat config REPLACES (does not merge) a rule set by a later block for the same file,
// so each file group below gets its complete no-restricted-imports list from `imports()`.
// tooling/test/lint-boundaries.test.ts proves each rule by linting files that must fail.
import { builtinModules } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";

/**
 * @typedef {{ name: string, message: string, allowTypeImports?: boolean }} PathRule
 * @typedef {{ group: string[], message: string, allowTypeImports?: boolean } | { regex: string, message: string }} PatternRule
 * @typedef {{ paths?: PathRule[], patterns?: PatternRule[] }} Part
 */

/** @type {{ [K in "noApps" | "noSystem" | "entrySystemFacade" | "noPlatform" | "web" | "apiNoWeb" | "noLlmSdk" | "noMotion" | "noInternal" | "noNode" | "countryPack"]: Part }} */
const R = {
  // Nothing imports an app (ADR-0001).
  noApps: {
    paths: [
      { name: "@kitabo/api", message: "Nothing may import an app (ADR-0001)." },
      { name: "@kitabo/web", message: "Nothing may import an app (ADR-0001)." },
    ],
    patterns: [{ group: ["**/apps/*/**", "@kitabo/api/*", "@kitabo/web/*"], message: "Nothing may import an app (ADR-0001)." }],
  },
  // Only apps/api/src/system/** may reach privileged code (invariant 2, SEC-24).
  noSystem: {
    patterns: [{ group: ["**/system", "**/system/**"], message: "Only apps/api/src/system/** may import system code (SEC-24)." }],
  },
  // The entries compose the app, so they may import the system facade and nothing else under
  // system/ (B07 D17). The facade reads the secrets itself; no key name leaves system/**.
  entrySystemFacade: {
    patterns: [
      {
        regex: "^(?!\\.\\./system/index\\.ts$).*(^|/)system(/|$)",
        message: "src/entry/** may import only ../system/index.ts (B07 D17, SEC-24).",
      },
    ],
  },
  // App code stays platform-free; only src/entry/** knows Vercel or Node (ADR-0002).
  noPlatform: {
    patterns: [
      { group: ["@vercel/*", "@hono/node-server", "@hono/node-server/*"], message: "Platform imports belong in apps/api/src/entry/** (ADR-0002)." },
    ],
  },
  web: {
    paths: [
      { name: "@kitabo/ai", message: "apps/web may not import packages/ai (ADR-0001)." },
      { name: "@kitabo/country-packs", message: "apps/web may not import country packs (ADR-0001)." },
      { name: "@kitabo/domain", message: "apps/web may import only @kitabo/domain/display (ADR-0001)." },
    ],
    patterns: [
      { group: ["@kitabo/ai/*", "@kitabo/country-packs/*"], message: "apps/web may not import packages/ai or country packs (ADR-0001)." },
      { group: ["@kitabo/domain/*", "!@kitabo/domain/display"], message: "apps/web may import only @kitabo/domain/display (ADR-0001)." },
      // A relative path that climbs out of apps/web into the api has no "apps/" in it.
      { regex: "^(\\.\\./)+api(/|$)", message: "apps/web may not import apps/api (ADR-0001)." },
    ],
  },
  // The landing page alone has animation libraries, and fetches them at the visitor's first move (ADR-0055).
  noMotion: {
    patterns: [
      { group: ["motion", "motion/*", "framer-motion", "framer-motion/*", "gsap", "gsap/*", "lenis", "lenis/*", "three", "three/*"], message: "Animation libraries belong in apps/web/src/landing/motion/** (ADR-0025, ADR-0055)." },
    ],
  },
  // ...and the same climb from apps/api into the web app.
  apiNoWeb: {
    patterns: [{ regex: "^(\\.\\./)+web(/|$)", message: "apps/api may not import apps/web (ADR-0001)." }],
  },
  // packages/ai is the only caller of a model (CLAUDE.md "Who owns what", ADR-0016, B08 step 9).
  noLlmSdk: {
    paths: [
      { name: "@anthropic-ai/sdk", message: "Only packages/ai may import an LLM SDK (ADR-0009, ADR-0016)." },
      { name: "groq-sdk", message: "Only packages/ai may import an LLM SDK (ADR-0009, ADR-0016)." },
    ],
    patterns: [{ group: ["@anthropic-ai/sdk/*", "groq-sdk/*"], message: "Only packages/ai may import an LLM SDK (ADR-0009, ADR-0016)." }],
  },
  // contracts, domain, tokens and icons import nothing internal (ADR-0001).
  noInternal: {
    patterns: [{ group: ["@kitabo/*", "**/packages/**"], message: "This package imports nothing internal (ADR-0001)." }],
  },
  // domain and country-packs do no I/O (invariant 4).
  noNode: {
    paths: builtinModules.filter((m) => !m.startsWith("_")).map((name) => ({ name, message: "packages/domain and country-packs do no I/O (invariant 4)." })),
    patterns: [{ group: ["node:*"], message: "packages/domain and country-packs do no I/O (invariant 4)." }],
  },
  // country-packs may import domain types only, and nothing else internal (ADR-0001).
  countryPack: {
    paths: [{ name: "@kitabo/domain", allowTypeImports: true, message: "country-packs may import only types from @kitabo/domain (ADR-0001)." }],
    patterns: [
      { group: ["@kitabo/domain/*"], allowTypeImports: true, message: "country-packs may import only types from @kitabo/domain (ADR-0001)." },
      { regex: "^@kitabo/(?!domain(/|$))", message: "country-packs imports nothing internal except domain types (ADR-0001)." },
      { group: ["**/packages/**"], message: "country-packs imports nothing internal except domain types (ADR-0001)." },
    ],
  },
};

// The Supabase secret key (or legacy service-role key) is named only under apps/api/src/system/**
// (invariant 2, SEC-24, V60). scripts/check-service-role.mjs greps for the same in non-JS files.
// Patterns are split so this file does not trip that grep.
const SECRET = "Only apps/api/src/system/** may read the Supabase secret key (invariant 2, SEC-24).";
const LLM_KEY = "Only apps/api/src/system/** may read an LLM provider key (B08 D3, invariant 2).";
/** @type {{ selector: string, message: string }[]} */
const noSecretKey = [
  { selector: "Identifier[name=/^SUPABASE_(SECRET|SERVICE_ROLE)_KEY$/]", message: SECRET },
  { selector: "Literal[value=/^SUPABASE_(SECRET|SERVICE_ROLE)_KEY$/]", message: SECRET },
  { selector: "Literal[value=/^sb[_]secret[_]/]", message: SECRET },
  { selector: "TemplateElement[value.raw=/SUPABASE_(SECRET|SERVICE_ROLE)_KEY|sb[_]secret[_]/]", message: SECRET },
  // The LLM provider keys follow the same rule (B08 D3).
  { selector: "Identifier[name=/^(ANTHROPIC|GROQ)_API_KEY$/]", message: LLM_KEY },
  { selector: "Literal[value=/^(ANTHROPIC|GROQ)_API_KEY$/]", message: LLM_KEY },
  { selector: "TemplateElement[value.raw=/(ANTHROPIC|GROQ)_API_KEY/]", message: LLM_KEY },
];

// Money is bigint minor units: floats and float rounding are banned (invariant 3, ADR-0008 §7).
const FLOAT = "Money is bigint minor units: use divRound/mulBp or parseAmountText (invariant 3, ADR-0008).";
/** @type {import("eslint").Linter.RulesRecord} */
const noFloatMoney = {
  "no-restricted-properties": [
    "error",
    { object: "Number", property: "parseFloat", message: FLOAT },
    { object: "globalThis", property: "parseFloat", message: FLOAT },
    { object: "Math", property: "round", message: FLOAT },
    { property: "toFixed", message: FLOAT },
  ],
};

// Components take every colour from a token, and pages run under a CSP that blocks style attributes
// and must never render HTML from a string (F01 D4 and D13, SEC-12).
/** @type {{ selector: string, message: string }[]} */
const webMarkup = [
  { selector: "JSXAttribute[name.name='style']", message: "The CSP blocks style attributes. Use a CSS Module, or SVG attributes for a drawn size (F01 D13)." },
  { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: "Never render HTML from a string (SEC-12)." },
  { selector: "Property[key.name='dangerouslySetInnerHTML']", message: "Never render HTML from a string (SEC-12)." },
  { selector: "Literal[value=/^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$|^(rgb|hsl|oklch)a?[(]/]", message: "Use a token from @kitabo/tokens, not a raw colour (design.md)." },
];

/**
 * Merges rule fragments into one complete no-restricted-imports entry.
 * @param {...Part} parts
 * @returns {import("eslint").Linter.RulesRecord}
 */
function imports(...parts) {
  return {
    "no-restricted-imports": [
      "error",
      { paths: parts.flatMap((p) => p.paths ?? []), patterns: parts.flatMap((p) => p.patterns ?? []) },
    ],
  };
}

const TS = "**/*.{ts,tsx,mts,cts,js,mjs,cjs}";

export default defineConfig(
  globalIgnores([
    "packages/tokens/scripts/read.figma.js", // runs inside Figma: top-level return, a `figma` global
    "**/node_modules/**",
    "**/.next/**",
    "**/coverage/**",
    "**/next-env.d.ts",
    "apps/api/bundle/*.js", // esbuild output (V64)
    "tooling/lint-fixtures/**", // files that must FAIL lint; linted only by their test
    ".claude/worktrees/**", // other sessions' git worktrees: a second tsconfig root breaks typed lint (s88)
  ]),
  tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  // Default for every file not matched by a narrower group below.
  { files: [TS], rules: { ...imports(R.noApps, R.noLlmSdk, R.noSystem), "no-restricted-syntax": ["error", ...noSecretKey] } },
  // packages/ai alone may import the LLM SDKs; the key-name rule above still applies here.
  { files: ["packages/ai/**/" + TS.slice(3)], rules: imports(R.noApps, R.noSystem) },
  { files: ["apps/web/**/" + TS.slice(3)], rules: { ...imports(R.noApps, R.noLlmSdk, R.noSystem, R.web, R.noMotion), "no-restricted-syntax": ["error", ...noSecretKey, ...webMarkup] } },
  { files: ["apps/web/src/landing/motion/**/" + TS.slice(3)], rules: imports(R.noApps, R.noLlmSdk, R.noSystem, R.web) },
  { files: ["packages/{contracts,tokens,icons}/**/" + TS.slice(3)], rules: imports(R.noApps, R.noLlmSdk, R.noSystem, R.noInternal) },
  {
    files: ["packages/domain/src/**/" + TS.slice(3)],
    rules: {
      ...imports(R.noApps, R.noLlmSdk, R.noSystem, R.noInternal, R.noNode),
      // Domain code never reads the clock or env (invariant 4): time is passed in.
      "no-restricted-globals": [
        "error",
        { name: "process", message: "packages/domain reads no env (invariant 4)." },
        { name: "fetch", message: "packages/domain does no I/O (invariant 4)." },
        { name: "parseFloat", message: FLOAT },
      ],
      "no-restricted-syntax": [
        "error",
        ...noSecretKey,
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Pass the time in; packages/domain reads no clock (invariant 4)." },
        { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: "Pass the time in; packages/domain reads no clock (invariant 4)." },
        { selector: "MemberExpression[object.name='globalThis'][property.name='process']", message: "packages/domain reads no env (invariant 4)." },
      ],
      ...noFloatMoney,
    },
  },
  {
    files: ["packages/country-packs/src/**/" + TS.slice(3)],
    rules: {
      ...imports(R.noApps, R.noLlmSdk, R.noSystem, R.noNode, R.countryPack),
      "no-restricted-globals": ["error", { name: "parseFloat", message: FLOAT }],
      ...noFloatMoney,
    },
  },
  { files: ["apps/api/**/" + TS.slice(3)], rules: imports(R.noApps, R.noLlmSdk, R.noSystem, R.noPlatform, R.apiNoWeb) },
  { files: ["apps/api/src/entry/**/" + TS.slice(3)], rules: imports(R.noApps, R.noLlmSdk, R.entrySystemFacade, R.apiNoWeb) },
  { files: ["apps/api/src/system/**/" + TS.slice(3)], rules: { ...imports(R.noApps, R.noLlmSdk, R.noPlatform, R.apiNoWeb), "no-restricted-syntax": "off" } },
  // Tests of system code may import it; they are never deployed. They still may not name the key.
  { files: ["apps/api/test/system/**/" + TS.slice(3)], rules: imports(R.noApps, R.noLlmSdk, R.noPlatform, R.apiNoWeb) },
);
