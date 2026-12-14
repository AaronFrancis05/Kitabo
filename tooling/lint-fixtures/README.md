# Lint fixtures

Files that must **fail** (`fail/`) or **pass** (`pass/`) `eslint.config.js`. The normal lint run ignores this folder; `tooling/test/lint-boundaries.test.ts` lints each file as if it lived at the path in its `@lint-path` header, and checks the `@expect` rule fired (or that nothing fired, for `pass/`).
